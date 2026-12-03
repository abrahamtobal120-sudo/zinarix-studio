import type { Invoice } from './types.ts';

/** "12,100.5" → { id: 12, amount: 100.5 } */
export function parseInvoice(line: string): Invoice {
  const [id, amount] = line.split(',').map((s) => s.trim());
  const inv = { id: Number(id), amount: Number(amount) };
  if (!Number.isInteger(inv.id) || !Number.isFinite(inv.amount))
    throw new Error(`bad invoice line: ${line}`);
  return inv;
}
