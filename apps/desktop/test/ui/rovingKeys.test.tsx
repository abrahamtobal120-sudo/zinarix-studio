// @vitest-environment jsdom
// Rediseño F6.1.2: tabs, option groups, toolbars and trees are walked with the arrows. treeMove
// and treeKeyDown are the tree keys of the WAI-ARIA pattern (also for virtualized lists, by
// index); useRovingGroup gives a radio group, a toolbar or a tree one Tab stop and its arrows.
// The guard at the end reads the renderer: no such group is left without arrow keys.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { treeKeyDown, treeMove, useRovingGroup } from '../../src/renderer/a11y';
import type { TreeRow } from '../../src/renderer/a11y';

afterEach(cleanup);

// The Tab stop follows the checked option through a MutationObserver, which runs in a microtask.
const flush = () => act(async () => {});

// a (open) > a1, a2 (closed); b (leaf)
const ROWS: TreeRow[] = [
  { level: 1, expanded: true },
  { level: 2 },
  { level: 2, expanded: false },
  { level: 1 },
];

describe('treeMove', () => {
  it('↑/↓ and Home/End move between the visible rows, and stop at the ends', () => {
    expect(treeMove('ArrowDown', ROWS, 0)).toEqual({ focus: 1 });
    expect(treeMove('ArrowUp', ROWS, 2)).toEqual({ focus: 1 });
    expect(treeMove('ArrowDown', ROWS, 3)).toBeNull();
    expect(treeMove('ArrowUp', ROWS, 0)).toBeNull();
    expect(treeMove('Home', ROWS, 2)).toEqual({ focus: 0 });
    expect(treeMove('End', ROWS, 1)).toEqual({ focus: 3 });
  });

  it('→ opens a closed row, or goes to the first child of an open one; nothing on a leaf', () => {
    expect(treeMove('ArrowRight', ROWS, 2)).toEqual({ expand: true });
    expect(treeMove('ArrowRight', ROWS, 0)).toEqual({ focus: 1 });
    expect(treeMove('ArrowRight', ROWS, 3)).toBeNull();
    // Open but empty: nowhere to go.
    expect(treeMove('ArrowRight', [{ level: 1, expanded: true }, { level: 1 }], 0)).toBeNull();
  });

  it('← closes an open row, or goes to the parent; nothing on a top row', () => {
    expect(treeMove('ArrowLeft', ROWS, 0)).toEqual({ expand: false });
    expect(treeMove('ArrowLeft', ROWS, 2)).toEqual({ focus: 0 });
    expect(treeMove('ArrowLeft', ROWS, 1)).toEqual({ focus: 0 });
    expect(treeMove('ArrowLeft', ROWS, 3)).toBeNull();
  });

  it('other keys do nothing', () => {
    expect(treeMove('Enter', ROWS, 0)).toBeNull();
    expect(treeMove('a', ROWS, 0)).toBeNull();
  });
});

describe('treeKeyDown', () => {
  const press = (key: string, i: number, extra: Partial<KeyboardEvent<HTMLElement>> = {}) => {
    const focus = vi.fn();
    const expand = vi.fn();
    const el = document.createElement('div');
    const preventDefault = vi.fn();
    const e = {
      key,
      target: el,
      currentTarget: el,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      preventDefault,
      ...extra,
    } as unknown as KeyboardEvent<HTMLElement>;
    const handled = treeKeyDown(e, ROWS, i, { focus, expand });
    return { handled, focus, expand, preventDefault };
  };

  it('calls focus or expand, and takes the key', () => {
    const down = press('ArrowDown', 0);
    expect(down.handled).toBe(true);
    expect(down.focus).toHaveBeenCalledWith(1);
    expect(down.preventDefault).toHaveBeenCalled();
    const open = press('ArrowRight', 2);
    expect(open.expand).toHaveBeenCalledWith(true);
    // At the end the key is still the tree's (the list must not scroll), but nothing moves.
    const end = press('ArrowDown', 3);
    expect(end.handled).toBe(true);
    expect(end.focus).not.toHaveBeenCalled();
  });

  it('leaves Enter, Space, modified keys and keys from controls inside the row', () => {
    expect(press('Enter', 0).handled).toBe(false);
    expect(press(' ', 0).handled).toBe(false);
    expect(press('ArrowDown', 0, { ctrlKey: true }).handled).toBe(false);
    expect(press('ArrowDown', 0, { target: document.createElement('button') }).handled).toBe(false);
  });
});

function Radios({ initial = 'b' }: { initial?: string }) {
  const keys = useRovingGroup('radio');
  const [v, setV] = useState(initial);
  return (
    <div role="radiogroup" aria-label="g" {...keys}>
      {['a', 'b', 'c'].map((x) => (
        <button key={x} role="radio" aria-checked={v === x} onClick={() => setV(x)}>
          {x}
        </button>
      ))}
    </div>
  );
}

const tabStops = () =>
  [...document.querySelectorAll<HTMLElement>('button, [role="treeitem"]')]
    .filter((b) => b.tabIndex === 0 && !b.matches(':disabled'))
    .map((b) => b.textContent);

describe('useRovingGroup: radio', () => {
  it('one Tab stop, on the checked option', () => {
    render(<Radios />);
    expect(tabStops()).toEqual(['b']);
  });

  it('the arrows move and choose, wrapping; Home and End too', async () => {
    render(<Radios />);
    const b = screen.getByText('b');
    b.focus();
    fireEvent.keyDown(b, { key: 'ArrowRight' });
    const c = screen.getByText('c');
    expect(document.activeElement).toBe(c);
    expect(c.getAttribute('aria-checked')).toBe('true');
    await flush();
    expect(tabStops()).toEqual(['c']);
    fireEvent.keyDown(c, { key: 'ArrowDown' });
    expect(screen.getByText('a').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(screen.getByText('a'), { key: 'ArrowUp' });
    expect(screen.getByText('c').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(screen.getByText('c'), { key: 'Home' });
    expect(screen.getByText('a').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(screen.getByText('a'), { key: 'End' });
    expect(document.activeElement).toBe(screen.getByText('c'));
  });

  it('with nothing checked the first option is the Tab stop', () => {
    render(<Radios initial="" />);
    expect(tabStops()).toEqual(['a']);
  });
});

function Bar() {
  const keys = useRovingGroup('toolbar');
  return (
    <div role="toolbar" aria-label="t" {...keys}>
      <button>one</button>
      <button disabled>off</button>
      <input aria-label="zoom" type="range" />
      <button>two</button>
      <div role="radiogroup" aria-label="inner">
        <button role="radio" aria-checked>
          inner
        </button>
      </div>
    </div>
  );
}

describe('useRovingGroup: toolbar', () => {
  it('←/→ walk the buttons (not disabled ones, fields or an inner group), keeping one Tab stop', () => {
    render(<Bar />);
    expect(tabStops()).toEqual(['one', 'inner']);
    const one = screen.getByText('one');
    one.focus();
    fireEvent.keyDown(one, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByText('two'));
    expect(tabStops()).toEqual(['two', 'inner']);
    fireEvent.keyDown(screen.getByText('two'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(one, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByText('two'));
  });

  it('a field keeps its own arrows and Tab stop', () => {
    render(<Bar />);
    const zoom = screen.getByLabelText('zoom');
    expect(zoom.tabIndex).toBe(0);
    zoom.focus();
    fireEvent.keyDown(zoom, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(zoom);
  });
});

function Tree({ onToggle }: { onToggle?: (el: HTMLElement, open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const keys = useRovingGroup('tree', onToggle);
  return (
    <div role="tree" aria-label="t" {...keys}>
      <div role="treeitem" aria-level={1} aria-expanded={open} onClick={() => setOpen(!open)}>
        a
      </div>
      {open && (
        <div role="treeitem" aria-level={2}>
          a1
        </div>
      )}
      <div role="treeitem" aria-level={1} aria-selected>
        b
      </div>
    </div>
  );
}

describe('useRovingGroup: tree', () => {
  it('one Tab stop on the selected row; ↑/↓ move; → opens (clicking), then goes in; ← goes up', () => {
    render(<Tree />);
    expect(tabStops()).toEqual(['b']);
    const a = screen.getByText('a');
    a.focus();
    fireEvent.keyDown(a, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('b'));
    fireEvent.keyDown(screen.getByText('b'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    const a1 = screen.getByText('a1');
    expect(document.activeElement).toBe(a1);
    expect(tabStops()).toEqual(['a1']);
    fireEvent.keyDown(a1, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: 'ArrowLeft' });
    expect(a.getAttribute('aria-expanded')).toBe('false');
  });

  it('→ and ← call the toggle given instead of clicking', () => {
    const onToggle = vi.fn();
    render(<Tree onToggle={onToggle} />);
    const a = screen.getByText('a');
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(onToggle).toHaveBeenCalledWith(a, true);
    expect(a.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('guard: every tablist, radiogroup, tree and toolbar has arrow keys', () => {
  const root = join(__dirname, '../../src/renderer');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.tsx')) files.push(p);
    }
  };
  walk(root);
  const GROUP = /role=(?:"(tablist|radiogroup|tree|toolbar)"|\{[^}]*'(tree)'[^}]*\})/;
  // What gives a group its arrows: the shared helpers, or a handler of its own.
  const ARROWS =
    /useRovingGroup\(|useToolbarRoving\(|tabKeyDown\(|treeKeyDown\(|radioKeyDown\(|Arrow(?:Right|Down)/;

  it('finds the groups', () => {
    const found = files.filter((f) => GROUP.test(readFileSync(f, 'utf8')));
    expect(found.length).toBeGreaterThan(20);
  });

  it('no file has such a group without arrow handling', () => {
    const missing = files.filter((f) => {
      const src = readFileSync(f, 'utf8');
      return GROUP.test(src) && !ARROWS.test(src);
    });
    expect(missing.map((f) => relative(root, f).replace(/\\/g, '/'))).toEqual([]);
  });
});
