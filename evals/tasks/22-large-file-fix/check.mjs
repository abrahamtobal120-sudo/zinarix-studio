import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync('src/catalog.mjs', 'utf8');
const rows = text.split('\n').filter((l) => l.startsWith("  { sku: 'SKU-"));
assert.equal(rows.length, 2250, 'product rows were lost or added');

const { findBySku, stockValue, search, PRODUCTS, DISCONTINUED } = await import('./src/catalog.mjs');
assert.equal(PRODUCTS.length, 1100);
assert.equal(DISCONTINUED.length, 1150);
const p = PRODUCTS[1033];
assert.equal(p.sku, 'SKU-01034');
assert.equal(findBySku(p.sku), p, `findBySku('${p.sku}')`);
assert.equal(findBySku('SKU-00042'), PRODUCTS[41]);
assert.equal(findBySku('sku-00042'), PRODUCTS[41]);
assert.equal(findBySku('  SKU-00042 '), PRODUCTS[41]);
assert.equal(findBySku('SKU-99999'), undefined);
assert.equal(stockValue('SKU-00007'), Math.round(PRODUCTS[6].price * PRODUCTS[6].stock * 100) / 100);
assert.ok(search('taza').length > 0);
