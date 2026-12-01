const pad = (n) => String(n).padStart(2, '0');

/** "2026-03-01" for any moment of that day (UTC). */
export function dayKey(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The same moment `n` whole UTC days later (or earlier when n < 0). */
export function addDays(date, n) {
  return new Date(date.getTime() + n * 86_400_000);
}
