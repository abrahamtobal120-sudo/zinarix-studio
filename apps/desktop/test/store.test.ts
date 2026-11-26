// @vitest-environment jsdom
// Rediseño F2.3.1: a store selector redraws its component only when what it picks changes.
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The store pulls in Monaco and the language client; neither loads outside the app.
vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { getState, setState, shallow, useStore } from '../src/renderer/store';

type State = ReturnType<typeof getState>;

/** Mounts a component that reads the store with `select` and counts its renders. */
function mount<T>(select: (s: State) => T, isEqual?: (a: T, b: T) => boolean) {
  const seen: T[] = [];
  function Probe() {
    seen.push(useStore(select, isEqual));
    return null;
  }
  render(createElement(Probe));
  return seen;
}

afterEach(cleanup);

describe('useStore', () => {
  it('does not redraw when a setState leaves the selected value alone', () => {
    const seen = mount((s) => s.cursor.line);
    expect(seen).toHaveLength(1);

    // Same line, another column: a new cursor object, the same selected value.
    act(() => setState({ cursor: { line: getState().cursor.line, column: 42 } }));
    act(() => setState({ gitChanges: getState().gitChanges + 1 }));
    expect(seen).toHaveLength(1);

    act(() => setState({ cursor: { line: getState().cursor.line + 1, column: 1 } }));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(getState().cursor.line);
  });

  it('with `shallow`, a selector that builds a new object redraws only when a field changes', () => {
    const seen = mount((s) => ({ line: s.cursor.line, git: s.gitChanges }), shallow);
    expect(seen).toHaveLength(1);

    act(() => setState({ cursor: { line: getState().cursor.line, column: 7 } }));
    expect(seen).toHaveLength(1);

    act(() => setState({ gitChanges: getState().gitChanges + 1 }));
    expect(seen).toHaveLength(2);
    // The object handed back is the one from the render that changed, not a fresh copy.
    act(() => setState({ sidebar: getState().sidebar }));
    expect(seen).toHaveLength(2);
  });

  it('with `shallow`, a selector that builds a list redraws only when an item changes', () => {
    const seen = mount((s) => s.tabs.filter((x) => x.dirty).map((x) => x.path), shallow);
    act(() => setState({ gitChanges: getState().gitChanges + 1 }));
    expect(seen).toHaveLength(1);
  });

  it('takes a custom comparison', () => {
    // Redraw only when the line moves to another ten.
    const seen = mount(
      (s) => s.cursor.line,
      (a, b) => Math.floor(a / 10) === Math.floor(b / 10),
    );
    act(() => setState({ cursor: { line: 3, column: 1 } }));
    act(() => setState({ cursor: { line: 9, column: 1 } }));
    const before = seen.length;
    act(() => setState({ cursor: { line: 25, column: 1 } }));
    expect(seen.length).toBe(before + 1);
    expect(seen.at(-1)).toBe(25);
  });
});

describe('shallow', () => {
  it('compares one level deep', () => {
    const inner = { a: 1 };
    expect(shallow({ x: 1, y: inner }, { x: 1, y: inner })).toBe(true);
    expect(shallow({ x: 1, y: { a: 1 } }, { x: 1, y: { a: 1 } })).toBe(false);
    expect(shallow([1, 2], [1, 2])).toBe(true);
    expect(shallow([1, 2], [1, 2, 3])).toBe(false);
    expect(shallow({ x: 1 }, { y: 1 })).toBe(false);
    expect(shallow(null, {})).toBe(false);
    expect(shallow(3, 3)).toBe(true);
  });
});
