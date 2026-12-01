const CURRENCY = 'MXN';

function pad(n, width) {
  return String(n).padStart(width, '0');
}

export function formatMoney(amount) {
  return `${amount.toFixed(2)} ${CURRENCY}`;
}

export function formatDate(d) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

export function formatOrder(order) {
  return `#${pad(order.id, 6)} ${formatDate(order.date)} ${formatMoney(order.total)}`;
}
