import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/format.mjs', 'utf8');
for (const gone of ['legacyFormat', 'legacyCode', 'padLegacy', 'LEGACY_PREFIX', 'OLD-'])
  assert.ok(!src.includes(gone), `${gone} is still there`);
for (const kept of ['function pad(', 'CURRENCY'])
  assert.ok(src.includes(kept), `${kept} was removed but is still used`);

const m = await import('./src/format.mjs');
assert.deepEqual(Object.keys(m).sort(), ['formatDate', 'formatMoney', 'formatOrder']);
const order = { id: 42, total: 199.5, date: new Date(Date.UTC(2026, 0, 9)) };
assert.equal(m.formatOrder(order), '#000042 2026-01-09 199.50 MXN');
assert.equal(m.formatMoney(12), '12.00 MXN');
assert.equal(m.formatDate(new Date(Date.UTC(2025, 11, 31))), '2025-12-31');
await import('./src/app.mjs');
