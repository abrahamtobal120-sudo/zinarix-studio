/**
 * Fase 2.1c: the project graph view (renderer/components/ProjectGraph.tsx). Pure: which
 * nodes and arrows to draw from the project map (2.1a) and where, so it is tested in node.
 *
 * Two levels: the modules of the project, or the files of one module with the modules
 * around it (what it imports and what imports it) as nodes of their own. Arrows go from the
 * importer to the imported; the layout puts them in columns left to right (the entry points
 * and the modules nobody imports on the left), ordered inside each column to cross less.
 */

import type { MapModuleKind, ProjectMap } from './projectMap.js';

export type GraphNodeKind = MapModuleKind | 'file' | 'neighbor';

export interface GraphNode {
  /** Module id, file path, or "mod:<id>" for a neighbour module in the files view. */
  id: string;
  /** Short text on the node. */
  label: string;
  kind: GraphNodeKind;
  /** Files of a module, or symbols of a file (drawn as a small number). */
  size: number;
  /** An entry point is inside (or it is one). */
  entry: boolean;
  /** For a neighbour module: imports it (true) or is imported by the module (false). */
  importer?: boolean;
}

export interface GraphEdge {
  from: string;
  to: string;
  /** How many file-to-file imports the arrow stands for. */
  count: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Nodes left out by the limit. */
  hidden: number;
}

export interface PlacedNode extends GraphNode {
  /** Centre of the node. */
  x: number;
  y: number;
  /** Column, from 0 (left). */
  layer: number;
}

export interface GraphLayout {
  nodes: PlacedNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

/** Most modules drawn at once (the most important ones; the rest are counted in `hidden`). */
export const GRAPH_MAX_MODULES = 60;
/** Most files of one module drawn at once. */
export const GRAPH_MAX_FILES = 80;

/** The last `parts` parts of a path ("apps/desktop/src/main" → "src/main"). */
export function shortLabel(id: string, parts = 2): string {
  const segs = id.split('/').filter(Boolean);
  return segs.length <= parts ? id : `…/${segs.slice(-parts).join('/')}`;
}

/**
 * The modules as a graph: the first `max` in the map's order (most important first), test
 * modules only when asked, and the arrows between the ones drawn.
 */
export function moduleGraph(
  map: Pick<ProjectMap, 'modules' | 'moduleEdges' | 'entries'>,
  o: { tests?: boolean; max?: number; rootLabel?: string } = {},
): Graph {
  const max = o.max ?? GRAPH_MAX_MODULES;
  const pool = map.modules.filter((m) => o.tests || m.kind !== 'test');
  const shown = pool.slice(0, max);
  const ids = new Set(shown.map((m) => m.id));
  const entries = new Set(map.entries.map((e) => e.module));
  return {
    nodes: shown.map((m) => ({
      id: m.id,
      label: m.id === '.' ? (o.rootLabel ?? '.') : shortLabel(m.id),
      kind: m.kind,
      size: m.files.length,
      entry: entries.has(m.id) || m.entries.length > 0,
    })),
    edges: map.moduleEdges
      .filter((e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ from: e.from, to: e.to, count: e.count })),
    hidden: pool.length - shown.length,
  };
}

/**
 * The files of one module as a graph, with the imports between them, plus the modules that
 * import it (left) and that it imports (right) as nodes "mod:<id>", the arrows to and from
 * them added up per file.
 */
export function fileGraph(
  map: Pick<ProjectMap, 'modules' | 'edges' | 'entries'>,
  moduleId: string,
  o: { max?: number; symbols?: ReadonlyMap<string, number>; rootLabel?: string } = {},
): Graph {
  const m = map.modules.find((x) => x.id === moduleId);
  if (!m) return { nodes: [], edges: [], hidden: 0 };
  const max = o.max ?? GRAPH_MAX_FILES;
  const files = m.files.slice(0, max);
  const inside = new Set(files);
  const owner = new Map<string, string>();
  for (const x of map.modules) for (const f of x.files) owner.set(f, x.id);
  const entries = new Set(map.entries.map((e) => e.path));
  const nodes: GraphNode[] = files.map((f) => ({
    id: f,
    label: f.slice(f.lastIndexOf('/') + 1),
    kind: 'file',
    size: o.symbols?.get(f) ?? 0,
    entry: entries.has(f),
  }));
  const counts = new Map<string, GraphEdge>();
  const add = (from: string, to: string) => {
    const k = `${from}\n${to}`;
    const e = counts.get(k);
    if (e) e.count++;
    else counts.set(k, { from, to, count: 1 });
  };
  const neighbors = new Map<string, boolean>();
  for (const [a, b] of map.edges) {
    const ia = inside.has(a);
    const ib = inside.has(b);
    if (ia && ib) {
      if (a !== b) add(a, b);
    } else if (ia || ib) {
      const other = owner.get(ia ? b : a);
      if (!other || other === moduleId) continue; // a file of the module past the limit
      const node = `mod:${other}`;
      // a module both imports and is imported by this one: keep it on the importer side
      if (!neighbors.has(node) || !ia) neighbors.set(node, !ia);
      if (ia) add(a, node);
      else add(node, b);
    }
  }
  for (const [node, importer] of neighbors) {
    const id = node.slice(4);
    const mod = map.modules.find((x) => x.id === id);
    nodes.push({
      id: node,
      label: id === '.' ? (o.rootLabel ?? '.') : shortLabel(id),
      kind: 'neighbor',
      size: mod?.files.length ?? 0,
      entry: false,
      importer,
    });
  }
  return { nodes, edges: [...counts.values()], hidden: m.files.length - files.length };
}

/**
 * Columns for the nodes: a node goes right of every node that imports it (longest path), on
 * the arrows that are left after breaking the cycles (a depth-first walk from the nodes
 * nobody imports, in the given order, drops the arrows that close a loop). Neighbour modules
 * that import go to column 0 and the imported ones to the last column.
 */
export function assignLayers(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): number[] {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const out: number[][] = nodes.map(() => []);
  const indeg = nodes.map(() => 0);
  for (const e of edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    // neighbour modules get their own columns: they do not push the files around
    if (nodes[a]!.kind === 'neighbor' || nodes[b]!.kind === 'neighbor') continue;
    out[a]!.push(b);
    indeg[b]!++;
  }
  // Break cycles: DFS, an arrow to a node still on the stack is a back edge.
  const state = nodes.map(() => 0); // 0 new, 1 on stack, 2 done
  const dag: number[][] = nodes.map(() => []);
  const visit = (start: number) => {
    const stack: [number, number][] = [[start, 0]];
    state[start] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const [v, i] = top;
      if (i >= out[v]!.length) {
        state[v] = 2;
        stack.pop();
        continue;
      }
      top[1]++;
      const w = out[v]![i]!;
      if (state[w] === 1) continue; // back edge
      dag[v]!.push(w);
      if (state[w] === 0) {
        state[w] = 1;
        stack.push([w, 0]);
      }
    }
  };
  for (let i = 0; i < nodes.length; i++) if (indeg[i] === 0 && state[i] === 0) visit(i);
  for (let i = 0; i < nodes.length; i++) if (state[i] === 0) visit(i);
  // Longest path over the DAG (Kahn order).
  const din = nodes.map(() => 0);
  for (const ws of dag) for (const w of ws) din[w]!++;
  const layer = nodes.map(() => 0);
  const queue: number[] = [];
  for (let i = 0; i < nodes.length; i++) if (din[i] === 0) queue.push(i);
  for (let q = 0; q < queue.length; q++) {
    const v = queue[q]!;
    for (const w of dag[v]!) {
      layer[w] = Math.max(layer[w]!, layer[v]! + 1);
      if (--din[w]! === 0) queue.push(w);
    }
  }
  // Neighbour modules: importers first, imported last.
  const inner = nodes.map((n, i) => (n.kind === 'neighbor' ? -1 : layer[i]!));
  const hasImporters = nodes.some((n) => n.kind === 'neighbor' && n.importer);
  const shift = hasImporters ? 1 : 0;
  const last = Math.max(0, ...inner) + shift + 1;
  return nodes.map((n, i) => (n.kind === 'neighbor' ? (n.importer ? 0 : last) : layer[i]! + shift));
}

/**
 * Where every node goes: its column from assignLayers, and inside the column an order that
 * crosses fewer arrows (a few sweeps that sort each column by the mean position of its
 * neighbours in the column before, then after). Columns are centred vertically.
 */
export function layoutGraph(
  g: Pick<Graph, 'nodes' | 'edges'>,
  o: { colWidth?: number; rowHeight?: number; pad?: number } = {},
): GraphLayout {
  const colW = o.colWidth ?? 230;
  const rowH = o.rowHeight ?? 52;
  const pad = o.pad ?? 90;
  if (!g.nodes.length) return { nodes: [], edges: [], width: pad * 2, height: pad * 2 };
  const layers = assignLayers(g.nodes, g.edges);
  // Empty columns (left by the neighbours' shift) collapse.
  const used = [...new Set(layers)].sort((a, b) => a - b);
  const colOf = new Map(used.map((l, i) => [l, i]));
  const cols: number[][] = used.map(() => []);
  g.nodes.forEach((_, i) => cols[colOf.get(layers[i]!)!]!.push(i));
  const pos = new Map<number, number>();
  const setPos = () => cols.forEach((c) => c.forEach((v, i) => pos.set(v, i)));
  setPos();
  const index = new Map(g.nodes.map((n, i) => [n.id, i]));
  const preds: number[][] = g.nodes.map(() => []);
  const succs: number[][] = g.nodes.map(() => []);
  for (const e of g.edges) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    succs[a]!.push(b);
    preds[b]!.push(a);
  }
  const bary = (v: number, nb: number[][]) => {
    const ps = nb[v]!.map((w) => pos.get(w)!);
    return ps.length ? ps.reduce((s, p) => s + p, 0) / ps.length : pos.get(v)!;
  };
  for (let sweep = 0; sweep < 4; sweep++) {
    const down = sweep % 2 === 0;
    const order = down
      ? cols.map((_, i) => i).slice(1)
      : cols
          .map((_, i) => i)
          .reverse()
          .slice(1);
    for (const ci of order) {
      const nb = down ? preds : succs;
      const key = new Map(cols[ci]!.map((v) => [v, bary(v, nb)]));
      // stable: ties keep the current order
      cols[ci]!.sort((a, b) => key.get(a)! - key.get(b)! || pos.get(a)! - pos.get(b)!);
      cols[ci]!.forEach((v, i) => pos.set(v, i));
    }
  }
  const tallest = Math.max(...cols.map((c) => c.length));
  const height = pad * 2 + Math.max(0, tallest - 1) * rowH;
  const width = pad * 2 + Math.max(0, cols.length - 1) * colW;
  const nodes: PlacedNode[] = g.nodes.map((n) => ({ ...n, x: 0, y: 0, layer: 0 }));
  cols.forEach((c, ci) => {
    const top = pad + ((tallest - c.length) * rowH) / 2;
    c.forEach((v, i) => {
      const n = nodes[v]!;
      n.layer = ci;
      n.x = pad + ci * colW;
      n.y = top + i * rowH;
    });
  });
  return {
    nodes,
    edges: g.edges.filter((e) => index.has(e.from) && index.has(e.to)),
    width,
    height,
  };
}

/** Ids of the nodes linked to `id` by an arrow (either way), the node itself included. */
export function neighborhood(edges: readonly GraphEdge[], id: string): Set<string> {
  const out = new Set([id]);
  for (const e of edges) {
    if (e.from === id) out.add(e.to);
    if (e.to === id) out.add(e.from);
  }
  return out;
}

/** An SVG path for an arrow from one node to another (a soft S curve, right side to left side). */
export function edgePath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  halfWidth: number,
): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  if (Math.abs(a.x - b.x) < 1) {
    // same column: a loop out to the right
    const x = a.x + halfWidth;
    const bend = x + 40;
    return `M${r(x)},${r(a.y)} C${r(bend)},${r(a.y)} ${r(bend)},${r(b.y)} ${r(x)},${r(b.y)}`;
  }
  const dir = b.x > a.x ? 1 : -1;
  const x1 = a.x + dir * halfWidth;
  const x2 = b.x - dir * halfWidth;
  const mid = (x1 + x2) / 2;
  return `M${r(x1)},${r(a.y)} C${r(mid)},${r(a.y)} ${r(mid)},${r(b.y)} ${r(x2)},${r(b.y)}`;
}

/** The AI part of a wiki page, as plain text (at most ~600 characters, whole paragraphs). */
export function wikiDescription(page: string): string {
  const t = page.replace(/\r\n/g, '\n');
  const a = t.indexOf('<!-- zinarix-wiki:ai -->');
  const b = t.indexOf('<!-- zinarix-wiki:/ai -->');
  if (a < 0 || b <= a) return '';
  const paras = t
    .slice(a + 24, b)
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/^#+\s.*$/gm, '')
        .replace(/[*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  // "_Pendiente…_" and other placeholders of the wiki are not a description.
  if (
    !paras.length ||
    /^(Descripción pendiente|Description pending|Módulo de pruebas|Test module)/i.test(paras[0]!)
  )
    return '';
  let out = '';
  for (const p of paras) {
    if (out && out.length + p.length > 600) break;
    out = out ? `${out} ${p}` : p;
  }
  return out.length > 700 ? `${out.slice(0, 699)}…` : out;
}
