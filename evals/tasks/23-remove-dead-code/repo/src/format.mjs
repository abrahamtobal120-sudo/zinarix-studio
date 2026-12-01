const LEGACY_PREFIX = 'OLD-';
const CURRENCY = 'MXN';

function pad(n, width) {
  return String(n).padStart(width, '0');
}

function legacyCode(id) {
  return LEGACY_PREFIX + pad(id, 8);
}

function padLegacy(text) {
  return text.padEnd(24, '.');
}

export function formatMoney(amount) {
  return `${amount.toFixed(2)} ${CURRENCY}`;
}

export function formatDate(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

/** @deprecated The old report format; nothing calls it any more. */
export function legacyFormat(order) {
  return `${padLegacy(legacyCode(order.id))}${formatMoney(order.total)}`;
}

export function formatOrder(order) {
  return `#${pad(order.id, 6)} ${formatDate(order.date)} ${formatMoney(order.total)}`;
}
