// Generates the big part of the project (data, 60 unrelated modules and a long log) so git
// does not store it. Deterministic: the same files every time.
import { mkdirSync, writeFileSync } from 'node:fs';

let seed = 21;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];

const REGIONS = ['CDMX', 'JAL', 'NL', 'BC-FRONTERA', 'SON-FRONTERA', 'QROO'];
const customers = Array.from({ length: 300 }, (_, i) => ({
  id: `C${String(i + 1).padStart(4, '0')}`,
  name: `Cliente ${i + 1}`,
  region: pick(REGIONS),
}));
const invoices = Array.from({ length: 1500 }, (_, i) => ({
  id: `F${String(i + 1).padStart(5, '0')}`,
  customer: customers[Math.floor(rnd() * customers.length)].id,
  amount: Math.round(rnd() * 500000) / 100,
}));
mkdirSync('data', { recursive: true });
writeFileSync('data/customers.json', JSON.stringify(customers, null, 2) + '\n');
writeFileSync('data/invoices.json', JSON.stringify(invoices, null, 2) + '\n');

// Unrelated modules: reports, exports and helpers that look like real code.
mkdirSync('src/modules', { recursive: true });
const topics = ['sales', 'stock', 'payroll', 'shipping', 'returns', 'audit'];
for (let i = 1; i <= 60; i++) {
  const t = topics[i % topics.length];
  const name = `${t}${String(i).padStart(2, '0')}`;
  const lines = [
    `// ${t} report #${i}: groups the ${t} records by month and formats them.`,
    `export const NAME = '${name}';`,
    '',
    `export function group${i}(records) {`,
    '  const out = new Map();',
    '  for (const r of records) {',
    "    const key = String(r.date ?? '').slice(0, 7);",
    '    out.set(key, (out.get(key) ?? 0) + Number(r.value ?? 0));',
    '  }',
    '  return out;',
    '}',
    '',
  ];
  for (let j = 1; j <= 8; j++)
    lines.push(
      `export function format${i}_${j}(value, digits = ${j % 3}) {`,
      `  const v = Number(value) * ${(1 + j / 10).toFixed(1)};`,
      `  return \`${name}-${j}: \${v.toFixed(digits)}\`;`,
      '}',
      '',
    );
  writeFileSync(`src/modules/${name}.mjs`, lines.join('\n'));
}

// The log: other jobs that ran fine, then the billing job that crashed.
mkdirSync('logs', { recursive: true });
const log = [];
let t = Date.UTC(2026, 10, 28, 1, 0, 0);
const stamp = () => new Date((t += Math.floor(rnd() * 900) + 100)).toISOString();
for (let i = 0; i < 2600; i++) {
  const m = `${pick(topics)}${String(Math.floor(rnd() * 60) + 1).padStart(2, '0')}`;
  log.push(
    `${stamp()} INFO  [${m}] ${pick(['processed', 'exported', 'grouped', 'checked'])} ${Math.floor(rnd() * 900) + 1} records in ${Math.floor(rnd() * 400) + 5}ms`,
  );
  if (i % 97 === 13)
    log.push(`${stamp()} WARN  [${m}] slow query (${Math.floor(rnd() * 3000) + 1000}ms), retrying once`);
}
log.push(
  `${stamp()} INFO  [billing] job started: 1500 invoices, 300 customers`,
  `${stamp()} ERROR [billing] job failed on invoice ${invoices[0].id}`,
  `Error: Invalid tax region: ${customers.find((c) => c.id === invoices[0].customer).region}`,
  '    at rateFor (file:///srv/app/src/billing/taxes.mjs:14:33)',
  '    at taxOf (file:///srv/app/src/billing/taxes.mjs:19:31)',
  '    at bill (file:///srv/app/src/billing/invoice.mjs:4:15)',
  '    at Array.map (<anonymous>)',
  '    at runJob (file:///srv/app/src/job.mjs:9:19)',
  `${stamp()} INFO  [scheduler] next run tomorrow 01:00`,
);
for (let i = 0; i < 200; i++)
  log.push(`${stamp()} INFO  [${pick(topics)}0${Math.floor(rnd() * 9) + 1}] heartbeat ok`);
writeFileSync('logs/job.log', log.join('\n') + '\n');
