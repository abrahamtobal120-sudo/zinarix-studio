/**
 * A Mexican postal code: exactly 5 digits, and "00000" is not a real one.
 * Surrounding spaces are ignored; anything else (letters, 4 or 6 digits) is invalid.
 */
export function isValidPostcode(code) {
  if (typeof code !== 'string') return false;
  const c = code.trim();
  return /^\d{5}$/.test(c) && c !== '00000';
}

/**
 * A 10-digit Mexican phone number in the form "55 1234 5678".
 * Spaces, dashes, dots and parentheses in the input are ignored, and a leading
 * country code (+52 or 52) is dropped. Returns null when what is left is not
 * exactly 10 digits.
 */
export function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  let digits = input.replace(/[\s\-.()]/g, '');
  if (digits.startsWith('+52')) digits = digits.slice(3);
  else if (digits.startsWith('52') && digits.length === 12) digits = digits.slice(2);
  if (!/^\d{10}$/.test(digits)) return null;
  return `${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`;
}
