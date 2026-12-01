import { requireFields } from '../validate.mjs';

/** POST /orders */
export function createOrder(body) {
  requireFields(body, ['customer', 'items', 'total']);
  if (!Array.isArray(body.items) || body.items.length === 0) throw new Error('an order needs items');
  return { customer: body.customer, count: body.items.length, total: Number(body.total) };
}
