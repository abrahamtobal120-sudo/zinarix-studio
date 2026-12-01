/**
 * 2.5b: web_fetch(url) — reads a web page as text without the visible browser.
 *
 * First a plain HTTP request (with the cloud-metadata guard of http_request) and the
 * readability pick of shared/webFetch.ts. A page that is drawn by JavaScript (almost no text in
 * its HTML) is read again in a hidden, isolated browser window (webFetchRender.ts), injected
 * here so tests run without Electron.
 *
 * Permission is per site, the same unit as the built-in browser: the agent asks before the
 * first read of a site, and "Always" covers the browser and web_fetch alike. A redirect to a
 * site that was not approved is not followed: the model gets the address and must ask.
 */
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import type { ToolDefinition } from '@omni/shared';
import {
  charsetOf,
  contentKind,
  formatFetched,
  parseWebFetchArgs,
  plainDoc,
  readable,
  siteOfUrl,
  type FetchedDoc,
  type WebFetchArgs,
} from '../shared/webFetch.js';
import { assertNotMetadata, guardedLookup } from './system.js';

export const WEB_FETCH_TOOL: ToolDefinition = {
  name: 'web_fetch',
  description:
    'Read a web page (or a JSON / text URL) as clean text, without opening the visible browser: the main content as Markdown (headings, lists, code blocks, tables, links), with title, author and date. Pages that need JavaScript are read in a hidden isolated browser. Long pages come in parts: call again with "start". The user approves each new site once. Use it to read documentation, changelogs, issues, articles or a web_search result.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s) address of the page' },
      start: {
        type: 'integer',
        description: 'Character of the page text to start from (for the next part of a long page)',
      },
      max_chars: {
        type: 'integer',
        description: 'Characters of text to return (default 20000, max 100000)',
      },
      render: {
        type: 'string',
        enum: ['auto', 'always', 'never'],
        description:
          'Hidden browser: "auto" (default) only when the plain read finds no text, "always", or "never"',
      },
    },
    required: ['url'],
  },
};

export const WEB_FETCH_PROMPT_PART =
  '- web_fetch: read a web page as text without the visible browser (docs, changelogs, issues, articles, the results of web_search). The user approves each new site once. Prefer it to browser_open when you only need to read; use the browser to click, type or sign in. Cite the URL you read.';

/** What a page may weigh, compressed or not (a hostile server cannot exhaust memory). */
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 30_000;
/** Reads per minute (a looping model should not hammer a site). */
const RATE = 30;
/** Pages kept for the next part of a long page. */
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_SIZE = 20;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Safari/537.36 ZinarixStudio';

export interface RenderedPage {
  url: string;
  html: string;
}

export interface RenderOpts {
  /** The site of a navigation the page tries (a redirect, a script): may it go there? */
  allowSite(site: string): boolean;
  signal: AbortSignal;
}

export interface WebFetchDeps {
  /** Sites the user approved for this conversation (besides the one being read). */
  allowSite(site: string): boolean;
  signal: AbortSignal;
  /** The hidden browser; without it pages that need JavaScript are read as they come. */
  render?: (url: string, opts: RenderOpts) => Promise<RenderedPage>;
}

export interface WebFetchResult {
  ok: boolean;
  content: string;
  summary: string;
}

interface RawResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
}

/** One HTTP(S) exchange, no redirects followed, body decompressed and capped. */
export function httpGet(url: URL, signal: AbortSignal): Promise<RawResponse> {
  return new Promise((res, rej) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        headers: {
          'user-agent': USER_AGENT,
          accept:
            'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.9,*/*;q=0.5',
          'accept-language': 'es,en;q=0.8',
          'accept-encoding': 'gzip, deflate, br',
        },
        lookup: guardedLookup,
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      },
      (resp) => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(resp.headers))
          if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
        const enc = (headers['content-encoding'] ?? '').toLowerCase().trim();
        const stream =
          enc === 'gzip' || enc === 'x-gzip'
            ? resp.pipe(zlib.createGunzip())
            : enc === 'deflate'
              ? resp.pipe(zlib.createInflate())
              : enc === 'br'
                ? resp.pipe(zlib.createBrotliDecompress())
                : resp;
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          res({
            status: resp.statusCode ?? 0,
            statusText: resp.statusMessage ?? '',
            headers,
            body: Buffer.concat(chunks).subarray(0, MAX_BYTES),
            truncated,
          });
        };
        stream.on('data', (d: Buffer) => {
          if (truncated) return;
          chunks.push(d);
          size += d.length;
          if (size > MAX_BYTES) {
            truncated = true;
            resp.destroy();
            finish();
          }
        });
        stream.on('end', finish);
        stream.on('error', (e) => (truncated || size > 0 ? finish() : rej(e)));
        resp.on('error', (e) => (truncated ? finish() : rej(e)));
      },
    );
    req.on('error', rej);
    req.end();
  });
}

function decode(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 2048).toString('latin1');
  const charset = charsetOf(contentType, head);
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

/* ------------------------------------------------------------------- cache and rate */

const cache = new Map<string, { at: number; doc: FetchedDoc }>();
let calls: number[] = [];

function cacheKey(a: WebFetchArgs): string {
  return `${a.render === 'always' ? 'r:' : ''}${a.url}`;
}

function cached(a: WebFetchArgs): FetchedDoc | undefined {
  const hit = cache.get(cacheKey(a));
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(cacheKey(a));
    return undefined;
  }
  return hit.doc;
}

function remember(a: WebFetchArgs, doc: FetchedDoc): void {
  cache.delete(cacheKey(a));
  cache.set(cacheKey(a), { at: Date.now(), doc });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
}

/** For tests: forget the cache and the rate counter. */
export function resetWebFetch(): void {
  cache.clear();
  calls = [];
}

/* ---------------------------------------------------------------------------- fetch */

interface Fetched {
  doc?: FetchedDoc;
  /** A redirect to a site the user has not approved: not followed. */
  blocked?: string;
  error?: string;
}

async function fetchDoc(a: WebFetchArgs, deps: WebFetchDeps): Promise<Fetched> {
  const startSite = siteOfUrl(a.url);
  let url = new URL(a.url);
  let r: RawResponse | null = null;
  for (let hop = 0; ; hop++) {
    await assertNotMetadata(url.hostname);
    r = await httpGet(url, deps.signal);
    const location = r.status >= 300 && r.status < 400 ? r.headers.location : undefined;
    if (!location) break;
    if (hop >= MAX_REDIRECTS)
      return { error: `Demasiadas redirecciones (más de ${MAX_REDIRECTS}).` };
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      return { error: `Redirección a una dirección no válida: ${location}` };
    }
    if (next.protocol !== 'http:' && next.protocol !== 'https:')
      return { error: `Redirección a ${next.protocol}, que web_fetch no lee.` };
    const site = siteOfUrl(next.toString());
    // An approved site may send the read to another one (with the page's own address in
    // the query): that one has to be approved too.
    if (site !== startSite && !deps.allowSite(site)) return { blocked: next.toString() };
    url = next;
  }
  const contentType = r.headers['content-type'] ?? '';
  const text = decode(r.body, contentType);
  const kind = contentKind(contentType, text);
  const base: Omit<FetchedDoc, 'title' | 'text'> = {
    url: url.toString(),
    from: url.toString() !== a.url ? a.url : undefined,
    status: r.status,
    contentType: contentType.split(';')[0]!.trim(),
    kind,
    via: 'fetch',
    note: r.truncated
      ? `the page is larger than ${MAX_BYTES / 1024 / 1024} MB; only its start was read`
      : undefined,
  };
  if (kind === 'pdf')
    return {
      error:
        'Es un PDF: web_fetch lee páginas web y texto. Para leerlo, pide al usuario descargarlo en el proyecto.',
    };
  if (kind === 'binary')
    return {
      error: `No es texto (${base.contentType || 'tipo desconocido'}): web_fetch solo lee páginas web, JSON y texto.`,
    };
  if (kind !== 'html') return { doc: { ...base, title: '', text: plainDoc(kind, text) } };
  const page = readable(text, url.toString());
  return {
    doc: {
      ...base,
      title: page.title,
      byline: page.byline,
      published: page.published,
      siteName: page.siteName,
      description: page.description,
      text: page.text,
      scriptOnly: page.scriptOnly,
    } as FetchedDoc & { scriptOnly: boolean },
  };
}

async function renderDoc(
  a: WebFetchArgs,
  deps: WebFetchDeps,
  prior?: FetchedDoc,
): Promise<FetchedDoc> {
  const startSite = siteOfUrl(a.url);
  const page = await deps.render!(prior?.url ?? a.url, {
    signal: deps.signal,
    allowSite: (site) =>
      site === startSite || site === siteOfUrl(prior?.url ?? '') || deps.allowSite(site),
  });
  const r = readable(page.html, page.url);
  return {
    url: page.url,
    from: page.url !== a.url ? a.url : undefined,
    status: prior?.status ?? 200,
    contentType: 'text/html',
    kind: 'html',
    title: r.title || prior?.title || '',
    byline: r.byline ?? prior?.byline,
    published: r.published ?? prior?.published,
    siteName: r.siteName ?? prior?.siteName,
    description: r.description ?? prior?.description,
    text: r.text,
    via: 'browser',
  };
}

/** web_fetch: one page of a web page's text, for the model. */
export async function webFetch(
  raw: Record<string, unknown>,
  deps: WebFetchDeps,
): Promise<WebFetchResult> {
  let a: WebFetchArgs;
  try {
    a = parseWebFetchArgs(raw);
  } catch (e) {
    return { ok: false, content: (e as Error).message, summary: 'URL no válida' };
  }
  const site = siteOfUrl(a.url);
  const hit = cached(a);
  if (hit)
    return {
      ok: true,
      content: formatFetched(hit, a.start, a.maxChars),
      summary: `${site} · parte desde ${a.start}`,
    };
  const now = Date.now();
  calls = calls.filter((t) => now - t < 60_000);
  if (calls.length >= RATE)
    return {
      ok: false,
      content: `Límite de ${RATE} lecturas por minuto. Espera un momento o lee menos páginas.`,
      summary: 'límite por minuto',
    };
  calls.push(now);

  let doc: FetchedDoc | undefined;
  let renderNote: string | undefined;
  if (a.render === 'always' && deps.render) {
    try {
      await assertNotMetadata(new URL(a.url).hostname);
      doc = await renderDoc(a, deps);
    } catch (e) {
      if (deps.signal.aborted) throw e;
      renderNote = `the hidden browser failed (${(e as Error).message}); read with a plain fetch instead`;
    }
  }
  if (!doc) {
    let got: Fetched;
    try {
      got = await fetchDoc(a, deps);
    } catch (e) {
      if (deps.signal.aborted) throw e;
      const msg = (e as Error).message;
      return { ok: false, content: `No se pudo leer ${a.url}: ${msg}`, summary: msg.slice(0, 80) };
    }
    if (got.blocked)
      return {
        ok: false,
        content: `${a.url} redirects to ${got.blocked}, on a site the user has not approved in this conversation. It was not followed. If you need it, call web_fetch with that URL (the user will be asked).`,
        summary: `redirige a ${siteOfUrl(got.blocked)}`,
      };
    if (got.error) return { ok: false, content: got.error, summary: got.error.slice(0, 80) };
    doc = got.doc!;
    const scriptOnly = (doc as FetchedDoc & { scriptOnly?: boolean }).scriptOnly === true;
    delete (doc as FetchedDoc & { scriptOnly?: boolean }).scriptOnly;
    if (
      doc.kind === 'html' &&
      doc.status < 400 &&
      deps.render &&
      (a.render === 'always' ? !renderNote : a.render === 'auto' && scriptOnly)
    ) {
      try {
        doc = await renderDoc(a, deps, doc);
      } catch (e) {
        if (deps.signal.aborted) throw e;
        renderNote = `the page seems to need JavaScript and the hidden browser failed (${(e as Error).message})`;
      }
    } else if (scriptOnly && a.render !== 'never')
      renderNote = 'the page seems to need JavaScript to show its text; try browser_open';
  }
  if (renderNote) doc = { ...doc, note: [doc.note, renderNote].filter(Boolean).join('; ') };
  if (doc.status >= 400) {
    const shown = formatFetched(doc, 0, 3000);
    return {
      ok: false,
      content: `HTTP ${doc.status}: the page could not be read.\n\n${shown}`,
      summary: `HTTP ${doc.status}`,
    };
  }
  remember(a, doc);
  const words = doc.text.split(/\s+/).filter(Boolean).length;
  return {
    ok: true,
    content: formatFetched(doc, a.start, a.maxChars),
    summary: `${siteOfUrl(doc.url) || site} · ${words} palabras${doc.via === 'browser' ? ' · navegador oculto' : ''}`,
  };
}
