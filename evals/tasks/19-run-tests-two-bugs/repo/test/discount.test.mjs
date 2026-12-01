import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDiscount } from '../src/discount.mjs';

test('percent codes take a share of the price', () => {
  assert.equal(applyDiscount(200, 'PCT10'), 180);
  assert.equal(applyDiscount(80, 'PCT25'), 60);
});

test('fixed codes never go below zero', () => {
  assert.equal(applyDiscount(120, 'FIX50'), 70);
  assert.equal(applyDiscount(30, 'FIX50'), 0);
});

test('unknown codes do nothing', () => {
  assert.equal(applyDiscount(99, 'NOPE'), 99);
});
