#!/usr/bin/env node
// Catalog signing (Ed25519).
//   node scripts/sign-catalog.mjs keygen            -> new keypair; private key OUTSIDE the repo
//   node scripts/sign-catalog.mjs sign [file]       -> writes <file>.sig (base64 detached signature)
//   node scripts/sign-catalog.mjs verify [file]     -> checks <file>.sig against catalog/keys/catalog.pub
// Without [file], sign and verify do every catalog: providers.json and (4.3b) plugins.json.
// The private key path defaults to ~/.omni-signing/catalog.key (override: OMNI_CATALOG_SIGNING_KEY).
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pubPath = join(root, 'catalog/keys/catalog.pub');
const keyPath =
  process.env.OMNI_CATALOG_SIGNING_KEY ?? join(homedir(), '.omni-signing/catalog.key');
const [cmd, fileArg] = process.argv.slice(2);
const files = fileArg
  ? [fileArg]
  : ['providers.json', 'plugins.json'].map((f) => join(root, 'catalog', f));

if (cmd === 'keygen') {
  if (existsSync(keyPath)) {
    console.error(`refusing to overwrite ${keyPath}`);
    process.exit(1);
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  writeFileSync(pubPath, publicKey.export({ type: 'spki', format: 'pem' }));
  console.log(`private key: ${keyPath}\npublic key:  ${pubPath}`);
} else if (cmd === 'sign') {
  if (!existsSync(keyPath)) {
    console.error(
      `missing signing key: ${keyPath}\nSet OMNI_CATALOG_SIGNING_KEY to the original private key matching catalog/keys/catalog.pub.`,
    );
    process.exit(1);
  }
  const privateKey = createPrivateKey(readFileSync(keyPath));
  const expected = createPublicKey(readFileSync(pubPath)).export({ type: 'spki', format: 'der' });
  const actual = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  if (!actual.equals(expected)) {
    console.error('signing key does not match catalog/keys/catalog.pub; signature was not changed');
    process.exit(1);
  }
  for (const file of files) {
    const sig = sign(null, readFileSync(file), privateKey);
    writeFileSync(`${file}.sig`, sig.toString('base64') + '\n');
    console.log(`signed ${file}`);
  }
} else if (cmd === 'verify') {
  let bad = 0;
  for (const file of files) {
    let ok = false;
    try {
      ok = verify(
        null,
        readFileSync(file),
        createPublicKey(readFileSync(pubPath)),
        Buffer.from(readFileSync(`${file}.sig`, 'utf8').trim(), 'base64'),
      );
    } catch {
      ok = false; // no .sig, or not base64
    }
    if (!ok) bad++;
    console.log(`${ok ? 'signature OK' : 'signature INVALID'}: ${file}`);
  }
  process.exit(bad ? 1 : 0);
} else {
  console.error('usage: sign-catalog.mjs keygen | sign [file] | verify [file]');
  process.exit(2);
}
