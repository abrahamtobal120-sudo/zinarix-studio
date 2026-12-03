import { requireFields } from '../validate.mjs';

/** PUT /products/:sku */
export function updateProduct(body) {
  requireFields(body, ['sku', 'price']);
  if (body.price < 0) throw new Error('price must not be negative');
  return { sku: body.sku, price: body.price, stock: body.stock ?? 0 };
}
