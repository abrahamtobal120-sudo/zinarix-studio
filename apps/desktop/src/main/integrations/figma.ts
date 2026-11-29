import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import {
  cut,
  fail,
  httpJson,
  inProject,
  needKeys,
  num,
  ok,
  pngShot,
  str,
  type IntegrationCtx,
  type IntegrationModule,
} from './types.js';

/**
 * Figma: the agent reads a frame (its node tree in a compact, code-oriented form, plus a
 * PNG render it can see) and writes the component in the project's framework. Everything
 * here only reads Figma; saving the render into the project is the one file it writes.
 */

const API = 'https://api.figma.com/v1';

type Node = Record<string, unknown>;

function token(ctx: IntegrationCtx): string {
  const t = ctx.creds('figma')?.token;
  if (!t) throw new Error(needKeys('Figma'));
  return t;
}

function api<T>(ctx: IntegrationCtx, path: string): Promise<T> {
  return httpJson<T>(`${API}${path}`, {
    headers: { 'X-Figma-Token': token(ctx) },
    signal: ctx.signal,
    timeout: 60_000,
  });
}

/**
 * A Figma link or a bare file key: figma.com/file|design|proto|board/<key>/<name>?node-id=1-2
 * (branch links use the branch key). node-id comes as 1-2 or 1:2 (or %3A); the API wants 1:2.
 */
export function parseFigmaUrl(input: string): { key: string; nodeId?: string } | null {
  const s = input.trim();
  if (/^[A-Za-z0-9]{10,64}$/.test(s)) return { key: s };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!/(^|\.)figma\.com$/i.test(u.hostname)) return null;
  const m =
    /^\/(?:file|design|proto|board|make|slides)\/([A-Za-z0-9]{10,64})(?:\/branch\/([A-Za-z0-9]{10,64}))?/.exec(
      u.pathname,
    );
  if (!m) return null;
  const node = u.searchParams.get('node-id');
  return { key: m[2] ?? m[1]!, ...(node ? { nodeId: normalizeNodeId(node) } : {}) };
}

export function normalizeNodeId(id: string): string {
  const v = decodeURIComponent(id.trim());
  // 1-2 → 1:2; instance ids I1-2;3-4 → I1:2;3:4
  return /^[I\d][\d;:I-]*$/.test(v) ? v.replace(/(\d)-(\d)/g, '$1:$2') : v;
}

const validNode = (id: string): string => {
  if (!/^[\w:;-]{1,200}$/.test(id)) throw new Error(`Id de nodo de Figma no válido: ${id}`);
  return id;
};

function target(a: Record<string, unknown>): { key: string; nodeId?: string } {
  const src = str(a, 'file') || str(a, 'url');
  const p = parseFigmaUrl(src);
  if (!p) throw new Error(`No es un enlace ni una clave de archivo de Figma: ${src || '(vacío)'}`);
  const n = str(a, 'node');
  if (n) p.nodeId = normalizeNodeId(n);
  if (p.nodeId) validNode(p.nodeId);
  return p;
}

// ---------------------------------------------------------------------------------------
// Node summary

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** A Figma color (0–1 channels) as #rrggbb or rgba(). */
export function colorOf(c: { r: number; g: number; b: number; a?: number }, opacity = 1): string {
  const a = r2((c.a ?? 1) * opacity);
  const ch = [c.r, c.g, c.b].map((x) => Math.round(x * 255));
  if (a >= 1)
    return `#${ch
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;
  return `rgba(${ch.join(', ')}, ${a})`;
}

function paint(p: Node): string | null {
  if (p.visible === false) return null;
  const op = typeof p.opacity === 'number' ? p.opacity : 1;
  if (p.type === 'SOLID' && p.color) return colorOf(p.color as never, op);
  if (typeof p.type === 'string' && p.type.startsWith('GRADIENT_')) {
    const stops = ((p.gradientStops as Node[]) ?? []).map(
      (s) => `${colorOf(s.color as never, op)} ${Math.round(Number(s.position) * 100)}%`,
    );
    return `${p.type.slice(9).toLowerCase()}-gradient(${stops.join(', ')})`;
  }
  if (p.type === 'IMAGE') return `imagen(${String(p.scaleMode ?? 'FILL').toLowerCase()})`;
  return String(p.type ?? '?').toLowerCase();
}

function effect(e: Node): string | null {
  if (e.visible === false) return null;
  const o = (e.offset as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
  const color = e.color ? colorOf(e.color as never) : '';
  switch (e.type) {
    case 'DROP_SHADOW':
      return `shadow ${r2(o.x)} ${r2(o.y)} ${r2(Number(e.radius ?? 0))}${e.spread ? ` ${r2(Number(e.spread))}` : ''} ${color}`;
    case 'INNER_SHADOW':
      return `inset-shadow ${r2(o.x)} ${r2(o.y)} ${r2(Number(e.radius ?? 0))} ${color}`;
    case 'LAYER_BLUR':
      return `blur ${r2(Number(e.radius ?? 0))}`;
    case 'BACKGROUND_BLUR':
      return `backdrop-blur ${r2(Number(e.radius ?? 0))}`;
  }
  return String(e.type ?? '').toLowerCase() || null;
}

const AXIS: Record<string, string> = {
  MIN: 'start',
  CENTER: 'center',
  MAX: 'end',
  SPACE_BETWEEN: 'space-between',
  BASELINE: 'baseline',
};

function props(n: Node, styles: Record<string, { name?: string }>): string[] {
  const out: string[] = [];
  const box = n.absoluteBoundingBox as { width: number; height: number } | undefined;
  if (box) out.push(`${r2(box.width)}×${r2(box.height)}`);
  const sizing = [n.layoutSizingHorizontal, n.layoutSizingVertical];
  if (sizing.some((x) => x && x !== 'FIXED'))
    out.push(
      `tamaño ${String(sizing[0] ?? 'FIXED').toLowerCase()}/${String(sizing[1] ?? 'FIXED').toLowerCase()}`,
    );
  if (n.layoutMode && n.layoutMode !== 'NONE') {
    const pad = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((x) =>
      r2(Number(x ?? 0)),
    );
    const parts = [
      `auto-layout ${n.layoutMode === 'HORIZONTAL' ? 'fila' : n.layoutMode === 'VERTICAL' ? 'columna' : String(n.layoutMode).toLowerCase()}`,
      `gap ${r2(Number(n.itemSpacing ?? 0))}`,
    ];
    if (pad.some((x) => x))
      parts.push(`padding ${pad.every((x) => x === pad[0]) ? pad[0] : pad.join(' ')}`);
    parts.push(
      `justify ${AXIS[String(n.primaryAxisAlignItems ?? 'MIN')] ?? String(n.primaryAxisAlignItems)}`,
    );
    parts.push(
      `align ${AXIS[String(n.counterAxisAlignItems ?? 'MIN')] ?? String(n.counterAxisAlignItems)}`,
    );
    if (n.layoutWrap === 'WRAP')
      parts.push(`wrap${n.counterAxisSpacing ? ` ${r2(Number(n.counterAxisSpacing))}` : ''}`);
    out.push(parts.join(' '));
  }
  if (n.layoutPositioning === 'ABSOLUTE') out.push('posición absoluta');
  if (typeof n.layoutGrow === 'number' && n.layoutGrow > 0) out.push('grow');
  const styleRefs = (n.styles as Record<string, string> | undefined) ?? {};
  const styleName = (k: string) =>
    styleRefs[k] && styles[styleRefs[k]!]?.name ? ` [estilo ${styles[styleRefs[k]!]!.name}]` : '';
  const fills = ((n.fills as Node[]) ?? []).map(paint).filter(Boolean);
  if (fills.length)
    out.push(
      `${n.type === 'TEXT' ? 'color' : 'fondo'} ${fills.join(' + ')}${styleName('fill') || styleName('fills')}`,
    );
  const strokes = ((n.strokes as Node[]) ?? []).map(paint).filter(Boolean);
  if (strokes.length)
    out.push(
      `borde ${r2(Number(n.strokeWeight ?? 1))}px ${strokes.join(' + ')}${n.strokeAlign && n.strokeAlign !== 'INSIDE' ? ` (${String(n.strokeAlign).toLowerCase()})` : ''}${styleName('stroke') || styleName('strokes')}`,
    );
  if (
    Array.isArray(n.rectangleCornerRadii) &&
    (n.rectangleCornerRadii as number[]).some((x) => x !== (n.rectangleCornerRadii as number[])[0])
  )
    out.push(`radio ${(n.rectangleCornerRadii as number[]).map(r2).join(' ')}`);
  else if (typeof n.cornerRadius === 'number' && n.cornerRadius)
    out.push(`radio ${r2(n.cornerRadius)}`);
  const effects = ((n.effects as Node[]) ?? []).map(effect).filter(Boolean);
  if (effects.length) out.push(`${effects.join(', ')}${styleName('effect')}`);
  if (typeof n.opacity === 'number' && n.opacity < 1) out.push(`opacidad ${r2(n.opacity)}`);
  if (n.clipsContent === true && n.type !== 'TEXT') out.push('recorta contenido');
  if (n.type === 'TEXT') {
    const s = (n.style as Node | undefined) ?? {};
    const font = [
      String(s.fontFamily ?? '?'),
      `${r2(Number(s.fontSize ?? 0))}${s.lineHeightPx ? `/${r2(Number(s.lineHeightPx))}` : ''}`,
      String(s.fontWeight ?? ''),
      s.italic ? 'italic' : '',
      s.letterSpacing ? `tracking ${r2(Number(s.letterSpacing))}` : '',
      s.textAlignHorizontal && s.textAlignHorizontal !== 'LEFT'
        ? `alinear ${String(s.textAlignHorizontal).toLowerCase()}`
        : '',
      s.textCase && s.textCase !== 'ORIGINAL' ? String(s.textCase).toLowerCase() : '',
      s.textDecoration && s.textDecoration !== 'NONE' ? String(s.textDecoration).toLowerCase() : '',
    ].filter(Boolean);
    out.push(`fuente ${font.join(' ')}${styleName('text')}`);
  }
  return out;
}

/**
 * The node tree as indented lines: TYPE "name" · size · layout · colors · text…, children
 * down to `maxDepth`; hidden nodes are skipped, deeper ones counted.
 */
export function summarizeNode(
  n: Node,
  opts: {
    maxDepth?: number;
    components?: Record<string, { name?: string }>;
    styles?: Record<string, { name?: string }>;
  } = {},
  depth = 0,
): string[] {
  if (n.visible === false) return [];
  const maxDepth = opts.maxDepth ?? 8;
  const pad = '  '.repeat(depth);
  let head = `${pad}${String(n.type)} "${String(n.name ?? '')}" (${String(n.id)})`;
  if (n.type === 'INSTANCE' && typeof n.componentId === 'string') {
    const c = opts.components?.[n.componentId]?.name;
    head += ` instancia de ${c ? `"${c}"` : n.componentId}`;
  }
  const p = props(n, opts.styles ?? {});
  const lines = [p.length ? `${head} · ${p.join(' · ')}` : head];
  if (n.type === 'TEXT' && typeof n.characters === 'string')
    lines.push(
      `${pad}  texto: ${JSON.stringify(n.characters.length > 500 ? `${n.characters.slice(0, 500)}…` : n.characters)}`,
    );
  const kids = ((n.children as Node[]) ?? []).filter((c) => c.visible !== false);
  if (!kids.length) return lines;
  if (depth >= maxDepth || n.type === 'VECTOR' || n.type === 'BOOLEAN_OPERATION') {
    lines.push(`${pad}  … ${kids.length} hijos más (sube depth o pide ese nodo)`);
    return lines;
  }
  for (const c of kids) lines.push(...summarizeNode(c, opts, depth + 1));
  return lines;
}

// ---------------------------------------------------------------------------------------

export const figma: IntegrationModule = {
  group: {
    id: 'figma',
    summary: 'Figma: read a frame (structure, styles, rendered image) to build the component',
    prompt:
      "- figma_file, figma_node, figma_image: the user's Figma files (read-only). To turn a design into code: figma_file to find the frame (or take node-id from the link), figma_node for its structure (sizes, auto-layout → flex with gap and padding, colors, radius, shadows, fonts, texts) and figma_image to SEE it. Then write the component in the project's framework (React, Vue, Svelte, plain HTML+CSS; Tailwind if the project uses it; its existing components and design tokens when they match) with the edit/write tools, matching sizes, spacing and colors. Use real text from the design; export icons/images with figma_image (path) only when needed.",
    hint: /\b(figma|frame de figma|figma\.com\/(file|design|proto))\b/i,
  },
  tools: [
    {
      name: 'figma_file',
      description: 'A Figma file: its pages and their top-level frames with node ids and sizes.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: 'Figma link (figma.com/design/<key>/…) or file key',
          },
        },
        required: ['file'],
      },
    },
    {
      name: 'figma_node',
      description:
        'A node of a Figma file (frame, component…) as a compact code-oriented tree: type, name, size, auto-layout (direction, gap, padding, alignment), fills and strokes as hex/rgba, corner radius, effects, text with font family/size/line height/weight, component instances; plus the styles it uses.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Figma link with ?node-id=…, or the file key' },
          node: {
            type: 'string',
            description: 'Node id like 1:2 (or 1-2); optional if the link has node-id',
          },
          depth: {
            type: 'integer',
            minimum: 1,
            maximum: 20,
            description: 'Levels of children (default 8)',
          },
        },
        required: ['file'],
      },
    },
    {
      name: 'figma_image',
      description:
        'Render a Figma node as a PNG and look at it. Optionally save it into the project (path).',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Figma link with ?node-id=…, or the file key' },
          node: { type: 'string', description: 'Node id (optional if the link has node-id)' },
          scale: { type: 'number', minimum: 1, maximum: 2, description: 'Default 1' },
          path: {
            type: 'string',
            description: 'Save the PNG here (project path, e.g. src/assets/hero.png)',
          },
        },
        required: ['file'],
      },
    },
  ],
  readOnly: ['figma_file', 'figma_node', 'figma_image'],
  preview(name, a) {
    try {
      target(a);
      return null;
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      const t = target(a);
      const key = encodeURIComponent(t.key);
      switch (name) {
        case 'figma_file': {
          const f = await api<{ name: string; lastModified?: string; document: Node }>(
            ctx,
            `/files/${key}?depth=2`,
          );
          const out = [`${f.name} · modificado ${String(f.lastModified ?? '').slice(0, 16)}`];
          let frames = 0;
          for (const page of (f.document.children as Node[]) ?? []) {
            const kids = (page.children as Node[]) ?? [];
            out.push(
              `Página "${String(page.name)}" (${String(page.id)}) · ${kids.length} elementos`,
            );
            for (const k of kids.slice(0, 150)) {
              frames++;
              const box = k.absoluteBoundingBox as { width: number; height: number } | undefined;
              out.push(
                `  ${String(k.type)} "${String(k.name)}" (${String(k.id)})${box ? ` · ${r2(box.width)}×${r2(box.height)}` : ''}`,
              );
            }
            if (kids.length > 150) out.push(`  … y ${kids.length - 150} más`);
          }
          return ok(cut(out.join('\n'), 25_000), `${frames} frames`);
        }
        case 'figma_node': {
          if (!t.nodeId)
            return fail(
              'Falta el nodo: pasa node (p. ej. 1:2) o un enlace con ?node-id=. Usa figma_file para ver los frames.',
            );
          const r = await api<{
            nodes: Record<
              string,
              {
                document: Node;
                components?: Record<string, { name?: string }>;
                styles?: Record<string, { name?: string; styleType?: string }>;
              } | null
            >;
          }>(ctx, `/files/${key}/nodes?ids=${encodeURIComponent(t.nodeId)}`);
          const entry = r.nodes?.[t.nodeId];
          if (!entry) return fail(`No existe el nodo ${t.nodeId} en ese archivo.`);
          const lines = summarizeNode(entry.document, {
            maxDepth: num(a, 'depth', 8, 1, 20),
            components: entry.components,
            styles: entry.styles,
          });
          const styles = Object.values(entry.styles ?? {});
          if (styles.length)
            lines.push(
              '',
              'Estilos usados:',
              ...styles
                .slice(0, 60)
                .map(
                  (s) => `  ${String(s.styleType ?? '').toLowerCase()} · ${String(s.name ?? '')}`,
                ),
            );
          return ok(cut(lines.join('\n'), 25_000), String(entry.document.name ?? t.nodeId));
        }
        case 'figma_image': {
          if (!t.nodeId)
            return fail('Falta el nodo: pasa node (p. ej. 1:2) o un enlace con ?node-id=.');
          const scale = Math.min(2, Math.max(1, Number(a.scale) || 1));
          const r = await api<{ err?: string | null; images: Record<string, string | null> }>(
            ctx,
            `/images/${key}?ids=${encodeURIComponent(t.nodeId)}&format=png&scale=${scale}`,
          );
          const url = r.images?.[t.nodeId];
          if (!url)
            return fail(
              r.err
                ? `Figma no pudo renderizar el nodo: ${r.err}`
                : `Figma no devolvió imagen para ${t.nodeId} (¿nodo invisible o vacío?).`,
            );
          const u = new URL(url);
          if (u.protocol !== 'https:') return fail('Figma devolvió una URL de imagen no segura.');
          const resp = await fetch(u, {
            signal: ctx.signal
              ? AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)])
              : AbortSignal.timeout(60_000),
          });
          if (!resp.ok) return fail(`No se pudo descargar la imagen (${resp.status}).`);
          const data = Buffer.from(await resp.arrayBuffer());
          if (data.length > 25 * 1024 * 1024)
            return fail('La imagen supera 25 MB: pide un nodo más pequeño o scale 1.');
          const shot = pngShot(data);
          const path = str(a, 'path');
          let changed: string | undefined;
          if (path) {
            const abs = inProject(ctx.root, path);
            await mkdir(dirname(abs), { recursive: true });
            await writeFile(abs, data);
            changed = relative(ctx.root!, abs).replace(/\\/g, '/');
          }
          return ok(
            `Imagen del nodo ${t.nodeId}: ${shot.width}×${shot.height} px (escala ${scale}).${changed ? ` Guardada en ${changed}.` : ''}`,
            `${shot.width}×${shot.height}`,
            { image: shot, ...(changed ? { changed } : {}) },
          );
        }
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
};
