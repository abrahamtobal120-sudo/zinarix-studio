import { taxOf } from './taxes.mjs';

export function bill(invoice, customer) {
  const tax = taxOf(invoice.amount, customer.region);
  return { id: invoice.id, customer: customer.id, net: invoice.amount, tax, total: invoice.amount + tax };
}
