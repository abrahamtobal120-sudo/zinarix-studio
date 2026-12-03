import { addDays, dayKey } from './dates.mjs';

/** Total of the orders per day, for the `days` days that start at `from`. */
export function dailyTotals(orders, from, days) {
  const totals = new Map();
  for (let i = 0; i < days; i++) totals.set(dayKey(addDays(from, i)), 0);
  for (const o of orders) {
    const k = dayKey(new Date(o.at));
    if (totals.has(k)) totals.set(k, totals.get(k) + o.total);
  }
  return Object.fromEntries(totals);
}
