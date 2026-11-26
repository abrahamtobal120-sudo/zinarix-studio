import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import type { AboutText, BuildInfo } from '../src/shared/buildInfo';
import { UNKNOWN_BUILD, buildInfo, channelOf, formatAbout, osLabel } from '../src/shared/buildInfo';

type ReadBuildInfo = (options?: {
  cwd?: string;
  env?: Record<string, string | undefined>;
  now?: Date;
}) => BuildInfo;

const script = pathToFileURL(fileURLToPath(new URL('../scripts/build-info.mjs', import.meta.url)));
const { readBuildInfo } = (await import(script.href)) as { readBuildInfo: ReadBuildInfo };
const repo = fileURLToPath(new URL('..', import.meta.url));

describe('channelOf', () => {
  it('is "dev" when the app runs from the sources, whatever the version', () => {
    expect(channelOf('0.6.6', false)).toBe('dev');
    expect(channelOf('0.7.0-beta.1', false)).toBe('dev');
  });

  it('is "beta" for a packaged pre-release', () => {
    expect(channelOf('0.7.0-beta.1', true)).toBe('beta');
    expect(channelOf('0.7.0-rc.1', true)).toBe('beta');
    expect(channelOf('1.0.0-alpha', true)).toBe('beta');
  });

  it('is "stable" for a packaged release', () => {
    expect(channelOf('0.6.6', true)).toBe('stable');
    expect(channelOf('1.0.0', true)).toBe('stable');
    // Build metadata is not a pre-release, even with a hyphen in it.
    expect(channelOf('1.0.0+build-7', true)).toBe('stable');
  });
});

describe('formatAbout', () => {
  const info: AboutText = {
    name: 'Zinarix Studio',
    version: '0.7.0',
    channel: 'stable',
    edition: 'latest',
    commitShort: 'c63f004',
    dirty: false,
    builtAt: '2026-11-25T18:04:11Z',
    electron: '44.11.3',
    chromium: '140.0.0.0',
    node: '24.7.0',
    v8: '14.0.0',
    os: 'Windows 11 Pro 10.0.26300',
    arch: 'x64',
  };

  it('writes the four lines of the agreed format', () => {
    expect(formatAbout(info)).toBe(
      [
        'Zinarix Studio 0.7.0 (stable, latest)',
        'Commit: c63f004 · Build: 2026-11-25T18:04:11Z',
        'Electron 44.11.3 · Chromium 140.0.0.0 · Node 24.7.0 · V8 14.0.0',
        'Windows 11 Pro 10.0.26300 · x64',
      ].join('\n'),
    );
  });

  it('says so when the build had local changes', () => {
    expect(formatAbout({ ...info, dirty: true }).split('\n')[1]).toBe(
      'Commit: c63f004 (dirty) · Build: 2026-11-25T18:04:11Z',
    );
  });

  it('never leaves a hole where the build data is missing', () => {
    const text = formatAbout({ ...info, ...UNKNOWN_BUILD, channel: 'dev' });
    expect(text.split('\n')[0]).toBe('Zinarix Studio 0.7.0 (dev, latest)');
    expect(text.split('\n')[1]).toBe('Commit: unknown · Build: unknown');
  });
});

describe('buildInfo', () => {
  it('is the unknown build where nothing was baked in (tests, sources)', () => {
    expect(buildInfo()).toEqual(UNKNOWN_BUILD);
  });

  it('is what build.mjs defines, once esbuild has bundled it', async () => {
    const baked = readBuildInfo({ cwd: repo });
    const out = await build({
      stdin: {
        contents: "import { buildInfo } from './buildInfo'; export const info = buildInfo();",
        resolveDir: join(repo, 'src/shared'),
        loader: 'ts',
      },
      bundle: true,
      write: false,
      format: 'esm',
      // The same shape as build.mjs: the JSON text as a string literal.
      define: { __BUILD_INFO__: JSON.stringify(JSON.stringify(baked)) },
      logLevel: 'silent',
    });
    const code = out.outputFiles[0]!.text;
    expect(code).toContain(baked.commit);
    // An object define would become a shared module with an init call in every file.
    expect(code).not.toContain('define_BUILD_INFO');
    const mod = (await import(
      `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
    )) as { info: BuildInfo };
    expect(mod.info).toEqual(baked);
  });
});

describe('osLabel', () => {
  it('names the system the way people know it', () => {
    expect(osLabel('win32', 'Windows 11 Pro', '10.0.26300')).toBe('Windows 11 Pro 10.0.26300');
    expect(osLabel('win32', '', '10.0.26300')).toBe('Windows 10.0.26300');
    expect(osLabel('darwin', 'Darwin Kernel Version 24.1.0: …', '15.1')).toBe('macOS 15.1');
    expect(osLabel('linux', '#49-Ubuntu SMP', '6.8.0-49-generic')).toBe('Linux 6.8.0-49-generic');
    expect(osLabel('freebsd', '', '14.1')).toBe('freebsd 14.1');
  });
});

describe('readBuildInfo (scripts/build-info.mjs)', () => {
  const now = new Date('2026-11-25T18:04:11.532Z');

  it('reads the commit and the branch of the repository', () => {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const info = readBuildInfo({ cwd: repo, env: {}, now });
    expect(info.commit).toBe(head);
    expect(info.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(info.commitShort).toBe(head.slice(0, 7));
    expect(typeof info.dirty).toBe('boolean');
    expect(info.ref).not.toBe('');
    expect(info.builtAt).toBe('2026-11-25T18:04:11Z');
  });

  it('trusts CI for the commit and the ref, and a CI build is never dirty', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(
      readBuildInfo({ cwd: repo, env: { GITHUB_SHA: sha, GITHUB_REF_NAME: 'v0.7.0' }, now }),
    ).toEqual({
      commit: sha,
      commitShort: '0123456',
      dirty: false,
      builtAt: '2026-11-25T18:04:11Z',
      ref: 'v0.7.0',
    });
    expect(readBuildInfo({ cwd: repo, env: { CI: 'true' }, now }).dirty).toBe(false);
  });

  it('does not fail outside a git repository', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zs-buildinfo-'));
    try {
      // Whatever is above the temp folder, git must not look there.
      const env = { GIT_CEILING_DIRECTORIES: tmpdir() };
      expect(readBuildInfo({ cwd: dir, env, now })).toEqual({
        commit: 'unknown',
        commitShort: 'unknown',
        dirty: false,
        builtAt: '2026-11-25T18:04:11Z',
        ref: 'unknown',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
