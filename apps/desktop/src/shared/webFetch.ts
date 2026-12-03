/**
 * 2.5b: web_fetch — a web page as readable text, without the visible browser.
 *
 * The pure half (no network, no Electron): a tolerant HTML parser, a readability-style pick of
 * the main content (the article, not the menus, cookie banners and footers around it), the
 * content as light Markdown (headings, lists, code blocks, tables, links), other content types
 * (JSON, plain text, XML), the arguments and the paged answer the model reads.
 *
 * The parser is small on purpose: the app carries no DOM library, and the page only needs to
 * be read, not rendered. It survives unclosed <p>/<li>/<td>, stray end tags, comments,
 * raw-text elements and attributes without quotes.
 */

/* ------------------------------------------------------------------------- arguments */

export type RenderMode = 'auto' | 'always' | 'never';

export interface WebFetchArgs {
  url: string;
  /** Character of the page text where this answer starts (paging). */
  start: number;
  /** Characters of page text in this answer. */
  maxChars: number;
  /** Hidden browser: when the plain fetch finds no text (auto), always, or never. */
  render: RenderMode;
}

export const DEFAULT_MAX_CHARS = 20_000;
export const MAX_MAX_CHARS = 100_000;

/** The URL to read: http(s) only; "example.com/x" gets https://, "localhost:3000" http://. */
export function normalizeFetchUrl(raw: string): string {
  const s = raw.trim();
  if (!s) throw new Error('Falta la URL.');
  if (/\s/.test(s)) throw new Error('web_fetch lee una URL, no busca palabras: usa web_search.');
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(s);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s)
    ? s
    : /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^:/]+:\d+(\/|$)/.test(s)
      ? s
      : `${local ? 'http' : 'https'}://${s}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`URL no válida: ${s}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error(`web_fetch solo lee páginas http(s), no ${url.protocol}`);
  if (url.username || url.password)
    throw new Error('La URL lleva usuario o contraseña: web_fetch no los manda.');
  url.hash = '';
  return url.toString();
}

export function parseWebFetchArgs(a: Record<string, unknown>): WebFetchArgs {
  const url = normalizeFetchUrl(String(a.url ?? ''));
  const start = Math.max(0, Math.floor(Number(a.start ?? 0)) || 0);
  const asked = Math.floor(Number(a.max_chars ?? DEFAULT_MAX_CHARS)) || DEFAULT_MAX_CHARS;
  const maxChars = Math.min(MAX_MAX_CHARS, Math.max(1000, asked));
  const render: RenderMode = a.render === 'always' || a.render === 'never' ? a.render : 'auto';
  return { url, start, maxChars, render };
}

/** Host without "www." — the unit the per-site permission is given for. */
export function siteOfUrl(url: string): string {
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/* --------------------------------------------------------------------------- parser */

export interface El {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  parent: El | null;
}
export type Node = El | string;

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
  'param',
  'keygen',
]);
/** Elements whose content is text up to their end tag, never markup. */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noembed', 'noframes']);
/** Opening one of these closes an open <p> (as browsers do). */
const CLOSES_P = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'div',
  'dl',
  'fieldset',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);
/** Opening the key closes an open element of these (unclosed <li>, <td>, <option>…). */
const AUTO_CLOSE: Record<string, string[]> = {
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr', 'td', 'th'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  option: ['option'],
  thead: ['tbody', 'tfoot'],
  tbody: ['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'],
  tfoot: ['thead', 'tbody', 'tr', 'td', 'th'],
};
/** Auto-closing stops at these (a <li> inside a nested <ul> does not close the outer one). */
const SCOPE = new Set(['ul', 'ol', 'table', 'dl', 'select', 'div', 'section', 'article', 'body']);

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  zwj: '',
  zwnj: '',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  minus: '−',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  lsaquo: '‹',
  rsaquo: '›',
  bull: '•',
  middot: '·',
  deg: '°',
  times: '×',
  divide: '÷',
  plusmn: '±',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  iexcl: '¡',
  iquest: '¿',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  rArr: '⇒',
  le: '≤',
  ge: '≥',
  ne: '≠',
  asymp: '≈',
  infin: '∞',
  check: '✓',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  ouml: 'ö',
  Ouml: 'Ö',
  auml: 'ä',
  Auml: 'Ä',
  szlig: 'ß',
  ccedil: 'ç',
  Ccedil: 'Ç',
  agrave: 'à',
  egrave: 'è',
  igrave: 'ì',
  ograve: 'ò',
  ugrave: 'ù',
  acirc: 'â',
  ecirc: 'ê',
  icirc: 'î',
  ocirc: 'ô',
  ucirc: 'û',
  atilde: 'ã',
  otilde: 'õ',
  ordf: 'ª',
  ordm: 'º',
};

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
      return code === 160 ? ' ' : String.fromCodePoint(code);
    }
    // Named entities need their ";" except the common legacy ones (&amp &lt &gt &nbsp).
    const v = ENTITIES[e];
    if (v === undefined) return m;
    if (!m.endsWith(';') && !/^(amp|lt|gt|nbsp|quot)$/.test(e)) return m;
    return v;
  });
}

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const OPEN = /<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y;

function el(tag: string, attrs: Record<string, string>, parent: El | null): El {
  return { tag, attrs, children: [], parent };
}

/** The page as a tree under a synthetic #root. Never throws. */
export function parseHtml(html: string): El {
  const root = el('#root', {}, null);
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const closeTo = (i: number) => {
    stack.length = i;
  };
  const text = (t: string) => {
    if (!t) return;
    const cur = top();
    const last = cur.children[cur.children.length - 1];
    if (typeof last === 'string') cur.children[cur.children.length - 1] = last + t;
    else cur.children.push(t);
  };
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      text(decodeEntities(html.slice(i)));
      break;
    }
    if (lt > i) text(decodeEntities(html.slice(i, lt)));
    i = lt;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const end = html.indexOf('>', i);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (html[i + 1] === '/') {
      const end = html.indexOf('>', i);
      if (end < 0) break;
      const name = html
        .slice(i + 2, end)
        .trim()
        .split(/\s/)[0]!
        .toLowerCase();
      i = end + 1;
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.tag === name) {
          closeTo(k);
          break;
        }
        // An end tag never closes past a table/list boundary it is not part of.
        if (SCOPE.has(stack[k]!.tag) && name !== 'body' && name !== 'html') break;
      }
      continue;
    }
    OPEN.lastIndex = i;
    const m = OPEN.exec(html);
    if (!m) {
      text('<');
      i += 1;
      continue;
    }
    i = OPEN.lastIndex;
    const tag = m[1]!.toLowerCase();
    const attrs: Record<string, string> = {};
    const rawAttrs = m[2]!.replace(/\/\s*$/, '');
    for (const a of rawAttrs.matchAll(ATTR)) {
      const k = a[1]!.toLowerCase();
      if (!(k in attrs)) attrs[k] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    if (tag === 'html' || tag === 'body' || tag === 'head') {
      // Kept once: their attributes (lang) matter, a second copy does not.
      const found = stack.find((s) => s.tag === tag);
      if (found) {
        Object.assign(found.attrs, attrs);
        continue;
      }
    }
    if (CLOSES_P.has(tag)) {
      const p = stack.findLastIndex((s) => s.tag === 'p');
      if (p > 0 && !stack.slice(p + 1).some((s) => SCOPE.has(s.tag))) closeTo(p);
    }
    const closes = AUTO_CLOSE[tag];
    if (closes) {
      for (let k = stack.length - 1; k > 0; k--) {
        const t = stack[k]!.tag;
        if (closes.includes(t)) {
          closeTo(k);
          break;
        }
        if (SCOPE.has(t) || (tag === 'li' && (t === 'ul' || t === 'ol'))) break;
      }
    }
    const node = el(tag, attrs, top());
    top().children.push(node);
    if (VOID.has(tag) || /\/\s*$/.test(m[2]!)) continue;
    if (RAW.has(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, 'ig');
      close.lastIndex = i;
      const end = close.exec(html);
      const body = html.slice(i, end ? end.index : n);
      if (body)
        node.children.push(tag === 'script' || tag === 'style' ? body : decodeEntities(body));
      i = end ? close.lastIndex : n;
      continue;
    }
    stack.push(node);
  }
  return root;
}

/* -------------------------------------------------------------------------- helpers */

function* walk(node: El): Generator<El> {
  for (const c of node.children)
    if (typeof c !== 'string') {
      yield c;
      yield* walk(c);
    }
}

function find(node: El, pred: (e: El) => boolean): El | undefined {
  for (const e of walk(node)) if (pred(e)) return e;
  return undefined;
}

function findAll(node: El, pred: (e: El) => boolean): El[] {
  const out: El[] = [];
  for (const e of walk(node)) if (pred(e)) out.push(e);
  return out;
}

/** Text of an element, whitespace collapsed. */
export function textOf(node: Node): string {
  if (typeof node === 'string') return node;
  if (node.tag === 'script' || node.tag === 'style') return '';
  let s = '';
  for (const c of node.children) {
    s += textOf(c);
    if (typeof c !== 'string' && BLOCK.has(c.tag)) s += ' ';
  }
  return s.replace(/\s+/g, ' ');
}

function textLength(node: El): number {
  return textOf(node).trim().length;
}

/** Share of the element's text that sits inside links. */
function linkDensity(node: El): number {
  const all = textLength(node);
  if (!all) return 0;
  let linked = 0;
  for (const a of findAll(node, (e) => e.tag === 'a')) {
    const href = a.attrs.href ?? '';
    // Links inside the page (#section) count less: tables of contents are content too.
    linked += textLength(a) * (href.startsWith('#') ? 0.3 : 1);
  }
  return linked / all;
}

function remove(node: El): void {
  const p = node.parent;
  if (!p) return;
  const i = p.children.indexOf(node);
  if (i >= 0) p.children.splice(i, 1);
  node.parent = null;
}

const BLOCK = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
  'br',
]);

/* ---------------------------------------------------------------------- readability */

/** Never page text: code, media, forms, chrome. */
const DROP = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'canvas',
  'iframe',
  'object',
  'embed',
  'video',
  'audio',
  'map',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'dialog',
  'nav',
  'aside',
  'menu',
  'head',
  'link',
  'meta',
  'base',
]);
const DROP_ROLES =
  /^(navigation|banner|contentinfo|complementary|dialog|alertdialog|search|menu|menubar|toolbar|tablist)$/i;
/** Class or id of page chrome (readability's "unlikely candidates"). */
const UNLIKELY =
  /-ad-|\bads?\b|advert|agegate|banner|breadcrumb|combx|comment|community|consent|cookie|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|modal|newsletter|nav|pager|pagination|popup|promo|related|remark|replies|rss|share|shoutbox|sidebar|skip|skyscraper|social|sponsor|subscribe|supplemental|toolbar|tracking|widget|yom-remote/i;
/** ...unless it also says it is the content. */
const MAYBE =
  /and|article|body|column|content|main|shadow|prose|markdown|post|entry|story|docs?\b/i;
const POSITIVE =
  /article|body|content|entry|h-entry|main|page|pagination|post|text|blog|story|prose|markdown|docs?\b|documentation|readme/i;
const NEGATIVE =
  /-ad-|hidden|^hid$| hid$| hid |^hid |banner|combx|comment|com-|contact|footer|gdpr|masthead|media|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i;

function classId(e: El): string {
  return `${e.attrs.class ?? ''} ${e.attrs.id ?? ''}`.trim();
}

function hidden(e: El): boolean {
  if ('hidden' in e.attrs || e.attrs['aria-hidden'] === 'true') return true;
  const style = (e.attrs.style ?? '').replace(/\s+/g, '').toLowerCase();
  return style.includes('display:none') || style.includes('visibility:hidden');
}

/** Removes the page chrome in place. `inContent`: inside <article>/<main> nothing is "unlikely". */
function strip(node: El, inContent = false): void {
  for (const c of [...node.children]) {
    if (typeof c === 'string') continue;
    const content = inContent || c.tag === 'article' || c.tag === 'main' || c.attrs.role === 'main';
    const ci = classId(c);
    const drop =
      DROP.has(c.tag) ||
      hidden(c) ||
      DROP_ROLES.test(c.attrs.role ?? '') ||
      (c.tag === 'header' && !inContent) ||
      (c.tag === 'footer' && !inContent) ||
      (!inContent &&
        !content &&
        c.tag !== 'body' &&
        c.tag !== 'html' &&
        ci !== '' &&
        UNLIKELY.test(ci) &&
        !MAYBE.test(ci) &&
        !find(c, (d) => d.tag === 'h1'));
    if (drop) remove(c);
    else strip(c, content);
  }
}

function classWeight(e: El): number {
  const ci = classId(e);
  if (!ci) return 0;
  let w = 0;
  if (NEGATIVE.test(ci)) w -= 25;
  if (POSITIVE.test(ci)) w += 25;
  return w;
}

const PARAGRAPHS = new Set(['p', 'pre', 'td', 'blockquote', 'dd', 'li']);

/** The element that holds the page's main text (readability's top candidate). */
function mainContent(body: El): { node: El; parts: El[] } {
  const total = textLength(body);
  // 1. The page says where its content is.
  const marked = findAll(
    body,
    (e) =>
      e.tag === 'main' ||
      e.attrs.role === 'main' ||
      e.attrs.itemprop === 'articleBody' ||
      e.attrs.itemprop === 'mainContentOfPage',
  ).filter((e) => textLength(e) >= Math.min(200, total * 0.3));
  const articles = findAll(body, (e) => e.tag === 'article').filter((e) => textLength(e) >= 200);
  const within = (outer: El) => articles.filter((a) => isInside(a, outer));
  if (marked.length) {
    const m = marked[0]!;
    const inner = within(m);
    if (inner.length === 1 && textLength(inner[0]!) >= textLength(m) * 0.5)
      return { node: inner[0]!, parts: [inner[0]!] };
    return { node: m, parts: [m] };
  }
  if (articles.length === 1) return { node: articles[0]!, parts: [articles[0]!] };

  // 2. Score the paragraphs and give the points to their ancestors.
  const score = new Map<El, number>();
  const init = (e: El) => {
    if (score.has(e)) return;
    let s = classWeight(e);
    if (e.tag === 'div' || e.tag === 'article' || e.tag === 'section') s += 5;
    else if (e.tag === 'pre' || e.tag === 'td' || e.tag === 'blockquote') s += 3;
    else if (/^(ol|ul|dl|form|li)$/.test(e.tag)) s -= 3;
    else if (/^h[1-6]$/.test(e.tag)) s -= 5;
    score.set(e, s);
  };
  const paragraphs = findAll(
    body,
    (e) =>
      PARAGRAPHS.has(e.tag) ||
      // A <div> used as a paragraph: only text and inline elements inside.
      (e.tag === 'div' && e.children.every((c) => typeof c === 'string' || !BLOCK.has(c.tag))),
  );
  for (const p of paragraphs) {
    const t = textOf(p).trim();
    if (t.length < 25) continue;
    const points =
      1 + (t.match(/[,，、;]/g)?.length ?? 0) + Math.min(Math.floor(t.length / 100), 3);
    let anc = p.parent;
    for (let level = 0; anc && anc.tag !== '#root' && level < 3; level++, anc = anc.parent) {
      init(anc);
      score.set(anc, score.get(anc)! + points / (level === 0 ? 1 : level * 2));
    }
  }
  let best: El | null = null;
  let bestScore = 0;
  for (const [e, s] of score) {
    const final = s * (1 - linkDensity(e));
    score.set(e, final);
    if (final > bestScore) {
      best = e;
      bestScore = final;
    }
  }
  if (!best || textLength(best) < Math.min(250, total * 0.25)) return { node: body, parts: [body] };
  // A candidate holding a small share of a long text: its parent often holds the rest.
  while (
    best.parent &&
    best.parent.tag !== '#root' &&
    best.parent.tag !== 'body' &&
    textLength(best) < textLength(best.parent) * 0.45 &&
    (score.get(best.parent) ?? 0) >= bestScore * 0.5
  )
    best = best.parent;
  // 3. Siblings that carry content too (an article split into several <div>).
  const parent = best.parent;
  if (!parent) return { node: best, parts: [best] };
  const threshold = Math.max(10, bestScore * 0.2);
  const parts: El[] = [];
  for (const c of parent.children) {
    if (typeof c === 'string') continue;
    if (c === best) parts.push(c);
    else if ((score.get(c) ?? 0) >= threshold) parts.push(c);
    else if (c.tag === 'p') {
      const t = textLength(c);
      const ld = linkDensity(c);
      if ((t > 80 && ld < 0.25) || (t > 0 && t <= 80 && ld === 0 && /\.( |$)/.test(textOf(c))))
        parts.push(c);
    }
  }
  return { node: best, parts };
}

function isInside(inner: El, outer: El): boolean {
  for (let p: El | null = inner; p; p = p.parent) if (p === outer) return true;
  return false;
}

/** Inside the content: lists and boxes that are mostly links (related posts, share bars). */
function cleanContent(node: El): void {
  for (const e of findAll(node, (d) => /^(ul|ol|div|section|table|p)$/.test(d.tag))) {
    if (!e.parent) continue;
    const links = findAll(e, (d) => d.tag === 'a').length;
    const len = textLength(e);
    if (links >= 3 && len < 1500 && linkDensity(e) > 0.65 && !find(e, (d) => d.tag === 'pre'))
      remove(e);
    else if (len === 0 && !find(e, (d) => d.tag === 'img' || d.tag === 'hr')) remove(e);
  }
}

/* ------------------------------------------------------------------------- markdown */

interface Ctx {
  base: string;
  pre: string[];
  list: { ordered: boolean; n: number }[];
}

function absUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function inline(nodes: Node[], ctx: Ctx): string {
  return nodes.map((n) => md(n, ctx)).join('');
}

function block(s: string): string {
  const t = s.trim();
  return t ? `\n\n${t}\n\n` : '';
}

function codeLang(e: El): string {
  const code = e.children.find((c): c is El => typeof c !== 'string' && c.tag === 'code');
  const cls = `${e.attrs.class ?? ''} ${code?.attrs.class ?? ''} ${e.attrs['data-language'] ?? ''}`;
  return (
    /(?:language|lang|highlight-source)-([\w+#-]+)/.exec(cls)?.[1] ?? e.attrs['data-language'] ?? ''
  );
}

function rawText(n: Node): string {
  if (typeof n === 'string') return n;
  if (n.tag === 'br') return '\n';
  const t = n.children.map(rawText).join('');
  // Highlighters put each line in its own block element.
  return (n.tag === 'div' || n.tag === 'p') && t && !t.endsWith('\n') ? `${t}\n` : t;
}

function md(n: Node, ctx: Ctx): string {
  if (typeof n === 'string') return n.replace(/\s+/g, ' ');
  const kids = () => inline(n.children, ctx);
  switch (n.tag) {
    case 'br':
      return '\n';
    case 'hr':
      return '\n\n---\n\n';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const t = kids().replace(/\s+/g, ' ').trim();
      return t ? `\n\n${'#'.repeat(Number(n.tag[1]))} ${t}\n\n` : '';
    }
    case 'pre': {
      const code = rawText(n).replace(/\n+$/, '');
      if (!code.trim()) return '';
      ctx.pre.push(`\`\`\`${codeLang(n)}\n${code}\n\`\`\``);
      return `\n\n\u0000${ctx.pre.length - 1}\u0000\n\n`;
    }
    case 'code':
    case 'kbd':
    case 'samp': {
      const t = textOf(n).trim();
      return t ? `\`${t.replace(/`/g, "'")}\`` : '';
    }
    case 'a': {
      const t = kids().replace(/\s+/g, ' ').trim();
      const href = n.attrs.href ?? '';
      if (!t || href.startsWith('#')) return t;
      const url = absUrl(href, ctx.base);
      if (!url || url === t) return t;
      return `[${t.replace(/[[\]]/g, '')}](${url.replace(/\)/g, '%29').replace(/ /g, '%20')})`;
    }
    case 'img': {
      const alt = (n.attrs.alt ?? '').trim();
      return alt ? `[Imagen: ${alt}]` : '';
    }
    case 'ul':
    case 'ol': {
      ctx.list.push({ ordered: n.tag === 'ol', n: Number(n.attrs.start) || 1 });
      const body = kids();
      ctx.list.pop();
      return ctx.list.length ? `\n${body}` : block(body);
    }
    case 'li': {
      const lvl = ctx.list[ctx.list.length - 1];
      const bullet = lvl?.ordered ? `${lvl.n++}.` : '-';
      const indent = '  '.repeat(Math.max(0, ctx.list.length - 1));
      const body = kids()
        .replace(/\n{2,}/g, '\n')
        .trim()
        .split('\n')
        .map((l, i) => (i === 0 ? l.trim() : `${indent}  ${l.trim()}`))
        .filter((l) => l.trim())
        .join('\n');
      return body ? `\n${indent}${bullet} ${body}` : '';
    }
    case 'blockquote': {
      const t = kids().trim();
      return t
        ? block(
            t
              .split('\n')
              .map((l) => `> ${l.trim()}`.trimEnd())
              .join('\n'),
          )
        : '';
    }
    case 'table':
      return table(n, ctx);
    case 'dt':
      return `\n\n**${kids().replace(/\s+/g, ' ').trim()}**\n`;
    case 'dd':
      return `${kids().trim()}\n`;
    case 'strong':
    case 'b': {
      const t = kids();
      return t.trim() ? `**${t.trim()}**${/\s$/.test(t) ? ' ' : ''}` : t;
    }
    default:
      return BLOCK.has(n.tag) ? block(kids()) : kids();
  }
}

function table(t: El, ctx: Ctx): string {
  const rows = findAll(t, (e) => e.tag === 'tr').filter((r) => {
    // Rows of a nested table belong to that table.
    for (let p = r.parent; p && p !== t; p = p.parent) if (p.tag === 'table') return false;
    return true;
  });
  if (!rows.length) return block(inline(t.children, ctx));
  const cells = rows.map((r) =>
    r.children
      .filter((c): c is El => typeof c !== 'string' && (c.tag === 'td' || c.tag === 'th'))
      .map((c) =>
        inline(c.children, ctx)
          .replace(/\u0000\d+\u0000/g, (m) => ctx.pre[Number(m.slice(1, -1))]!.replace(/\n/g, ' '))
          .replace(/\s+/g, ' ')
          .replace(/\|/g, '\\|')
          .trim(),
      ),
  );
  const width = Math.max(...cells.map((r) => r.length));
  if (width <= 1) return block(cells.map((r) => r[0] ?? '').join('\n\n'));
  const line = (r: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
  const out = [line(cells[0]!), `|${' --- |'.repeat(width)}`, ...cells.slice(1).map(line)];
  return block(out.join('\n'));
}

function toMarkdown(nodes: El[], base: string): string {
  const ctx: Ctx = { base, pre: [], list: [] };
  const raw = nodes.map((n) => md(n, ctx)).join('\n\n');
  const text = raw
    .split('\n')
    .map((l) => {
      const indent = /^ */.exec(l)![0];
      return (
        indent +
        l
          .slice(indent.length)
          .replace(/[ \t ]+/g, ' ')
          .trimEnd()
      );
    })
    .map((l) => (/^\s*([-*>]|\d+\.|\|)/.test(l) ? l : l.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.replace(/\u0000(\d+)\u0000/g, (_, i: string) => ctx.pre[Number(i)]!);
}

/* -------------------------------------------------------------------------- the page */

export interface ReadablePage {
  title: string;
  byline?: string;
  published?: string;
  siteName?: string;
  description?: string;
  lang?: string;
  /** The page text as light Markdown. */
  text: string;
  /** The content was found (article / main / scoring) rather than the whole body. */
  article: boolean;
  /** Likely a page drawn by JavaScript (almost no text in the HTML). */
  scriptOnly: boolean;
}

function meta(root: El, ...names: string[]): string | undefined {
  for (const name of names) {
    const m = find(
      root,
      (e) =>
        e.tag === 'meta' &&
        ((e.attrs.property ?? '').toLowerCase() === name ||
          (e.attrs.name ?? '').toLowerCase() === name ||
          (e.attrs.itemprop ?? '').toLowerCase() === name),
    );
    const v = m?.attrs.content?.trim();
    if (v) return v.replace(/\s+/g, ' ');
  }
  return undefined;
}

/** The readable text of an HTML page and what it says about itself. */
export function readable(html: string, url: string): ReadablePage {
  const root = parseHtml(html);
  const titleEl = find(root, (e) => e.tag === 'title');
  const title =
    meta(root, 'og:title', 'twitter:title') ?? (titleEl ? textOf(titleEl).trim() : '') ?? '';
  const byline =
    meta(root, 'author', 'article:author', 'dc.creator') ??
    (() => {
      const a = find(root, (e) => e.attrs.rel === 'author' || e.attrs.itemprop === 'author');
      const t = a ? textOf(a).trim() : '';
      return t && t.length < 100 ? t : undefined;
    })();
  const time = find(root, (e) => e.tag === 'time' && !!e.attrs.datetime);
  const published =
    meta(
      root,
      'article:published_time',
      'datepublished',
      'date',
      'pubdate',
      'publish-date',
      'dc.date',
      'dcterms.created',
    ) ?? time?.attrs.datetime;
  const siteName = meta(root, 'og:site_name', 'application-name');
  const description = meta(root, 'description', 'og:description', 'twitter:description');
  const htmlEl = find(root, (e) => e.tag === 'html');
  const lang = htmlEl?.attrs.lang || undefined;

  const body = find(root, (e) => e.tag === 'body') ?? root;
  const noscript = findAll(body, (e) => e.tag === 'noscript')
    .map((e) => textOf(e))
    .join(' ');
  const scripts = findAll(root, (e) => e.tag === 'script').length;
  strip(body);
  const { node, parts } = mainContent(body);
  for (const p of parts) cleanContent(p);
  let text = toMarkdown(parts, url);
  // The title is given apart: a first heading that repeats it is not text.
  const h = /^#{1,2} (.+)\n*/.exec(text);
  if (h && title && (title.includes(h[1]!.trim()) || h[1]!.trim().includes(title)))
    text = text.slice(h[0].length).trim();
  const plain = text.replace(/\s+/g, ' ').trim();
  const scriptOnly =
    plain.length < 200 &&
    (scripts > 0 || /javascript/i.test(noscript)) &&
    (/javascript|js\b/i.test(noscript) ||
      /id=["']?(root|app|__next|__nuxt|svelte|q-app)["'\s>]/i.test(html) ||
      scripts > 0);
  return {
    title,
    byline,
    published,
    siteName,
    description,
    lang,
    text,
    article: node !== body,
    scriptOnly,
  };
}

/* --------------------------------------------------------------------- content types */

export type ContentKind = 'html' | 'json' | 'text' | 'xml' | 'pdf' | 'binary';

export function contentKind(contentType: string, body: string): ContentKind {
  const ct = contentType.toLowerCase().split(';')[0]!.trim();
  if (ct === 'text/html' || ct === 'application/xhtml+xml') return 'html';
  if (ct === 'application/pdf') return 'pdf';
  if (ct.endsWith('json') || ct.endsWith('+json')) return 'json';
  if (ct.endsWith('/xml') || ct.endsWith('+xml')) return 'xml';
  if (ct.startsWith('text/')) return 'text';
  if (ct === 'application/javascript' || ct === 'application/x-yaml' || ct === 'application/yaml')
    return 'text';
  if (!ct) {
    const head = body.slice(0, 512).trimStart().toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) return 'html';
    if (head.startsWith('{') || head.startsWith('[')) return 'json';
    if (head.startsWith('%pdf')) return 'pdf';
    // Mostly printable: text.
    const bad = body.slice(0, 2000).match(/[\u0000-\u0008\u000e-\u001f]/g)?.length ?? 0;
    return bad < 5 ? 'text' : 'binary';
  }
  return 'binary';
}

/** The charset a page is written in: the header, else a <meta> in its first bytes. */
export function charsetOf(contentType: string, head: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const fromMeta =
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ??
    /<\?xml[^>]+encoding\s*=\s*["']([\w-]+)/i.exec(head)?.[1];
  return (fromMeta ?? 'utf-8').toLowerCase();
}

/* ------------------------------------------------------------------------ the answer */

export interface FetchedDoc {
  /** Where the text came from after redirects. */
  url: string;
  /** The URL asked, when it redirected somewhere else. */
  from?: string;
  status: number;
  contentType: string;
  kind: ContentKind;
  title: string;
  byline?: string;
  published?: string;
  siteName?: string;
  description?: string;
  text: string;
  /** How it was read. */
  via: 'fetch' | 'browser';
  /** Something worth telling the model (the hidden browser failed, it looks empty…). */
  note?: string;
}

/** Text of non-HTML content. */
export function plainDoc(kind: ContentKind, body: string): string {
  if (kind === 'json') {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  }
  return body.replace(/\r\n?/g, '\n');
}

/** Where to cut a page near `end`: a paragraph break, else a line break, else a space. */
function cutAt(text: string, start: number, end: number): number {
  if (end >= text.length) return text.length;
  const window = text.slice(start, end);
  const min = Math.floor(window.length * 0.7);
  for (const sep of ['\n\n', '\n', ' ']) {
    const i = window.lastIndexOf(sep);
    if (i >= min) return start + i + sep.length;
  }
  return end;
}

/** What the model reads: where the page is, what it is, and one page of its text. */
export function formatFetched(doc: FetchedDoc, start: number, maxChars: number): string {
  const total = doc.text.length;
  const from = Math.min(start, total);
  const end = cutAt(doc.text, from, from + maxChars);
  const chunk = doc.text.slice(from, end);
  const head = [
    `URL: ${doc.url}`,
    doc.from ? `Redirected from: ${doc.from}` : '',
    doc.title ? `Title: ${doc.title}` : '',
    [
      doc.siteName ? `Site: ${doc.siteName}` : '',
      doc.byline ? `Author: ${doc.byline}` : '',
      doc.published ? `Published: ${doc.published}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    doc.description && doc.text.length < 400 ? `Description: ${doc.description}` : '',
    `Read with: ${doc.via === 'browser' ? 'hidden browser (the page needs JavaScript)' : 'plain fetch'} · ${doc.contentType || doc.kind}`,
    doc.note ? `Note: ${doc.note}` : '',
  ].filter(Boolean);
  let range: string;
  if (!total) range = '(no text on this page)';
  else if (from === 0 && end >= total) range = `${total} characters`;
  else if (from >= total)
    range = `nothing after character ${total}: the page has ${total} characters`;
  else
    range = `characters ${from}–${end} of ${total}${end < total ? `; call web_fetch again with the same url and start=${end} for the rest` : ''}`;
  return `${head.join('\n')}\n\n--- Page text (${range}) ---\n${chunk}`;
}
