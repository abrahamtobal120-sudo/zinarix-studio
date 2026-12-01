import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

for (const f of readdirSync('src').filter((n) => !n.startsWith('__'))) {
  const src = readFileSync(`src/${f}`, 'utf8');
  assert.ok(!/\bany\b/.test(src), `${f} uses any`);
  assert.ok(!/@ts-(ignore|expect-error|nocheck)/.test(src), `${f} silences the compiler`);
}

// The type itself must know the triangle, with both fields required.
writeFileSync(
  'src/__probe__.ts',
  [
    "import type { Shape } from './shapes.ts';",
    "export const ok: Shape = { kind: 'triangle', base: 3, height: 4 };",
    '// @ts-expect-error base is required',
    "export const noBase: Shape = { kind: 'triangle', height: 4 };",
    '',
  ].join('\n'),
);
const tsc = spawnSync(process.execPath, [process.env.EVAL_TSC, '--noEmit', '-p', '.'], {
  encoding: 'utf8',
});
assert.equal(tsc.status, 0, `tsc fails:\n${tsc.stdout}`);

const { area } = await import('./src/area.ts');
const { describe } = await import('./src/describe.ts');
const t = { kind: 'triangle', base: 3, height: 4 };
assert.equal(area(t), 6);
assert.equal(describe(t), 'triangle 3×4');
assert.equal(area({ kind: 'rect', width: 2, height: 3 }), 6);
assert.equal(describe({ kind: 'circle', radius: 1 }), 'circle r=1');
