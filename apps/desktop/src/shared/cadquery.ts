/**
 * Subfase 0C.6: CadQuery (Python) next to OpenSCAD. Pure parts shared by main and the window:
 * telling a CadQuery script from any other .py, its Customizer-like parameters (top-level
 * `ancho = 60  # [20:1:200]` lines, the same hints as OpenSCAD), writing chosen values into
 * the source, and what the runner reports (errors with their line, print() lines).
 */
import type { ScadLog, ScadMessage, ScadParam, ScadValue } from './cad.js';

/** Formats CadQuery can export (STEP is the CAD exchange format OpenSCAD cannot write). */
export type CqFormat = 'stl' | 'step' | '3mf' | 'amf';
export const CQ_FORMATS: readonly CqFormat[] = ['stl', 'step', '3mf', 'amf'];

/** A .py that imports CadQuery (only those get the 3D view). */
export function isCadQuery(code: string): boolean {
  return /^[ \t]*(?:import[ \t]+cadquery\b|from[ \t]+cadquery\b)/m.test(code.slice(0, 200_000));
}

export const isCadQueryPath = (p: string): boolean => /\.py$/i.test(p);

const NAME = /^[A-Za-z_]\w*$/;

/** A literal Python value: number, "string" / 'string', True / False; null otherwise. */
export function parsePyLiteral(raw: string): ScadValue | null {
  const v = raw.trim();
  if (/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(v)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (v === 'True') return true;
  if (v === 'False') return false;
  const s = /^(['"])((?:\\.|(?!\1)[^\\])*)\1$/.exec(v);
  if (s) return s[2]!.replace(/\\(['"\\])/g, '$1');
  return null;
}

/** The value as Python source. */
export function pyLiteral(v: ScadValue): string {
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'string') return JSON.stringify(v);
  return `(${v.map((x) => pyLiteral(x as ScadValue)).join(', ')}${v.length === 1 ? ',' : ''})`;
}

/** Splits `value  # comment` (a # inside a string does not count). */
function splitComment(rest: string): [string, string] {
  let q: string | null = null;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]!;
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '#') return [rest.slice(0, i), rest.slice(i + 1)];
  }
  return [rest, ''];
}

function applyHint(p: ScadParam, hint: string): void {
  const h = hint.trim();
  const range = /^\[\s*(-?[\d.]+)\s*(?::\s*(-?[\d.]+)\s*)?(?::\s*(-?[\d.]+)\s*)?\]$/.exec(h);
  if (range && p.type === 'number') {
    const a = Number(range[1]);
    const b = range[2] !== undefined ? Number(range[2]) : undefined;
    const c = range[3] !== undefined ? Number(range[3]) : undefined;
    if (b === undefined) Object.assign(p, { min: 0, max: a });
    else if (c === undefined) Object.assign(p, { min: a, max: b });
    else Object.assign(p, { min: a, step: b, max: c });
    return;
  }
  const list = /^\[(.+)\]$/.exec(h);
  if (list) {
    const opts = list[1]!
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const m = /^(.+?)\s*:\s*(.+)$/.exec(x);
        const rawV = m ? m[1]! : x;
        const label = m ? m[2]! : x;
        const lit = parsePyLiteral(rawV);
        const value: ScadValue =
          p.type === 'number' ? (typeof lit === 'number' ? lit : Number(rawV)) : (lit ?? rawV);
        return { value, label: label.replace(/^['"]|['"]$/g, '') };
      })
      .filter((o) => (p.type === 'number' ? Number.isFinite(o.value as number) : true));
    if (opts.length) p.options = opts;
    return;
  }
  if (p.type === 'string' && /^\d+$/.test(h)) p.maxLength = Number(h);
}

/**
 * Top-level `name = literal` lines before the first def / class: number, string or bool, with
 * an optional hint after "#" ([min:max], [min:step:max], [a, b], [1:Uno, 2:Dos]). A comment
 * line just above is its description; `# [Grupo]` starts a group.
 */
export function parseCqParams(code: string): ScadParam[] {
  const out: ScadParam[] = [];
  const lines = code.split(/\r?\n/);
  let group: string | undefined;
  let desc: string | undefined;
  for (let i = 0; i < lines.length && out.length < 200; i++) {
    const line = lines[i]!;
    if (/^(def|class|async\s+def|if\s+__name__)\b/.test(line)) break;
    const g = /^#\s*\[\s*([^\]:]+?)\s*\]\s*$/.exec(line);
    if (g) {
      group = /^hidden$/i.test(g[1]!) ? '__hidden' : g[1]!;
      desc = undefined;
      continue;
    }
    const c = /^#\s?(.*)$/.exec(line);
    if (c) {
      desc = c[1]!.trim() || undefined;
      continue;
    }
    const m = /^([A-Za-z_]\w*)\s*=(?!=)(.*)$/.exec(line);
    if (!m || !NAME.test(m[1]!)) {
      desc = undefined;
      continue;
    }
    const [valueRaw, comment] = splitComment(m[2]!);
    const value = parsePyLiteral(valueRaw);
    if (value === null || group === '__hidden') {
      desc = undefined;
      continue;
    }
    const p: ScadParam = {
      name: m[1]!,
      value,
      type:
        typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string',
      line: i + 1,
      ...(desc ? { description: desc } : {}),
      ...(group ? { group } : {}),
    };
    const hint = comment.trim();
    if (hint.startsWith('[') || (p.type === 'string' && /^\d+$/.test(hint))) applyHint(p, hint);
    else if (hint && !p.description) p.description = hint;
    // The last assignment wins in Python: keep that one.
    const dup = out.findIndex((x) => x.name === p.name);
    if (dup >= 0) out.splice(dup, 1);
    out.push(p);
    desc = undefined;
  }
  return out;
}

/** A value of the right type for the parameter, or null. */
export function coerceCq(p: ScadParam, raw: unknown): ScadValue | null {
  if (p.type === 'number') {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  if (p.type === 'boolean') return typeof raw === 'boolean' ? raw : null;
  if (p.type === 'string') return typeof raw === 'string' ? raw.slice(0, 1000) : null;
  return null;
}

/** The source with each given value written into its assignment line (comments kept). */
export function applyCqValues(code: string, values: Record<string, unknown>): string {
  const params = parseCqParams(code);
  if (!params.length || !Object.keys(values).length) return code;
  const eol = code.includes('\r\n') ? '\r\n' : '\n';
  const lines = code.split(/\r?\n/);
  for (const p of params) {
    if (!(p.name in values)) continue;
    const v = coerceCq(p, values[p.name]);
    if (v === null) continue;
    lines[p.line - 1] = setCqLine(lines[p.line - 1]!, v);
  }
  return lines.join(eol);
}

/** One `name = value  # hint` line with a new value. */
export function setCqLine(line: string, v: ScadValue): string {
  const m = /^(\s*[A-Za-z_]\w*\s*=\s*)(.*)$/.exec(line);
  if (!m) return line;
  const [value, comment] = splitComment(m[2]!);
  const pad = /\s*$/.exec(value)![0];
  return `${m[1]}${pyLiteral(v)}${comment ? `${pad || '  '}#${comment}` : ''}`;
}

/** What the Python runner writes back (JSON). */
export interface CqRunnerResult {
  ok: boolean;
  version?: string;
  /** print() / log() lines of the script. */
  echo?: string[];
  warnings?: string[];
  error?: { type: string; message: string; line?: number | null; file?: string | null };
  /** Bounding box in mm: [xmin, ymin, zmin, xmax, ymax, zmax]. */
  bbox?: number[];
  objects?: number;
}

/** The runner's answer as the OpenSCAD log the 3D view and the agent already show. */
export function cqLog(r: CqRunnerResult): ScadLog {
  const messages: ScadMessage[] = [];
  if (r.error) {
    const line = typeof r.error.line === 'number' ? r.error.line : undefined;
    messages.push({
      severity: 'error',
      message: `${r.error.type}: ${r.error.message}`.trim(),
      ...(r.error.file ? { file: r.error.file } : {}),
      ...(line ? { line } : {}),
    });
  }
  for (const w of r.warnings ?? []) messages.push({ severity: 'warning', message: w });
  for (const e of r.echo ?? []) messages.push({ severity: 'echo', message: e });
  return {
    messages,
    ...(r.ok
      ? { dimension: '3d' as const }
      : r.error?.type === 'EmptyModel'
        ? { dimension: 'empty' as const }
        : {}),
  };
}

/** Starter CadQuery script (the CAD panel's template and cad_new "cq_caja"). */
export const CQ_TEMPLATE = `import cadquery as cq

# [Medidas]
# Ancho de la caja (mm)
ancho = 60  # [20:1:200]
# Fondo de la caja (mm)
fondo = 40  # [20:1:200]
alto = 25  # [10:1:120]
pared = 2  # [1:0.5:6]
# Radio de las esquinas
redondeo = 4  # [0:0.5:12]
# [Opciones]
con_agujero = True

caja = (
    cq.Workplane("XY")
    .box(ancho, fondo, alto, centered=(True, True, False))
    .edges("|Z")
    .fillet(redondeo)
    .faces(">Z")
    .shell(-pared)
)
if con_agujero:
    caja = caja.faces("<X").workplane(centerOption="CenterOfBoundBox").hole(8)

show_object(caja, name="caja")
`;
