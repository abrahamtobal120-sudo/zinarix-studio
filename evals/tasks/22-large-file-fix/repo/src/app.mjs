import { findBySku, stockValue } from './catalog.mjs';

const sku = process.argv[2] ?? 'SKU-01034';
const product = findBySku(sku);
console.log(product ? `${product.name}: ${product.price} (stock value ${stockValue(sku)})` : `${sku}: not found`);
