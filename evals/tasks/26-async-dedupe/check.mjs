import assert from 'node:assert/strict';

const { getOrFetch, clear } = await import('./src/cache.mjs');
const { priceOf } = await import('./src/prices.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let calls = 0;
const slow = async (key) => {
  calls++;
  await sleep(30);
  return `v:${key}`;
};
const results = await Promise.all([1, 2, 3, 4, 5].map(() => getOrFetch('a', slow)));
assert.deepEqual(results, Array(5).fill('v:a'));
assert.equal(calls, 1, `the fetcher ran ${calls} times for 5 concurrent callers`);
assert.equal(await getOrFetch('a', slow), 'v:a');
assert.equal(calls, 1, 'a cached value was fetched again');
await Promise.all([getOrFetch('b', slow), getOrFetch('c', slow)]);
assert.equal(calls, 3, 'different keys must fetch separately');

// A failure reaches every waiting caller and is not cached.
let attempts = 0;
const flaky = async () => {
  attempts++;
  await sleep(20);
  if (attempts === 1) throw new Error('service down');
  return 42;
};
const settled = await Promise.allSettled([getOrFetch('x', flaky), getOrFetch('x', flaky)]);
assert.deepEqual(settled.map((s) => s.status), ['rejected', 'rejected']);
assert.equal(settled[0].reason.message, 'service down');
assert.equal(attempts, 1, 'concurrent callers must share the failing fetch too');
assert.equal(await getOrFetch('x', flaky), 42, 'the error stayed cached');
assert.equal(attempts, 2);

// A fetcher that throws synchronously rejects instead of throwing.
const p = getOrFetch('sync', () => {
  throw new Error('boom');
});
assert.ok(p instanceof Promise, 'getOrFetch must always return a promise');
await assert.rejects(p, /boom/);

clear();
let lookups = 0;
const service = { lookup: async (sku) => (lookups++, await sleep(10), sku.length) };
await Promise.all([priceOf('ABC', service), priceOf('ABC', service)]);
assert.equal(lookups, 1);
