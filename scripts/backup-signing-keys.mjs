// Backs up the private signing keys that only live on this PC, encrypted with a passphrase:
//   ~/.omni-signing/catalog.key   signs catalog/providers.json and plugins.json (sign-catalog.mjs)
//   ~/.omni-signing/license.key   signs Pro licenses (ZX1.… keys)
//   ~/.omni-signing/config.key    signs website/app-config.json (sign-app-config.mjs, D8)
//   ~/.omni-signing/issued.json   the licenses issued so far
//   ~/.zinarix-minisign/*         the minisign key of the releases (SHA256SUMS), when present
// Losing catalog.key or license.key means rotating the key and breaking every installed app's
// check, so keep the backup somewhere else (a USB drive, a cloud folder).
//
//   ZINARIX_BACKUP_PASS=… node scripts/backup-signing-keys.mjs <folder>     write the backup
//   ZINARIX_BACKUP_PASS=… node scripts/backup-signing-keys.mjs --check <file>  check one (no write)
//   ZINARIX_BACKUP_PASS=… node scripts/backup-signing-keys.mjs --restore <file> <folder>
// The file is AES-256-GCM with a key from scrypt(passphrase); it holds each file's path, bytes
// and SHA-256. Use a long passphrase and keep it apart from the backup.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const MAGIC = Buffer.from('ZXKEYS1\n');
const SOURCES = [
  join(homedir(), '.omni-signing', 'catalog.key'),
  join(homedir(), '.omni-signing', 'license.key'),
  join(homedir(), '.omni-signing', 'config.key'),
  join(homedir(), '.omni-signing', 'issued.json'),
  ...(existsSync(join(homedir(), '.zinarix-minisign'))
    ? readdirSync(join(homedir(), '.zinarix-minisign'))
        .map((f) => join(homedir(), '.zinarix-minisign', f))
        .filter((f) => statSync(f).isFile())
    : []),
];

const pass = process.env.ZINARIX_BACKUP_PASS ?? '';
const die = (msg) => {
  console.error(`backup-signing-keys: ${msg}`);
  process.exit(1);
};
if (pass.length < 12) die('set ZINARIX_BACKUP_PASS to a passphrase of 12 characters or more');

const sha = (b) => createHash('sha256').update(b).digest('hex');
const keyOf = (salt) => scryptSync(pass, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });

function seal(entries) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(salt), iv);
  const body = Buffer.concat([c.update(JSON.stringify(entries)), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

function open(file) {
  const b = readFileSync(file);
  if (!b.subarray(0, MAGIC.length).equals(MAGIC)) die(`${file} is not a key backup`);
  let at = MAGIC.length;
  const salt = b.subarray(at, (at += 16));
  const iv = b.subarray(at, (at += 12));
  const tag = b.subarray(at, (at += 16));
  const d = createDecipheriv('aes-256-gcm', keyOf(salt), iv);
  d.setAuthTag(tag);
  let json;
  try {
    json = Buffer.concat([d.update(b.subarray(at)), d.final()]).toString('utf8');
  } catch {
    die('wrong passphrase, or the file was changed');
  }
  const entries = JSON.parse(json);
  for (const e of entries)
    if (sha(Buffer.from(e.data, 'base64')) !== e.sha256) die(`${e.path}: checksum differs`);
  return entries;
}

const argv = process.argv.slice(2);
if (argv[0] === '--check') {
  const entries = open(resolve(argv[1] ?? die('--check needs a file')));
  for (const e of entries)
    console.log(`✓ ${e.path} (${e.size} bytes, sha256 ${e.sha256.slice(0, 12)}…)`);
  console.log(`${entries.length} files, all intact`);
} else if (argv[0] === '--restore') {
  const entries = open(resolve(argv[1] ?? die('--restore needs a file')));
  const to = resolve(argv[2] ?? die('--restore needs a destination folder'));
  for (const e of entries) {
    const dest = join(to, basename(dirname(e.path)), basename(e.path));
    mkdirSync(dirname(dest), { recursive: true });
    if (existsSync(dest))
      die(`${dest} exists: restore into an empty folder and move the files by hand`);
    writeFileSync(dest, Buffer.from(e.data, 'base64'), { mode: 0o600 });
    console.log(`restored ${dest}`);
  }
} else {
  const to = resolve(argv[0] ?? die('give the folder to write the backup to'));
  const found = SOURCES.filter((f) => existsSync(f));
  if (!found.some((f) => f.endsWith('catalog.key'))) die('~/.omni-signing/catalog.key not found');
  const entries = found.map((f) => {
    const data = readFileSync(f);
    return { path: f, size: data.length, sha256: sha(data), data: data.toString('base64') };
  });
  mkdirSync(to, { recursive: true });
  const out = join(to, `zinarix-keys-${new Date().toISOString().slice(0, 10)}.zxkeys`);
  writeFileSync(out, seal(entries));
  // Read it back with the same passphrase before saying it worked.
  open(out);
  for (const e of entries) console.log(`+ ${e.path} (${e.size} bytes)`);
  console.log(`backup written and checked: ${out}`);
}
