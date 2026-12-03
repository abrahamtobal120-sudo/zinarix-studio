import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage, ToolDefinition } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import {
  charsetOf,
  contentKind,
  formatFetched,
  normalizeFetchUrl,
  parseHtml,
  parseWebFetchArgs,
  readable,
  textOf,
  type FetchedDoc,
} from '../src/shared/webFetch.js';
import { resetWebFetch, webFetch, type RenderOpts } from '../src/main/webFetch.js';
import { Agent, TOOLS } from '../src/main/agent.js';

/** 2.5b: web_fetch reads a page as text without the visible browser. */

const BLOG = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>Cómo usar pnpm | Mi blog</title><meta name="author" content="Ana Pérez">
<meta property="article:published_time" content="2026-05-01T10:00:00Z">
<meta property="og:site_name" content="Mi blog"><style>body{color:red}</style></head><body>
<header class="site-header"><nav><a href="/">Inicio</a><a href="/blog">Blog</a><a href="/about">Acerca</a></nav></header>
<div class="cookie-banner">Usamos cookies para todo <button>Aceptar</button></div>
<div id="wrap"><div class="sidebar"><ul><li><a href="/a">Otro post uno</a><li><a href="/b">Otro post dos</a><li><a href="/c">Otro post tres</a></ul></div>
<div class="post-content"><h1>Cómo usar pnpm</h1>
<p>pnpm es un gestor de paquetes rápido, que ahorra disco, y funciona con monorepos. Lo explico paso a paso &mdash; con ejemplos&nbsp;reales.
<p>Primero instálalo con <code>npm i -g pnpm</code>, luego crea un <a href="/docs/workspace">workspace</a>, y listo.
<pre><code class="language-bash">pnpm install
pnpm -r build &amp;&amp; echo ok</code></pre>
<ul><li>Rápido<li>Estricto<ul><li>sin dependencias fantasma</ul><li>Ahorra disco</ul>
<table><tr><th>Comando<th>Qué hace<tr><td>pnpm add<td>agrega<tr><td>pnpm rm<td>quita</table>
<div class="share-bar"><a href="https://x.com/s">X</a> <a href="https://fb.com/s">Facebook</a> <a href="https://in.com/s">LinkedIn</a></div>
<p>Fin del artículo, con una coma, y otra más para puntuar.</p></div></div>
<footer>© 2026 Mi blog · <a href="/privacy">Privacidad</a></footer><script>track('visita secreta')</script></body></html>`;

const DOCS = `<html><head><title>API Reference — Lib</title></head><body>
<nav class="toc"><a href="#a">Intro</a><a href="#b">Install</a><a href="#c">Usage</a></nav>
<main><h1>API Reference</h1><p>The <code>connect()</code> function opens a connection, retries on failure, and returns a client.</p>
<h2>Options</h2><dl><dt>timeout</dt><dd>Milliseconds before giving up.</dd></dl>
<div class="highlight"><pre data-language="ts"><span>const c = await connect({ timeout: 5 });</span>
<span>c.close();</span></pre></div>
<blockquote>Note: close every client.</blockquote></main>
<aside>Ads here and there</aside></body></html>`;

const SPA = `<!doctype html><html><head><title>App</title><script type="module" src="/app.js"></script></head>
<body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript></body></html>`;

const RENDERED = `<html><head><title>App</title></head><body><div id="root"><main><h1>Panel</h1>
<p>Texto que solo aparece después de correr JavaScript, con varias comas, y bastante largo para contar como contenido.</p></main></div></body></html>`;

describe('the readable text of a page', () => {
  it('keeps the article and drops menus, banners, sidebars, share bars, footers and scripts', () => {
    const p = readable(BLOG, 'https://blog.example.com/pnpm');
    expect(p).toMatchObject({
      title: 'Cómo usar pnpm | Mi blog',
      byline: 'Ana Pérez',
      published: '2026-05-01T10:00:00Z',
      siteName: 'Mi blog',
      lang: 'es',
      article: true,
      scriptOnly: false,
    });
    expect(p.text).toContain('pnpm es un gestor de paquetes rápido');
    expect(p.text).toContain('paso a paso — con ejemplos reales.');
    expect(p.text).toContain('`npm i -g pnpm`');
    expect(p.text).toContain('[workspace](https://blog.example.com/docs/workspace)');
    expect(p.text).toContain('```bash\npnpm install\npnpm -r build && echo ok\n```');
    expect(p.text).toContain('- Rápido\n- Estricto\n  - sin dependencias fantasma\n- Ahorra disco');
    expect(p.text).toContain('| Comando | Qué hace |\n| --- | --- |\n| pnpm add | agrega |');
    expect(p.text).toContain('Fin del artículo');
    for (const gone of [
      'Inicio',
      'cookies',
      'Otro post',
      'Facebook',
      'Privacidad',
      'track(',
      'color:red',
    ])
      expect(p.text).not.toContain(gone);
    // The title is given apart, not repeated as the first heading.
    expect(p.text.startsWith('pnpm es')).toBe(true);
  });

  it('uses <main> on documentation pages, with code blocks, definitions and quotes', () => {
    const p = readable(DOCS, 'https://lib.dev/api');
    expect(p.article).toBe(true);
    expect(p.text).toContain('The `connect()` function opens a connection');
    expect(p.text).toContain('## Options');
    expect(p.text).toContain('**timeout**\nMilliseconds before giving up.');
    expect(p.text).toContain('```ts\nconst c = await connect({ timeout: 5 });\nc.close();\n```');
    expect(p.text).toContain('> Note: close every client.');
    expect(p.text).not.toContain('Ads here');
    expect(p.text).not.toContain('Install');
  });

  it('notices a page drawn by JavaScript', () => {
    expect(readable(SPA, 'https://app.example.com').scriptOnly).toBe(true);
    expect(readable(RENDERED, 'https://app.example.com').scriptOnly).toBe(false);
  });

  it('parses broken HTML without throwing', () => {
    const root = parseHtml(
      '<div><p>uno<p>dos</div></span><li>x<b>negrita<i>mal</b> fin &copy &amp; &#233;&#x41; &bogus;',
    );
    expect(textOf(root).replace(/\s+/g, ' ').trim()).toBe(
      'uno dos xnegritamal fin &copy & éA &bogus;',
    );
    expect(() =>
      readable('<<<>>><a href="javascript:alert(1)">x</a><', 'https://a.b'),
    ).not.toThrow();
    // Links that are not http(s) lose their target.
    expect(
      readable(
        '<main><p>Haz <a href="javascript:alert(1)">clic aquí</a> para seguir leyendo este texto largo.</p></main>',
        'https://a.b',
      ).text,
    ).toBe('Haz clic aquí para seguir leyendo este texto largo.');
  });
});

describe('arguments, content types and paging', () => {
  it('reads http(s) URLs only and fills in the scheme', () => {
    expect(normalizeFetchUrl('example.com/a#parte')).toBe('https://example.com/a');
    expect(normalizeFetchUrl('localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(normalizeFetchUrl('127.0.0.1:8080')).toBe('http://127.0.0.1:8080/');
    expect(() => normalizeFetchUrl('file:///etc/passwd')).toThrow(/http\(s\)/);
    expect(() => normalizeFetchUrl('ftp://x.org/a')).toThrow(/http\(s\)/);
    expect(() => normalizeFetchUrl('mejor framework web')).toThrow(/web_search/);
    expect(() => normalizeFetchUrl('https://yo:clave@x.org')).toThrow(/contraseña/);
    expect(parseWebFetchArgs({ url: 'x.org', start: -5, max_chars: 10, render: 'maybe' })).toEqual({
      url: 'https://x.org/',
      start: 0,
      maxChars: 1000,
      render: 'auto',
    });
    expect(parseWebFetchArgs({ url: 'x.org', max_chars: 1e9 }).maxChars).toBe(100_000);
  });

  it('tells HTML, JSON, text, PDF and binary apart, and finds the charset', () => {
    expect(contentKind('text/html; charset=utf-8', '')).toBe('html');
    expect(contentKind('application/vnd.api+json', '{}')).toBe('json');
    expect(contentKind('application/rss+xml', '<rss>')).toBe('xml');
    expect(contentKind('text/markdown', '# x')).toBe('text');
    expect(contentKind('application/pdf', '%PDF')).toBe('pdf');
    expect(contentKind('image/png', '')).toBe('binary');
    expect(contentKind('', '<!DOCTYPE html><html>')).toBe('html');
    expect(charsetOf('text/html; charset=ISO-8859-1', '')).toBe('iso-8859-1');
    expect(charsetOf('text/html', '<meta charset="windows-1252">')).toBe('windows-1252');
    expect(charsetOf('', '')).toBe('utf-8');
  });

  it('pages a long text at paragraph breaks and says where to go on', () => {
    const text = Array.from({ length: 50 }, (_, i) => `Párrafo ${i} ${'palabra '.repeat(40)}`).join(
      '\n\n',
    );
    const doc: FetchedDoc = {
      url: 'https://x.org/',
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      title: 'Largo',
      text,
      via: 'fetch',
    };
    const first = formatFetched(doc, 0, 5000);
    const next = Number(/start=(\d+)/.exec(first)![1]);
    expect(next).toBeLessThanOrEqual(5000);
    expect(text.slice(next - 2, next)).toBe('\n\n');
    expect(first).toContain(`characters 0–${next} of ${text.length}`);
    const last = formatFetched(doc, text.length - 100, 5000);
    expect(last).toContain(`of ${text.length})`);
    expect(last).not.toContain('start=');
    expect(formatFetched(doc, text.length + 5, 5000)).toContain('nothing after character');
  });
});

/* --------------------------------------------------------------- a real local server */

let server: http.Server;
let port: number;
let hits: Record<string, number> = {};
const LONG = `<html><head><title>Largo</title></head><body><main>${Array.from(
  { length: 300 },
  (_, i) => `<p>Párrafo número ${i}, con texto suficiente, y comas, para llenar la página.</p>`,
).join('')}</main></body></html>`;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    hits[path] = (hits[path] ?? 0) + 1;
    const html = (body: string, extra: Record<string, string> = {}) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...extra });
      res.end(body);
    };
    switch (path) {
      case '/blog':
        return html(BLOG);
      case '/gzip':
        res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
        return res.end(gzipSync(Buffer.from(DOCS)));
      case '/latin1':
        res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' });
        return res.end(
          Buffer.from(
            '<main><p>Canción con eñe, acentos y más texto para que cuente como contenido real.</p></main>',
            'latin1',
          ),
        );
      case '/data.json':
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"name":"zinarix","tags":["a","b"]}');
      case '/move':
        res.writeHead(301, { location: '/blog' });
        return res.end();
      case '/away':
        res.writeHead(302, { location: `http://localhost:${port}/blog` });
        return res.end();
      case '/missing':
        res.writeHead(404, { 'content-type': 'text/html' });
        return res.end('<main><p>No existe esta página, revisa la dirección.</p></main>');
      case '/file.pdf':
        res.writeHead(200, { 'content-type': 'application/pdf' });
        return res.end('%PDF-1.7');
      case '/spa':
        return html(SPA);
      case '/long':
        return html(LONG);
      case '/agent':
        return html('<main><p>Página que lee el agente, con texto suficiente, y comas.</p></main>');
      default:
        res.writeHead(404);
        return res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
  resetWebFetch();
  hits = {};
});

const base = () => `http://127.0.0.1:${port}`;
const deps = (extra: Partial<Parameters<typeof webFetch>[1]> = {}) => ({
  allowSite: () => false,
  signal: new AbortController().signal,
  ...extra,
});

describe('web_fetch against a local server', () => {
  it('reads a page as clean text with its title, author and date', async () => {
    const r = await webFetch({ url: `${base()}/blog` }, deps());
    expect(r.ok).toBe(true);
    expect(r.content).toContain(`URL: ${base()}/blog`);
    expect(r.content).toContain('Title: Cómo usar pnpm | Mi blog');
    expect(r.content).toContain('Site: Mi blog · Author: Ana Pérez · Published: 2026-05-01');
    expect(r.content).toContain('Read with: plain fetch · text/html');
    expect(r.content).toContain('```bash\npnpm install');
    expect(r.content).not.toContain('cookies');
    expect(r.summary).toMatch(/^127\.0\.0\.1:\d+ · \d+ palabras$/);
  });

  it('decompresses gzip, decodes Latin-1 and pretty-prints JSON', async () => {
    expect((await webFetch({ url: `${base()}/gzip` }, deps())).content).toContain(
      'The `connect()` function',
    );
    expect((await webFetch({ url: `${base()}/latin1` }, deps())).content).toContain(
      'Canción con eñe',
    );
    const j = await webFetch({ url: `${base()}/data.json` }, deps());
    expect(j.content).toContain('application/json');
    expect(j.content).toContain('{\n  "name": "zinarix",\n  "tags": [');
  });

  it('follows a redirect on the same site and stops at one to another site', async () => {
    const same = await webFetch({ url: `${base()}/move` }, deps());
    expect(same.ok).toBe(true);
    expect(same.content).toContain(`URL: ${base()}/blog\nRedirected from: ${base()}/move`);
    // localhost is another site than 127.0.0.1: not approved, not followed.
    const away = await webFetch({ url: `${base()}/away` }, deps());
    expect(away.ok).toBe(false);
    expect(away.content).toContain(`redirects to http://localhost:${port}/blog`);
    expect(away.content).toContain('call web_fetch with that URL');
    expect(hits['/blog']).toBe(1);
    const allowed = await webFetch(
      { url: `${base()}/away` },
      deps({ allowSite: (s) => s === `localhost:${port}` }),
    );
    expect(allowed.ok).toBe(true);
    expect(allowed.content).toContain(`URL: http://localhost:${port}/blog`);
  });

  it('reports errors, PDFs and the cloud metadata service without reading them', async () => {
    const missing = await webFetch({ url: `${base()}/missing` }, deps());
    expect(missing).toMatchObject({ ok: false, summary: 'HTTP 404' });
    expect(missing.content).toContain('No existe esta página');
    const pdf = await webFetch({ url: `${base()}/file.pdf` }, deps());
    expect(pdf.ok).toBe(false);
    expect(pdf.content).toContain('Es un PDF');
    const meta = await webFetch({ url: 'http://169.254.169.254/latest/meta-data/' }, deps());
    expect(meta.ok).toBe(false);
    expect(meta.content).toContain('metadatos');
    const bad = await webFetch({ url: 'javascript:alert(1)' }, deps());
    expect(bad).toMatchObject({ ok: false, summary: 'URL no válida' });
  });

  it('reads a page drawn by JavaScript in the hidden browser, only when needed', async () => {
    const asked: string[] = [];
    let allow: RenderOpts['allowSite'] | undefined;
    const render = async (url: string, o: RenderOpts) => {
      asked.push(url);
      allow = o.allowSite;
      return { url, html: RENDERED };
    };
    const spa = await webFetch({ url: `${base()}/spa` }, deps({ render }));
    expect(spa.ok).toBe(true);
    expect(spa.content).toContain('Read with: hidden browser');
    expect(spa.content).toContain('Texto que solo aparece después de correr JavaScript');
    expect(spa.summary).toContain('navegador oculto');
    expect(asked).toEqual([`${base()}/spa`]);
    // While it loads, the page may stay on its site, not go to others.
    expect(allow!(`127.0.0.1:${port}`)).toBe(true);
    expect(allow!('evil.example')).toBe(false);
    // A page with text is not rendered; "never" and a missing browser leave a note.
    await webFetch({ url: `${base()}/blog` }, deps({ render }));
    expect(asked).toHaveLength(1);
    resetWebFetch();
    const never = await webFetch({ url: `${base()}/spa`, render: 'never' }, deps({ render }));
    expect(asked).toHaveLength(1);
    expect(never.content).toContain('(no text on this page)');
    resetWebFetch();
    expect((await webFetch({ url: `${base()}/spa` }, deps())).content).toContain(
      'try browser_open',
    );
    const failing = async () => {
      throw new Error('sin GPU');
    };
    resetWebFetch();
    expect((await webFetch({ url: `${base()}/spa` }, deps({ render: failing }))).content).toContain(
      'the hidden browser failed (sin GPU)',
    );
  });

  it('gives a long page in parts, the next ones from memory', async () => {
    const first = await webFetch({ url: `${base()}/long`, max_chars: 4000 }, deps());
    const next = Number(/start=(\d+)/.exec(first.content)![1]);
    expect(first.content).toContain('Párrafo número 0,');
    const second = await webFetch({ url: `${base()}/long`, start: next, max_chars: 4000 }, deps());
    expect(second.content).toContain(`characters ${next}–`);
    expect(second.content).not.toContain('Párrafo número 0,');
    expect(second.summary).toContain(`parte desde ${next}`);
    expect(hits['/long']).toBe(1);
  });

  it('stops at 30 reads a minute', async () => {
    // Different addresses (404 here, but each one is a read): nothing comes from memory.
    for (let i = 0; i < 30; i++)
      expect((await webFetch({ url: `${base()}/nope?n=${i}` }, deps())).summary).toBe('HTTP 404');
    const r = await webFetch({ url: `${base()}/agent?n=x` }, deps());
    expect(r).toMatchObject({ ok: false, summary: 'límite por minuto' });
  });
});

/* ---------------------------------------------------------------------- in the agent */

type Call = { name: string; args: Record<string, unknown> };

function fakeCore(steps: Call[][], seen: { tools: string[][]; results: string[] }) {
  let step = 0;
  let n = 0;
  return {
    async *stream(req: { tools?: ToolDefinition[]; messages: ChatMessage[] }) {
      seen.tools.push((req.tools ?? []).map((t) => t.name));
      const last = req.messages[req.messages.length - 1];
      if (last?.role === 'tool') seen.results.push(String(last.content));
      for (const c of steps[step++] ?? [])
        yield { type: 'tool_call', id: `c${++n}`, name: c.name, argsDelta: JSON.stringify(c.args) };
      yield { type: 'done', stopReason: 'stop' };
    },
  } as unknown as OmniCore;
}

describe('web_fetch in the agent', () => {
  function start(steps: Call[][], answers: string[], mode?: string) {
    const seen = { tools: [] as string[][], results: [] as string[] };
    const events: ChatEventView[] = [];
    // No folder open: web_fetch works without one.
    const agent = new Agent(fakeCore(steps, seen));
    agent.userKitRoot = null;
    agent.webRender = null;
    const say = (content: string) =>
      agent.run({
        conversationId: 'conv',
        userMessage: { role: 'user', content },
        fallbackHistory: [],
        signal: new AbortController().signal,
        emit: (e) => events.push(e),
        ask: () => Promise.resolve((answers.shift() ?? 'approve') as 'approve'),
        ...(mode ? { mode } : {}),
      } as Parameters<Agent['run']>[0]);
    return { say, seen, events };
  }

  it('is a core tool, described in the system prompt', () => {
    expect(TOOLS.some((t) => t.name === 'web_fetch')).toBe(true);
  });

  it('asks once per site; "Always" covers the site, a denial reads nothing', async () => {
    const url = `${base()}/agent`;
    const { say, seen, events } = start(
      [
        [{ name: 'web_fetch', args: { url } }],
        [{ name: 'web_fetch', args: { url: `${base()}/blog` } }],
        [],
        [{ name: 'web_fetch', args: { url: `http://localhost:${port}/agent` } }],
        [],
      ],
      ['always', 'deny'],
    );
    await say('lee esa página');
    expect(seen.tools[0]).toContain('web_fetch');
    const cards = events.filter((e) => e.type === 'tool_approval');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      name: 'web_fetch',
      preview: { url, action: 'leer como texto (sin abrir el navegador)' },
    });
    expect(seen.results[0]).toContain('Página que lee el agente');
    // Third-party text, marked as such.
    expect(seen.results[0]).toMatch(/untrusted|tool:web_fetch/i);
    // Same site, approved "always": no second card.
    expect(seen.results[1]).toContain('Cómo usar pnpm');
    expect(hits['/agent']).toBe(1);
    await say('y esta otra');
    expect(events.filter((e) => e.type === 'tool_approval')).toHaveLength(2);
    expect(seen.results[2]).toContain('denied');
    expect(hits['/agent']).toBe(1);
  });

  it('runs without a card in full access', async () => {
    const { say, seen, events } = start(
      [[{ name: 'web_fetch', args: { url: `${base()}/agent` } }], []],
      [],
      'full',
    );
    await say('lee');
    expect(events.some((e) => e.type === 'tool_approval')).toBe(false);
    expect(seen.results[0]).toContain('Página que lee el agente');
  });
});
