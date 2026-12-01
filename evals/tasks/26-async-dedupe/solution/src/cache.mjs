const values = new Map();

/** The cached value of `key`, fetched with `fetcher(key)` the first time. */
export function getOrFetch(key, fetcher) {
  if (values.has(key)) return values.get(key);
  const pending = Promise.resolve()
    .then(() => fetcher(key))
    .catch((err) => {
      values.delete(key);
      throw err;
    });
  values.set(key, pending);
  return pending;
}

export function clear() {
  values.clear();
}
