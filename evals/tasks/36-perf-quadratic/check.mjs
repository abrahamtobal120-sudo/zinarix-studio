// Correctness first, then speed: the big case runs in a child process with a time limit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

if (process.env.CHECK_BIG) {
  const { findDuplicates } = await import('./src/dupes.mjs');
  const n = 200_000;
  const ids = Array.from({ length: n }, (_, i) => `ORD-${(i * 7919) % (n - 5000)}`);
  const t0 = performance.now();
  const d = findDuplicates(ids);
  const ms = performance.now() - t0;
  assert.equal(d.length, 5000);
  assert.equal(d[0], ids[n - 5000]);
  console.log(Math.round(ms));
  process.exit(0);
}

const { findDuplicates } = await import('./src/dupes.mjs');
assert.deepEqual(findDuplicates([]), []);
assert.deepEqual(findDuplicates([1, 2, 3]), []);
assert.deepEqual(findDuplicates(['b', 'a', 'a', 'b', 'b', 'c', 'c']), ['a', 'b', 'c']);
assert.deepEqual(findDuplicates([3, 1, 2, 1, 3, 2, 2]), [1, 3, 2]);
assert.deepEqual(findDuplicates([1, '1', 1]), [1], 'values are compared like ===');

const r = spawnSync(process.execPath, [process.argv[1]], {
  encoding: 'utf8',
  env: { ...process.env, CHECK_BIG: '1' },
  timeout: 8_000,
});
assert.ok(!r.error, 'still too slow: 200 000 items took more than 8 s');
assert.equal(r.status, 0, r.stderr);
const ms = Number(r.stdout.trim());
assert.ok(ms < 1500, `200 000 items took ${ms} ms`);
