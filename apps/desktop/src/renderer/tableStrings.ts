import { lang } from './i18n';

/** Captions of the data tables (read by screen readers; most are visually hidden). */
const es = {
  markdown: 'Tabla de la respuesta: {cols}',
  plans: 'Comparación de planes',
  feature: 'Función',
  ports: 'Puertos abiertos en {host}',
  queryResult: 'Resultado de la consulta: {n} filas',
  columns: 'Columnas de la tabla {table}',
  usageDays: 'Gasto por día y proveedor',
  usageProviders: 'Uso por proveedor',
  variables: 'Variables del kernel',
  shortcuts: 'Atajos de Video Studio',
  action: 'Acción',
  keys: 'Teclas',
  keysTable: 'Atajos de teclado',
};

const en: typeof es = {
  markdown: 'Table in the answer: {cols}',
  plans: 'Plan comparison',
  feature: 'Feature',
  ports: 'Open ports on {host}',
  queryResult: 'Query result: {n} rows',
  columns: 'Columns of table {table}',
  usageDays: 'Spending per day and provider',
  usageProviders: 'Usage per provider',
  variables: 'Kernel variables',
  shortcuts: 'Video Studio shortcuts',
  action: 'Action',
  keys: 'Keys',
  keysTable: 'Keyboard shortcuts',
};

export type TableCaptionKey = keyof typeof es;

export function tcap(key: TableCaptionKey, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
