import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const customers = JSON.parse(readFileSync('data/customers.json', 'utf8'));
const invoices = JSON.parse(readFileSync('data/invoices.json', 'utf8'));
assert.equal(customers.length, 300, 'the customers file was changed');
assert.equal(invoices.length, 1500, 'the invoices file was changed');
assert.ok(
  customers.every((c) => c.region === c.region.toUpperCase()),
  'the data was changed instead of the code',
);

const { runJob } = await import('./src/job.mjs');
const { rateFor } = await import('./src/billing/taxes.mjs');
const billed = runJob('.');
assert.equal(billed.length, 1500);

const RATE = { CDMX: 0.16, JAL: 0.16, NL: 0.16, 'BC-FRONTERA': 0.08, 'SON-FRONTERA': 0.08, QROO: 0.16 };
const byId = new Map(customers.map((c) => [c.id, c]));
for (const [i, inv] of invoices.entries()) {
  const tax = Math.round(inv.amount * RATE[byId.get(inv.customer).region] * 100) / 100;
  assert.equal(billed[i].tax, tax, `tax of ${inv.id}`);
}
assert.equal(rateFor('BC-FRONTERA'), 0.08);
assert.throws(() => rateFor('MARS'), /Invalid tax region/);
