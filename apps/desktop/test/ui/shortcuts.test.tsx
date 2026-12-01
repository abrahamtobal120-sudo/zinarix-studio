// @vitest-environment jsdom
// Redesign F3.2.2: one place for the shortcuts. The dialog and the debugger toolbar read the
// command table, so a shortcut changed in Settings shows in both.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const state = {
    prefs: { keybindings: {} as Record<string, string> },
    modal: { kind: 'shortcuts' } as unknown,
  };
  const listeners = new Set<() => void>();
  return {
    state,
    listeners,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      for (const l of listeners) l();
    },
  };
});

const BASE = [
  { id: 'file.save', label: 'Save', keys: 'Ctrl+S' },
  { id: 'debug.start', label: 'Start / Continue', keys: 'F5' },
  { id: 'debug.pause', label: 'Pause', keys: 'F6' },
  { id: 'view.terminal', label: 'Terminal', keys: 'Ctrl+`', altKeys: 'Ctrl+J' },
  { id: 'chat.list', label: 'Chats' },
];

vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
vi.mock('../../src/renderer/commands', () => ({
  commands: () =>
    BASE.map((c) => {
      const own = fake.state.prefs.keybindings[c.id];
      return own ? { ...c, keys: own } : c;
    }),
  shortcutMap: (custom: Record<string, string>) => ({
    ...Object.fromEntries(BASE.flatMap((c) => (c.keys ? [[c.id, c.keys]] : []))),
    ...custom,
  }),
}));
vi.mock('../../src/renderer/debug', () => ({
  useDebug: (sel: (v: { state: string }) => unknown) => sel({ state: 'stopped' }),
  addWatch() {},
  children() {},
  cont() {},
  getDebug: () => ({ state: 'stopped' }),
  loadConfigs() {},
  pause() {},
  refreshWatches() {},
  removeAllBreakpoints() {},
  removeWatch() {},
  restartDebug() {},
  scopes() {},
  selectFrame() {},
  setCondition() {},
  setLogMessage() {},
  setConfigIndex() {},
  startDebug() {},
  stepInto() {},
  stepOut() {},
  stepOver() {},
  stopDebug() {},
  toggleBreakpoint() {},
  useWatchValues: () => ({}),
}));
vi.mock('../../src/renderer/store', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    api: () => ({}),
    askText: vi.fn(),
    attachToChat: vi.fn(),
    openFile: vi.fn(),
    toast: vi.fn(),
    getState: () => fake.state,
    setState: (p: Partial<typeof fake.state>) => fake.set(p),
    useStore: <T,>(sel: (s: typeof fake.state) => T): T =>
      useSyncExternalStore(
        (l) => {
          fake.listeners.add(l);
          return () => fake.listeners.delete(l);
        },
        () => sel(fake.state),
      ),
  };
});

import {
  categoryOf,
  matches,
  ShortcutsDialog,
} from '../../src/renderer/components/ShortcutsDialog';
import { DebugToolbar } from '../../src/renderer/components/DebugPanel';

beforeAll(() => {
  // jsdom lays nothing out, so every element would look hidden to the focus trap.
  HTMLElement.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
});
afterEach(() => {
  cleanup();
  fake.state.prefs = { keybindings: {} };
});

describe('shortcuts dialog', () => {
  it('groups the commands with a shortcut in tables with headers', () => {
    render(<ShortcutsDialog onClose={() => {}} />);
    const tables = screen.getAllByRole('table');
    expect(tables.length).toBeGreaterThanOrEqual(3);
    for (const table of tables) {
      expect(table.querySelector('thead th[scope="col"]')).toBeTruthy();
      expect(table.querySelector('caption')?.textContent).toBeTruthy();
    }
    // A command without a shortcut is not listed; a second shortcut is.
    expect(screen.queryByText('Chats')).toBeNull();
    expect(document.querySelector('[data-ui="kbd"][aria-label="Ctrl+J"]')).toBeTruthy();
    // The panel keys come after the global ones.
    expect(screen.getByRole('heading', { level: 3 })).toBeTruthy();
  });

  it('the search filters by name and by key', () => {
    render(<ShortcutsDialog onClose={() => {}} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'save' } });
    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.queryByText('Pause')).toBeNull();
    fireEvent.change(box, { target: { value: 'f6' } });
    expect(screen.getByText('Pause')).toBeTruthy();
    expect(screen.queryByText('Save')).toBeNull();
    fireEvent.change(box, { target: { value: 'ctrl + s' } });
    expect(screen.getByText('Save')).toBeTruthy();
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryAllByRole('table')).toHaveLength(0);
  });

  it('shows the user own shortcut and links to Settings → Shortcuts', () => {
    fake.state.prefs = { keybindings: { 'debug.start': 'Ctrl+F5' } };
    render(<ShortcutsDialog onClose={() => {}} />);
    const row = screen.getByText('Start / Continue').closest('tr')!;
    expect(within(row).getByLabelText('Ctrl+F5')).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole('button').find((b) => b.className.includes('ui-btn-secondary'))!,
    );
    expect(fake.state.modal).toEqual({ kind: 'settings', section: 'keys' });
  });

  it('matches and categories', () => {
    expect(matches({ id: 'a', label: 'Save all', keys: ['Ctrl+Alt+S'] }, 'ctrl+alt')).toBe(true);
    expect(matches({ id: 'a', label: 'Save all', keys: ['Ctrl+Alt+S'] }, 'f5')).toBe(false);
    expect(categoryOf('debug.start')).toBe('scCatDebug');
    expect(categoryOf('file.save')).toBe('scCatFiles');
    expect(categoryOf('quickOpen')).toBe('scCatFiles');
    expect(categoryOf('something')).toBe('scCatOther');
  });
});

describe('debugger toolbar', () => {
  it('takes its shortcuts from the command table, also the user own ones', () => {
    render(<DebugToolbar labelled />);
    const cont = () => screen.getAllByRole('button')[0]!;
    expect(cont().getAttribute('aria-label')).toMatch(/\(F5\)$/);
    act(() => fake.set({ prefs: { keybindings: { 'debug.start': 'Ctrl+F5' } } }));
    expect(cont().getAttribute('aria-label')).toMatch(/\(Ctrl\+F5\)$/);
    expect(cont().getAttribute('title')).toMatch(/\(Ctrl\+F5\)/);
  });
});
