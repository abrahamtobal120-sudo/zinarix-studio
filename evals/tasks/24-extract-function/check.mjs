import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

assert.ok(existsSync('src/validate.mjs'), 'src/validate.mjs is missing');
const { requireFields } = await import('./src/validate.mjs');
assert.equal(typeof requireFields, 'function', 'requireFields is not exported');
assert.doesNotThrow(() => requireFields({ a: 0, b: false }, ['a', 'b']));
assert.throws(() => requireFields({ a: '' }, ['a']), { message: 'missing field: a' });
assert.throws(() => requireFields({ a: 1, b: null }, ['a', 'b']), { message: 'missing field: b' });

for (const h of ['createUser', 'createOrder', 'updateProduct']) {
  const src = readFileSync(`src/handlers/${h}.mjs`, 'utf8');
  assert.ok(/requireFields/.test(src) && /['"]\.\.\/validate\.mjs['"]/.test(src), `${h} does not use requireFields`);
  assert.ok(!src.includes('missing field'), `${h} still has its own copy of the validation`);
}

const { routes } = await import('./src/server.mjs');
const user = routes['POST /users'];
const order = routes['POST /orders'];
const product = routes['PUT /products/:sku'];
assert.deepEqual(user({ name: ' Ana ', email: 'ANA@x.mx' }), { id: 'ana@x.mx', name: 'Ana', admin: false });
assert.throws(() => user({ email: 'a@x.mx' }), { message: 'missing field: name' });
assert.throws(() => user({ name: 'Ana', email: '' }), { message: 'missing field: email' });
assert.deepEqual(order({ customer: 'C1', items: [1, 2], total: '30' }), { customer: 'C1', count: 2, total: 30 });
assert.throws(() => order({ customer: 'C1', total: 3 }), { message: 'missing field: items' });
assert.throws(() => order({ customer: 'C1', items: [], total: 3 }), { message: 'an order needs items' });
assert.deepEqual(product({ sku: 'S1', price: 0 }), { sku: 'S1', price: 0, stock: 0 });
assert.throws(() => product({ price: 3 }), { message: 'missing field: sku' });
assert.throws(() => product({ sku: 'S1', price: -1 }), { message: 'price must not be negative' });
