import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import {
  fail,
  num,
  ok,
  pngShot,
  runCli,
  str,
  tail,
  inProject,
  type IntegrationCtx,
  type IntegrationModule,
} from './types.js';

/**
 * KiCad (8 and 9) through its kicad-cli: what the project has (board size, layers, parts,
 * nets), electrical / design rule checks (ERC on the schematic, DRC on the board) read as a
 * compact list, exports for manufacturing (Gerber + drill zipped, BOM, PDF, SVG, STEP, pick
 * and place, netlist) and a 3D render of the board (KiCad 9) the model can look at.
 */

const INSTALL =
  'kicad-cli no está instalado: instala KiCad 8 o 9 (https://www.kicad.org/download/). Si está en otra carpeta, define ZINARIX_KICAD_CLI con la ruta de kicad-cli.';

// ---------------------------------------------------------------------------------------
// S-expressions (.kicad_pcb, .kicad_sch)

export type SExp = string | SExp[];

/** A small, forgiving s-expression reader: lists, atoms and "quoted strings" (with \ escapes). */
export function parseSexpr(text: string): SExp[] {
  const top: SExp[] = [];
  const stack: SExp[][] = [top];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 40 /* ( */) {
      const l: SExp[] = [];
      stack[stack.length - 1]!.push(l);
      stack.push(l);
      i++;
    } else if (c === 41 /* ) */) {
      if (stack.length > 1) stack.pop();
      i++;
    } else if (c <= 32) {
      i++;
    } else if (c === 34 /* " */) {
      let j = i + 1;
      let s = '';
      while (j < n) {
        const q = text.indexOf('"', j);
        const b = text.indexOf('\\', j);
        if (q < 0) {
          s += text.slice(j);
          j = n;
          break;
        }
        if (b >= 0 && b < q) {
          s += text.slice(j, b) + (text[b + 1] ?? '');
          j = b + 2;
          continue;
        }
        s += text.slice(j, q);
        j = q + 1;
        break;
      }
      stack[stack.length - 1]!.push(s);
      i = j;
    } else {
      let j = i;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d <= 32 || d === 40 || d === 41 || d === 34) break;
        j++;
      }
      stack[stack.length - 1]!.push(text.slice(i, j));
      i = j;
    }
  }
  return top;
}

const isList = (x: SExp | undefined): x is SExp[] => Array.isArray(x);
const head = (l: SExp[]): string => (typeof l[0] === 'string' ? l[0] : '');
const kids = (l: SExp[], name: string): SExp[][] =>
  l.filter((x): x is SExp[] => isList(x) && head(x) === name);
const kid = (l: SExp[], name: string): SExp[] | undefined => kids(l, name)[0];

export interface PcbSummary {
  version?: string;
  generator?: string;
  title?: string;
  thicknessMm?: number;
  copperLayers: string[];
  widthMm?: number;
  heightMm?: number;
  footprints: number;
  nets: number;
  tracks: number;
  vias: number;
  zones: number;
}

/** What a .kicad_pcb holds, without KiCad: board outline size, copper layers, parts, nets. */
export function summarizePcb(text: string): PcbSummary {
  const root = parseSexpr(text).find((x): x is SExp[] => isList(x) && head(x) === 'kicad_pcb');
  if (!root) throw new Error('No es un archivo .kicad_pcb (falta "(kicad_pcb").');
  const s: PcbSummary = { copperLayers: [], footprints: 0, nets: 0, tracks: 0, vias: 0, zones: 0 };
  const v = kid(root, 'version');
  if (v && typeof v[1] === 'string') s.version = v[1];
  const g = kid(root, 'generator');
  if (g && typeof g[1] === 'string') s.generator = g[1];
  const tb = kid(root, 'title_block');
  const title = tb && kid(tb, 'title');
  if (title && typeof title[1] === 'string' && title[1]) s.title = title[1];
  const general = kid(root, 'general');
  const th = general && kid(general, 'thickness');
  if (th && typeof th[1] === 'string' && Number.isFinite(Number(th[1])))
    s.thicknessMm = Number(th[1]);
  const layers = kid(root, 'layers');
  if (layers)
    for (const l of layers.slice(1))
      if (isList(l) && typeof l[1] === 'string' && l[1].endsWith('.Cu')) s.copperLayers.push(l[1]);

  const fps = [...kids(root, 'footprint'), ...kids(root, 'module')];
  s.footprints = fps.length;
  s.tracks = kids(root, 'segment').length + kids(root, 'arc').length;
  s.vias = kids(root, 'via').length;
  s.zones = kids(root, 'zone').length;

  // Nets: the top-level declarations (net 0 "" is "no net"); boards without them are counted
  // from the pads.
  const declared = kids(root, 'net').filter((n) => n[1] !== '0' && n[2] !== '');
  if (declared.length) s.nets = declared.length;
  else {
    const names = new Set<string>();
    for (const fp of fps)
      for (const pad of kids(fp, 'pad')) {
        const net = kid(pad, 'net');
        const name = net
          ? typeof net[2] === 'string'
            ? net[2]
            : typeof net[1] === 'string'
              ? net[1]
              : ''
          : '';
        if (name) names.add(name);
      }
    s.nets = names.size;
  }

  // Board outline: graphic items on Edge.Cuts.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  const pt = (l: SExp[] | undefined): [number, number] | null =>
    l && typeof l[1] === 'string' && typeof l[2] === 'string' ? [Number(l[1]), Number(l[2])] : null;
  for (const item of root) {
    if (!isList(item) || !/^gr_(line|arc|rect|circle|poly|curve)$/.test(head(item))) continue;
    const layer = kid(item, 'layer');
    if (!layer || layer[1] !== 'Edge.Cuts') continue;
    if (head(item) === 'gr_circle') {
      const c = pt(kid(item, 'center'));
      const e = pt(kid(item, 'end'));
      if (c && e) {
        const r = Math.hypot(e[0] - c[0], e[1] - c[1]);
        add(c[0] - r, c[1] - r);
        add(c[0] + r, c[1] + r);
      }
      continue;
    }
    for (const k of ['start', 'mid', 'end']) {
      const p = pt(kid(item, k));
      if (p) add(p[0], p[1]);
    }
    const pts = kid(item, 'pts');
    if (pts)
      for (const xy of kids(pts, 'xy')) {
        const p = pt(xy);
        if (p) add(p[0], p[1]);
      }
  }
  if (maxX > minX && maxY > minY) {
    s.widthMm = Math.round((maxX - minX) * 100) / 100;
    s.heightMm = Math.round((maxY - minY) * 100) / 100;
  }
  return s;
}

export function describePcb(s: PcbSummary): string {
  return [
    s.title ? `Título: ${s.title}` : '',
    s.widthMm !== undefined
      ? `Tamaño (Edge.Cuts): ${s.widthMm} × ${s.heightMm} mm`
      : 'Tamaño: sin contorno en Edge.Cuts',
    `Capas de cobre: ${s.copperLayers.length}${s.copperLayers.length ? ` (${s.copperLayers.join(', ')})` : ''}${s.thicknessMm ? ` · grosor ${s.thicknessMm} mm` : ''}`,
    `Huellas: ${s.footprints} · redes: ${s.nets} · pistas: ${s.tracks} · vías: ${s.vias} · zonas: ${s.zones}`,
    s.version ? `Formato ${s.version}${s.generator ? ` (${s.generator})` : ''}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------------------
// ERC / DRC reports (kicad-cli … --format json)

export interface Violation {
  severity: string;
  type: string;
  description: string;
  /** Schematic sheet (ERC) or the report section (DRC: unconnected, parity). */
  where?: string;
  items: { description: string; x?: number; y?: number }[];
}

export interface CheckReport {
  kind: 'erc' | 'drc';
  units: string;
  version?: string;
  violations: Violation[];
}

function readViolations(list: unknown, where?: string): Violation[] {
  if (!Array.isArray(list)) return [];
  return list.map((v: Record<string, unknown>) => ({
    severity: String(v.severity ?? 'error'),
    type: String(v.type ?? ''),
    description: String(v.description ?? ''),
    where,
    items: (Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : []).map((it) => {
      const pos = it.pos as { x?: number; y?: number } | undefined;
      return {
        description: String(it.description ?? ''),
        x: typeof pos?.x === 'number' ? pos.x : undefined,
        y: typeof pos?.y === 'number' ? pos.y : undefined,
      };
    }),
  }));
}

const SEV_ORDER: Record<string, number> = { error: 0, warning: 1 };

/** The JSON report of `kicad-cli sch erc` or `kicad-cli pcb drc`, as one list (errors first). */
export function parseCheckReport(json: unknown): CheckReport {
  const j = (json ?? {}) as Record<string, unknown>;
  const kind: 'erc' | 'drc' =
    Array.isArray(j.sheets) || String(j.$schema ?? '').includes('erc') ? 'erc' : 'drc';
  const violations: Violation[] = [];
  if (kind === 'erc') {
    for (const sh of (j.sheets as Record<string, unknown>[] | undefined) ?? [])
      violations.push(...readViolations(sh.violations, String(sh.path ?? '/')));
  } else {
    violations.push(...readViolations(j.violations));
    violations.push(...readViolations(j.unconnected_items, 'sin conectar'));
    violations.push(...readViolations(j.schematic_parity, 'paridad con el esquema'));
  }
  violations.sort((a, b) => (SEV_ORDER[a.severity] ?? 2) - (SEV_ORDER[b.severity] ?? 2));
  return {
    kind,
    units: String(j.coordinate_units ?? 'mm'),
    version: typeof j.kicad_version === 'string' ? j.kicad_version : undefined,
    violations,
  };
}

export function formatCheckReport(r: CheckReport, max = 150): string {
  const name = r.kind === 'erc' ? 'ERC (esquema)' : 'DRC (placa)';
  const count = (sev: string) => r.violations.filter((v) => v.severity === sev).length;
  const others = r.violations.length - count('error') - count('warning');
  const lines = [
    `${name}: ${r.violations.length} avisos · ${count('error')} errores · ${count('warning')} advertencias${others ? ` · ${others} otros` : ''}`,
  ];
  for (const v of r.violations.slice(0, max)) {
    const items = v.items
      .slice(0, 4)
      .map(
        (it) =>
          `${it.description}${it.x !== undefined ? ` @ (${round(it.x)}, ${round(it.y ?? 0)}) ${r.units}` : ''}`,
      )
      .join(' | ');
    lines.push(
      `- [${v.severity}] ${v.type ? `${v.type}: ` : ''}${v.description}${v.where && v.where !== '/' ? ` [${v.where}]` : ''}${items ? `\n    ${items}` : ''}`,
    );
  }
  if (r.violations.length > max) lines.push(`… y ${r.violations.length - max} más`);
  return lines.join('\n');
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------------------------
// ZIP (stored or deflated, no dependencies) for the Gerber package

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipFiles(entries: { name: string; data: Buffer }[], date = new Date()): Buffer {
  const time =
    ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const day =
    (((Math.max(1980, date.getFullYear()) - 1980) << 9) |
      ((date.getMonth() + 1) << 5) |
      date.getDate()) &
    0xffff;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const crc = crc32(e.data);
    const deflated = deflateRawSync(e.data);
    const stored = deflated.length >= e.data.length;
    const body = stored ? e.data : deflated;
    const method = stored ? 0 : 8;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(day, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(day, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// ---------------------------------------------------------------------------------------
// Project files

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.venv', 'venv', 'target']);

/** The KiCad files of the project (relative paths), skipping backups and the usual heavy folders. */
export function listKicadFiles(root: string, maxDepth = 5, limit = 400): string[] {
  const found: string[] = [];
  let seen = 0;
  const walk = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      if (found.length >= limit || ++seen > 20_000) return;
      const p = join(dir, n);
      if (/\.kicad_(pro|sch|pcb)$/i.test(n)) {
        found.push(relative(root, p).replace(/\\/g, '/'));
        continue;
      }
      if (depth >= maxDepth || n.startsWith('.') || SKIP.has(n) || /-backups$/i.test(n)) continue;
      try {
        if (statSync(p).isDirectory()) walk(p, depth + 1);
      } catch {
        /* unreadable */
      }
    }
  };
  walk(root, 0);
  return found.sort();
}

export interface KiFiles {
  /** Folder of the project and its name (the file name without extension). */
  dir: string;
  name: string;
  pro?: string;
  sch?: string;
  pcb?: string;
  /** Which kind the user pointed at (when a file was given). */
  picked?: 'pro' | 'sch' | 'pcb';
}

/** The project's files from a "file" argument (any of .kicad_pro/.kicad_sch/.kicad_pcb) or the only project. */
export function resolveKicad(root: string | undefined, file: string): KiFiles {
  let abs: string;
  if (file) abs = inProject(root, file);
  else {
    if (!root) throw new Error('Abre una carpeta de proyecto primero.');
    const all = listKicadFiles(root);
    const pros = all.filter((f) => f.endsWith('.kicad_pro'));
    const pick = pros.length
      ? pros
      : all.filter((f) => f.endsWith('.kicad_pcb') || f.endsWith('.kicad_sch'));
    const bases = [...new Set(pick.map((f) => f.replace(/\.kicad_(pro|sch|pcb)$/, '')))];
    if (!bases.length)
      throw new Error('No hay ningún proyecto de KiCad (.kicad_pro) en la carpeta abierta.');
    if (bases.length > 1)
      throw new Error(
        `Hay varios proyectos de KiCad; indica "file": ${pick.slice(0, 20).join(', ')}`,
      );
    const f = pick.find((x) => x.startsWith(bases[0]!))!;
    abs = inProject(root, f);
  }
  const ext = extname(abs).toLowerCase();
  if (!['.kicad_pro', '.kicad_sch', '.kicad_pcb'].includes(ext))
    throw new Error(`No es un archivo de KiCad (.kicad_pro, .kicad_sch o .kicad_pcb): ${file}`);
  if (!existsSync(abs)) throw new Error(`No existe: ${file}`);
  const dir = dirname(abs);
  const name = basename(abs, extname(abs));
  const sibling = (e: string) => {
    const p = join(dir, name + e);
    return existsSync(p) ? p : undefined;
  };
  return {
    dir,
    name,
    pro: sibling('.kicad_pro'),
    sch: sibling('.kicad_sch'),
    pcb: sibling('.kicad_pcb'),
    picked: file ? (ext.slice(7) as 'pro' | 'sch' | 'pcb') : undefined,
  };
}

const kc = (args: string[], ctx: IntegrationCtx, cwd?: string, timeout = 180_000) =>
  runCli('kicad-cli', args, { cwd, timeout, signal: ctx.signal, installHint: INSTALL });

/** Major version of kicad-cli (8, 9…), 0 when it cannot be told. */
async function kicadVersion(ctx: IntegrationCtx): Promise<{ text: string; major: number }> {
  const r = await kc(['version'], ctx, undefined, 30_000);
  const text = (r.out || r.err).trim();
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return { text: m ? m[0] : text || '?', major: m ? Number(m[1]) : 0 };
}

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'zs-kicad-'));
}

const DEFAULT_TECH = [
  'F.Paste',
  'B.Paste',
  'F.Silkscreen',
  'B.Silkscreen',
  'F.Mask',
  'B.Mask',
  'Edge.Cuts',
];

function layerList(v: string): string {
  if (!/^[A-Za-z0-9_.,]+$/.test(v))
    throw new Error(`Capas no válidas: ${v} (ejemplo: F.Cu,B.Cu,Edge.Cuts)`);
  return v;
}

/** Copper layers of the board (from the file), for the Gerber set. */
function copperOf(pcb: string): string[] {
  try {
    const s = summarizePcb(readFileSync(pcb, 'utf8'));
    if (s.copperLayers.length) return s.copperLayers;
  } catch {
    /* fall back */
  }
  return ['F.Cu', 'B.Cu'];
}

const KINDS = ['gerbers', 'bom', 'pdf', 'svg', 'step', 'pos', 'netlist'] as const;
type Kind = (typeof KINDS)[number];

interface ExportPlan {
  kind: Kind;
  outDir: string;
  /** What ends up in the project (file or folder). */
  target: string;
  steps: string[][];
  input: string;
}

/** The kicad-cli calls of an export (no running): used by the approval card and by run. */
export function planExport(f: KiFiles, kind: Kind, outDir: string, layers = ''): ExportPlan {
  const needPcb = () => {
    if (!f.pcb) throw new Error(`Este proyecto no tiene placa (${f.name}.kicad_pcb).`);
    return f.pcb;
  };
  const needSch = () => {
    if (!f.sch) throw new Error(`Este proyecto no tiene esquema (${f.name}.kicad_sch).`);
    return f.sch;
  };
  const o = (n: string) => join(outDir, n);
  switch (kind) {
    case 'gerbers': {
      const pcb = needPcb();
      const folder = o(`${f.name}-gerbers`);
      const ls = layers ? layerList(layers) : [...copperOf(pcb), ...DEFAULT_TECH].join(',');
      return {
        kind,
        outDir,
        input: pcb,
        target: o(`${f.name}-gerbers.zip`),
        steps: [
          ['pcb', 'export', 'gerbers', '--output', folder + sep, '--layers', ls, pcb],
          [
            'pcb',
            'export',
            'drill',
            '--output',
            folder + sep,
            '--format',
            'excellon',
            '--excellon-units',
            'mm',
            '--generate-map',
            '--map-format',
            'gerberx2',
            pcb,
          ],
        ],
      };
    }
    case 'bom': {
      const sch = needSch();
      const out = o(`${f.name}-bom.csv`);
      return {
        kind,
        outDir,
        input: sch,
        target: out,
        steps: [['sch', 'export', 'bom', '--output', out, '--group-by', 'Value,Footprint', sch]],
      };
    }
    case 'pdf': {
      if (f.picked === 'pcb' || !f.sch) {
        const pcb = needPcb();
        const out = o(`${f.name}-board.pdf`);
        const ls = layers ? layerList(layers) : 'F.Cu,F.Silkscreen,F.Mask,Edge.Cuts';
        return {
          kind,
          outDir,
          input: pcb,
          target: out,
          steps: [['pcb', 'export', 'pdf', '--output', out, '--layers', ls, pcb]],
        };
      }
      const out = o(`${f.name}-schematic.pdf`);
      return {
        kind,
        outDir,
        input: f.sch,
        target: out,
        steps: [['sch', 'export', 'pdf', '--output', out, f.sch]],
      };
    }
    case 'svg': {
      if (f.picked === 'sch' || !f.pcb) {
        const sch = needSch();
        const folder = o(`${f.name}-schematic-svg`);
        return {
          kind,
          outDir,
          input: sch,
          target: folder,
          steps: [['sch', 'export', 'svg', '--output', folder, sch]],
        };
      }
      const out = o(`${f.name}-board.svg`);
      const ls = layers ? layerList(layers) : 'F.Cu,F.Silkscreen,F.Mask,Edge.Cuts';
      return {
        kind,
        outDir,
        input: f.pcb,
        target: out,
        steps: [
          [
            'pcb',
            'export',
            'svg',
            '--output',
            out,
            '--layers',
            ls,
            '--exclude-drawing-sheet',
            '--page-size-mode',
            '2',
            f.pcb,
          ],
        ],
      };
    }
    case 'step': {
      const pcb = needPcb();
      const out = o(`${f.name}.step`);
      return {
        kind,
        outDir,
        input: pcb,
        target: out,
        steps: [['pcb', 'export', 'step', '--output', out, '--subst-models', '--force', pcb]],
      };
    }
    case 'pos': {
      const pcb = needPcb();
      const out = o(`${f.name}-pos.csv`);
      return {
        kind,
        outDir,
        input: pcb,
        target: out,
        steps: [
          [
            'pcb',
            'export',
            'pos',
            '--output',
            out,
            '--format',
            'csv',
            '--units',
            'mm',
            '--side',
            'both',
            pcb,
          ],
        ],
      };
    }
    case 'netlist': {
      const sch = needSch();
      const out = o(`${f.name}.net`);
      return {
        kind,
        outDir,
        input: sch,
        target: out,
        steps: [['sch', 'export', 'netlist', '--output', out, sch]],
      };
    }
  }
}

function exportPlanFor(a: Record<string, unknown>, ctx: IntegrationCtx): ExportPlan {
  const kind = str(a, 'kind') as Kind;
  if (!KINDS.includes(kind)) throw new Error(`kind: ${KINDS.join(', ')}.`);
  const f = resolveKicad(ctx.root, str(a, 'file'));
  const outDir = inProject(ctx.root, str(a, 'output') || 'fab');
  return planExport(f, kind, outDir, str(a, 'layers'));
}

const rel = (root: string | undefined, p: string) =>
  root ? relative(root, p).replace(/\\/g, '/') : p;

export const kicad: IntegrationModule = {
  group: {
    id: 'kicad',
    summary: 'KiCad PCB design: ERC/DRC checks, exports (Gerber, drill, BOM, PDF, STEP, renders)',
    prompt:
      '- kicad_info, kicad_check, kicad_export, kicad_render: KiCad 8/9 projects (.kicad_pro with its .kicad_sch schematic and .kicad_pcb board), through kicad-cli. kicad_info first (files, board size, copper layers, footprints, nets). kicad_check runs ERC on the schematic and DRC on the board; read the violations (positions in mm), fix them by editing the files (s-expressions: keep the format and uuids, edit carefully) or tell the user what to change in KiCad, and check again until clean. kicad_render shows the board in 3D (KiCad 9) so you can see it. For manufacturing: kicad_check (DRC clean) → kicad_export kind gerbers (Gerber + drill zipped in fab/, what JLCPCB/PCBWay ask for), bom, pos (pick and place), step (3D model for the enclosure, e.g. with the CAD tools), pdf / svg, netlist. "file" picks the project when there are several.',
    hint: /\b(kicad|pcb|placa de circuito|gerbers?|esquem[aá]tico|schematic)\b/i,
    files: [],
  },
  tools: [
    {
      name: 'kicad_info',
      description:
        'KiCad project overview: kicad-cli version, the .kicad_pro/.kicad_sch/.kicad_pcb files of the open folder, and for each board its size (Edge.Cuts outline), copper layers, footprints, nets, tracks, vias and zones.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: 'Only this KiCad file (default: every board of the project)',
          },
        },
      },
    },
    {
      name: 'kicad_check',
      description:
        'Run KiCad checks and list the violations (severity, type, description, items with positions in mm): ERC on the schematic, DRC on the board (with unconnected items; schematic parity optional). Writes only to a temp folder.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '.kicad_pro, .kicad_sch or .kicad_pcb (default: the only project)',
          },
          check: {
            type: 'string',
            enum: ['erc', 'drc', 'both'],
            description: 'Default: both (or what the file is)',
          },
          parity: {
            type: 'boolean',
            description: 'DRC: also check the board against the schematic',
          },
        },
      },
    },
    {
      name: 'kicad_export',
      description:
        'Export KiCad outputs into the project (default folder fab/): gerbers (Gerber + Excellon drill + drill map, zipped as <name>-gerbers.zip), bom (CSV grouped by value/footprint), pdf (schematic; the board when file is the .kicad_pcb), svg (board top layers; schematic sheets when file is the .kicad_sch), step (3D model), pos (pick and place CSV, both sides, mm), netlist. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...KINDS] },
          file: {
            type: 'string',
            description: '.kicad_pro, .kicad_sch or .kicad_pcb (default: the only project)',
          },
          output: { type: 'string', description: 'Folder in the project (default fab)' },
          layers: {
            type: 'string',
            description:
              'gerbers/pdf/svg of the board: comma-separated layers, e.g. F.Cu,B.Cu,Edge.Cuts',
          },
        },
        required: ['kind'],
      },
    },
    {
      name: 'kicad_render',
      description:
        'Render the board in 3D with kicad-cli pcb render (KiCad 9) and return the picture so you can see it. KiCad 8 has no renderer: an SVG is exported to a temp folder instead (no picture).',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '.kicad_pcb or .kicad_pro (default: the only project)',
          },
          side: { type: 'string', enum: ['top', 'bottom'] },
          width: { type: 'integer', minimum: 200, maximum: 3000 },
          height: { type: 'integer', minimum: 200, maximum: 3000 },
          quality: {
            type: 'string',
            enum: ['basic', 'high'],
            description: 'high is slower (raytracing)',
          },
        },
      },
    },
  ],
  readOnly: ['kicad_info', 'kicad_check', 'kicad_render'],
  preview(name, a, ctx) {
    if (name !== 'kicad_export') return null;
    try {
      const p = exportPlanFor(a, ctx);
      return {
        risk: 'medium',
        warning: `La IA exportará ${p.kind} de KiCad a ${rel(ctx.root, p.target)} (puede sobrescribir archivos de esa carpeta).`,
        allowKey: 'kicad:export',
        action: `KiCad · exportar ${p.kind} → ${rel(ctx.root, p.target)}`,
        path: rel(ctx.root, p.target),
        command: p.steps
          .map((s) => `kicad-cli ${s.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ')}`)
          .join('\n'),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      switch (name) {
        case 'kicad_info': {
          const out: string[] = [];
          try {
            out.push(`kicad-cli ${(await kicadVersion(ctx)).text}`);
          } catch (e) {
            out.push((e as Error).message);
          }
          const file = str(a, 'file');
          let boards: string[];
          if (file) {
            const f = resolveKicad(ctx.root, file);
            out.push(
              `Proyecto ${f.name}: ${[f.pro, f.sch, f.pcb]
                .filter(Boolean)
                .map((p) => rel(ctx.root, p!))
                .join(', ')}`,
            );
            boards = f.pcb ? [f.pcb] : [];
          } else {
            if (!ctx.root) return fail('Abre una carpeta de proyecto primero.');
            const files = listKicadFiles(ctx.root);
            if (!files.length)
              return ok(
                `${out.join('\n')}\nNo hay archivos de KiCad en la carpeta abierta.`,
                '0 archivos',
              );
            out.push('Archivos:', ...files.map((f) => `  ${f}`));
            boards = files
              .filter((f) => f.endsWith('.kicad_pcb'))
              .slice(0, 5)
              .map((f) => join(ctx.root!, f));
          }
          for (const b of boards) {
            out.push('', `Placa ${rel(ctx.root, b)}:`);
            try {
              if (statSync(b).size > 60 * 1024 * 1024) out.push('  (demasiado grande para leerla)');
              else
                out.push(describePcb(summarizePcb(readFileSync(b, 'utf8'))).replace(/^/gm, '  '));
            } catch (e) {
              out.push(`  ${(e as Error).message}`);
            }
          }
          return ok(out.join('\n'), `${boards.length} placas`);
        }
        case 'kicad_check': {
          const f = resolveKicad(ctx.root, str(a, 'file'));
          let check =
            str(a, 'check') || (f.picked === 'sch' ? 'erc' : f.picked === 'pcb' ? 'drc' : 'both');
          if (!['erc', 'drc', 'both'].includes(check)) return fail('check: erc, drc o both.');
          if (check === 'both' && !f.sch) check = 'drc';
          if (check === 'both' && !f.pcb) check = 'erc';
          const t = tmp();
          try {
            const parts: string[] = [];
            let errors = 0;
            const run = async (kind: 'erc' | 'drc') => {
              const input = kind === 'erc' ? f.sch : f.pcb;
              if (!input) {
                parts.push(
                  `${kind.toUpperCase()}: no hay ${kind === 'erc' ? '.kicad_sch' : '.kicad_pcb'}.`,
                );
                return;
              }
              const out = join(t, `${kind}.json`);
              const args =
                kind === 'erc'
                  ? [
                      'sch',
                      'erc',
                      '--format',
                      'json',
                      '--severity-all',
                      '--units',
                      'mm',
                      '--output',
                      out,
                      input,
                    ]
                  : [
                      'pcb',
                      'drc',
                      '--format',
                      'json',
                      '--severity-all',
                      '--units',
                      'mm',
                      ...(a.parity === true ? ['--schematic-parity'] : []),
                      '--output',
                      out,
                      input,
                    ];
              const r = await kc(args, ctx, f.dir);
              if (!existsSync(out)) {
                parts.push(
                  `${kind.toUpperCase()} falló (código ${r.code}):\n${tail(r.out + r.err)}`,
                );
                errors++;
                return;
              }
              const rep = parseCheckReport(JSON.parse(readFileSync(out, 'utf8')));
              errors += rep.violations.filter((v) => v.severity === 'error').length;
              parts.push(formatCheckReport(rep));
            };
            if (check !== 'drc') await run('erc');
            if (check !== 'erc') await run('drc');
            return ok(parts.join('\n\n'), errors ? `${errors} errores` : 'sin errores');
          } finally {
            rmSync(t, { recursive: true, force: true });
          }
        }
        case 'kicad_export': {
          const p = exportPlanFor(a, ctx);
          mkdirSync(p.outDir, { recursive: true });
          const logs: string[] = [];
          for (const s of p.steps) {
            if (p.kind === 'gerbers') mkdirSync(s[4]!, { recursive: true });
            const r = await kc(s, ctx, dirname(p.input), 300_000);
            logs.push((r.out + r.err).trim());
            if (r.code !== 0)
              return fail(
                `kicad-cli ${s.slice(0, 3).join(' ')} falló (código ${r.code}):\n${tail(r.out + r.err)}`,
              );
          }
          if (p.kind === 'gerbers') {
            const folder = p.steps[0]![4]!.replace(/[\\/]+$/, '');
            const files = readdirSync(folder).filter((n) => statSync(join(folder, n)).isFile());
            if (!files.length)
              return fail(
                `kicad-cli no generó archivos en ${rel(ctx.root, folder)}.\n${tail(logs.join('\n'))}`,
              );
            writeFileSync(
              p.target,
              zipFiles(files.map((n) => ({ name: n, data: readFileSync(join(folder, n)) }))),
            );
            return ok(
              `Gerber y taladros: ${rel(ctx.root, p.target)} (${files.length} archivos: ${files.join(', ')}). La carpeta ${rel(ctx.root, folder)} tiene los mismos archivos sueltos.`,
              rel(ctx.root, p.target),
            );
          }
          if (!existsSync(p.target))
            return fail(
              `kicad-cli terminó pero no se ve ${rel(ctx.root, p.target)}.\n${tail(logs.join('\n'))}`,
            );
          return ok(
            `Exportado: ${rel(ctx.root, p.target)}${logs.join('').trim() ? `\n${tail(logs.join('\n'), 15)}` : ''}`,
            rel(ctx.root, p.target),
          );
        }
        case 'kicad_render': {
          const f = resolveKicad(ctx.root, str(a, 'file'));
          if (!f.pcb) return fail(`Este proyecto no tiene placa (${f.name}.kicad_pcb).`);
          const side = str(a, 'side') === 'bottom' ? 'bottom' : 'top';
          const t = tmp();
          let keep = false;
          try {
            const v = await kicadVersion(ctx);
            if (v.major >= 9) {
              const png = join(t, 'render.png');
              const r = await kc(
                [
                  'pcb',
                  'render',
                  '--output',
                  png,
                  '--side',
                  side,
                  '--width',
                  String(num(a, 'width', 1600, 200, 3000)),
                  '--height',
                  String(num(a, 'height', 1000, 200, 3000)),
                  '--quality',
                  str(a, 'quality') === 'high' ? 'high' : 'basic',
                  f.pcb,
                ],
                ctx,
                f.dir,
                300_000,
              );
              if (existsSync(png)) {
                const img = pngShot(readFileSync(png));
                return ok(
                  `Render 3D de ${rel(ctx.root, f.pcb)} (cara ${side === 'top' ? 'superior' : 'inferior'}).`,
                  'render',
                  { image: img },
                );
              }
              if (!/render/i.test(r.out + r.err) || r.code === 0)
                return fail(
                  `kicad-cli pcb render falló (código ${r.code}):\n${tail(r.out + r.err)}`,
                );
            }
            // KiCad 8 (or a CLI without "render"): a flat SVG of the board instead.
            const svg = join(t, `${f.name}-${side}.svg`);
            const layersOf =
              side === 'top'
                ? 'F.Cu,F.Silkscreen,F.Mask,Edge.Cuts'
                : 'B.Cu,B.Silkscreen,B.Mask,Edge.Cuts';
            const r = await kc(
              [
                'pcb',
                'export',
                'svg',
                '--output',
                svg,
                '--layers',
                layersOf,
                '--exclude-drawing-sheet',
                '--page-size-mode',
                '2',
                f.pcb,
              ],
              ctx,
              f.dir,
            );
            if (!existsSync(svg))
              return fail(
                `kicad-cli pcb export svg falló (código ${r.code}):\n${tail(r.out + r.err)}`,
              );
            keep = true;
            return ok(
              `kicad-cli ${v.text} no tiene "pcb render" (llegó en KiCad 9), así que no hay imagen 3D. Se exportó un SVG plano de la cara ${side === 'top' ? 'superior' : 'inferior'} en ${svg} (carpeta temporal; no puedes verlo como imagen). Para ver la placa, pide al usuario KiCad 9 o usa kicad_export svg/pdf.`,
              'sin imagen (KiCad 8)',
            );
          } finally {
            if (!keep) rmSync(t, { recursive: true, force: true });
          }
        }
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
};
