import { createOrder } from './handlers/createOrder.mjs';
import { createUser } from './handlers/createUser.mjs';
import { updateProduct } from './handlers/updateProduct.mjs';

export const routes = {
  'POST /users': createUser,
  'POST /orders': createOrder,
  'PUT /products/:sku': updateProduct,
};
