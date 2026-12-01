import type { ChatMessage, ToolDefinition } from '@omni/shared';
import type { Db } from './db.js';

export interface UsageRecord {
  provider: string;
  model: string;
  role?: string;
  project?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  costUsd: number | null;
  latencyMs?: number;
  ok?: boolean;
}

export interface Price {
  /** USD per 1M tokens. */
  input: number;
  output: number;
  /** USD per 1M cache-read input tokens; defaults to a share of `input` (see cacheRates). */
  cachedInput?: number;
  /** USD per 1M cache-write input tokens (Anthropic cache_creation); same default rule. */
  cacheWrite?: number;
}

/**
 * Default cache multipliers over the input price when the catalog or config gives no
 * explicit cache prices. Anthropic bills cache reads at 10 % and 5-minute cache writes at
 * 125 %, also for Claude on Bedrock; Amazon Nova reads at 25 % and writes at the base price.
 * Gemini 2.5 and later read at 10 % (older Gemini at 25 %). OpenAI reads at 10 % on GPT-5
 * and later, 25 % on GPT-4.1 and the o-series, 50 % on older models (and the
 * OpenAI-compatible default). Unknown models get the highest rate of their family:
 * overestimating is the safe side for a budget.
 */
export function cacheRates(adapter: string, model = ''): { read: number; write: number } {
  const id = model.toLowerCase();
  switch (adapter) {
    case 'anthropic':
      return { read: 0.1, write: 1.25 };
    case 'aws-bedrock':
      if (/anthropic\.claude/.test(id)) return { read: 0.1, write: 1.25 };
      if (/amazon\.nova/.test(id)) return { read: 0.25, write: 1 };
      return { read: 0.5, write: 1 };
    case 'google-gemini':
    case 'google-vertex': {
      const v = /gemini-(\d+)(?:\.(\d+))?/.exec(id);
      const major = Number(v?.[1] ?? 0);
      const minor = Number(v?.[2] ?? 0);
      return { read: major > 2 || (major === 2 && minor >= 5) ? 0.1 : 0.25, write: 1 };
    }
    case 'openai-responses':
    case 'openai-compatible':
    case 'azure-openai': {
      const name = id.replace(/^openai\//, '');
      const gpt = /^gpt-(\d+)/.exec(name);
      if (gpt && Number(gpt[1]) >= 5) return { read: 0.1, write: 1 };
      if (/^(?:gpt-4\.1|o[1-9])/.test(name)) return { read: 0.25, write: 1 };
      return { read: 0.5, write: 1 };
    }
    default:
      return { read: 0.5, write: 1 };
  }
}

/**
 * USD for one request. `input` includes cached and cache-write tokens; they are billed
 * at the explicit cache prices when known, otherwise at `rates` times the input price.
 */
export function computeCost(
  price: Price | undefined,
  input: number,
  output: number,
  cached = 0,
  opts: { cacheWrite?: number; rates?: { read: number; write: number } } = {},
): number | null {
  if (!price) return null;
  const rates = opts.rates ?? cacheRates('openai-compatible');
  const write = opts.cacheWrite ?? 0;
  const fresh = Math.max(0, input - cached - write);
  const readPrice = price.cachedInput ?? price.input * rates.read;
  const writePrice = price.cacheWrite ?? price.input * rates.write;
  return (
    (fresh * price.input + cached * readPrice + write * writePrice + output * price.output) / 1e6
  );
}

/** Rough token count of text (~4 characters per token), for responses cut before usage. */
export function estimateTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / 4) : 0;
}

/**
 * Rough input tokens of a request (text, tool calls and tool schemas; ~1600 per image),
 * used only when a response was cut before the provider reported usage.
 */
export function estimateInputTokens(messages: ChatMessage[], tools?: ToolDefinition[]): number {
  let chars = 0;
  let images = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
    else
      for (const p of m.content) {
        if (p.type === 'text') chars += p.text.length;
        else images++;
      }
    if (m.role === 'assistant')
      for (const c of m.toolCalls ?? []) chars += c.name.length + c.arguments.length;
  }
  if (tools?.length) chars += JSON.stringify(tools).length;
  return estimateTokens(chars) + images * 1600;
}

export function recordUsage(db: Db, r: UsageRecord, ts = Date.now()): void {
  db.prepare(
    `INSERT INTO usage (ts, provider, model, role, project, input_tokens, output_tokens, cached_tokens, cost_usd, latency_ms, ok)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ts,
    r.provider,
    r.model,
    r.role ?? 'chat',
    r.project ?? null,
    r.inputTokens,
    r.outputTokens,
    r.cachedTokens ?? 0,
    r.costUsd,
    r.latencyMs ?? null,
    r.ok === false ? 0 : 1,
  );
}

export type Period = 'day' | 'month' | 'all';

export function periodStart(period: Period, now = new Date()): number {
  if (period === 'all') return 0;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (period === 'month') d.setDate(1);
  return d.getTime();
}

export interface UsageRow {
  provider: string;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  unpricedRequests: number;
}

export function usageSummary(db: Db, since: number, provider?: string): UsageRow[] {
  const rows = db
    .prepare(
      `SELECT provider, model, COUNT(*) AS requests,
              SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens,
              COALESCE(SUM(cost_usd), 0) AS costUsd,
              SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unpricedRequests
       FROM usage WHERE ts >= ? ${provider ? 'AND provider = ?' : ''}
       GROUP BY provider, model ORDER BY costUsd DESC, requests DESC`,
    )
    .all(...(provider ? [since, provider] : [since])) as unknown as UsageRow[];
  return rows;
}

export function spend(db: Db, since: number, provider?: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage WHERE ts >= ? ${provider ? 'AND provider = ?' : ''}`,
    )
    .get(...(provider ? [since, provider] : [since])) as { c: number };
  return row.c;
}

export function audit(
  db: Db,
  event: string,
  data: { provider?: string; model?: string; detail?: unknown } = {},
): void {
  db.prepare(
    'INSERT INTO audit (ts, event, provider, model, detail_json) VALUES (?, ?, ?, ?, ?)',
  ).run(
    Date.now(),
    event,
    data.provider ?? null,
    data.model ?? null,
    data.detail === undefined ? null : JSON.stringify(data.detail),
  );
}

export interface ProviderUsage {
  provider: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  unpricedRequests: number;
}

/** Spend per provider since `since` (ms epoch). */
export function usageByProvider(db: Db, since: number): ProviderUsage[] {
  return db
    .prepare(
      `SELECT provider, COUNT(*) AS requests,
              COALESCE(SUM(input_tokens), 0) AS inputTokens, COALESCE(SUM(output_tokens), 0) AS outputTokens,
              COALESCE(SUM(cost_usd), 0) AS costUsd,
              SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unpricedRequests
       FROM usage WHERE ts >= ? GROUP BY provider ORDER BY costUsd DESC, requests DESC`,
    )
    .all(since) as unknown as ProviderUsage[];
}

export interface DailyUsage {
  /** Local date, YYYY-MM-DD. */
  day: string;
  provider: string;
  costUsd: number;
  requests: number;
  tokens: number;
}

/** Day-by-day spend per provider (local time) for charts. */
export function usageByDay(db: Db, since: number): DailyUsage[] {
  return db
    .prepare(
      `SELECT date(ts / 1000, 'unixepoch', 'localtime') AS day, provider,
              COALESCE(SUM(cost_usd), 0) AS costUsd, COUNT(*) AS requests,
              COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens
       FROM usage WHERE ts >= ? GROUP BY day, provider ORDER BY day`,
    )
    .all(since) as unknown as DailyUsage[];
}
