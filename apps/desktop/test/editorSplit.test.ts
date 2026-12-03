import { describe, expect, it } from 'vitest';
import {
  type EditorGrid,
  MAIN_GROUP,
  MAX_SIDE_GROUPS,
  SPLIT_DEFAULT,
  SPLIT_MAX,
  SPLIT_MIN,
  clampRatio,
  findGroup,
  gridClose,
  gridCloseGroup,
  gridColumnSizes,
  gridEven,
  gridGroups,
  gridMove,
  gridMoveToNew,
  gridNeighbour,
  gridOpen,
  gridPrune,
  gridResizeColumns,
  gridResizeRows,
  gridSplit,
  parseGrid,
  ratioAt,
  resizePair,
  splitActivate,
  splitClose,
  splitOpen,
  splitPrune,
} from '../src/renderer/editorSplit.js';

describe('side editor group (estudio B1)', () => {
  it('opens the first file and creates the group', () => {
    expect(splitOpen(null, 'a.ts')).toEqual({ paths: ['a.ts'], active: 'a.ts' });
  });

  it('adds a file at the end and puts it in front', () => {
    const s = splitOpen(splitOpen(null, 'a.ts'), 'b.ts');
    expect(s).toEqual({ paths: ['a.ts', 'b.ts'], active: 'b.ts' });
  });

  it('does not duplicate a file that is already there: it only comes to the front', () => {
    const s = splitOpen(splitOpen(splitOpen(null, 'a.ts'), 'b.ts'), 'a.ts');
    expect(s).toEqual({ paths: ['a.ts', 'b.ts'], active: 'a.ts' });
  });

  it('closing the file in front shows its neighbour', () => {
    const s = { paths: ['a', 'b', 'c'], active: 'b' };
    expect(splitClose(s, 'b')).toEqual({ paths: ['a', 'c'], active: 'c' });
    expect(splitClose({ ...s, active: 'c' }, 'c')).toEqual({ paths: ['a', 'b'], active: 'b' });
  });

  it('closing another file keeps the one in front', () => {
    expect(splitClose({ paths: ['a', 'b'], active: 'b' }, 'a')).toEqual({
      paths: ['b'],
      active: 'b',
    });
  });

  it('closing the last file removes the group', () => {
    expect(splitClose({ paths: ['a'], active: 'a' }, 'a')).toBeNull();
    expect(splitClose(null, 'a')).toBeNull();
  });

  it('closing a file that is not there changes nothing', () => {
    const s = { paths: ['a'], active: 'a' };
    expect(splitClose(s, 'zzz')).toBe(s);
  });

  it('prune drops the files that are gone and keeps a valid front', () => {
    const s = { paths: ['a', 'b', 'c'], active: 'a' };
    expect(splitPrune(s, (p) => p !== 'a')).toEqual({ paths: ['b', 'c'], active: 'b' });
    expect(splitPrune(s, () => false)).toBeNull();
    expect(splitPrune(s, () => true)).toBe(s);
    expect(splitPrune(null, () => true)).toBeNull();
  });

  it('activate ignores unknown paths', () => {
    const s = { paths: ['a', 'b'], active: 'a' };
    expect(splitActivate(s, 'b')).toEqual({ paths: ['a', 'b'], active: 'b' });
    expect(splitActivate(s, 'x')).toBe(s);
    expect(splitActivate(s, 'a')).toBe(s);
  });
});

describe('the divider between the two editor groups', () => {
  it('bounds the share and falls back to half for anything that is not a number', () => {
    expect(clampRatio(0.3)).toBe(0.3);
    expect(clampRatio(0.01)).toBe(SPLIT_MIN);
    expect(clampRatio(5)).toBe(SPLIT_MAX);
    expect(clampRatio(NaN)).toBe(SPLIT_DEFAULT);
    expect(clampRatio(undefined)).toBe(SPLIT_DEFAULT);
    expect(clampRatio('0.3')).toBe(SPLIT_DEFAULT);
  });

  it('turns the pointer position into a share of the row', () => {
    expect(ratioAt(600, 100, 1000)).toBe(0.5);
    expect(ratioAt(400, 100, 1000)).toBeCloseTo(0.3);
    // Dragged past the edges: the bounds hold.
    expect(ratioAt(0, 100, 1000)).toBe(SPLIT_MIN);
    expect(ratioAt(5000, 100, 1000)).toBe(SPLIT_MAX);
  });

  it('keeps a minimum width for each group in a narrow row', () => {
    // 500 px wide: 20 % would be 100 px, less than the 160 px each group keeps.
    expect(ratioAt(0, 0, 500)).toBeCloseTo(0.32);
    expect(ratioAt(500, 0, 500)).toBeCloseTo(0.68);
    // No room for both minimums: half and half.
    expect(ratioAt(10, 0, 200)).toBe(0.5);
    expect(ratioAt(10, 0, 0)).toBe(SPLIT_DEFAULT);
  });
});

describe('a grid of editor groups (0B.1)', () => {
  /** The paths of each group, column by column: a compact picture of the grid. */
  const shape = (g: EditorGrid | null) =>
    g?.columns.map((c) => c.groups.map((x) => `${x.id}:${x.paths.join(',')}@${x.active}`)) ?? null;

  it('splits the main group to the right, then a side group right and down: three columns', () => {
    let { grid, id } = gridSplit(null, MAIN_GROUP, 'right', 'a.ts');
    expect(id).toBe(1);
    ({ grid, id } = gridSplit(grid, 1, 'right', 'b.ts'));
    expect(id).toBe(2);
    ({ grid, id } = gridSplit(grid, 2, 'down', 'c.ts'));
    expect(id).toBe(3);
    expect(shape(grid)).toEqual([['1:a.ts@a.ts'], ['2:b.ts@b.ts', '3:c.ts@c.ts']]);
    expect(gridGroups(grid).map((g) => g.id)).toEqual([1, 2, 3]);
  });

  it('gives a new group half of the room of the one it comes from', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, MAIN_GROUP, 'right', 'b'));
    // From the main group: a new first column with half of the main group's width.
    expect(gridColumnSizes(grid)).toEqual([0.5, 0.5, 1]);
    expect(shape(grid)).toEqual([['2:b@b'], ['1:a@a']]);
    ({ grid } = gridSplit(grid, 1, 'down', 'c'));
    expect(grid.columns[1]!.groups.map((g) => g.size)).toEqual([0.5, 0.5]);
    ({ grid } = gridSplit(grid, 1, 'right', 'd'));
    expect(gridColumnSizes(grid)).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('the main group is only split to the right', () => {
    const { grid } = gridSplit(
      gridSplit(null, MAIN_GROUP, 'right', 'a').grid,
      MAIN_GROUP,
      'down',
      'b',
    );
    expect(grid.columns).toHaveLength(2);
  });

  it('stops adding groups at the limit: the file opens in the group asked for', () => {
    let grid: EditorGrid | null = null;
    for (let i = 0; i < MAX_SIDE_GROUPS; i++) grid = gridSplit(grid, i, 'right', `f${i}`).grid;
    expect(gridGroups(grid)).toHaveLength(MAX_SIDE_GROUPS);
    const r = gridSplit(grid, 3, 'down', 'extra');
    expect(r.id).toBe(3);
    expect(gridGroups(r.grid)).toHaveLength(MAX_SIDE_GROUPS);
    expect(findGroup(r.grid, 3)).toMatchObject({ paths: ['f2', 'extra'], active: 'extra' });
  });

  it('closing the last file of a group removes it, and its column when it was alone', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, 1, 'down', 'b'));
    ({ grid } = gridSplit(grid, 1, 'right', 'c'));
    const g1 = gridClose(grid, 1, 'a');
    expect(shape(g1)).toEqual([['2:b@b'], ['3:c@c']]);
    const g2 = gridClose(gridClose(g1, 2, 'b'), 3, 'c');
    expect(g2).toBeNull();
    expect(shape(gridCloseGroup(grid, 3))).toEqual([['1:a@a', '2:b@b']]);
    // Unknown groups and files change nothing.
    expect(gridClose(grid, 9, 'a')).toBe(grid);
    expect(gridClose(grid, 1, 'zzz')).toBe(grid);
  });

  it('moves a tab between groups; a tab from the main group stays there too', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, 1, 'right', 'b'));
    grid = gridOpen(grid, 1, 'x');
    // Side to side, at a place of the target's tabs.
    const moved = gridMove(grid, 'x', 1, 2, 0);
    expect(shape(moved)).toEqual([['1:a@a'], ['2:x,b@x']]);
    // From the main group: shown in the target (the main group keeps all its tabs).
    expect(shape(gridMove(grid, 'm', MAIN_GROUP, 2))).toEqual([['1:a,x@x'], ['2:b,m@m']]);
    // Into the main group: it only leaves the side group (here the whole group goes).
    expect(shape(gridMove(grid, 'b', 2, MAIN_GROUP))).toEqual([['1:a,x@x']]);
    // The same group: a reorder.
    expect(shape(gridMove(grid, 'x', 1, 1, 0))).toEqual([['1:x,a@x'], ['2:b@b']]);
    // A group that is not there: nothing happens.
    expect(gridMove(grid, 'x', 1, 42)).toBe(grid);
  });

  it('drops a tab on the edge of a group: a new group there with the tab', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    grid = gridOpen(grid, 1, 'b');
    const down = gridMoveToNew(grid, 'b', 1, 1, 'down');
    expect(down.id).toBe(2);
    expect(shape(down.grid)).toEqual([['1:a@a', '2:b@b']]);
    // The only tab of a group dropped on its own edge: nothing to split off.
    const alone = gridMoveToNew(down.grid, 'b', 2, 2, 'right');
    expect(alone).toEqual({ grid: down.grid, id: 2 });
    // Its only tab dropped on another group's edge: the old group goes.
    const right = gridMoveToNew(down.grid, 'b', 2, 1, 'right');
    expect(shape(right.grid)).toEqual([['1:a@a'], ['3:b@b']]);
    // From the main group onto the main group's edge: like "split right".
    expect(shape(gridMoveToNew(null, 'm', MAIN_GROUP, MAIN_GROUP, 'right').grid)).toEqual([
      ['1:m@m'],
    ]);
  });

  it('finds the neighbour group for the keyboard', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, 1, 'down', 'b'));
    ({ grid } = gridSplit(grid, 1, 'right', 'c'));
    // [main] [1 / 2] [3]
    expect(gridNeighbour(grid, MAIN_GROUP, 'right')).toBe(1);
    expect(gridNeighbour(grid, MAIN_GROUP, 'left')).toBeNull();
    expect(gridNeighbour(grid, 1, 'down')).toBe(2);
    expect(gridNeighbour(grid, 2, 'up')).toBe(1);
    expect(gridNeighbour(grid, 2, 'right')).toBe(3);
    expect(gridNeighbour(grid, 3, 'left')).toBe(1);
    expect(gridNeighbour(grid, 1, 'left')).toBe(MAIN_GROUP);
    expect(gridNeighbour(grid, 3, 'right')).toBeNull();
    expect(gridNeighbour(null, MAIN_GROUP, 'right')).toBeNull();
  });

  it('prunes files that are gone in every group', () => {
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, 1, 'down', 'b'));
    grid = gridOpen(grid, 2, 'c');
    expect(shape(gridPrune(grid, (p) => p !== 'b'))).toEqual([['1:a@a', '2:c@c']]);
    expect(gridPrune(grid, () => false)).toBeNull();
    expect(gridPrune(grid, () => true)).toBe(grid);
  });

  it('resizes two neighbours and keeps their total', () => {
    expect(resizePair([1, 1, 2], 0, 300, 0, 1000)).toEqual([0.6, 1.4, 2]);
    // Past the edges: each keeps its minimum.
    const [a, b] = resizePair([1, 1], 0, -50, 0, 1000);
    expect(a).toBeCloseTo(0.32);
    expect(b).toBeCloseTo(1.68);
    expect(resizePair([1, 1], 5, 10, 0, 100)).toEqual([1, 1]);
    let { grid } = gridSplit(null, MAIN_GROUP, 'right', 'a');
    ({ grid } = gridSplit(grid, 1, 'down', 'b'));
    grid = gridResizeColumns(grid, [0.3, 0.7]);
    expect(gridColumnSizes(grid)).toEqual([0.3, 0.7]);
    grid = gridResizeRows(grid, 0, [2, 1]);
    expect(grid.columns[0]!.groups.map((g) => g.size)).toEqual([2, 1]);
    // Wrong lengths change nothing.
    expect(gridResizeColumns(grid, [1])).toBe(grid);
    expect(gridResizeRows(grid, 0, [1])).toBe(grid);
    expect(gridEven(grid)).toMatchObject({ main: 1, columns: [{ size: 1 }] });
  });

  it('reads a saved grid: renumbers ids, drops unknown files and caps the groups', () => {
    const raw = {
      main: 2,
      columns: [
        { size: -1, groups: [{ id: 7, paths: ['a', 'gone'], active: 'gone', size: 3 }] },
        { size: 1, groups: [{ paths: ['gone'] }, { paths: ['b', 5, 'b'], active: 'b' }] },
        'junk',
      ],
    };
    expect(parseGrid(raw, (p) => p !== 'gone')).toEqual({
      main: 2,
      columns: [
        { size: 1, groups: [{ id: 1, size: 3, paths: ['a'], active: 'a' }] },
        { size: 1, groups: [{ id: 2, size: 1, paths: ['b'], active: 'b' }] },
      ],
    });
    const many = {
      columns: Array.from({ length: 12 }, (_, i) => ({ groups: [{ paths: [`f${i}`] }] })),
    };
    expect(gridGroups(parseGrid(many, () => true))).toHaveLength(MAX_SIDE_GROUPS);
    expect(parseGrid(null, () => true)).toBeNull();
    expect(parseGrid({ columns: [] }, () => true)).toBeNull();
  });
});
