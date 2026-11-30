import type { DevRequestView } from '../../../shared/api';

/** Status filter of "Peticiones de IA" (Rediseño F7.4.5). */
export type RequestStatusFilter = 'all' | 'ok' | 'error';

/** A request that ended well: an HTTP 2xx and no error kind. */
export const requestOk = (r: DevRequestView) =>
  typeof r.status === 'number' && r.status >= 200 && r.status < 300 && !r.errorKind;

/** The providers seen, sorted, for the filter. */
export function requestProviders(list: readonly DevRequestView[]): string[] {
  return [...new Set(list.map((r) => r.provider).filter(Boolean))].sort();
}

export function filterRequests(
  list: readonly DevRequestView[],
  provider: string,
  status: RequestStatusFilter,
): DevRequestView[] {
  return list.filter(
    (r) =>
      (!provider || r.provider === provider) &&
      (status === 'all' || (status === 'ok') === requestOk(r)),
  );
}

export interface RequestTotals {
  count: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Mean duration in ms (0 without requests). */
  meanMs: number;
}

export function requestTotals(list: readonly DevRequestView[]): RequestTotals {
  const t = { count: 0, errors: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, meanMs: 0 };
  let ms = 0;
  for (const r of list) {
    t.count++;
    if (!requestOk(r)) t.errors++;
    t.inputTokens += r.inputTokens;
    t.outputTokens += r.outputTokens;
    t.costUsd += r.costUsd;
    ms += r.durationMs;
  }
  t.meanMs = t.count ? Math.round(ms / t.count) : 0;
  return t;
}

/** "1.2 s" or "850 ms". */
export function formatMs(ms: number | null): string {
  if (ms === null) return '—';
  return ms >= 1000
    ? `${(ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s`
    : `${Math.round(ms)} ms`;
}

/** US$ with enough decimals for the cents of a cent that one request costs. */
export function formatUsd(usd: number): string {
  if (!usd) return '$0';
  return `$${usd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: usd < 0.01 ? 5 : 4,
  })}`;
}

/** HH:MM:SS of the local clock. */
export function clockTime(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
