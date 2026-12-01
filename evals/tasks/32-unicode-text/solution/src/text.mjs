const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The text shortened to `max` characters (as a person sees them), with "…" when cut. */
export function truncate(text, max) {
  const parts = Array.from(segmenter.segment(text), (s) => s.segment);
  if (parts.length <= max) return text;
  return parts.slice(0, max).join('') + '…';
}
