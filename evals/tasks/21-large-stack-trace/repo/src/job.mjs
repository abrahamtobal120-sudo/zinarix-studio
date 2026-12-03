import { readFileSync } from 'node:fs';
import { bill } from './billing/invoice.mjs';

/** Bills every invoice of data/invoices.json; returns the billed invoices. */
export function runJob(dir = '.') {
  const customers = JSON.parse(readFileSync(`${dir}/data/customers.json`, 'utf8'));
  const invoices = JSON.parse(readFileSync(`${dir}/data/invoices.json`, 'utf8'));
  const byId = new Map(customers.map((c) => [c.id, c]));
  return invoices.map((inv) => bill(inv, byId.get(inv.customer)));
}

if (process.argv[1]?.endsWith('job.mjs')) console.log(`${runJob().length} invoices billed`);
