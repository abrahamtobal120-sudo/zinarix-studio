import { createHash } from 'node:crypto';

/**
 * A1 (prompt caching): helpers shared by the adapters.
 *
 * Every provider caches the prompt as a prefix: tools and system first, then the
 * conversation. Zinarix keeps that prefix byte-for-byte the same between the steps of an
 * agent run, so each adapter only has to say where it ends (or name it) in its own way:
 *  - Anthropic: `cache_control` breakpoints (anthropic.ts);
 *  - Bedrock Converse: `cachePoint` blocks (aws-bedrock.ts);
 *  - OpenAI: automatic, `prompt_cache_key` keeps requests with the same prefix on the
 *    same cache (openai-responses.ts, openai-compatible.ts);
 *  - Gemini / Vertex: automatic (implicit) cache, plus an explicit `cachedContents` entry
 *    for system + tools when the same prefix is sent again (gemini-cache.ts).
 */

/** Short stable hash of a JSON-serializable value (key order is the caller's). */
export function prefixHash(...parts: unknown[]): string {
  const h = createHash('sha256');
  for (const p of parts) h.update(JSON.stringify(p ?? null)).update('\u0000');
  return h.digest('hex').slice(0, 32);
}

/** OpenAI's own API (not a compatible server, which may reject unknown fields). */
export function isOpenAiApi(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com';
  } catch {
    return false;
  }
}

/**
 * `prompt_cache_key` for OpenAI: the same for every request that shares system + tools, so
 * they are routed to the machine that already holds that prefix. Undefined when there is
 * nothing stable to share.
 */
export function openAiCacheKey(system: unknown, tools: unknown): string | undefined {
  const hasSystem = typeof system === 'string' ? system.length > 0 : system != null;
  const hasTools = Array.isArray(tools) && tools.length > 0;
  if (!hasSystem && !hasTools) return undefined;
  return `zs-${prefixHash(system ?? null, tools ?? null)}`;
}
