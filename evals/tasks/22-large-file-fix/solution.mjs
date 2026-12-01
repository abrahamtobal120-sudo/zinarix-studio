import { readFileSync, writeFileSync } from 'node:fs';

const file = 'src/catalog.mjs';
const text = readFileSync(file, 'utf8');
const fixed = text.replace('  return bySku.get(sku);', "  return bySku.get(String(sku).trim().toLowerCase());");
if (fixed === text) throw new Error('the line to fix is not there');
writeFileSync(file, fixed);
