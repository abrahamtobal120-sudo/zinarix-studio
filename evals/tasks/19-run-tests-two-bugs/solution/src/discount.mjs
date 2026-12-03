/**
 * Price after a discount code. Codes: "PCT10" (10 % off), "PCT25" (25 % off),
 * "FIX50" (50 off, never below 0). Unknown codes change nothing.
 */
const CODES = {
  PCT10: { type: 'percent', value: 10 },
  PCT25: { type: 'percent', value: 25 },
  FIX50: { type: 'fixed', value: 50 },
};

export function applyDiscount(price, code) {
  const d = CODES[code];
  if (!d) return price;
  if (d.type === 'percent') return price - (price * d.value) / 100;
  return Math.max(0, price - d.value);
}
