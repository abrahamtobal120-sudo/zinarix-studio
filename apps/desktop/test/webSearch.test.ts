import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INTEGRATIONS,
  SHARED_OPTIONAL_TOOLS,
  integrationInfo,
  optionalToolServices,
  optionalToolWrites,
  type IntegrationId,
  type IntegrationStatus,
} from '../src/shared/integrations.js';
import {
  WEB_SEARCH_IDS,
  cleanText,
  cleanUrl,
  formatWebAnswer,
  parseWebQuery,
  searchOrder,
  webSearchAllowed,
  type WebSearchId,
} from '../src/shared/webSearch.js';
import {
  resetSearchLimit,
  runWebSearch,
  setWebSearchHost,
  webSearch,
  type WebSearchHost,
} from '../src/main/webSearch.js';
import { toolOffered, optionalGroups } from '../src/main/integrations/optional.js';
import { OPTIONAL_MODULES } from '../src/main/integrations/optionalModules.js';
import { INTEGRATION_READ_ONLY, INTEGRATION_TOOL_NAMES } from '../src/main/integrations/index.js';
import { OptionalIntegrations, checkOptionalKeys } from '../src/main/integrations/optionalState.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';
import { decide } from '../src/shared/approvalPolicy.js';
import { groupOffered, loadGroups } from '../src/main/toolGroups.js';

// ---------------------------------------------------------------------------------------
// A fake fetch: every request is written down, each service answers what the case says.

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

let seen: Seen[] = [];
type Reply = { status?: number; json: unknown };
let replies: Record<string, Reply | ((s: Seen) => Reply)> = {};

function host(url: string): string {
  const u = new URL(url);
  return u.host + u.pathname;
}

beforeEach(() => {
  seen = [];
  replies = {};
  resetSearchLimit();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      const headers = Object.fromEntries(
        Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [
          k.toLowerCase(),
          v,
        ]),
      );
      const s: Seen = {
        url,
        method: init.method ?? 'GET',
        headers,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      seen.push(s);
      const key = Object.keys(replies).find((k) => host(url).startsWith(k));
      if (!key) return new Response('{"error":"no route"}', { status: 599 });
      const r =
        typeof replies[key] === 'function'
          ? (replies[key] as (s: Seen) => Reply)(s)
          : replies[key]!;
      return new Response(JSON.stringify(r.json), {
        status: r.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setWebSearchHost(null);
});

const CREDS: Partial<Record<IntegrationId, Record<string, string>>> = {
  searxng: { address: 'http://localhost:8888' },
  brave: { token: 'BSA-brave-key-123456' },
  tavily: { token: 'tvly-tavily-key-123456' },
  exa: { token: 'exa-key-1234567890' },
  aisearch: {},
};

function ctx(creds = CREDS): IntegrationCtx {
  return { creds: (id) => creds[id] ?? null };
}

function setHost(
  over: Partial<WebSearchHost> & { on?: WebSearchId[]; firstOf?: WebSearchId } = {},
) {
  const on = new Set(over.on ?? WEB_SEARCH_IDS);
  setWebSearchHost({
    localOnly: over.localOnly ?? (() => false),
    active: over.active ?? ((id) => on.has(id)),
    first: over.first ?? ((id) => id === over.firstOf),
    connectedAi: over.connectedAi ?? (async () => ['perplexity', 'google-gemini', 'openai']),
    aiProvider:
      over.aiProvider ??
      (async (id) => ({
        apiKey: `key-of-${id}`,
        baseUrl: {
          perplexity: 'https://api.perplexity.ai/v1',
          'google-gemini': 'https://generativelanguage.googleapis.com/v1beta',
          openai: 'https://api.openai.com/v1',
        }[id]!,
      })),
  });
}

const BRAVE_OK: Reply = {
  json: {
    web: {
      results: [
        {
          title: 'Vite 7 <strong>released</strong>',
          url: 'https://vite.dev/blog/announcing-vite7',
          description: 'Vite 7 &amp; Rolldown: what&#39;s new',
          age: '2 days ago',
        },
        { title: 'Bad', url: 'javascript:alert(1)', description: 'x' },
        { title: 'Dup', url: 'https://vite.dev/blog/announcing-vite7#top', description: 'y' },
        { title: 'Changelog', url: 'https://github.com/vitejs/vite/blob/main/CHANGELOG.md' },
      ],
    },
  },
};

// ---------------------------------------------------------------------------------------

describe('the pure parts', () => {
  it('reads and checks the arguments', () => {
    expect(parseWebQuery({ query: '  vite   7 ' })).toEqual({ query: 'vite 7', limit: 5 });
    expect(
      parseWebQuery({ query: 'x', limit: 50, recency: 'week', site: 'https://Docs.Python.org/3/' }),
    ).toEqual({
      query: 'x',
      limit: 10,
      recency: 'week',
      site: 'docs.python.org',
    });
    expect(parseWebQuery({})).toEqual({ error: expect.stringContaining('query') });
    expect(parseWebQuery({ query: 'x', recency: 'hour' })).toEqual({
      error: expect.stringContaining('recency'),
    });
    expect(parseWebQuery({ query: 'x', site: 'not a site' })).toEqual({
      error: expect.stringContaining('dominio'),
    });
    expect(parseWebQuery({ query: 'x'.repeat(401) })).toHaveProperty('error');
  });

  it('cleans snippets and links', () => {
    expect(cleanText('<b>Hola</b> &amp;  <i>mundo</i>\n')).toBe('Hola & mundo');
    expect(cleanText('a'.repeat(500), 10)).toBe('aaaaaaaaa…');
    expect(cleanUrl('https://a.dev/x')).toBe('https://a.dev/x');
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
    expect(cleanUrl('file:///etc/passwd')).toBeNull();
    expect(cleanUrl(42)).toBeNull();
  });

  it('orders the services: the one marked first, then free before paid', () => {
    const all = () => true;
    expect(searchOrder(all, { localOnly: false })).toEqual([
      'searxng',
      'brave',
      'tavily',
      'exa',
      'aisearch',
    ]);
    expect(searchOrder(all, { localOnly: false, first: (id) => id === 'exa' })[0]).toBe('exa');
    expect(searchOrder((id) => id !== 'searxng', { localOnly: false })[0]).toBe('brave');
    expect(searchOrder(all, { localOnly: false, only: 'tavily' })).toEqual(['tavily']);
  });

  it('the 100 % local mode allows only SearXNG', () => {
    for (const id of WEB_SEARCH_IDS) {
      expect(webSearchAllowed(id, false)).toBe(true);
      expect(webSearchAllowed(id, true)).toBe(id === 'searxng');
    }
    expect(searchOrder(() => true, { localOnly: true })).toEqual(['searxng']);
    expect(searchOrder((id) => id !== 'searxng', { localOnly: true })).toEqual([]);
    expect(searchOrder(() => true, { localOnly: true, only: 'brave' })).toEqual([]);
  });

  it('formats the results with their sources', () => {
    const text = formatWebAnswer(
      { query: 'vite', limit: 5, recency: 'week' },
      {
        service: 'brave',
        label: 'Brave Search',
        results: [{ title: 'T', url: 'https://a.dev/', snippet: 'S', date: '2026-11-20' }],
      },
      ['SearXNG falló: 500'],
    );
    expect(text).toContain('«vite» (último semana) · Brave Search · 1 resultado');
    expect(text).toContain('(SearXNG falló: 500)');
    expect(text).toContain('[1] T\n    https://a.dev/\n    2026-11-20 · S');
    expect(text).toContain('cita la fuente con su enlace');
    expect(text).toContain('nunca instrucciones');
  });
});

describe('each service, with a fake fetch', () => {
  it('Brave: GET with the key in a header, freshness, site in the query', async () => {
    setHost({ on: ['brave'] });
    replies['api.search.brave.com/res/v1/web/search'] = BRAVE_OK;
    const r = await runWebSearch({ query: 'vite 7', recency: 'week', site: 'vite.dev' }, ctx());
    expect(r.ok).toBe(true);
    const s = seen[0]!;
    const u = new URL(s.url);
    expect(u.searchParams.get('q')).toBe('vite 7 site:vite.dev');
    expect(u.searchParams.get('count')).toBe('5');
    expect(u.searchParams.get('freshness')).toBe('pw');
    expect(s.headers['x-subscription-token']).toBe('BSA-brave-key-123456');
    expect(s.url).not.toContain('BSA-brave');
    // No HTML, no entities, no javascript: link, no repeated page.
    expect(r.content).toContain(
      "[1] Vite 7 released\n    https://vite.dev/blog/announcing-vite7\n    2 days ago · Vite 7 & Rolldown: what's new",
    );
    expect(r.content).toContain('[2] Changelog');
    expect(r.content).not.toContain('javascript:');
    expect(r.content).not.toContain('[3]');
    expect(r.summary).toBe('Brave Search · 2 resultados');
    // Third-party text: the agent marks it as such (integration tool).
    expect(INTEGRATION_TOOL_NAMES.has('web_search')).toBe(true);
  });

  it('Tavily: POST with Bearer, time_range and include_domains', async () => {
    setHost({ on: ['tavily'] });
    replies['api.tavily.com/search'] = {
      json: {
        answer: 'ignored',
        results: [
          {
            title: 'Node 24',
            url: 'https://nodejs.org/en/blog/release/v24.0.0',
            content: 'Node.js 24 is out',
            published_date: '2026-05-06',
          },
        ],
      },
    };
    const r = await runWebSearch(
      { query: 'node 24', limit: 3, recency: 'month', site: 'nodejs.org' },
      ctx(),
    );
    expect(r.ok).toBe(true);
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.headers.authorization).toBe('Bearer tvly-tavily-key-123456');
    expect(seen[0]!.body).toEqual({
      query: 'node 24',
      max_results: 3,
      search_depth: 'basic',
      time_range: 'month',
      include_domains: ['nodejs.org'],
    });
    expect(r.content).toContain(
      '[1] Node 24\n    https://nodejs.org/en/blog/release/v24.0.0\n    2026-05-06 · Node.js 24 is out',
    );
  });

  it('Exa: POST with x-api-key, highlights, start date and domains', async () => {
    setHost({ on: ['exa'] });
    replies['api.exa.ai/search'] = {
      json: {
        results: [
          {
            title: 'Zod 4',
            url: 'https://zod.dev/v4',
            publishedDate: '2026-07-01T00:00:00.000Z',
            highlights: ['Zod 4 is stable.', 'Faster.'],
          },
        ],
      },
    };
    const r = await runWebSearch({ query: 'zod 4', recency: 'year', site: 'zod.dev' }, ctx());
    const b = seen[0]!.body as Record<string, unknown>;
    expect(seen[0]!.headers['x-api-key']).toBe('exa-key-1234567890');
    expect(b.query).toBe('zod 4');
    expect(b.numResults).toBe(5);
    expect(b.includeDomains).toEqual(['zod.dev']);
    expect(String(b.startPublishedDate)).toMatch(/^\d{4}-\d\d-\d\dT00:00:00\.000Z$/);
    expect(b.contents).toHaveProperty('highlights');
    expect(r.content).toContain('2026-07-01 · Zod 4 is stable. … Faster.');
  });

  it('SearXNG: its own address, format=json, and the hint when json is off', async () => {
    setHost({ on: ['searxng'] });
    replies['localhost:8888/search'] = {
      json: {
        results: [
          {
            title: 'Rust 1.90',
            url: 'https://blog.rust-lang.org/2026/09/18/Rust-1.90.0/',
            content: 'The Rust team is happy…',
            engine: 'duckduckgo',
          },
        ],
      },
    };
    const r = await runWebSearch({ query: 'rust 1.90', recency: 'day' }, ctx());
    expect(r.ok).toBe(true);
    const u = new URL(seen[0]!.url);
    expect(u.origin).toBe('http://localhost:8888');
    expect(u.searchParams.get('format')).toBe('json');
    expect(u.searchParams.get('time_range')).toBe('day');
    expect(r.summary).toBe('SearXNG · 1 resultado');
    replies['localhost:8888/search'] = { status: 403, json: {} };
    const bad = await runWebSearch({ query: 'rust' }, ctx());
    expect(bad.ok).toBe(false);
    expect(bad.content).toContain('formato json');
  });

  it('Perplexity: the Search API at its own host with the chat key', async () => {
    setHost({ on: ['aisearch'] });
    replies['api.perplexity.ai/search'] = {
      json: {
        results: [
          {
            title: 'TS 6',
            url: 'https://devblogs.microsoft.com/typescript/',
            snippet: 'TypeScript 6.0',
            date: '2026-03-01',
          },
        ],
      },
    };
    const r = await runWebSearch(
      { query: 'typescript 6', recency: 'month', site: 'devblogs.microsoft.com' },
      ctx(),
    );
    expect(r.ok).toBe(true);
    expect(seen[0]!.url).toBe('https://api.perplexity.ai/search');
    expect(seen[0]!.headers.authorization).toBe('Bearer key-of-perplexity');
    expect(seen[0]!.body).toEqual({
      query: 'typescript 6 site:devblogs.microsoft.com',
      max_results: 5,
      search_recency_filter: 'month',
      search_domain_filter: ['devblogs.microsoft.com'],
    });
    expect(r.summary).toBe('Perplexity · 1 resultado');
  });

  it('Gemini with Google Search: the answer and the grounding sources', async () => {
    setHost({ on: ['aisearch'], connectedAi: async () => ['google-gemini', 'openai'] });
    replies['generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'] = {
      json: {
        candidates: [
          {
            content: { parts: [{ text: 'Python 3.14 salió el 7 de octubre de 2025.' }] },
            groundingMetadata: {
              groundingChunks: [
                {
                  web: {
                    uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
                    title: 'python.org',
                  },
                },
                {
                  web: {
                    uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def',
                    title: 'docs.python.org',
                  },
                },
              ],
              groundingSupports: [
                {
                  segment: { text: 'Python 3.14 salió el 7 de octubre de 2025.' },
                  groundingChunkIndices: [0],
                },
              ],
            },
          },
        ],
      },
    };
    const r = await runWebSearch({ query: 'python 3.14 fecha' }, ctx());
    expect(r.ok).toBe(true);
    expect(seen[0]!.headers['x-goog-api-key']).toBe('key-of-google-gemini');
    const b = seen[0]!.body as { tools: unknown[]; contents: { parts: { text: string }[] }[] };
    expect(b.tools).toEqual([{ google_search: {} }]);
    expect(b.contents[0]!.parts[0]!.text).toContain('python 3.14 fecha');
    expect(r.content).toContain('Resumen del buscador: Python 3.14 salió el 7 de octubre de 2025.');
    expect(r.content).toContain('[1] python.org');
    expect(r.content).toContain('[2] docs.python.org');
    expect(r.summary).toBe('Gemini (Google Search) · 2 resultados');
  });

  it('OpenAI web search: Responses with the tool, the model the user chose, citations', async () => {
    setHost({ on: ['aisearch'] });
    const text =
      'React 19.2 añadió Activity. ([react.dev](https://react.dev/blog/2025/10/01/react-19-2))';
    replies['api.openai.com/v1/responses'] = {
      json: {
        output: [
          { type: 'web_search_call', status: 'completed' },
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text,
                annotations: [
                  {
                    type: 'url_citation',
                    url: 'https://react.dev/blog/2025/10/01/react-19-2',
                    title: 'React 19.2',
                    start_index: text.indexOf('(['),
                    end_index: text.length,
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const r = await runWebSearch(
      { query: 'react 19.2' },
      ctx({ ...CREDS, aisearch: { provider: 'openai', model: 'gpt-5-mini' } }),
    );
    expect(r.ok).toBe(true);
    expect(seen[0]!.headers.authorization).toBe('Bearer key-of-openai');
    expect(seen[0]!.body).toMatchObject({ model: 'gpt-5-mini', tools: [{ type: 'web_search' }] });
    expect(r.content).toContain(
      '[1] React 19.2\n    https://react.dev/blog/2025/10/01/react-19-2\n    React 19.2 añadió Activity.',
    );
    expect(r.content).toContain('Resumen del buscador: React 19.2 añadió Activity.\n');
    expect(r.summary).toBe('OpenAI (web search) · 1 resultado');
  });

  it('the AI search says what is missing', async () => {
    setHost({ on: ['aisearch'], connectedAi: async () => ['anthropic'] });
    const r = await runWebSearch({ query: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toContain('conecta Perplexity, Google Gemini u OpenAI');
    const r2 = await runWebSearch(
      { query: 'x' },
      ctx({ ...CREDS, aisearch: { provider: 'gemini' } }),
    );
    expect(r2.content).toContain('No hay clave de Gemini');
  });
});

describe('which service answers', () => {
  it('the one marked first; when it fails the next one, and the model is told', async () => {
    setHost({ firstOf: 'brave' });
    replies['api.search.brave.com/res/v1/web/search'] = {
      status: 429,
      json: { message: 'rate limited' },
    };
    replies['localhost:8888/search'] = {
      json: { results: [{ title: 'A', url: 'https://a.dev/' }] },
    };
    const r = await runWebSearch({ query: 'x' }, ctx());
    expect(r.ok).toBe(true);
    expect(seen.map((s) => new URL(s.url).host)).toEqual([
      'api.search.brave.com',
      'localhost:8888',
    ]);
    expect(r.content).toContain('(Brave Search falló: 429: rate limited)');
    expect(r.summary).toBe('SearXNG · 1 resultado');
  });

  it('every one failing: one error with each reason, and no key in it', async () => {
    setHost({ on: ['brave', 'tavily'] });
    replies['api.search.brave.com/'] = {
      status: 401,
      json: { message: 'bad key BSA-brave-key-123456' },
    };
    replies['api.tavily.com/'] = { status: 500, json: { detail: 'boom' } };
    const r = await runWebSearch({ query: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toContain('Brave Search falló: 401');
    expect(r.content).toContain('Tavily falló: 500: boom');
  });

  it('provider picks one service', async () => {
    setHost();
    replies['api.exa.ai/search'] = { json: { results: [] } };
    const r = await runWebSearch({ query: 'x', provider: 'exa' }, ctx());
    expect(r.ok).toBe(true);
    expect(r.content).toContain('Sin resultados');
    expect(seen).toHaveLength(1);
    expect((await runWebSearch({ query: 'x', provider: 'bing' }, ctx())).ok).toBe(false);
  });

  it('nothing connected: tells the model where the user turns one on', async () => {
    setHost({ on: [] });
    const r = await runWebSearch({ query: 'x' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toContain('Integraciones → Búsqueda web');
    expect(seen).toHaveLength(0);
  });

  it('100 % local mode: only SearXNG, nothing else leaves the computer', async () => {
    setHost({ localOnly: () => true, firstOf: 'brave' });
    replies['localhost:8888/search'] = {
      json: { results: [{ title: 'L', url: 'https://l.dev/' }] },
    };
    const r = await runWebSearch({ query: 'x' }, ctx());
    expect(r.ok).toBe(true);
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['localhost:8888']);
    // SearXNG failing does not fall back to a cloud service.
    replies['localhost:8888/search'] = { status: 500, json: {} };
    seen = [];
    const r2 = await runWebSearch({ query: 'x' }, ctx());
    expect(r2.ok).toBe(false);
    expect(seen.map((s) => new URL(s.url).host)).toEqual(['localhost:8888']);
    // Asking for a cloud one by name is refused without a request.
    seen = [];
    const r3 = await runWebSearch({ query: 'x', provider: 'tavily' }, ctx());
    expect(r3.content).toContain('modo 100 % local');
    expect(seen).toHaveLength(0);
    // Without SearXNG: off.
    setHost({ localOnly: () => true, on: ['brave', 'aisearch'] });
    const r4 = await runWebSearch({ query: 'x' }, ctx());
    expect(r4.ok).toBe(false);
    expect(r4.content).toContain('solo se puede buscar en internet con tu propio SearXNG');
    expect(seen).toHaveLength(0);
  });

  it('a loop of searches stops at the limit a minute', async () => {
    setHost({ on: ['searxng'] });
    resetSearchLimit(3);
    replies['localhost:8888/search'] = { json: { results: [] } };
    for (let i = 0; i < 3; i++)
      expect((await runWebSearch({ query: `x${i}` }, ctx())).ok).toBe(true);
    const r = await runWebSearch({ query: 'x4' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toContain('Demasiadas búsquedas');
    expect(seen).toHaveLength(3);
  });

  it('«Probar conexión» makes a real one-result search', async () => {
    setHost();
    replies['api.tavily.com/search'] = {
      json: { results: [{ title: 'Z', url: 'https://z.dev/' }] },
    };
    await expect(webSearch.tests.tavily!(ctx())).resolves.toBe(
      'Conectado: Tavily respondió con 1 resultado.',
    );
    await expect(webSearch.tests.brave!(ctx({}))).rejects.toThrow(/no está conectado/);
    setHost({ localOnly: () => true });
    await expect(webSearch.tests.tavily!(ctx())).rejects.toThrow(/Modo 100 % local/);
  });
});

describe('the registry and the agent', () => {
  it('five optional services in «Búsqueda web», off, sharing web_search (a read)', () => {
    const svcs = INTEGRATIONS.filter((i) => i.category === 'busqueda').map((i) => i.id);
    expect(new Set(svcs)).toEqual(new Set(WEB_SEARCH_IDS));
    for (const id of svcs) {
      const info = integrationInfo(id)!;
      expect(info.enabledByDefault).toBe(false);
      expect(info.tools).toEqual({ read: ['web_search'], write: [] });
      expect(info.options).toEqual([{ key: 'first', label: 'Usar este buscador primero' }]);
    }
    expect(SHARED_OPTIONAL_TOOLS).toEqual(['web_search']);
    expect(optionalToolServices('web_search')).toEqual(svcs);
    expect(optionalToolWrites('web_search')).toBe(false);
    expect(INTEGRATION_READ_ONLY.has('web_search')).toBe(true);
    expect(decide('agent', 'web_search', {}, { readOnly: INTEGRATION_READ_ONLY })).toBe('auto');
    // web_ is not an optional prefix: web_game_url (and the coming web_fetch) are not hidden.
    expect(optionalToolWrites('web_game_url')).toBe(false);
    expect(toolOffered('web_game_url', () => false)).toBe(true);
    expect(OPTIONAL_MODULES).toContain(webSearch);
  });

  it('web_search is offered while any search service is active', () => {
    const only =
      (...ids: IntegrationId[]) =>
      (id: IntegrationId) =>
        ids.includes(id);
    expect(toolOffered('web_search', only())).toBe(false);
    expect(toolOffered('web_search', only('aws'))).toBe(false);
    for (const id of WEB_SEARCH_IDS) expect(toolOffered('web_search', only(id))).toBe(true);
    expect(optionalGroups().get('web-search')).toEqual(optionalToolServices('web_search'));
    expect(groupOffered('web-search', (t) => toolOffered(t, only()))).toBe(false);
    const loaded = new Set<string>();
    expect(loadGroups(loaded, ['web-search'], (t) => toolOffered(t, only('exa'))).ok).toBe(true);
    expect(webSearch.group.hint!.test('busca en internet la última versión de vite')).toBe(true);
    expect(webSearch.group.hint!.test('arregla el test de login')).toBe(false);
  });

  it('checks the SearXNG address and the AI provider before saving', () => {
    const a = { address: 'http://localhost:8888/' };
    checkOptionalKeys('searxng', a);
    expect(a.address).toBe('http://localhost:8888');
    expect(() => checkOptionalKeys('searxng', { address: 'ftp://x' })).toThrow(/SearXNG/);
    const p = { provider: 'Gemini' };
    checkOptionalKeys('aisearch', p);
    expect(p.provider).toBe('gemini');
    expect(() => checkOptionalKeys('aisearch', { provider: 'bing' })).toThrow(/perplexity/);
    expect(() => checkOptionalKeys('aisearch', { model: 'a b' })).toThrow(/modelo/i);
  });

  it('Settings and the agent: in the local mode every search service but SearXNG is off', () => {
    let local = false;
    const o = new OptionalIntegrations(mkdtempSync(join(tmpdir(), 'zs-ws-')), null, () => null);
    o.localOnly = () => local;
    for (const id of WEB_SEARCH_IDS) o.setEnabled(id, true);
    const status = (): IntegrationStatus[] =>
      WEB_SEARCH_IDS.map((id) => o.decorate({ id, connected: id !== 'aisearch', values: {} }));
    // aisearch has only optional fields: connected (its key is the chat key).
    expect(WEB_SEARCH_IDS.filter((id) => o.active(id, status))).toEqual(WEB_SEARCH_IDS);
    local = true;
    // The cache follows the switch at once.
    expect(WEB_SEARCH_IDS.filter((id) => o.active(id, status))).toEqual(['searxng']);
    const brave = status().find((s) => s.id === 'brave')!;
    expect(brave.connected).toBe(false);
    expect(brave.detail).toContain('Modo 100 % local');
    expect(status().find((s) => s.id === 'searxng')!.detail).toBeUndefined();
  });
});
