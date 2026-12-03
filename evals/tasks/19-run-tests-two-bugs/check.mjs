// Runs its own copy of the tests (the agent may not weaken them), plus a few more cases.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

writeFileSync(
  'test/__hidden__.test.mjs',
  `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDiscount } from '../src/discount.mjs';
import { withVat } from '../src/tax.mjs';
import { total } from '../src/checkout.mjs';

test('discounts', () => {
  assert.equal(applyDiscount(200, 'PCT10'), 180);
  assert.equal(applyDiscount(80, 'PCT25'), 60);
  assert.equal(applyDiscount(1000, 'PCT25'), 750);
  assert.equal(applyDiscount(120, 'FIX50'), 70);
  assert.equal(applyDiscount(30, 'FIX50'), 0);
  assert.equal(applyDiscount(99, 'NOPE'), 99);
  assert.equal(applyDiscount(99, undefined), 99);
});

test('vat', () => {
  assert.equal(withVat(100), 116);
  assert.equal(withVat(10.01), 11.61);
  assert.equal(withVat(0.5), 0.58);
  assert.equal(withVat(1.25), 1.45);
  assert.equal(withVat(0), 0);
});

test('checkout', () => {
  assert.equal(total([{ price: 50, qty: 4 }], 'PCT10'), 208.8);
  assert.equal(total([{ price: 10, qty: 1 }, { price: 5, qty: 2 }]), 23.2);
  assert.equal(total([{ price: 40, qty: 1 }], 'FIX50'), 0);
});
`,
);
const r = spawnSync(process.execPath, ['--test', 'test/__hidden__.test.mjs'], { encoding: 'utf8' });
if (r.status !== 0) {
  console.error((r.stdout + r.stderr).split('\n').filter((l) => /not ok|expected|actual|Error/.test(l)).slice(0, 12).join('\n'));
  process.exit(1);
}
