// @vitest-environment jsdom
// Rediseño F3.2.3: the editor tabs on ui/Tabs. The tab list sits outside the area it controls, no
// button lives inside a tab, each tab has a context menu, tabs move with Ctrl+Shift+PageUp/Down
// and the ones that do not fit go to the "more" menu.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Node's own localStorage is off in the tests: a small one in memory, before the store loads.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

// (The test runs in English: jsdom reports navigator.language en-US.)
// Monaco and the editor add-ons do not load outside the app: a stub editor is enough here.
vi.mock('../../src/renderer/monaco', () => {
  const off = { dispose() {} };
  const editor = {
    onDidChangeCursorPosition: () => off,
    onDidFocusEditorText: () => off,
    updateOptions() {},
    setModel() {},
    getModel: () => null,
    saveViewState: () => null,
    restoreViewState() {},
    setPosition() {},
    revealLineInCenter() {},
    focus() {},
    dispose() {},
  };
  return {
    monaco: {
      editor: { create: () => editor, getModels: () => [], setTheme() {}, defineTheme() {} },
    },
    languageFor: () => 'text',
  };
});
vi.mock('../../src/renderer/lsp', () => ({ installLsp() {}, lspSaved() {} }));
vi.mock('../../src/renderer/inline', () => ({ registerInlineCompletions() {} }));
vi.mock('../../src/renderer/nextEdit', () => ({ attachNextEdit: () => ({ dispose() {} }) }));
vi.mock('../../src/renderer/inlineReview', () => ({
  attachInlineReview: () => ({ dispose() {} }),
}));
vi.mock('../../src/renderer/gitGutter', () => ({ attachGitGutter: () => ({ dispose() {} }) }));
// 3.1b: dictation in the editor (right-click action and the "microphone open" bar).
vi.mock('../../src/renderer/components/chat/EditorDictation', () => ({
  attachDictationAction: () => ({ dispose() {} }),
  EditorDictation: () => null,
}));
vi.mock('../../src/renderer/debug', () => ({
  attachDebugToEditor: () => ({ dispose() {} }),
  installDebug() {},
}));
vi.mock('../../src/renderer/testExplorer', () => ({ installTests() {} }));
vi.mock('../../src/renderer/components/DebugPanel', () => ({ DebugToolbar: () => null }));
vi.mock('../../src/renderer/components/Browser', () => ({ BrowserPane: () => null }));
vi.mock('../../src/renderer/components/Chrome', () => ({ Welcome: () => null }));
vi.mock('../../src/renderer/components/SymbolCrumbs', () => ({ SymbolCrumbs: () => null }));

import { EditorArea } from '../../src/renderer/components/Editor';
import { getState, setState } from '../../src/renderer/store';
import { parseSessions } from '../../src/renderer/tabSession';

beforeAll(() => {
  // jsdom lacks what Radix' positioning and pointer code call.
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

const ROOT = 'C:/proj';
function openTabs(names: string[], active = names[0]!) {
  act(() =>
    setState({
      workspace: { root: ROOT, name: 'proj', branch: null },
      tabs: names.map((name) => ({ path: `src/${name}`, name, dirty: false })),
      active: `src/${active}`,
    }),
  );
}
const order = () => getState().tabs.map((x) => x.name);

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  act(() => setState({ tabs: [], active: null, workspace: null }));
  vi.restoreAllMocks();
});

describe('editor tabs (F3.2.3)', () => {
  it('the tabpanel is the editor area, outside the tab list, and no button is inside a tab', () => {
    openTabs(['a.ts', 'b.ts']);
    render(<EditorArea />);
    const list = screen.getByRole('tablist', { name: 'Open files' });
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe('editor-tabpanel');
    expect(panel.contains(list)).toBe(false);
    expect(list.contains(panel)).toBe(false);
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-controls'))).toEqual([
      'editor-tabpanel',
      'editor-tabpanel',
    ]);
    expect(tabs[0]!.getAttribute('title')).toBe('src/a.ts');
    for (const tab of tabs) expect(tab.querySelector('button')).toBeNull();
    // Each close button is beside its tab, with a name.
    expect(screen.getAllByLabelText(/^Close /)).toHaveLength(2);
  });

  it('arrow keys move the focus only; Enter brings the tab to the front', async () => {
    openTabs(['a.ts', 'b.ts']);
    render(<EditorArea />);
    const [a, b] = screen.getAllByRole('tab');
    act(() => a!.focus());
    fireEvent.keyDown(a!, { key: 'ArrowRight' });
    // Radix moves the roving focus on the next tick.
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(b);
    expect(getState().active).toBe('src/a.ts');
    fireEvent.keyDown(b!, { key: 'Enter' });
    expect(getState().active).toBe('src/b.ts');
  });

  it('Ctrl+Shift+PageDown / PageUp move the tab in front, and the new order is saved', () => {
    openTabs(['a.ts', 'b.ts', 'c.ts'], 'a.ts');
    render(<EditorArea />);
    const a = screen.getAllByRole('tab')[0]!;
    fireEvent.keyDown(a, { key: 'PageDown', ctrlKey: true, shiftKey: true });
    expect(order()).toEqual(['b.ts', 'a.ts', 'c.ts']);
    fireEvent.keyDown(a, { key: 'PageDown', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(a, { key: 'PageDown', ctrlKey: true, shiftKey: true });
    expect(order()).toEqual(['b.ts', 'c.ts', 'a.ts']);
    fireEvent.keyDown(a, { key: 'PageUp', ctrlKey: true, shiftKey: true });
    expect(order()).toEqual(['b.ts', 'a.ts', 'c.ts']);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['b.ts', 'a.ts', 'c.ts']);
    // The folder's tab session (read back when the folder opens again) keeps the order.
    const saved = parseSessions(localStorage.getItem('zs.tabs'))[ROOT]!;
    expect(saved.tabs.map((x) => x.path)).toEqual(['src/b.ts', 'src/a.ts', 'src/c.ts']);
  });

  it('the context menu of a tab closes the ones to its right and the others', async () => {
    openTabs(['a.ts', 'b.ts', 'c.ts', 'd.ts'], 'a.ts');
    render(<EditorArea />);
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'b.ts' }));
    const menu = await screen.findByRole('menu', { name: 'Tab' });
    const labels = within(menu)
      .getAllByRole('menuitem')
      .map((x) => x.textContent);
    expect(labels).toEqual([
      'Close',
      'Close others',
      'Close to the right',
      'Close saved',
      'Copy path',
      'Copy relative path',
      'Show in folder',
      'Open to the side',
    ]);
    // Only text documents open beside.
    expect(within(menu).getByRole('menuitem', { name: 'Open to the side' })).toHaveProperty(
      'ariaDisabled',
      'true',
    );
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: 'Close to the right' }));
    });
    expect(order()).toEqual(['a.ts', 'b.ts']);

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'b.ts' }));
    const again = await screen.findByRole('menu', { name: 'Tab' });
    await act(async () => {
      fireEvent.click(within(again).getByRole('menuitem', { name: 'Close others' }));
    });
    expect(order()).toEqual(['b.ts']);
  });

  it('copies the full and the relative path of a tab', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    openTabs(['a.ts']);
    render(<EditorArea />);
    for (const name of ['Copy path', 'Copy relative path']) {
      fireEvent.contextMenu(screen.getByRole('tab', { name: 'a.ts' }));
      const menu = await screen.findByRole('menu', { name: 'Tab' });
      fireEvent.click(within(menu).getByRole('menuitem', { name }));
    }
    expect(writeText.mock.calls).toEqual([['C:/proj/src/a.ts'], ['src/a.ts']]);
  });

  it('with 30 files open, the tabs that do not fit are in the "more" menu', async () => {
    // jsdom has no layout: every tab is 100 px wide and the bar 1000 px.
    const isTab = (el: HTMLElement) => el.classList.contains('ui-tab');
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return isTab(this) ? 100 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('ui-tabs-bar') ? 1000 : 0;
    });
    const names = Array.from({ length: 30 }, (_, i) => `f${i}.ts`);
    openTabs(names, 'f0.ts');
    render(<EditorArea />);
    const more = screen.getByRole('button', { name: 'More tabs' });
    fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu');
    // 1000 px minus the "more" button hold 9 tabs; the other 21 are in the menu.
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(21);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'f29.ts' }));
    expect(getState().active).toBe('src/f29.ts');
  });
});
