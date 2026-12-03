// Tax rates per region code. Codes come from the customers file in upper case
// ("CDMX", "NL", "BC-FRONTERA"…).
const RATES = {
  cdmx: 0.16,
  jal: 0.16,
  nl: 0.16,
  'bc-frontera': 0.08,
  'son-frontera': 0.08,
  qroo: 0.16,
};

export function rateFor(region) {
  const rate = RATES[String(region).toLowerCase()];
  if (rate === undefined) throw new Error(`Invalid tax region: ${region}`);
  return rate;
}

export function taxOf(amount, region) {
  return Math.round(amount * rateFor(region) * 100) / 100;
}
