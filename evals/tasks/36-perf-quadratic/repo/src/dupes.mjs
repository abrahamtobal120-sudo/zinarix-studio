/** Values that appear more than once, in the order of their second appearance. */
export function findDuplicates(items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const first = items.indexOf(items[i]);
    if (first !== i && !out.includes(items[i])) out.push(items[i]);
  }
  return out;
}
