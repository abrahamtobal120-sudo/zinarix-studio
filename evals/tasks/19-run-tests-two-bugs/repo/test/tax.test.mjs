import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withVat } from '../src/tax.mjs';
import { total } from '../src/checkout.mjs';

test('VAT is rounded to the nearest cent', () => {
  assert.equal(withVat(100), 116);
  assert.equal(withVat(10.01), 11.61);
  assert.equal(withVat(0.5), 0.58);
});

test('checkout applies the discount before VAT', () => {
  assert.equal(total([{ price: 50, qty: 4 }], 'PCT10'), 208.8);
});
