// Every setting of the app is read from an environment variable with the app's prefix.
const PREFIX = 'ZX_';

export function env(name, fallback) {
  const raw = process.env[PREFIX + name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isNaN(n) ? raw : n;
}
