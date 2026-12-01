import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  isPrivateIp,
  mask,
  parseLockfile,
  parsePorts,
  resolveScanTargets,
  scanCodeInText,
  scanSecretsInText,
} from '../src/main/security.js';

// Fake secrets are assembled at runtime so no real-looking token sits in the repo.
const fake = (...parts: string[]) => parts.join('');

describe('secret scanning', () => {
  it('finds common leaked credentials and masks them', () => {
    const text = [
      `const aws = "${fake('AKIA', 'ABCDEFGHIJKLMNOP')}";`,
      `token: ${fake('ghp_', 'a'.repeat(36))}`,
      `DATABASE_URL=${fake('postgres://admin:', 'sup3rs3cret', '@db.example.com/app')}`,
      `const password = "${fake('hunter2', 'hunter2')}";`,
      `const password = process.env.PASSWORD;`,
      fake('-----BEGIN ', 'OPENSSH PRIVATE KEY-----'),
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW',
    ].join('\n');
    const f = scanSecretsInText('src/config.ts', text);
    expect(f.map((x) => x.title)).toEqual([
      'Llave de AWS',
      'Token de GitHub',
      'Contraseña en una URL de conexión',
      'Contraseña o secreto escrito en el código',
      'Llave privada',
    ]);
    expect(f[0]!.where).toBe('src/config.ts:1');
    expect(f.every((x) => x.category === 'Secreto')).toBe(true);
    expect(JSON.stringify(f)).not.toContain('ABCDEFGHIJKLMNOP');
    expect(mask('abcdefghijkl')).toBe('abc… (12 caracteres)');
  });
});

describe('more secret detectors', () => {
  it('detects an Azure storage key and a service-account JSON', () => {
    const azure = fake(
      'DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=',
      'A'.repeat(64),
      '==',
    );
    // zinarix-ignore: fixture for the scanner itself
    const f = scanSecretsInText('a.txt', `${azure}\n{"type": "service_account"}`);
    expect(f.map((x) => x.title)).toContain('Llave de almacenamiento de Azure');
    expect(f.map((x) => x.title)).toContain('Credenciales de cuenta de servicio (Google Cloud)');
  });
});

describe('insecure code patterns', () => {
  it('flags injection, eval and disabled TLS but skips tests and comments', () => {
    const code = [
      'db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);',
      'const r = eval(input);',
      'https.request({ rejectUnauthorized: false });',
      '// eval(ok in comment)',
    ].join('\n');
    const titles = scanCodeInText('src/api.ts', code).map((f) => f.title);
    expect(titles).toContain('SQL armado con texto (posible inyección SQL)');
    expect(titles).toContain('eval / new Function');
    expect(titles).toContain('Verificación TLS desactivada');
    expect(scanCodeInText('src/api.ts', code).every((x) => x.category === 'Código inseguro')).toBe(
      true,
    );
    expect(titles).toHaveLength(3);
    expect(scanCodeInText('test/api.ts', code)).toEqual([]);
  });

  it('skips reviewed lines and common false positives', () => {
    const code = [
      "import { spawn } from 'node:child_process';",
      "await win.$$eval('.clip', (els) => els.length);",
      "const title = 'http:// no redirige a https://';",
      "const base = 'http://host:port/v1';",
      '// zinarix-ignore: required by the protocol',
      "createHash('sha1').update(x);",
      "createHash('md5').update(x); // nosec",
    ].join('\n');
    expect(scanCodeInText('src/a.ts', code)).toEqual([]);
    const bad = ['execSync(`git ${arg}`);', 'spawn(cmd, { shell: true });'].join('\n');
    expect(scanCodeInText('src/a.ts', bad)).toHaveLength(2);
    expect(scanCodeInText('a.py', 'x = "no os.system here"\nos.system(cmd)')).toHaveLength(1);
    expect(
      scanSecretsInText('a.ts', "const k = 'AKIA" + 'A'.repeat(16) + "'; // zinarix-ignore"),
    ).toEqual([]);
  });
});

describe('dependency lockfiles', () => {
  it('reads npm, pnpm, Python and Cargo lockfiles', () => {
    const npm = parseLockfile(
      'package-lock.json',
      JSON.stringify({
        packages: {
          '': { version: '1.0.0' },
          'node_modules/lodash': { version: '4.17.20' },
          'node_modules/a/node_modules/@scope/b': { version: '2.0.0' },
        },
      }),
    );
    expect(npm.map((d) => `${d.name}@${d.version}`)).toEqual(['lodash@4.17.20', '@scope/b@2.0.0']);
    const pnpm = parseLockfile(
      'pnpm-lock.yaml',
      "packages:\n\n  '@babel/core@7.24.0':\n    resolution: {}\n\n  zod@3.23.8:\n    resolution: {}\n",
    );
    expect(pnpm.map((d) => `${d.name}@${d.version}`)).toEqual(['@babel/core@7.24.0', 'zod@3.23.8']);
    expect(
      parseLockfile('requirements.txt', 'django==3.2.0\nrequests>=2\nflask[async]==2.0.1\n'),
    ).toEqual([
      { ecosystem: 'PyPI', name: 'django', version: '3.2.0', file: 'requirements.txt' },
      { ecosystem: 'PyPI', name: 'flask', version: '2.0.1', file: 'requirements.txt' },
    ]);
    expect(
      parseLockfile('Cargo.lock', '[[package]]\nname = "serde"\nversion = "1.0.100"\n').map(
        (d) => d.ecosystem,
      ),
    ).toEqual(['crates.io']);
  });
});

describe('port scan limits', () => {
  it('only allows the user own devices', async () => {
    expect(isPrivateIp('192.168.1.10')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('172.20.1.1')).toBe(true);
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false);
    await expect(resolveScanTargets('8.8.8.8')).rejects.toThrow(/tus equipos|autoriz/);
    await expect(resolveScanTargets('192.168.0.0/16')).rejects.toThrow(/\/24/);
    await expect(resolveScanTargets('203.0.113.0/24')).rejects.toThrow(/privada/);
    expect((await resolveScanTargets('192.168.1.0/24')).ips).toHaveLength(254);
    expect((await resolveScanTargets('localhost')).ips).toEqual([
      expect.stringMatching(/^(127\.0\.0\.1|::1)$/),
    ]);
    // Public target allowed only with explicit authorization.
    expect((await resolveScanTargets('8.8.8.8', { allowPublic: true })).public).toBe(true);
    expect(['4.17.9', '4.17.21', '4.17.16'].sort(compareVersions)).toEqual([
      '4.17.9',
      '4.17.16',
      '4.17.21',
    ]);
    expect(parsePorts('22,80-82')).toEqual([22, 80, 81, 82]);
    expect(parsePorts('1-65535')).toHaveLength(2048);
  });
});

describe('examples are not secrets', () => {
  it('skips placeholders in hints, docs and UI texts, and keeps real-looking values', () => {
    const text = [
      `throw new Error('URL de Redis no válida (redis://[usuario:contraseña@]host:puerto/db).');`,
      `description: 'mongodb://[user:password@]host:port/db',`,
      `placeholder: '${fake('-----BEGIN ', 'PRIVATE KEY-----')}…',`,
      `placeholder: '{"type":"service_account",…}',`,
      `password: 'Contraseña',`,
      `password: 'Password',`,
      `autoComplete: mode ? 'new-password' : 'current-password',`,
      fake('-----BEGIN ', 'RSA PRIVATE KEY-----'),
    ].join('\n');
    expect(scanSecretsInText('src/hints.ts', text)).toEqual([]);
    const real = [
      `DATABASE_URL=${fake('postgres://app:', 'S3cr3tPass', '@db.example.com/app')}`,
      `const password = "${fake('supersecret', 'value')}";`,
    ].join('\n');
    expect(scanSecretsInText('src/real.ts', real).map((f) => f.title)).toEqual([
      'Contraseña en una URL de conexión',
      'Contraseña o secreto escrito en el código',
    ]);
  });
});

describe('project scan scope', () => {
  it('says how much third-party code it left out, so two reports compare fairly', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { scanProject } = await import('../src/main/security.js');
    const root = mkdtempSync(join(tmpdir(), 'zs-sec-scope-'));
    const files = ['src/a.ts', 'vendor/lib/x.js', 'vendor/lib/y.js', 'third_party/z.c'];
    for (const f of files) {
      mkdirSync(join(root, f, '..'), { recursive: true });
      writeFileSync(join(root, f), 'export const a = 1;\n');
    }
    const ws = {
      root,
      listFiles: async () => files,
      resolve: (p: string) => join(root, p),
    } as unknown as Parameters<typeof scanProject>[0];
    const r = await scanProject(ws, ['secrets']);
    expect(r.notes).toContain('Archivos revisados: 1 (se respetan .gitignore y carpetas pesadas).');
    const note = r.notes.find((n) => n.startsWith('Código de terceros'));
    expect(note).toContain('3 archivos');
    expect(note).toContain('vendor/');
    expect(note).toContain('third_party/');
  });
});
