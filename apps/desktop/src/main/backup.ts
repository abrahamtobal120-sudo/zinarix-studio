import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * Settings → Respaldo: one file with everything the app keeps (chats, memories, usage and
 * history in omni.db; settings, accounts, MCP servers, phone and bots; API keys and tokens from
 * the system keychain and the files sealed with safeStorage), encrypted with a passphrase only
 * the user knows (scrypt + AES-256-GCM). Caches, logs, downloaded models and the code index are
 * left out: the app rebuilds them.
 *
 * Restoring cannot overwrite the open database, so the backup is unpacked into
 * `<home>/restore-pending` and applied by `applyPendingRestore` at the next start, before the
 * database opens. Keychain entries go back at once; sealed files are sealed again for this
 * computer while staging, so no secret sits on disk in plain text.
 */

const MAGIC = 'ZINARIX-BACKUP\n';
const SCRYPT = { N: 65536, r: 8, p: 1 };
const MAXMEM = 256 * 1024 * 1024;
export const PENDING_DIR = 'restore-pending';

/** Where a file of the backup lives: the data folder, the config folder or Electron's folder. */
export type BackupRoot = 'home' | 'config' | 'user';

export interface BackupRoots {
  home: string;
  /** Only when it is not the data folder (XDG on Linux). */
  config?: string;
  user: string;
}

export interface BackupFile {
  root: BackupRoot;
  /** Relative, with '/'. */
  path: string;
  data: Buffer;
  /** The plain secret of a safeStorage file: sealed again on restore. */
  sealed?: boolean;
}

export interface BackupSecret {
  service: string;
  account: string;
  value: string;
}

export interface BackupContents {
  createdAt: string;
  app: string;
  files: BackupFile[];
  secrets: BackupSecret[];
}

export interface BackupSummary {
  createdAt: string;
  app: string;
  files: number;
  secrets: number;
  bytes: number;
}

/** The OS keychain and safeStorage, injected (Electron is not there in the tests). */
export interface SecretAccess {
  list(service: string): { account: string; value: string }[];
  set(service: string, account: string, value: string): void;
  seal?: (plain: string) => Buffer;
  open?: (sealed: Buffer) => string;
}

/** The keychain services the app writes to: provider keys and the app's own tokens. */
export const KEYCHAIN_SERVICES = ['omnicode', 'zinarix-studio'] as const;

/** Electron's own folders and files: caches, sessions, machine-bound keys. Never copied. */
const USER_SKIP = new Set(
  [
    'bin',
    'blob_storage',
    'dictionaries',
    'network',
    'partitions',
    'session storage',
    'shared dictionary',
    'shared_proto_db',
    'videodecodestats',
    'whisper',
    'worktrees',
    'logs',
    'crashpad',
    'local state',
    'preferences',
    'lockfile',
    '.updaterid',
    'singletonlock',
    'singletoncookie',
    'singletonsocket',
    'knowledge/code',
    'restore-pending',
  ].map((s) => s.toLowerCase()),
);

/** Logs, the open database (copied apart) and the runs this computer was in the middle of. */
const HOME_SKIP = new Set([
  'logs',
  'omni.db',
  'omni.db-wal',
  'omni.db-shm',
  'runs-in-progress.json',
  PENDING_DIR,
]);

/** A cache folder, a Chromium database or a journal: rebuilt by the app. */
function skipUser(rel: string): boolean {
  const low = rel.toLowerCase();
  const top = low.split('/')[0]!;
  if (USER_SKIP.has(low) || USER_SKIP.has(top)) return true;
  if (/cache$/.test(top) || top.startsWith('dips') || top.startsWith('declarative_performance'))
    return true;
  return /-journal$/.test(low);
}

/** Files that hold a safeStorage secret (sealed for this computer only). */
export function isSealedFile(rel: string): boolean {
  return /\.bin$/i.test(rel) || /(^|\/)desktop-vault\.key$/i.test(rel);
}

/** Every file under `dir`, relative with '/', minus what `skip` leaves out. */
function walk(dir: string, skip: (rel: string) => boolean, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name);
    const rel = relative(base, abs).split(sep).join('/');
    if (skip(rel)) continue;
    if (e.isDirectory()) out.push(...walk(abs, skip, base));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** Biggest file copied (a stray video or model would make the backup unusable). */
const MAX_FILE = 512 * 1024 * 1024;

/**
 * Gathers the backup. `dbSnapshot` writes a consistent copy of the open database to the path
 * it is given (VACUUM INTO); without it the database is left out.
 */
export function collectBackup(
  roots: BackupRoots,
  secrets: SecretAccess,
  app: string,
  dbSnapshot?: (to: string) => void,
): BackupContents {
  const files: BackupFile[] = [];
  const add = (root: BackupRoot, dir: string, rel: string) => {
    const abs = join(dir, ...rel.split('/'));
    let size: number;
    try {
      size = statSync(abs).size;
    } catch {
      return;
    }
    if (size > MAX_FILE) return;
    let data: Buffer;
    try {
      data = readFileSync(abs);
    } catch {
      return; // locked or gone meanwhile
    }
    if (isSealedFile(rel) && secrets.open) {
      try {
        files.push({
          root,
          path: rel,
          data: Buffer.from(secrets.open(data), 'utf8'),
          sealed: true,
        });
        return;
      } catch {
        // Not a safeStorage blob: copied as it is.
      }
    }
    files.push({ root, path: rel, data });
  };

  for (const rel of walk(roots.home, (r) => HOME_SKIP.has(r.toLowerCase().split('/')[0]!)))
    add('home', roots.home, rel);
  if (dbSnapshot) {
    const tmp = join(roots.home, `.backup-${process.pid}-${Date.now()}.db`);
    try {
      dbSnapshot(tmp);
      files.push({ root: 'home', path: 'omni.db', data: readFileSync(tmp) });
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  if (roots.config && roots.config !== roots.home)
    for (const rel of walk(roots.config, () => false)) add('config', roots.config, rel);
  for (const rel of walk(roots.user, skipUser)) add('user', roots.user, rel);

  const keys: BackupSecret[] = [];
  for (const service of KEYCHAIN_SERVICES)
    for (const c of secrets.list(service))
      if (c.account !== '__omni_probe__') keys.push({ service, ...c });

  return { createdAt: new Date().toISOString(), app, files, secrets: keys };
}

interface Header {
  v: 1;
  createdAt: string;
  app: string;
  files: { root: BackupRoot; path: string; size: number; sealed?: boolean }[];
  secrets: BackupSecret[];
}

/** The encrypted file: MAGIC, one JSON line with the KDF and nonce, then the ciphertext. */
export function sealBackup(contents: BackupContents, passphrase: string): Buffer {
  const header: Header = {
    v: 1,
    createdAt: contents.createdAt,
    app: contents.app,
    files: contents.files.map((f) => ({
      root: f.root,
      path: f.path,
      size: f.data.length,
      ...(f.sealed ? { sealed: true } : {}),
    })),
    secrets: contents.secrets,
  };
  const head = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length);
  const plain = gzipSync(Buffer.concat([len, head, ...contents.files.map((f) => f.data)]));

  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, { ...SCRYPT, maxmem: MAXMEM });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const meta = {
    v: 1,
    kdf: { alg: 'scrypt', ...SCRYPT, salt: salt.toString('base64') },
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
  return Buffer.concat([Buffer.from(MAGIC + JSON.stringify(meta) + '\n', 'utf8'), body]);
}

export class BackupError extends Error {
  constructor(
    readonly code: 'format' | 'password',
    message: string,
  ) {
    super(message);
  }
}

const safeRel = (p: string) =>
  typeof p === 'string' &&
  p.length > 0 &&
  !p.startsWith('/') &&
  !/^[a-z]:/i.test(p) &&
  !p.split(/[\\/]/).some((s) => s === '..' || s === '');

/** Opens a backup file. Throws BackupError 'password' when the passphrase is wrong. */
export function openBackup(file: Buffer, passphrase: string): BackupContents {
  if (file.subarray(0, MAGIC.length).toString('utf8') !== MAGIC)
    throw new BackupError('format', 'not a Zinarix backup');
  const nl = file.indexOf(0x0a, MAGIC.length);
  if (nl < 0) throw new BackupError('format', 'damaged backup');
  let meta: {
    v: number;
    kdf: { N: number; r: number; p: number; salt: string };
    iv: string;
    tag: string;
  };
  try {
    meta = JSON.parse(file.subarray(MAGIC.length, nl).toString('utf8'));
  } catch {
    throw new BackupError('format', 'damaged backup');
  }
  const { N, r, p } = meta.kdf ?? ({} as never);
  // Bounded: the header is read before anything is authenticated.
  if (
    meta.v !== 1 ||
    ![N, r, p].every(Number.isInteger) ||
    N < 16384 ||
    N > 1048576 ||
    (N & (N - 1)) !== 0 ||
    r < 1 ||
    r > 8 ||
    p < 1 ||
    p > 4
  )
    throw new BackupError('format', 'unsupported backup');
  const key = scryptSync(passphrase, Buffer.from(meta.kdf.salt, 'base64'), 32, {
    N,
    r,
    p,
    maxmem: MAXMEM * 4,
  });
  let plain: Buffer;
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(meta.iv, 'base64'));
    d.setAuthTag(Buffer.from(meta.tag, 'base64'));
    plain = Buffer.concat([d.update(file.subarray(nl + 1)), d.final()]);
  } catch {
    throw new BackupError('password', 'wrong passphrase');
  }
  const raw = gunzipSync(plain);
  const headLen = raw.readUInt32BE(0);
  const header = JSON.parse(raw.subarray(4, 4 + headLen).toString('utf8')) as Header;
  let at = 4 + headLen;
  const files: BackupFile[] = [];
  for (const f of header.files) {
    if (!['home', 'config', 'user'].includes(f.root) || !safeRel(f.path))
      throw new BackupError('format', `bad path in backup: ${f.path}`);
    files.push({
      root: f.root,
      path: f.path,
      data: raw.subarray(at, at + f.size),
      sealed: f.sealed,
    });
    at += f.size;
  }
  return { createdAt: header.createdAt, app: header.app, files, secrets: header.secrets ?? [] };
}

export function summarize(c: BackupContents): BackupSummary {
  return {
    createdAt: c.createdAt,
    app: c.app,
    files: c.files.length,
    secrets: c.secrets.length + c.files.filter((f) => f.sealed).length,
    bytes: c.files.reduce((n, f) => n + f.data.length, 0),
  };
}

/**
 * Puts the keychain entries back now and unpacks the files into `<home>/restore-pending`,
 * applied at the next start. Sealed files are sealed again for this computer.
 */
export function stageRestore(c: BackupContents, roots: BackupRoots, secrets: SecretAccess): void {
  const pending = join(roots.home, PENDING_DIR);
  rmSync(pending, { recursive: true, force: true });
  for (const f of c.files) {
    const root = f.root === 'config' && !roots.config ? 'home' : f.root;
    const to = join(pending, root, ...f.path.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    let data = f.data;
    if (f.sealed) {
      if (!secrets.seal) continue; // no safeStorage: the keychain copy is what is used
      data = secrets.seal(f.data.toString('utf8'));
    }
    writeFileSync(to, data, { mode: 0o600 });
  }
  for (const s of c.secrets) {
    try {
      secrets.set(s.service, s.account, s.value);
    } catch {
      // A keychain that refuses one entry does not stop the rest.
    }
  }
  writeFileSync(join(pending, 'ready'), c.createdAt);
}

/**
 * At start, before the database opens: moves a staged restore into place. The database's
 * write-ahead log goes too (it belongs to the old database and would corrupt the new one).
 * Returns whether a restore was applied.
 */
export function applyPendingRestore(roots: BackupRoots): boolean {
  const pending = join(roots.home, PENDING_DIR);
  if (!existsSync(join(pending, 'ready'))) {
    if (existsSync(pending)) rmSync(pending, { recursive: true, force: true });
    return false;
  }
  const targets: Record<BackupRoot, string> = {
    home: roots.home,
    config: roots.config ?? roots.home,
    user: roots.user,
  };
  for (const root of ['home', 'config', 'user'] as const) {
    const from = join(pending, root);
    for (const rel of walk(from, () => false)) {
      const to = join(targets[root], ...rel.split('/'));
      mkdirSync(dirname(to), { recursive: true });
      if (root === 'home' && rel === 'omni.db') {
        rmSync(`${to}-wal`, { force: true });
        rmSync(`${to}-shm`, { force: true });
      }
      try {
        renameSync(join(from, ...rel.split('/')), to);
      } catch {
        copyFileSync(join(from, ...rel.split('/')), to);
      }
    }
  }
  rmSync(pending, { recursive: true, force: true });
  return true;
}
