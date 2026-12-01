const pad = (n) => String(n).padStart(2, '0');

/** "2026-03-01" for any moment of that day. */
export function dayKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The same moment `n` days later (or earlier when n < 0). */
export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}
