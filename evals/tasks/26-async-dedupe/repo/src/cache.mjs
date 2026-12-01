const values = new Map();

/** The cached value of `key`, fetched with `fetcher(key)` the first time. */
export async function getOrFetch(key, fetcher) {
  if (values.has(key)) return values.get(key);
  const value = await fetcher(key);
  values.set(key, value);
  return value;
}

export function clear() {
  values.clear();
}
