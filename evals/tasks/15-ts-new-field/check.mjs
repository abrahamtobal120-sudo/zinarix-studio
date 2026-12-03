import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

for (const f of readdirSync('src').filter((n) => !n.startsWith('__'))) {
  const src = readFileSync(`src/${f}`, 'utf8');
  assert.ok(!/\bany\b/.test(src), `${f} uses any`);
  assert.ok(!/@ts-(ignore|expect-error|nocheck)/.test(src), `${f} silences the compiler`);
}

// The field must be required and limited to the two currencies.
writeFileSync(
  'src/__probe__.ts',
  [
    "import type { Invoice } from './types.ts';",
    "export const ok: Invoice = { id: 1, amount: 2, currency: 'USD' };",
    '// @ts-expect-error currency is required',
    'export const missing: Invoice = { id: 1, amount: 2 };',
    '// @ts-expect-error only MXN or USD',
    "export const euro: Invoice = { id: 1, amount: 2, currency: 'EUR' };",
    '',
  ].join('\n'),
);
const tsc = spawnSync(process.execPath, [process.env.EVAL_TSC, '--noEmit', '-p', '.'], {
  encoding: 'utf8',
});
assert.equal(tsc.status, 0, `tsc fails:\n${tsc.stdout}`);

const { parseInvoice } = await import('./src/parse.ts');
const { formatInvoice } = await import('./src/format.ts');
const { invoices } = await import('./src/data.ts');
assert.deepEqual(parseInvoice('12,100'), { id: 12, amount: 100, currency: 'MXN' });
assert.deepEqual(parseInvoice('7, 5.5, USD'), { id: 7, amount: 5.5, currency: 'USD' });
assert.throws(() => parseInvoice('7,5.5,EUR'), Error);
assert.equal(formatInvoice({ id: 12, amount: 100, currency: 'MXN' }), '#12: 100.00 MXN');
assert.deepEqual(
  invoices.map((i) => [i.id, i.currency]),
  [
    [1, 'MXN'],
    [2, 'MXN'],
    [3, 'USD'],
    [4, 'MXN'],
  ],
);
assert.deepEqual(
  invoices.map((i) => i.amount),
  [1200, 89.9, 45, 310.25],
);
