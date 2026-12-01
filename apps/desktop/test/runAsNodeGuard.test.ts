// D3 / Fase 3.3: the RunAsNode fuse is off in the installers, so the app's own binary can no
// longer run as Node. A helper process must be a utilityProcess (src/main/worker/run.ts), never
// spawn(process.execPath, …, { env: { ELECTRON_RUN_AS_NODE: '1' } }): that works in `electron .`
// and fails only in the installed app.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const MAIN = join(__dirname, '../src/main');
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|mts)$/.test(n) ? [p] : [];
  });

describe('RunAsNode stays off', () => {
  it('the fuse is off in the electron-builder config', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'));
    expect(pkg.build.electronFuses.runAsNode).toBe(false);
  });

  it('no helper process asks for ELECTRON_RUN_AS_NODE', () => {
    const bad = files(MAIN)
      .filter((f) => /ELECTRON_RUN_AS_NODE\s*:\s*['"]1['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(MAIN, f).split('\\').join('/'));
    expect(bad).toEqual([]);
  });
});
