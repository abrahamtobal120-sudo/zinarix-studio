/** Mexican VAT (16 %) added to a net amount, rounded to cents. */
export const VAT = 0.16;

export function withVat(net) {
  return Math.floor(net * (1 + VAT) * 100) / 100;
}
