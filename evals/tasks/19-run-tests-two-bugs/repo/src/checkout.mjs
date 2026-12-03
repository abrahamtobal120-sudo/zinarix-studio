import { applyDiscount } from './discount.mjs';
import { withVat } from './tax.mjs';

/** Total to pay for a cart: discount first, then VAT. */
export function total(lines, code) {
  const net = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  return withVat(applyDiscount(net, code));
}
