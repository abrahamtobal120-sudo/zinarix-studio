import { getOrFetch } from './cache.mjs';

/** Price of a product from the (slow) pricing service, cached. */
export function priceOf(sku, service) {
  return getOrFetch(`price:${sku}`, () => service.lookup(sku));
}
