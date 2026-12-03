import type { Invoice } from './types.ts';

export function formatInvoice(inv: Invoice): string {
  return `#${inv.id}: ${inv.amount.toFixed(2)} ${inv.currency}`;
}
