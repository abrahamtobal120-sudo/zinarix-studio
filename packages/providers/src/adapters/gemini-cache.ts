import { OmniError } from '@omni/shared';
import { prefixHash } from '../promptCache.js';

/**
 * A1 for Gemini (AI Studio and Vertex AI): explicit context caching of the stable prefix.
 *
 * Gemini already caches prefixes on its own (implicit caching), but only when it happens to
 * hit. An explicit `cachedContents` entry holding the system prompt and the tools makes every
 * later step of an agent run read them at the cached price for sure. It is created the
 * SECOND time the same prefix is sent (an agent run, not a single question, so a one-off
 * chat never pays for a cache it will not reuse) and lives 5 minutes, renewed by creating a
 * new one. The request that uses it carries `cachedContent` instead of `systemInstruction`
 * and `tools` (Gemini rejects both at once).
 *
 * Any failure (prefix under the model minimum, a model or endpoint without caching) falls
 * back to the plain request and is not retried for that prefix for a while. Storage
 * (about $1–4.5 per million tokens per hour) is not counted in the cost: for a 5-minute
 * entry it is a fraction of a cent.
 */

export const CACHE_TTL_S = 300;
/** Do not reuse an entry this close to its expiry (the request could arrive after it). */
const EXPIRY_MARGIN_MS = 30_000;
/** A second sighting this long after the first does not count as the same run. */
const SEEN_WINDOW_MS = CACHE_TTL_S * 1000;
const FAIL_BACKOFF_MS = 10 * 60_000;
/** Below this (≈ chars / 4) no Gemini model accepts a cache: not worth a request. */
export const MIN_PREFIX_TOKENS = 1024;
const MAX_ENTRIES = 64;

interface Entry {
  seenAt: number;
  name?: string;
  expiresAt?: number;
  pending?: Promise<string | undefined>;
  failedUntil?: number;
}

export interface CacheTarget {
  /** Account + endpoint identity (hashes only, never a secret). */
  scope: string;
  /** Model resource the cache is made for (`models/x` or `projects/…/models/x`). */
  model: string;
  /** POSTs the cachedContents body; returns the created resource. */
  create(body: Record<string, unknown>): Promise<{ name?: string; expireTime?: string }>;
}

const entries = new Map<string, Entry>();

/** Test hook. */
export function resetGeminiCache(): void {
  entries.clear();
}

function estimateTokens(v: unknown): number {
  return Math.ceil(JSON.stringify(v ?? '').length / 4);
}

/**
 * Returns the body to send: unchanged, or with system + tools replaced by `cachedContent`
 * (then `name` is the cache used, so the caller can `dropGeminiCache` it if it was rejected).
 */
export async function applyGeminiCache(
  body: Record<string, unknown>,
  target: CacheTarget,
  now = Date.now(),
): Promise<{ body: Record<string, unknown>; name?: string }> {
  const { systemInstruction, tools, ...rest } = body;
  if (!systemInstruction && !tools) return { body };
  const prefix = { systemInstruction: systemInstruction ?? null, tools: tools ?? null };
  if (estimateTokens(prefix) < MIN_PREFIX_TOKENS) return { body };

  const key = `${target.scope}|${target.model}|${prefixHash(prefix)}`;
  let e = entries.get(key);
  if (e?.failedUntil && e.failedUntil > now) return { body };
  const valid = (x: Entry | undefined) =>
    x?.name && (x.expiresAt ?? 0) - now > EXPIRY_MARGIN_MS ? x.name : undefined;

  let name = valid(e);
  if (!name) {
    if (!e || now - e.seenAt > SEEN_WINDOW_MS) {
      // First sighting: plain request (implicit caching may still apply).
      remember(key, { seenAt: now });
      return { body };
    }
    const entry = e;
    entry.pending ??= target
      .create({
        model: target.model,
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(tools ? { tools } : {}),
        ttl: `${CACHE_TTL_S}s`,
      })
      .then((res) => {
        if (!res.name) throw new OmniError('server', 'cachedContents returned no name');
        const exp = res.expireTime ? Date.parse(res.expireTime) : NaN;
        entry.name = res.name;
        entry.expiresAt = Number.isFinite(exp) ? exp : now + CACHE_TTL_S * 1000;
        entry.failedUntil = undefined;
        return res.name;
      })
      .catch(() => {
        entry.name = undefined;
        entry.failedUntil = now + FAIL_BACKOFF_MS;
        return undefined;
      })
      .finally(() => {
        entry.pending = undefined;
      });
    name = await entry.pending;
    e = entry;
    if (!name) return { body };
  }
  e!.seenAt = now;
  return { body: { ...rest, cachedContent: name }, name };
}

function remember(key: string, e: Entry): void {
  entries.delete(key);
  entries.set(key, e);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}

/** Forgets a cache the server no longer accepts (expired early, deleted). */
export function dropGeminiCache(name: string): void {
  for (const e of entries.values())
    if (e.name === name) {
      e.name = undefined;
      e.expiresAt = undefined;
    }
}

/** A request with `cachedContent` failed before streaming: retry it plain? */
export function cacheRejected(e: unknown): boolean {
  return (
    e instanceof OmniError &&
    (e.code === 'bad_request' || e.code === 'not_found' || e.status === 403)
  );
}
