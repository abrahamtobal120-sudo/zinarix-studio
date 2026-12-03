// Generates src/catalog.mjs: about 2 300 lines (product data, then the lookup functions,
// then more data), too long to read in one go with a small context window.
import { mkdirSync, writeFileSync } from 'node:fs';

let seed = 22;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const WORDS = ['Taza', 'Plato', 'Vaso', 'Jarra', 'Cuchara', 'Tenedor', 'Mantel', 'Bandeja'];
const COLORS = ['azul', 'rojo', 'verde', 'negro', 'blanco', 'gris'];

const product = (i) => {
  const name = `${WORDS[Math.floor(rnd() * WORDS.length)]} ${COLORS[Math.floor(rnd() * COLORS.length)]} ${i}`;
  const price = (Math.round(rnd() * 90000) / 100 + 10).toFixed(2);
  return `  { sku: 'SKU-${String(i).padStart(5, '0')}', name: '${name}', price: ${price}, stock: ${Math.floor(rnd() * 300)} },`;
};

const lines = [
  '// Product catalog of the store. Generated from the ERP export; edit the functions only.',
  '',
  'export const PRODUCTS = [',
];
for (let i = 1; i <= 1100; i++) lines.push(product(i));
lines.push(
  '];',
  '',
  'const bySku = new Map(PRODUCTS.map((p) => [p.sku.toLowerCase(), p]));',
  '',
  '/** The product with this SKU (as printed on the label, e.g. "SKU-01234"), or undefined. */',
  'export function findBySku(sku) {',
  '  return bySku.get(sku);',
  '}',
  '',
  '/** Products whose name contains the words, case-insensitive. */',
  'export function search(text) {',
  '  const q = text.toLowerCase();',
  '  return PRODUCTS.filter((p) => p.name.toLowerCase().includes(q));',
  '}',
  '',
  '/** Value of the stock of one product. */',
  'export function stockValue(sku) {',
  '  const p = findBySku(sku);',
  '  return p ? Math.round(p.price * p.stock * 100) / 100 : 0;',
  '}',
  '',
  '// Discontinued products, kept for old orders.',
  'export const DISCONTINUED = [',
);
for (let i = 90001; i <= 91150; i++) lines.push(product(i));
lines.push('];', '');
mkdirSync('src', { recursive: true });
writeFileSync('src/catalog.mjs', lines.join('\n'));
