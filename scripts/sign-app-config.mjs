#!/usr/bin/env node
// Signs website/app-config.json so installed apps trust it (apps/desktop/src/main/remote.ts).
//   node scripts/sign-app-config.mjs        -> writes website/app-config.json.cfgsig and .sig
//   node scripts/sign-app-config.mjs verify -> checks the signature
// D8: signed twice, with two Ed25519 keys under the same prefix:
//   - the config key (~/.omni-signing/config.key, or ZINARIX_CONFIG_KEY) -> app-config.json.cfgsig,
//     the only signature apps from 0.7.0 on trust (apps/desktop/src/main/remote.ts);
//   - the license key (~/.omni-signing/license.key, or ZINARIX_LICENSE_KEY) -> app-config.json.sig,
//     for the apps up to 0.6.x already installed. Drop it once they are gone.
// Signing stamps "seq" (the time, in seconds) into the file: apps refuse a signed file with a
// lower number than the last one they accepted, so an old copy cannot be served again.
// Run it every time you edit app-config.json, and publish the three files together: an app
// that finds an unsigned or mismatched file ignores it and keeps the last good one.
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'website/app-config.json');
const DOMAIN = 'zinarix-app-config:v1:';
/** Each signature: its key file, the app source holding its public key, and its output. */
const KEYS = [
  {
    name: 'config',
    key: process.env.ZINARIX_CONFIG_KEY ?? join(homedir(), '.omni-signing/config.key'),
    src: 'apps/desktop/src/main/remote.ts',
    out: `${file}.cfgsig`,
  },
  {
    name: 'license',
    key: process.env.ZINARIX_LICENSE_KEY ?? join(homedir(), '.omni-signing/license.key'),
    src: 'apps/desktop/src/main/license/license.ts',
    out: `${file}.sig`,
  },
];

/** The (first) public key written in an app source file. */
function appPublicKey(srcFile) {
  const src = readFileSync(join(root, srcFile), 'utf8');
  const pem = /-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/.exec(src)?.[0];
  if (!pem) throw new Error(`public key not found in ${srcFile}`);
  return createPublicKey(pem);
}

let body = readFileSync(file, 'utf8');
const parsed = JSON.parse(body); // refuse to sign broken JSON
if (process.argv[2] !== 'verify') {
  const prev = Number.isSafeInteger(parsed.seq) ? parsed.seq : 0;
  parsed.seq = Math.max(Math.floor(Date.now() / 1000), prev + 1);
  body = JSON.stringify(parsed, null, 2) + '\n';
}
const data = Buffer.from(DOMAIN + body, 'utf8');

if (process.argv[2] === 'verify') {
  let bad = 0;
  for (const k of KEYS) {
    const ok = verify(
      null,
      data,
      appPublicKey(k.src),
      Buffer.from(readFileSync(k.out, 'utf8').trim(), 'base64'),
    );
    console.log(`${k.name}: ${ok ? 'firma OK' : 'firma INVÁLIDA'}`);
    if (!ok) bad++;
  }
  process.exit(bad ? 1 : 0);
}
const signed = [];
for (const k of KEYS) {
  if (!existsSync(k.key)) {
    console.error(`missing private key: ${k.key}`);
    process.exit(1);
  }
  const key = createPrivateKey(readFileSync(k.key));
  const mine = createPublicKey(key).export({ type: 'spki', format: 'der' });
  if (!mine.equals(appPublicKey(k.src).export({ type: 'spki', format: 'der' }))) {
    console.error(`the ${k.name} private key does not match the public key in ${k.src}`);
    process.exit(1);
  }
  signed.push([k.out, sign(null, data, key).toString('base64') + '\n']);
}
writeFileSync(file, body);
for (const [out, sig] of signed) writeFileSync(out, sig);
console.log(`signed ${file} (.cfgsig with the config key, .sig with the license key)`);
