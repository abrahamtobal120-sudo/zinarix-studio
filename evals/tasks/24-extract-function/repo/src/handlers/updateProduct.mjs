/** PUT /products/:sku */
export function updateProduct(body) {
  for (const f of ['sku', 'price']) {
    if (body[f] === undefined || body[f] === null || body[f] === '')
      throw new Error(`missing field: ${f}`);
  }
  if (body.price < 0) throw new Error('price must not be negative');
  return { sku: body.sku, price: body.price, stock: body.stock ?? 0 };
}
