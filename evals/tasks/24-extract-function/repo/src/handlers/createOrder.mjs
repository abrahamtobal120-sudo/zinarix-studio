/** POST /orders */
export function createOrder(body) {
  for (const f of ['customer', 'items', 'total']) {
    if (body[f] === undefined || body[f] === null || body[f] === '')
      throw new Error(`missing field: ${f}`);
  }
  if (!Array.isArray(body.items) || body.items.length === 0) throw new Error('an order needs items');
  return { customer: body.customer, count: body.items.length, total: Number(body.total) };
}
