import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPendingRestore,
  BackupError,
  collectBackup,
  openBackup,
  sealBackup,
  stageRestore,
  summarize,
  type SecretAccess,
} from '../src/main/backup';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'zs-backup-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const put = (file: string, text: string | Buffer) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
};

/** A fake keychain plus a reversible "safeStorage". */
function fakeSecrets(store: Record<string, string> = {}): SecretAccess & {
  store: Record<string, string>;
} {
  return {
    store,
    list: (service) =>
      Object.entries(store)
        .filter(([k]) => k.startsWith(`${service}|`))
        .map(([k, value]) => ({ account: k.split('|')[1]!, value })),
    set: (service, account, value) => {
      store[`${service}|${account}`] = value;
    },
    seal: (plain) => Buffer.from(`SEALED:${plain}`),
    open: (sealed) => {
      const s = sealed.toString('utf8');
      if (!s.startsWith('SEALED:')) throw new Error('not sealed');
      return s.slice(7);
    },
  };
}

describe('backup', () => {
  it('round-trips data, keys and sealed files; skips caches; applies at start', () => {
    const home = tmp();
    const user = tmp();
    put(join(home, 'config.json'), '{"a":1}');
    put(join(home, 'logs', 'omni.log'), 'log');
    put(join(home, 'omni.db-wal'), 'old wal');
    put(join(user, 'mcp.json'), '{"servers":[]}');
    put(join(user, 'knowledge', 'memories.json'), '[]');
    put(join(user, 'knowledge', 'code', 'big.json'), 'index');
    put(join(user, 'Code Cache', 'x'), 'cache');
    put(join(user, 'Partitions', 'p', 'Cookies'), 'cookie');
    put(join(user, 'mail-password.bin'), 'SEALED:hunter22');
    const secrets = fakeSecrets({
      'omnicode|openai': 'sk-test',
      'zinarix-studio|vercel:1': 'tok',
      'omnicode|__omni_probe__': 'x',
    });

    const c = collectBackup({ home, user }, secrets, 'Zinarix 1.0', (to) =>
      writeFileSync(to, 'DB'),
    );
    const paths = c.files.map((f) => `${f.root}:${f.path}`).sort();
    expect(paths).toEqual([
      'home:config.json',
      'home:omni.db',
      'user:knowledge/memories.json',
      'user:mail-password.bin',
      'user:mcp.json',
    ]);
    expect(c.secrets).toHaveLength(2);

    const file = sealBackup(c, 'correct horse');
    expect(file.includes(Buffer.from('sk-test'))).toBe(false);
    expect(() => openBackup(file, 'wrong pass')).toThrow(BackupError);
    const back = openBackup(file, 'correct horse');
    expect(summarize(back)).toMatchObject({ files: 5, secrets: 3 });

    // Restore on "another computer".
    const home2 = tmp();
    const user2 = tmp();
    put(join(home2, 'omni.db'), 'OLD');
    put(join(home2, 'omni.db-wal'), 'old wal');
    put(join(home2, 'keep.json'), 'kept');
    const secrets2 = fakeSecrets();
    stageRestore(back, { home: home2, user: user2 }, secrets2);
    expect(secrets2.store['omnicode|openai']).toBe('sk-test');
    // Nothing moves until the next start.
    expect(readFileSync(join(home2, 'omni.db'), 'utf8')).toBe('OLD');

    expect(applyPendingRestore({ home: home2, user: user2 })).toBe(true);
    expect(readFileSync(join(home2, 'omni.db'), 'utf8')).toBe('DB');
    expect(existsSync(join(home2, 'omni.db-wal'))).toBe(false);
    expect(readFileSync(join(home2, 'keep.json'), 'utf8')).toBe('kept');
    expect(readFileSync(join(user2, 'mcp.json'), 'utf8')).toBe('{"servers":[]}');
    expect(readFileSync(join(user2, 'mail-password.bin'), 'utf8')).toBe('SEALED:hunter22');
    expect(existsSync(join(home2, 'restore-pending'))).toBe(false);
    expect(applyPendingRestore({ home: home2, user: user2 })).toBe(false);
  });

  it('refuses files that are not backups and paths that escape', () => {
    expect(() => openBackup(Buffer.from('hello'), 'whatever1')).toThrow(/not a Zinarix backup/);
    const evil = sealBackup(
      {
        createdAt: '',
        app: '',
        files: [{ root: 'home', path: '../evil.txt', data: Buffer.from('x') }],
        secrets: [],
      },
      'password1',
    );
    expect(() => openBackup(evil, 'password1')).toThrow(/bad path/);
  });
});
