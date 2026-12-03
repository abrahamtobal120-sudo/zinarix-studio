import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidPostcode, normalizePhone } from '../src/validate.mjs';

test('postcodes', () => {
  assert.equal(isValidPostcode('06600'), true);
  assert.equal(isValidPostcode(' 44100 '), true);
  assert.equal(isValidPostcode('00000'), false);
  assert.equal(isValidPostcode('0660'), false);
  assert.equal(isValidPostcode('066001'), false);
  assert.equal(isValidPostcode('06a00'), false);
  assert.equal(isValidPostcode(6600), false);
});

test('phones', () => {
  assert.equal(normalizePhone('5512345678'), '55 1234 5678');
  assert.equal(normalizePhone('(55) 1234-5678'), '55 1234 5678');
  assert.equal(normalizePhone('55.1234.5678'), '55 1234 5678');
  assert.equal(normalizePhone('+52 55 1234 5678'), '55 1234 5678');
  assert.equal(normalizePhone('525512345678'), '55 1234 5678');
  assert.equal(normalizePhone('551234567'), null);
  assert.equal(normalizePhone('55123456789'), null);
  assert.equal(normalizePhone('55-1234-567a'), null);
  assert.equal(normalizePhone(null), null);
});
