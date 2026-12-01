import { renderMermaid } from './mermaid';
import { api } from './store';

/**
 * Fase 2.2b: the agent's diagram tool (main/knowledge/diagramTool.ts) asks a window to draw its
 * Mermaid: main has no DOM, and this is the same mermaid (bundled, loaded on first use, sanitized)
 * the chat draws with. The SVG it gets back stands on its own as a file: light theme, labels as
 * SVG <text> (no HTML in <foreignObject>, which other programs and <img> often do not draw), its
 * real size in width / height and a white background.
 */

/** Mermaid config for files: labels as SVG text. Goes after a front matter block, if any. */
const FILE_INIT =
  '%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}, "class": {"htmlLabels": false}}}%%';

export function forFile(source: string): string {
  const lines = source.split(/\r?\n/);
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (end > 0) return [...lines.slice(0, end + 1), FILE_INIT, ...lines.slice(end + 1)].join('\n');
  }
  return `${FILE_INIT}\n${source}`;
}

/** An SVG drawn for the page made into a standalone file (size, background, valid XML). */
export function standaloneSvg(svg: string): string {
  const holder = document.createElement('div');
  holder.innerHTML = svg;
  const el = holder.querySelector('svg');
  if (!el) throw new Error('Mermaid did not return an SVG.');
  const vb = (el.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (vb.length === 4 && vb[2]! > 0 && vb[3]! > 0) {
    el.setAttribute('width', String(Math.ceil(vb[2]!)));
    el.setAttribute('height', String(Math.ceil(vb[3]!)));
  }
  el.setAttribute('style', 'background-color: #ffffff');
  return new XMLSerializer().serializeToString(el);
}

export async function drawForFile(source: string): Promise<{ svg: string } | { error: string }> {
  const r = await renderMermaid(forFile(source), false);
  if ('error' in r) return r;
  return { svg: standaloneSvg(r.svg) };
}

let wired = false;
/** Answers the agent's 'diagram:render' requests for as long as the window lives. */
export function wireDiagramExport(): void {
  if (wired) return;
  wired = true;
  api().on((ev) => {
    if (ev.type !== 'diagram:render') return;
    void drawForFile(ev.source)
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))
      .then((r) => api().knowledge.diagramDone(ev.requestId, r));
  });
}
