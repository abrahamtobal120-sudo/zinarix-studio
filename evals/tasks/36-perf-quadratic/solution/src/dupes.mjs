/** Values that appear more than once, in the order of their second appearance. */
export function findDuplicates(items) {
  const seen = new Set();
  const reported = new Set();
  const out = [];
  for (const item of items) {
    if (!seen.has(item)) seen.add(item);
    else if (!reported.has(item)) {
      reported.add(item);
      out.push(item);
    }
  }
  return out;
}
