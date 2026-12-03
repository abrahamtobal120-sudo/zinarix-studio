/** The text shortened to `max` characters, with "…" when something was cut. */
export function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}
