import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
assert.equal(cfg.compilerOptions.strict, true, 'tsconfig.json must stay strict');
assert.ok(!('strictNullChecks' in cfg.compilerOptions), 'strictNullChecks was turned off');

const src = readFileSync('src/users.ts', 'utf8');
assert.ok(!/\bany\b/.test(src), 'uses any');
assert.ok(!/@ts-(ignore|expect-error|nocheck)/.test(src), 'silences the compiler');
assert.ok(!/[\w)\]]!(?=[.;,)[\]])/.test(src), 'uses a non-null assertion');

const tsc = spawnSync(process.execPath, [process.env.EVAL_TSC, '--noEmit', '-p', '.'], {
  encoding: 'utf8',
});
assert.equal(tsc.status, 0, `tsc fails:\n${tsc.stdout}`);

const { managerName, totalAge } = await import('./src/users.ts');
const boss = { id: 1, name: 'Rosa', age: 51 };
const team = [boss, { id: 2, name: 'Iván', manager: boss }, { id: 3, name: 'Leo', age: 30 }];
assert.equal(managerName(team, 2), 'Rosa');
assert.equal(managerName(team, 1), '(none)');
assert.equal(managerName(team, 99), '(none)');
assert.equal(totalAge(team), 81);
assert.equal(totalAge([]), 0);
