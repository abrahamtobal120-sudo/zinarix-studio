import type { Currency, Invoice } from './types.ts';

/** "12,100.5,USD" → { id: 12, amount: 100.5, currency: "USD" } (MXN when missing) */
export function parseInvoice(line: string): Invoice {
  const [id, amount, cur] = line.split(',').map((s) => s.trim());
  const currency = cur || 'MXN';
  if (currency !== 'MXN' && currency !== 'USD') throw new Error(`bad currency: ${currency}`);
  const inv: Invoice = { id: Number(id), amount: Number(amount), currency: currency as Currency };
  if (!Number.isInteger(inv.id) || !Number.isFinite(inv.amount))
    throw new Error(`bad invoice line: ${line}`);
  return inv;
}
