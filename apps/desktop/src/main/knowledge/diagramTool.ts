import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ToolDefinition } from '@omni/shared';
import {
  DIAGRAM_TYPES,
  SEQ_DEFAULT_DEPTH,
  architectureDiagram,
  classDiagram,
  codeLang,
  erDiagram,
  isSchemaFile,
  sequenceDiagram,
} from '../../shared/diagrams.js';
import type { Diagram, DiagramType, SourceFile } from '../../shared/diagrams.js';
import type { ProjectMap } from '../../shared/projectMap.js';
import { projectFile, rel, svgPicture, writeSvgImage } from '../media/graphicsTools.js';
import type { GraphicsResult } from '../media/graphicsTools.js';
import type { Raster } from '../media/svgRaster.js';
import type { SystemPreview } from '../system.js';
import type { RepoMapSource } from './repoMap.js';

/**
 * Fase 2 (2.2b): the agent's `diagram` tool. It writes Mermaid from the code (shared/diagrams.ts:
 * architecture from the project map, classes, database tables, a function's calls), checks it by
 * drawing it with the mermaid bundled in the window (the same one the chat uses) and, with "out",
 * saves it as .svg, as .png / .jpg (drawn like svg_export) or as Mermaid text.
 */

export interface DiagramHost {
  /** The project map of 2.1a (architecture diagrams). */
  map?(src: RepoMapSource): Promise<ProjectMap>;
  /**
   * Mermaid → a standalone SVG (light theme, labels as SVG text so it draws anywhere), made by
   * a window of the app. { error } = mermaid could not draw it.
   */
  render?(source: string, signal?: AbortSignal): Promise<{ svg: string } | { error: string }>;
}

export const DIAGRAM_TOOLS: ToolDefinition[] = [
  {
    name: 'diagram',
    description:
      'Make a diagram of the project from its code, as Mermaid (no AI call: read from the files), and optionally save it as SVG or PNG. type "architecture": modules (folders) and who imports whom, grouped by app/package (source: a module to focus on, e.g. "src/orders", else the whole project). "class": classes and interfaces with fields, methods, inheritance and associations (source: a file or folder; TS/JS, Python, Java, C#). "er": database tables, columns, keys and relations (source: a schema file or folder; reads Prisma schemas, SQL CREATE TABLE / migrations and Django models; default: every one in the project). "sequence": the calls a function makes, in order, followed into the project functions it calls (source: "path/file.ts:functionName", "Class.method" or a function name; TS/JS and Python). Pass "mermaid" to draw your own Mermaid source instead (e.g. the generated one after you adjusted it). Returns the Mermaid source: to show it, put it in a ```mermaid block in your answer (the chat draws it). "out" saves it inside the project: .svg, .png / .jpg (like svg_export), .mmd or .md.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: [...DIAGRAM_TYPES] },
        source: {
          type: 'string',
          description:
            'What to draw from (see type): a module, file or folder, or "file:function" for sequence',
        },
        mermaid: {
          type: 'string',
          description: 'Your own Mermaid source, drawn instead of the generated one',
        },
        out: {
          type: 'string',
          description:
            'Save it: a path inside the project ending in .svg, .png, .jpg, .mmd or .md (e.g. docs/diagrams/architecture.svg)',
        },
        depth: {
          type: 'integer',
          minimum: 1,
          maximum: 6,
          description: `sequence: how many levels of calls are followed (default ${SEQ_DEFAULT_DEPTH})`,
        },
        scale: {
          type: 'number',
          minimum: 0.1,
          maximum: 8,
          description: 'PNG / JPEG: size × this (default 2)',
        },
        width: {
          type: 'integer',
          minimum: 1,
          maximum: 8192,
          description: 'PNG / JPEG: exact width',
        },
        background: {
          type: 'string',
          description: 'PNG / JPEG background like "#ffffff" (default white)',
        },
        look: {
          type: 'boolean',
          description:
            'Get the drawn picture back to check it (default: only when saving an image)',
        },
      },
      required: ['type'],
    },
  },
];

export const DIAGRAM_TOOL_NAMES = new Set(DIAGRAM_TOOLS.map((t) => t.name));

export const DIAGRAM_PROMPT_PART =
  '- diagram: architecture, class, database (ER) and sequence diagrams of the project, written from its code as Mermaid. Show it to the user by putting the returned ```mermaid block in your answer (the chat draws it). The generated diagram is a starting point: trim or relabel it and pass your version as "mermaid" to check that it draws and to save it. To give the user a file, use "out" (docs/diagrams/<name>.svg or .png).';

const OUT_EXT = /\.(svg|png|jpe?g|mmd|md)$/i;
/** Most files read for one diagram, and the largest one. */
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 400_000;
const MAX_TOTAL_BYTES = 40_000_000;

/** Where "out" writes (null = nothing is saved). Throws with the reason for the model. */
function outTarget(
  root: string,
  a: Record<string, unknown>,
): { abs: string; replaces: boolean } | null {
  if (typeof a.out !== 'string' || !a.out.trim()) return null;
  const abs = projectFile(root, a.out, '"out"');
  if (!OUT_EXT.test(abs)) throw new Error('"out" must end in .svg, .png, .jpg, .mmd or .md.');
  return { abs, replaces: existsSync(abs) };
}

function diagramType(a: Record<string, unknown>): DiagramType {
  const t = typeof a.type === 'string' ? a.type.trim().toLowerCase() : '';
  if (!(DIAGRAM_TYPES as readonly string[]).includes(t))
    throw new Error(`"type" must be one of: ${DIAGRAM_TYPES.join(', ')}.`);
  return t as DiagramType;
}

/** Approval card: only a call that saves a file asks (null = a read, runs on its own). */
export function diagramPreview(
  a: Record<string, unknown>,
  root: string | undefined,
): SystemPreview | { error: string } | null {
  try {
    const type = diagramType(a);
    if (!root) return { error: 'No folder is open in the editor.' };
    const t = outTarget(root, a);
    if (!t) return null;
    const r = rel(root, t.abs);
    const src = typeof a.source === 'string' && a.source.trim() ? ` de ${a.source.trim()}` : '';
    return {
      risk: t.replaces ? 'high' : 'medium',
      action: `guardar diagrama → ${r}`,
      warning: t.replaces ? `Se reemplaza ${r}.` : 'Se crea un archivo nuevo.',
      command: `${typeof a.mermaid === 'string' && a.mermaid.trim() ? 'mermaid propio' : type}${src}`,
      path: r,
      ...(t.replaces ? {} : { allowKey: 'diagram:new' }),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Files of the project the diagram reads: under `source` (a file or a folder), filtered. */
async function readFiles(
  ws: RepoMapSource,
  source: string,
  keep: (path: string) => boolean,
): Promise<{ files: SourceFile[]; where: string }> {
  const s = source
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');
  const listed = await ws.listFiles(20_000);
  let picked: string[];
  if (s && s !== '.') {
    const lower = s.toLowerCase();
    const exact = listed.filter((p) => p.toLowerCase() === lower);
    picked = exact.length
      ? exact
      : listed.filter((p) => p.toLowerCase().startsWith(`${lower}/`) && keep(p));
    if (!picked.length) {
      const abs = projectFile(ws.root, s, '"source"');
      const st = await stat(abs).catch(() => null);
      throw new Error(
        st
          ? `${s} has no files this diagram can read.`
          : `${s} was not found in the project (give a file or folder relative to its root).`,
      );
    }
  } else picked = listed.filter(keep);
  const files: SourceFile[] = [];
  let total = 0;
  for (const p of picked.slice(0, MAX_FILES)) {
    const f = await ws.readFile(p).catch(() => undefined);
    if (!f || f.binary || f.tooLarge || f.content.length > MAX_FILE_BYTES) continue;
    total += f.content.length;
    if (total > MAX_TOTAL_BYTES) break;
    files.push({ path: p, content: f.content });
  }
  return { files, where: s && s !== '.' ? s : '' };
}

const NOISE =
  /(^|\/)(node_modules|dist|build|out|vendor|\.venv|venv|__pycache__|\.next|coverage)\//;

async function makeDiagram(
  host: DiagramHost | undefined,
  type: DiagramType,
  a: Record<string, unknown>,
  ws: RepoMapSource,
): Promise<Diagram> {
  const source = typeof a.source === 'string' ? a.source : '';
  if (type === 'architecture') {
    if (!host?.map) throw new Error('The project map is not available here.');
    const map = await host.map(ws);
    const name = ws.root.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '.';
    const d = architectureDiagram(map, source, name);
    if ('error' in d) throw new Error(d.error);
    return d;
  }
  if (type === 'class') {
    const { files, where } = await readFiles(ws, source, (p) => !!codeLang(p) && !NOISE.test(p));
    return classDiagram(files, where);
  }
  if (type === 'er') {
    const { files, where } = await readFiles(ws, source, (p) => isSchemaFile(p) && !NOISE.test(p));
    return erDiagram(files, where);
  }
  // sequence: the whole project is indexed, the entry is named in "source".
  const { files } = await readFiles(
    ws,
    '',
    (p) => (codeLang(p) === 'ts' || codeLang(p) === 'py') && !NOISE.test(p),
  );
  const depth = typeof a.depth === 'number' ? a.depth : SEQ_DEFAULT_DEPTH;
  const d = sequenceDiagram(files, source, depth);
  if ('error' in d) throw new Error(d.error);
  return d;
}

export async function runDiagramTool(
  host: DiagramHost | undefined,
  raster: Raster | null,
  a: Record<string, unknown>,
  ws: RepoMapSource | undefined,
  signal?: AbortSignal,
): Promise<GraphicsResult> {
  try {
    const type = diagramType(a);
    if (!ws)
      return { ok: false, content: 'No folder is open in the editor.', summary: 'sin carpeta' };
    const out = outTarget(ws.root, a);
    const own = typeof a.mermaid === 'string' && a.mermaid.trim() ? a.mermaid.trim() : '';
    const d: Diagram = own
      ? { type, mermaid: own, title: 'your Mermaid source', notes: [] }
      : await makeDiagram(host, type, a, ws);
    const wantsPicture = !!out && /\.(svg|png|jpe?g)$/i.test(out.abs);
    // Drawn to check it (and for the file / the picture) when a window can draw it.
    let svg: string | undefined;
    if (host?.render) {
      const r = await host.render(d.mermaid, signal);
      if ('error' in r)
        return {
          ok: false,
          content: `${own ? 'Your Mermaid source' : 'The generated diagram'} does not draw: ${r.error}\n\n\`\`\`mermaid\n${d.mermaid}\n\`\`\`${own ? '\nFix it and call diagram again.' : '\nPass a corrected version as "mermaid".'}`,
          summary: 'no se dibuja',
        };
      svg = r.svg;
    } else if (wantsPicture)
      return {
        ok: false,
        content:
          'Drawing diagrams needs the Zinarix window. Save it as .mmd or .md instead, or show the Mermaid block in your answer.',
        summary: 'no disponible',
      };
    const lines = [`Diagram (${d.type}): ${d.title}.`, '', '```mermaid', d.mermaid, '```'];
    if (d.notes.length) lines.push('', ...d.notes.map((n) => `Note: ${n}`));
    let changed: string | undefined;
    if (out) {
      const r = rel(ws.root, out.abs);
      if (/\.svg$/i.test(out.abs)) {
        await mkdir(dirname(out.abs), { recursive: true });
        await writeFile(out.abs, `<?xml version="1.0" encoding="UTF-8"?>\n${svg!}\n`, 'utf8');
        lines.push('', `Saved ${r}.`);
      } else if (/\.(png|jpe?g)$/i.test(out.abs)) {
        if (!raster)
          return {
            ok: false,
            content: 'Exporting images is not available here.',
            summary: 'no disponible',
          };
        const mime = /\.png$/i.test(out.abs) ? 'image/png' : 'image/jpeg';
        const size = await writeSvgImage(
          raster,
          svg!,
          out.abs,
          mime,
          { scale: 2, ...a },
          '#ffffff',
        );
        lines.push('', `Saved ${r} (${size.width} × ${size.height} px).`);
      } else {
        const text = /\.md$/i.test(out.abs)
          ? `# ${d.title}\n\n\`\`\`mermaid\n${d.mermaid}\n\`\`\`\n`
          : `${d.mermaid}\n`;
        await mkdir(dirname(out.abs), { recursive: true });
        await writeFile(out.abs, text, 'utf8');
        lines.push('', `Saved ${r}.`);
      }
      changed = r;
    }
    lines.push(
      '',
      'To show it to the user, put the ```mermaid block in your answer: the chat draws it.',
    );
    let image: GraphicsResult['image'];
    if (svg && raster && (a.look === true || (wantsPicture && a.look !== false))) {
      const { natural: _n, ...pic } = await svgPicture(raster, svg);
      void _n;
      image = pic;
    }
    return {
      ok: true,
      content: lines.join('\n'),
      summary: `diagrama ${d.type}${changed ? ` → ${changed}` : ''}`,
      ...(image ? { image } : {}),
      ...(changed ? { changed } : {}),
    };
  } catch (e) {
    return { ok: false, content: (e as Error).message, summary: 'error' };
  }
}
