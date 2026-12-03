import { beforeEach, describe, expect, it } from 'vitest';
import type { CatalogEntry, ChatChunk, ChatRequest } from '@omni/shared';
import { Secret } from '@omni/security';
import {
  googleGemini,
  googleVertex,
  openAiCompatible,
  openAiResponses,
  resetGeminiCache,
} from '@omni/providers';
import type { ProviderAdapter, ProviderConfig } from '@omni/providers';
import { cacheRates, computeCost } from '@omni/core';

/**
 * A1 (0A.3): prompt caching on OpenAI, Gemini and Vertex AI. Each adapter is driven with a
 * fake fetch: the test reads the bodies it sent (the stable prefix is marked or named) and
 * the usage it reported back (cached tokens), and prices that usage the way Omni does.
 * Bedrock's cache points are tested in packages/providers/test/aws-bedrock.test.ts.
 */

interface Sent {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
}

type Reply = (s: Sent) => Response;

function fakeFetch(reply: Reply) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const s: Sent = {
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    sent.push(s);
    return reply(s);
  }) as typeof fetch;
  return { fetchImpl, sent };
}

const sse = (events: unknown[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
const json = (status: number, v: unknown) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

function entry(id: string, adapter: string, baseUrl: string): CatalogEntry {
  return {
    id,
    name: id,
    adapter,
    baseUrl,
    baseUrlParams: [],
    auth: { type: 'bearer', header: 'Authorization' },
    envVars: [],
    region: 'global',
    category: 'frontier',
    modelsEndpoint: '/models',
    supports: {
      listModels: true,
      streaming: true,
      tools: true,
      vision: true,
      jsonMode: true,
      embeddings: false,
      fim: false,
    },
    fallbackModels: [],
    status: 'active',
    verifiedAt: null,
  } as CatalogEntry;
}

const TOOLS: ChatRequest['tools'] = [
  {
    name: 'read_file',
    description: 'Read a file of the project',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
  },
];

/** An agent step: same system + tools, a conversation that grows. */
function step(model: string, system: string, user: string): ChatRequest {
  return {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    tools: TOOLS,
  };
}

async function run(adapter: ProviderAdapter, cfg: ProviderConfig, req: ChatRequest) {
  const out: ChatChunk[] = [];
  for await (const c of adapter.chat(cfg, req, new AbortController().signal)) out.push(c);
  return out;
}

const usageOf = (chunks: ChatChunk[]) =>
  chunks.find((c) => c.type === 'usage') as Extract<ChatChunk, { type: 'usage' }>;

// ---------------------------------------------------------------- OpenAI

describe('OpenAI prompt cache', () => {
  const responsesEvents = (cached: number) => [
    { type: 'response.output_text.delta', delta: 'ok' },
    {
      type: 'response.completed',
      response: {
        status: 'completed',
        usage: {
          input_tokens: 10_000,
          output_tokens: 100,
          input_tokens_details: { cached_tokens: cached },
        },
      },
    },
  ];

  it('Responses API: same prompt_cache_key for every step, cached tokens priced at 10 %', async () => {
    const { fetchImpl, sent } = fakeFetch(() => sse(responsesEvents(8_000)));
    const cfg: ProviderConfig = {
      entry: entry('openai', 'openai-responses', 'https://api.openai.com/v1'),
      baseUrl: 'https://api.openai.com/v1',
      apiKey: new Secret('sk-test-0000000000000000'),
      fetch: fetchImpl,
    };
    await run(openAiResponses, cfg, step('gpt-5.2', 'You are Zinarix.', 'list files'));
    const chunks = await run(
      openAiResponses,
      cfg,
      step('gpt-5.2', 'You are Zinarix.', 'now read main.ts'),
    );
    await run(openAiResponses, cfg, step('gpt-5.2', 'Another system prompt.', 'hi'));

    const keys = sent.map((s) => s.body?.prompt_cache_key);
    expect(keys[0]).toMatch(/^zs-[0-9a-f]{32}$/);
    expect(keys[1]).toBe(keys[0]); // same prefix, same cache
    expect(keys[2]).not.toBe(keys[0]); // another system prompt, another cache
    // The prefix itself is still sent first, unchanged.
    expect(sent[1]!.body?.instructions).toBe('You are Zinarix.');

    const u = usageOf(chunks);
    expect(u).toMatchObject({ inputTokens: 10_000, cachedTokens: 8_000, outputTokens: 100 });
    // $2 / $8 per million; 2 000 fresh + 8 000 cached at 10 % + 100 out.
    const cost = computeCost(
      { input: 2, output: 8 },
      u.inputTokens,
      u.outputTokens,
      u.cachedTokens,
      {
        rates: cacheRates('openai-responses', 'gpt-5.2'),
      },
    );
    expect(cost).toBeCloseTo((2_000 * 2 + 8_000 * 0.2 + 100 * 8) / 1e6, 10);
  });

  it('Chat Completions on api.openai.com sends the key; compatible servers never get it', async () => {
    const events = [
      { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 4_000,
          completion_tokens: 10,
          prompt_tokens_details: { cached_tokens: 3_000 },
        },
      },
    ];
    const openai = fakeFetch(() => sse(events));
    const cfgOpenAi: ProviderConfig = {
      entry: entry('openai-chat', 'openai-compatible', 'https://api.openai.com/v1'),
      baseUrl: 'https://api.openai.com/v1',
      apiKey: new Secret('sk-test-0000000000000000'),
      fetch: openai.fetchImpl,
    };
    const a = await run(openAiCompatible, cfgOpenAi, step('gpt-4.1', 'Sys', 'one'));
    await run(openAiCompatible, cfgOpenAi, step('gpt-4.1', 'Sys', 'two'));
    expect(openai.sent[0]!.body?.prompt_cache_key).toMatch(/^zs-/);
    expect(openai.sent[1]!.body?.prompt_cache_key).toBe(openai.sent[0]!.body?.prompt_cache_key);
    const u = usageOf(a);
    expect(u.cachedTokens).toBe(3_000);
    // GPT-4.1 reads the cache at 25 %.
    expect(
      computeCost({ input: 2, output: 8 }, u.inputTokens, u.outputTokens, u.cachedTokens, {
        rates: cacheRates('openai-compatible', 'gpt-4.1'),
      }),
    ).toBeCloseTo((1_000 * 2 + 3_000 * 0.5 + 10 * 8) / 1e6, 10);

    const other = fakeFetch(() => sse(events));
    await run(
      openAiCompatible,
      {
        entry: entry('groq', 'openai-compatible', 'https://api.groq.com/openai/v1'),
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: new Secret('gsk-test-000000000000'),
        fetch: other.fetchImpl,
      },
      step('llama-x', 'Sys', 'one'),
    );
    expect(other.sent[0]!.body).not.toHaveProperty('prompt_cache_key');
  });
});

// ---------------------------------------------------------------- Gemini / Vertex

/** A system prompt over the 1 024-token floor, like the agent's. */
const BIG_SYSTEM = 'You are Zinarix AI, the agent of Zinarix Studio. '.repeat(120);

const geminiEvents = (prompt: number, cached?: number) => [
  { candidates: [{ content: { parts: [{ text: 'ok' }] } }] },
  {
    candidates: [{ content: { parts: [] }, finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: prompt,
      candidatesTokenCount: 20,
      ...(cached ? { cachedContentTokenCount: cached } : {}),
    },
  },
];

describe('Gemini explicit context cache', () => {
  beforeEach(() => resetGeminiCache());

  const base = 'https://generativelanguage.googleapis.com/v1beta';
  const cfgWith = (fetchImpl: typeof fetch): ProviderConfig => ({
    entry: {
      ...entry('google-gemini', 'google-gemini', base),
      auth: { type: 'header', header: 'x-goog-api-key' },
    },
    baseUrl: base,
    apiKey: new Secret('AIza-test-000000000000000'),
    fetch: fetchImpl,
  });

  it('caches system + tools from the second step on and reports the cached tokens', async () => {
    const { fetchImpl, sent } = fakeFetch((s) =>
      s.url.endsWith('/cachedContents')
        ? json(200, { name: 'cachedContents/abc123', expireTime: '2999-01-01T00:00:00Z' })
        : sse(geminiEvents(6_000, s.body?.cachedContent ? 5_000 : undefined)),
    );
    const cfg = cfgWith(fetchImpl);

    // Step 1: plain (a one-off question never creates a cache).
    await run(googleGemini, cfg, step('gemini-3-flash', BIG_SYSTEM, 'list files'));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body?.systemInstruction).toBeDefined();
    expect(sent[0]!.body).not.toHaveProperty('cachedContent');

    // Step 2: the same prefix again → one cachedContents entry, then the request uses it.
    const chunks = await run(googleGemini, cfg, step('gemini-3-flash', BIG_SYSTEM, 'read main'));
    expect(sent).toHaveLength(3);
    const create = sent[1]!;
    expect(create.url).toBe(`${base}/cachedContents`);
    expect(create.body).toMatchObject({
      model: 'models/gemini-3-flash',
      ttl: '300s',
      systemInstruction: { parts: [{ text: BIG_SYSTEM }] },
    });
    expect(
      (create.body?.tools as { functionDeclarations: unknown[] }[])[0]!.functionDeclarations,
    ).toHaveLength(1);
    const gen = sent[2]!;
    expect(gen.url).toContain('/models/gemini-3-flash:streamGenerateContent');
    expect(gen.body?.cachedContent).toBe('cachedContents/abc123');
    expect(gen.body).not.toHaveProperty('systemInstruction');
    expect(gen.body).not.toHaveProperty('tools');
    expect(gen.body?.contents).toEqual([{ role: 'user', parts: [{ text: 'read main' }] }]);

    // Step 3 reuses the entry: no second cachedContents call.
    await run(googleGemini, cfg, step('gemini-3-flash', BIG_SYSTEM, 'edit it'));
    expect(sent.filter((s) => s.url.endsWith('/cachedContents'))).toHaveLength(1);
    expect(sent.at(-1)!.body?.cachedContent).toBe('cachedContents/abc123');

    const u = usageOf(chunks);
    expect(u).toMatchObject({ inputTokens: 6_000, cachedTokens: 5_000, outputTokens: 20 });
    // Gemini 2.5+ reads the cache at 10 %: 1 000 fresh + 5 000 at 10 %, $0.5 / $3 per million.
    expect(
      computeCost({ input: 0.5, output: 3 }, u.inputTokens, u.outputTokens, u.cachedTokens, {
        rates: cacheRates('google-gemini', 'gemini-3-flash'),
      }),
    ).toBeCloseTo((1_000 * 0.5 + 5_000 * 0.05 + 20 * 3) / 1e6, 10);
    // Older Gemini reads at 25 %.
    expect(cacheRates('google-gemini', 'gemini-2.0-flash').read).toBe(0.25);
  });

  it('short prompts never create a cache', async () => {
    const { fetchImpl, sent } = fakeFetch(() => sse(geminiEvents(50)));
    const cfg = cfgWith(fetchImpl);
    for (const q of ['a', 'b', 'c']) await run(googleGemini, cfg, step('gemini-3-flash', 'Hi', q));
    expect(sent.every((s) => !s.url.endsWith('/cachedContents'))).toBe(true);
    expect(sent.every((s) => s.body?.systemInstruction)).toBe(true);
  });

  it('falls back to the plain request when the cache cannot be created or is gone', async () => {
    let creates = 0;
    const { fetchImpl, sent } = fakeFetch((s) => {
      if (s.url.endsWith('/cachedContents')) {
        creates++;
        return json(400, {
          error: { code: 400, message: 'Cached content is too small. min_total_token_count=4096' },
        });
      }
      return sse(geminiEvents(3_000));
    });
    const cfg = cfgWith(fetchImpl);
    for (const q of ['a', 'b', 'c'])
      await run(googleGemini, cfg, step('gemini-pro-x', BIG_SYSTEM, q));
    // Tried once, then left alone for that prefix; every answer still arrived.
    expect(creates).toBe(1);
    const gens = sent.filter((s) => s.url.includes(':streamGenerateContent'));
    expect(gens).toHaveLength(3);
    expect(gens.every((s) => s.body?.systemInstruction && !s.body?.cachedContent)).toBe(true);

    // A cache the server dropped early (404 on use) → retried plain.
    resetGeminiCache();
    let rejectNext = true;
    const two = fakeFetch((s) => {
      if (s.url.endsWith('/cachedContents'))
        return json(200, { name: 'cachedContents/gone', expireTime: '2999-01-01T00:00:00Z' });
      if (s.body?.cachedContent && rejectNext) {
        rejectNext = false;
        return json(404, { error: { code: 404, message: 'CachedContent not found' } });
      }
      return sse(geminiEvents(3_000));
    });
    const cfg2 = cfgWith(two.fetchImpl);
    await run(googleGemini, cfg2, step('gemini-3-flash', BIG_SYSTEM, 'a'));
    const chunks = await run(googleGemini, cfg2, step('gemini-3-flash', BIG_SYSTEM, 'b'));
    expect(chunks.some((c) => c.type === 'text')).toBe(true);
    const last = two.sent.at(-1)!;
    expect(last.body?.systemInstruction).toBeDefined();
    expect(last.body).not.toHaveProperty('cachedContent');
  });
});

describe('Vertex AI explicit context cache', () => {
  beforeEach(() => resetGeminiCache());

  it('creates the cache in the project location and uses it on the next step', async () => {
    const { fetchImpl, sent } = fakeFetch((s) =>
      s.url.endsWith('/cachedContents')
        ? json(200, {
            name: 'projects/123/locations/us-central1/cachedContents/777',
            expireTime: '2999-01-01T00:00:00Z',
          })
        : sse(geminiEvents(8_000, s.body?.cachedContent ? 7_000 : undefined)),
    );
    const cfg: ProviderConfig = {
      entry: {
        ...entry('google-vertex', 'google-vertex', 'https://aiplatform.googleapis.com/v1'),
        auth: { type: 'header', header: 'x-goog-api-key' },
      },
      baseUrl: 'https://vertex.test/v1',
      apiKey: new Secret(['ya29', 'fake', 'access', 'token', '0'.repeat(12)].join('.')),
      params: { location: 'us-central1', project_id: 'p1' },
      fetch: fetchImpl,
    };
    await run(googleVertex, cfg, step('gemini-3-pro', BIG_SYSTEM, 'one'));
    const chunks = await run(googleVertex, cfg, step('gemini-3-pro', BIG_SYSTEM, 'two'));

    const create = sent[1]!;
    expect(create.url).toBe(
      'https://vertex.test/v1/projects/p1/locations/us-central1/cachedContents',
    );
    expect(create.body).toMatchObject({
      model: 'projects/p1/locations/us-central1/publishers/google/models/gemini-3-pro',
      ttl: '300s',
    });
    const gen = sent[2]!;
    expect(gen.url).toContain(
      '/v1/projects/p1/locations/us-central1/publishers/google/models/gemini-3-pro:streamGenerateContent',
    );
    expect(gen.body?.cachedContent).toBe('projects/123/locations/us-central1/cachedContents/777');
    expect(gen.body).not.toHaveProperty('systemInstruction');
    expect(gen.body).not.toHaveProperty('tools');

    const u = usageOf(chunks);
    expect(u.cachedTokens).toBe(7_000);
    expect(
      computeCost({ input: 2, output: 12 }, u.inputTokens, u.outputTokens, u.cachedTokens, {
        rates: cacheRates('google-vertex', 'gemini-3-pro'),
      }),
    ).toBeCloseTo((1_000 * 2 + 7_000 * 0.2 + 20 * 12) / 1e6, 10);
  });

  it('express mode (API key, no project) stays on implicit caching', async () => {
    const { fetchImpl, sent } = fakeFetch(() => sse(geminiEvents(3_000)));
    const cfg: ProviderConfig = {
      entry: {
        ...entry('google-vertex', 'google-vertex', 'https://aiplatform.googleapis.com/v1'),
        auth: { type: 'header', header: 'x-goog-api-key' },
      },
      baseUrl: 'https://aiplatform.googleapis.com/v1',
      apiKey: new Secret('vertex-test-key-0000000000000000'),
      fetch: fetchImpl,
    };
    for (const q of ['a', 'b']) await run(googleVertex, cfg, step('gemini-3-pro', BIG_SYSTEM, q));
    expect(sent.every((s) => !s.url.endsWith('/cachedContents'))).toBe(true);
  });
});

describe('cache rates per model', () => {
  it('Claude on Bedrock is priced like Anthropic, Nova reads at 25 %', () => {
    expect(cacheRates('aws-bedrock', 'us.anthropic.claude-sonnet-5-5')).toEqual({
      read: 0.1,
      write: 1.25,
    });
    expect(cacheRates('aws-bedrock', 'global.amazon.nova-2-lite-v1:0')).toEqual({
      read: 0.25,
      write: 1,
    });
    expect(cacheRates('aws-bedrock', 'meta.llama4-x').read).toBe(0.5);
    expect(cacheRates('openai-responses', 'gpt-4o').read).toBe(0.5);
    expect(cacheRates('openai-responses', 'o4-mini').read).toBe(0.25);
    expect(cacheRates('openai-compatible', 'openai/gpt-6.1-sol').read).toBe(0.1);
    // Without a model the old adapter-wide default stays.
    expect(cacheRates('openai-compatible')).toEqual({ read: 0.5, write: 1 });
  });
});
