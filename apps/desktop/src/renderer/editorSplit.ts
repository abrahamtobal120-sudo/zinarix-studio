/**
 * The editor groups beside the main one (estudio, punto B1; 0B.1: more than two). Pure: no
 * DOM, no Monaco. renderer/store.ts keeps the grid in the state and components/EditorSplit.tsx
 * draws it.
 *
 * The main group (id 0) holds every tab and fills the left of the editor area. The other
 * groups make a grid to its right: columns side by side, each column with one or more groups
 * stacked top to bottom. Their files are always tabs of the main group too (same document,
 * several views), so closing a file there closes it here as well.
 */

/** The files of one group, in tab order, and the one in front. */
export interface EditorSplit {
  /** Files open in the group, in tab order. */
  paths: string[];
  /** The one in front. Always one of `paths`. */
  active: string;
}

/** Opens a file in a group (or brings it to the front when it is already there). */
export function splitOpen(split: EditorSplit | null, path: string, index?: number): EditorSplit {
  if (!split) return { paths: [path], active: path };
  if (split.paths.includes(path) && index === undefined)
    return { paths: split.paths, active: path };
  const rest = split.paths.filter((p) => p !== path);
  const at = index === undefined ? rest.length : Math.max(0, Math.min(rest.length, index));
  return { paths: [...rest.slice(0, at), path, ...rest.slice(at)], active: path };
}

/** Closes one file of a group; null when it was the last one (the group goes away). */
export function splitClose(split: EditorSplit | null, path: string): EditorSplit | null {
  if (!split) return null;
  const idx = split.paths.indexOf(path);
  if (idx < 0) return split;
  const paths = split.paths.filter((p) => p !== path);
  if (!paths.length) return null;
  const active = split.active === path ? paths[Math.min(idx, paths.length - 1)]! : split.active;
  return { paths, active };
}

/** Keeps only the files that can still be shown (after tabs close, move or a folder change). */
export function splitPrune(
  split: EditorSplit | null,
  keep: (path: string) => boolean,
): EditorSplit | null {
  let next = split;
  for (const p of split?.paths ?? []) if (!keep(p)) next = splitClose(next, p);
  return next;
}

/** Puts another file of a group in front; unknown paths change nothing. */
export function splitActivate(split: EditorSplit | null, path: string): EditorSplit | null {
  if (!split || split.active === path || !split.paths.includes(path)) return split;
  return { paths: split.paths, active: path };
}

// ---------------- the grid of groups ----------------

/** The main group: every tab, on the left. */
export const MAIN_GROUP = 0;
/** Groups beside the main one, at most (the main one makes it 9, like VS Code's Ctrl+1…9). */
export const MAX_SIDE_GROUPS = 8;

export interface EditorGroup extends EditorSplit {
  /** Stable while the group lives; 1 and up (0 is the main group). */
  id: number;
  /** Share of its column's height, as a flex weight. */
  size: number;
}

export interface GridColumn {
  /** Share of the editor width, as a flex weight (the main group has `EditorGrid.main`). */
  size: number;
  /** Top to bottom. Never empty. */
  groups: EditorGroup[];
}

export interface EditorGrid {
  /** Width weight of the main group. */
  main: number;
  /** Left to right, after the main group. Never empty (no side groups = no grid, null). */
  columns: GridColumn[];
}

/** Where a new group goes: beside the one it comes from, or under it. */
export type SplitDir = 'right' | 'down';

/** The side groups in reading order: column by column, top to bottom. */
export function gridGroups(grid: EditorGrid | null): EditorGroup[] {
  return grid ? grid.columns.flatMap((c) => c.groups) : [];
}

export function findGroup(grid: EditorGrid | null, id: number): EditorGroup | undefined {
  return gridGroups(grid).find((g) => g.id === id);
}

/** Column and row of a side group; null for the main group or an unknown id. */
function locate(grid: EditorGrid | null, id: number): { col: number; row: number } | null {
  if (!grid) return null;
  for (let col = 0; col < grid.columns.length; col++) {
    const row = grid.columns[col]!.groups.findIndex((g) => g.id === id);
    if (row >= 0) return { col, row };
  }
  return null;
}

const nextId = (grid: EditorGrid | null): number =>
  gridGroups(grid).reduce((max, g) => Math.max(max, g.id), 0) + 1;

/** The grid with one group replaced (null removes it, and its column when it was alone). */
function replaceGroup(grid: EditorGrid, id: number, next: EditorSplit | null): EditorGrid | null {
  const at = locate(grid, id);
  if (!at) return grid;
  const col = grid.columns[at.col]!;
  const old = col.groups[at.row]!;
  if (next && next.paths === old.paths && next.active === old.active) return grid;
  const groups = next
    ? col.groups.map((g, i) => (i === at.row ? { ...g, ...next } : g))
    : col.groups.filter((_, i) => i !== at.row);
  const columns = groups.length
    ? grid.columns.map((c, i) => (i === at.col ? { ...c, groups } : c))
    : grid.columns.filter((_, i) => i !== at.col);
  return columns.length ? { ...grid, columns } : null;
}

/**
 * Opens `path` in a new group beside (right) or under (down) group `from`, halving the room
 * `from` had. The main group can only be split to the right. At MAX_SIDE_GROUPS no group is
 * added: the file opens in the group that would have been split (the first one for the main).
 * Returns the grid and the group the file is in now.
 */
export function gridSplit(
  grid: EditorGrid | null,
  from: number,
  dir: SplitDir,
  path: string,
): { grid: EditorGrid; id: number } {
  if (!grid) {
    return {
      grid: {
        main: 1,
        columns: [{ size: 1, groups: [{ id: 1, size: 1, ...splitOpen(null, path) }] }],
      },
      id: 1,
    };
  }
  const at = locate(grid, from);
  if (gridGroups(grid).length >= MAX_SIDE_GROUPS) {
    const id = at ? from : grid.columns[0]!.groups[0]!.id;
    return { grid: gridOpen(grid, id, path), id };
  }
  const id = nextId(grid);
  const fresh = (size: number): EditorGroup => ({ id, size, ...splitOpen(null, path) });
  if (!at) {
    // From the main group: a new first column, with half of the main group's width.
    const half = grid.main / 2;
    return {
      grid: { main: half, columns: [{ size: half, groups: [fresh(1)] }, ...grid.columns] },
      id,
    };
  }
  const col = grid.columns[at.col]!;
  if (dir === 'right') {
    const half = col.size / 2;
    const columns = [...grid.columns];
    columns.splice(at.col, 1, { ...col, size: half }, { size: half, groups: [fresh(1)] });
    return { grid: { ...grid, columns }, id };
  }
  const old = col.groups[at.row]!;
  const half = old.size / 2;
  const groups = [...col.groups];
  groups.splice(at.row, 1, { ...old, size: half }, fresh(half));
  return {
    grid: { ...grid, columns: grid.columns.map((c, i) => (i === at.col ? { ...c, groups } : c)) },
    id,
  };
}

/** Opens a file in a side group that exists (at `index` of its tabs, default the end). */
export function gridOpen(grid: EditorGrid, id: number, path: string, index?: number): EditorGrid {
  const g = findGroup(grid, id);
  return g ? (replaceGroup(grid, id, splitOpen(g, path, index)) ?? grid) : grid;
}

export function gridActivate(grid: EditorGrid | null, id: number, path: string): EditorGrid | null {
  const g = findGroup(grid, id);
  return grid && g ? replaceGroup(grid, id, splitActivate(g, path)) : grid;
}

/** Closes one file of a side group; the group goes away with its last file. */
export function gridClose(grid: EditorGrid | null, id: number, path: string): EditorGrid | null {
  const g = findGroup(grid, id);
  return grid && g ? replaceGroup(grid, id, splitClose(g, path)) : grid;
}

/** Closes a whole side group (its files stay open in the main group). */
export function gridCloseGroup(grid: EditorGrid | null, id: number): EditorGrid | null {
  return grid && findGroup(grid, id) ? replaceGroup(grid, id, null) : grid;
}

/** Keeps only the files that can still be shown, in every side group. */
export function gridPrune(
  grid: EditorGrid | null,
  keep: (path: string) => boolean,
): EditorGrid | null {
  let next = grid;
  for (const g of gridGroups(grid)) if (next) next = replaceGroup(next, g.id, splitPrune(g, keep));
  return next;
}

/**
 * Drags a tab from group `from` to group `to` (either can be the main group), at `index` of
 * the target's tabs. The main group keeps every tab, so a tab dragged out of it is shown in
 * the other group and stays above too; a tab dragged into it only leaves the side group.
 */
export function gridMove(
  grid: EditorGrid | null,
  path: string,
  from: number,
  to: number,
  index?: number,
): EditorGrid | null {
  if (!grid) return grid;
  if (from === to) return to === MAIN_GROUP ? grid : gridOpen(grid, to, path, index);
  const target = to === MAIN_GROUP || findGroup(grid, to);
  if (!target) return grid;
  const opened = to === MAIN_GROUP ? grid : gridOpen(grid, to, path, index);
  return from === MAIN_GROUP ? opened : gridClose(opened, from, path);
}

/** Drags a tab onto the edge of group `target`: a new group there, with the tab moved in. */
export function gridMoveToNew(
  grid: EditorGrid | null,
  path: string,
  from: number,
  target: number,
  dir: SplitDir,
): { grid: EditorGrid | null; id: number } {
  const source = findGroup(grid, from);
  // The only tab of a group dropped on its own edge: there is nothing to split off.
  if (source && from === target && source.paths.length === 1) return { grid, id: from };
  const split = gridSplit(grid, target, dir, path);
  if (from === MAIN_GROUP || from === split.id) return split;
  return { grid: gridClose(split.grid, from, path), id: split.id };
}

/**
 * The group in that direction from `id`, for moving the focus with the keyboard. Groups in
 * the next column are matched by their place in it (the first one when there are fewer).
 */
export function gridNeighbour(
  grid: EditorGrid | null,
  id: number,
  dir: 'left' | 'right' | 'up' | 'down',
): number | null {
  if (!grid) return null;
  const at = locate(grid, id);
  if (!at) return dir === 'right' ? grid.columns[0]!.groups[0]!.id : null;
  const col = grid.columns[at.col]!;
  if (dir === 'up') return at.row > 0 ? col.groups[at.row - 1]!.id : null;
  if (dir === 'down') return at.row < col.groups.length - 1 ? col.groups[at.row + 1]!.id : null;
  const c = at.col + (dir === 'right' ? 1 : -1);
  if (c < 0) return MAIN_GROUP;
  const next = grid.columns[c];
  if (!next) return null;
  return (next.groups[Math.min(at.row, next.groups.length - 1)] ?? next.groups[0]!).id;
}

// ---------------- sizes ----------------

/** Share of the width the main group takes while split: bounds and the default (half). */
export const SPLIT_MIN = 0.2;
export const SPLIT_MAX = 0.8;
export const SPLIT_DEFAULT = 0.5;

/** A usable share: anything that is not a number falls back to half, the rest is bounded. */
export function clampRatio(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return SPLIT_DEFAULT;
  return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, v));
}

/**
 * The share after dragging the divider to `x` (px, same origin as `left`), in a row `width`
 * px wide. Each group keeps at least `minPx` when the row has room for both.
 */
export function ratioAt(x: number, left: number, width: number, minPx = 160): number {
  if (!(width > 0)) return SPLIT_DEFAULT;
  const edge = Math.min(0.5, minPx / width);
  return Math.min(1 - edge, Math.max(edge, clampRatio((x - left) / width)));
}

/**
 * Moves the divider between items `i` and `i + 1` of a row (or column) of flex weights. `x` is
 * the pointer and `start` / `span` the pixels the two items cover together; only those two
 * change and their total stays the same.
 */
export function resizePair(
  sizes: readonly number[],
  i: number,
  x: number,
  start: number,
  span: number,
  minPx = 160,
): number[] {
  const a = sizes[i];
  const b = sizes[i + 1];
  if (a === undefined || b === undefined || !(span > 0)) return [...sizes];
  const edge = Math.min(0.5, minPx / span);
  const share = Math.min(1 - edge, Math.max(edge, (x - start) / span));
  const total = a + b;
  const out = [...sizes];
  out[i] = total * share;
  out[i + 1] = total * (1 - share);
  return out;
}

/** The width weights of the row: the main group first, then each column. */
export function gridColumnSizes(grid: EditorGrid): number[] {
  return [grid.main, ...grid.columns.map((c) => c.size)];
}

/** The width weights replaced (same order as gridColumnSizes). */
export function gridResizeColumns(grid: EditorGrid, sizes: readonly number[]): EditorGrid {
  const [main, ...cols] = sizes;
  if (main === undefined || cols.length !== grid.columns.length) return grid;
  return { main, columns: grid.columns.map((c, k) => ({ ...c, size: cols[k]! })) };
}

/** The row sizes of one column replaced. */
export function gridResizeRows(
  grid: EditorGrid,
  col: number,
  sizes: readonly number[],
): EditorGrid {
  const c = grid.columns[col];
  if (!c || sizes.length !== c.groups.length) return grid;
  return {
    ...grid,
    columns: grid.columns.map((x, k) =>
      k === col ? { ...x, groups: x.groups.map((g, r) => ({ ...g, size: sizes[r]! })) } : x,
    ),
  };
}

/** The same grid with every row and column back to equal sizes (double click on a divider). */
export function gridEven(grid: EditorGrid): EditorGrid {
  return {
    main: 1,
    columns: grid.columns.map((c) => ({
      size: 1,
      groups: c.groups.map((g) => ({ ...g, size: 1 })),
    })),
  };
}

// ---------------- saved with the folder's tabs ----------------

const weight = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(100, Math.max(0.01, v)) : 1;

/** One group as saved, limited to the files `keep` accepts; null when nothing is left. */
function parseGroup(raw: unknown, keep: (path: string) => boolean): EditorSplit | null {
  if (!raw || typeof raw !== 'object') return null;
  const { paths, active } = raw as { paths?: unknown; active?: unknown };
  if (!Array.isArray(paths)) return null;
  const kept: string[] = [];
  for (const p of paths as unknown[])
    if (typeof p === 'string' && !kept.includes(p) && keep(p)) kept.push(p);
  if (!kept.length) return null;
  return {
    paths: kept,
    active: typeof active === 'string' && kept.includes(active) ? active : kept[0]!,
  };
}

/**
 * Reads a grid as it was saved (with the folder's tabs), keeping only the files `keep`
 * accepts. Groups left empty go away, ids are given again from 1 in reading order, and
 * anything malformed is dropped. The two-group layout saved before 0B.1 (`{ paths, active }`)
 * comes back as one column.
 */
export function parseGrid(raw: unknown, keep: (path: string) => boolean): EditorGrid | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as { main?: unknown; columns?: unknown; paths?: unknown };
  const cols: unknown[] = Array.isArray(data.columns)
    ? (data.columns as unknown[])
    : Array.isArray(data.paths)
      ? [{ size: 1, groups: [raw] }]
      : [];
  let id = 0;
  const columns: GridColumn[] = [];
  for (const c of cols) {
    if (!c || typeof c !== 'object') continue;
    const { size, groups } = c as { size?: unknown; groups?: unknown };
    if (!Array.isArray(groups)) continue;
    const kept: EditorGroup[] = [];
    for (const g of groups as unknown[]) {
      if (id >= MAX_SIDE_GROUPS) break;
      const group = parseGroup(g, keep);
      if (group) kept.push({ id: ++id, size: weight((g as { size?: unknown }).size), ...group });
    }
    if (kept.length) columns.push({ size: weight(size), groups: kept });
  }
  return columns.length ? { main: weight(data.main), columns } : null;
}
