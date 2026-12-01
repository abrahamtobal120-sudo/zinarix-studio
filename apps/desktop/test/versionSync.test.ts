import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

interface SyncVersion {
  versionedPackages: (root?: string) => string[];
  readVersion: (file: string) => string | undefined;
  syncVersion: (options?: { root?: string; version?: string; check?: boolean }) => {
    version: string;
    different: { file: string; version: string | undefined }[];
  };
}

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const script = pathToFileURL(join(repo, 'scripts/sync-version.mjs'));
const { versionedPackages, readVersion, syncVersion } = (await import(script.href)) as SyncVersion;

describe('one version in the whole repository', () => {
  it('every package.json has the version of the root one', () => {
    const root = readVersion(join(repo, 'package.json'));
    expect(root).toMatch(/^\d+\.\d+\.\d+/);
    const files = versionedPackages(repo);
    const names = files.map((f) => relative(repo, f).replace(/\\/g, '/'));
    // The app, the CLI and the internal packages are all there.
    expect(names).toEqual(
      expect.arrayContaining([
        'apps/desktop/package.json',
        'apps/cli/package.json',
        'packages/core/package.json',
        'packages/providers/package.json',
        'packages/security/package.json',
        'packages/shared/package.json',
      ]),
    );
    expect(Object.fromEntries(names.map((n, i) => [n, readVersion(files[i]!)]))).toEqual(
      Object.fromEntries(names.map((n) => [n, root])),
    );
    expect(syncVersion({ root: repo, check: true }).different).toEqual([]);
  });
});

describe('scripts/sync-version.mjs', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  /** A small repository: root at 1.2.3, the app in step, the CLI and a package behind. */
  function fixture(): string {
    dir = mkdtempSync(join(tmpdir(), 'zs-version-'));
    const put = (path: string, text: string) => {
      mkdirSync(join(dir, path), { recursive: true });
      writeFileSync(join(dir, path, 'package.json'), text);
    };
    put('.', '{\n  "name": "root",\n  "version": "1.2.3"\n}\n');
    put('apps/desktop', '{\n  "name": "app",\n  "version": "1.2.3"\n}\n');
    put('apps/cli', '{\n  "name": "cli",\n  "version": "1.0.0",\n  "bin": { "x": "x.js" }\n}\n');
    // The first "version" of this file is not the package's own.
    put('packages/core', '{\n  "config": { "version": "9" },\n  "version": "1.0.0"\n}\n');
    mkdirSync(join(dir, 'packages/empty'), { recursive: true });
    return dir;
  }
  const version = (path: string) => readVersion(join(dir, path, 'package.json'));

  it('--check reports what differs and writes nothing', () => {
    fixture();
    const before = readFileSync(join(dir, 'apps/cli/package.json'), 'utf8');
    const { different } = syncVersion({ root: dir, check: true });
    expect(different.map((d) => d.version)).toEqual(['1.0.0', '1.0.0']);
    expect(readFileSync(join(dir, 'apps/cli/package.json'), 'utf8')).toBe(before);
  });

  it('copies the version of the root, touching nothing else of each file', () => {
    fixture();
    expect(syncVersion({ root: dir }).different).toHaveLength(2);
    expect(readFileSync(join(dir, 'apps/cli/package.json'), 'utf8')).toBe(
      '{\n  "name": "cli",\n  "version": "1.2.3",\n  "bin": { "x": "x.js" }\n}\n',
    );
    expect(version('packages/core')).toBe('1.2.3');
    expect(
      (
        JSON.parse(readFileSync(join(dir, 'packages/core/package.json'), 'utf8')) as {
          config: { version: string };
        }
      ).config.version,
    ).toBe('9');
    expect(syncVersion({ root: dir, check: true }).different).toEqual([]);
  });

  it('with a version, sets it in the root first', () => {
    fixture();
    expect(syncVersion({ root: dir, version: '2.0.0-beta.1' }).version).toBe('2.0.0-beta.1');
    for (const path of ['.', 'apps/desktop', 'apps/cli', 'packages/core'])
      expect(version(path)).toBe('2.0.0-beta.1');
  });

  it('refuses something that is not a version', () => {
    fixture();
    expect(() => syncVersion({ root: dir, version: 'latest' })).toThrow(/not a version/);
    expect(version('.')).toBe('1.2.3');
  });
});
