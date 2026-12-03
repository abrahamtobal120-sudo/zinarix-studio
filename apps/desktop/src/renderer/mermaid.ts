/**
 * Mermaid diagrams (Fase 2.2a): ```mermaid blocks drawn as SVG in the chat and in the Markdown
 * preview. Everything is bundled with the app (no CDN, works offline) and loaded the first time a
 * diagram is shown: neither mermaid (several MB with its layouts) nor DOMPurify are in the main
 * chunk.
 *
 * Safety: model output must never run script in the renderer. Mermaid runs with
 * `securityLevel: 'strict'` (labels sanitized, click callbacks off) and its SVG goes once more
 * through DOMPurify before it reaches the page, with the links taken out (a click in an SVG <a>
 * would navigate the whole window). The page CSP already blocks remote images and script.
 */

export type MermaidResult = { svg: string; id: string } | { error: string };

/** Fence names drawn as a diagram. */
export const isMermaidLang = (lang: string): boolean => /^(mermaid|mmd)$/i.test(lang.trim());

/**
 * The kind of diagram, from its first meaningful line ("flowchart LR" → "flowchart"), for the
 * accessible name. Skips %% comments and a --- front matter block.
 */
export function diagramKind(source: string): string {
  const lines = source.split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') {
    i = 1;
    while (i < lines.length && lines[i]!.trim() !== '---') i++;
    i++;
  }
  for (; i < lines.length; i++) {
    const l = lines[i]!.trim();
    if (!l || l.startsWith('%%')) continue;
    return /^[A-Za-z][\w-]*/.exec(l)?.[0] ?? '';
  }
  return '';
}

/** Mermaid's error text, made short: the message and the line that failed, no stack. */
export function shortError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  const text = lines.slice(0, 6).join('\n');
  return text.length > 600 ? `${text.slice(0, 600)}…` : text || 'Error';
}

/** Is the interface dark right now? Read from the painted background, so it follows every theme. */
export function isDarkUi(): boolean {
  if (typeof document === 'undefined') return true;
  const probe = document.createElement('span');
  probe.style.color = 'var(--bg)';
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  const m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(color);
  if (!m) return true;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
}

type MermaidApi = typeof import('mermaid').default;
type Purify = ReturnType<typeof import('dompurify').default>;

let lib: Promise<{ mermaid: MermaidApi; purify: Purify }> | null = null;
/** The theme mermaid was last set up with ('' = never). */
let configured = '';
/** Mermaid renders one diagram at a time; so do we (each waits for the one before). */
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;
const CACHE_MAX = 60;
const cache = new Map<string, MermaidResult>();

function load(): Promise<{ mermaid: MermaidApi; purify: Purify }> {
  lib ??= Promise.all([import('mermaid'), import('dompurify')]).then(([m, d]) => {
    const purify = d.default(window);
    // No navigation from inside a diagram: links keep their text, lose their target.
    purify.addHook('afterSanitizeAttributes', (node) => {
      if (node.nodeName.toLowerCase() === 'a') {
        node.removeAttribute('href');
        node.removeAttribute('xlink:href');
        node.removeAttribute('target');
      }
    });
    return { mermaid: m.default, purify };
  });
  lib.catch(() => (lib = null));
  return lib;
}

/** Starts loading mermaid early (e.g. when a fence named mermaid begins to stream). */
export function preloadMermaid(): void {
  void load().catch(() => undefined);
}

function sanitize(purify: Purify, svg: string): string {
  return purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject', 'style'],
    ADD_ATTR: ['dominant-baseline', 'text-anchor'],
    // Mermaid writes node labels as HTML inside <foreignObject>; that HTML is sanitized too.
    HTML_INTEGRATION_POINTS: { foreignobject: true, 'annotation-xml': true },
  });
}

/**
 * A diagram that asks for the ELK layout in its own config (front matter or %%{init}%%) gets
 * dagre instead, so it is still drawn: "layout: elk", "layout: elk.mrtree", '"layout":"elk"' (and the older "defaultRenderer").
 */
export function withoutElk(source: string): string {
  return source.replace(
    /(\b(?:layout|defaultRenderer)["']?\s*:\s*["']?)elk(\.[\w-]+)?\b/g,
    '$1dagre',
  );
}

/** A fresh element id per copy: a cached SVG shown twice must not share ids (markers, styles). */
const newId = (): string => `zxmmd${++seq}z`;

function withId(r: MermaidResult): MermaidResult {
  if (!('svg' in r)) return r;
  const id = newId();
  return { svg: r.svg.split(r.id).join(id), id };
}

async function draw(source: string, dark: boolean): Promise<MermaidResult> {
  const { mermaid, purify } = await load();
  const theme = dark ? 'dark' : 'default';
  if (configured !== theme) {
    const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: font,
      suppressErrorRendering: true,
      maxTextSize: 60_000,
      // Mermaid 12 defaults to ELK, which is left out of the bundle (vendor/elk-absent.ts): like
      // mermaid's own "tiny" build, diagrams are laid out with dagre.
      layout: 'dagre',
    });
    configured = theme;
  }
  const id = newId();
  try {
    const { svg } = await mermaid.render(id, withoutElk(source));
    return { svg: sanitize(purify, svg), id };
  } catch (e) {
    return { error: shortError(e) };
  } finally {
    // What mermaid leaves in <body> while it measures, also when it fails.
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
  }
}

/**
 * Draws a diagram: an SVG already sanitized, or mermaid's error. Same source and theme → served
 * from a small cache (with fresh ids), so a chat that renders again does not draw again.
 */
export async function renderMermaid(source: string, dark: boolean): Promise<MermaidResult> {
  const key = `${dark ? 'd' : 'l'}\n${source}`;
  const hit = cache.get(key);
  if (hit) return withId(hit);
  const job = queue.then(() => draw(source, dark));
  queue = job.catch(() => undefined);
  let r: MermaidResult;
  try {
    r = await job;
  } catch (e) {
    // mermaid itself failed to load: not cached, the next try loads again.
    return { error: shortError(e) };
  }
  cache.set(key, r);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return r;
}
