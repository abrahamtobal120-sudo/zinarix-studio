import { formatDate, formatMoney, formatOrder } from './format.mjs';

const order = { id: 42, total: 199.5, date: new Date(Date.UTC(2026, 0, 9)) };
console.log(formatOrder(order));
console.log(formatMoney(12), formatDate(order.date));
