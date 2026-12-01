// @vitest-environment jsdom
// Rediseño F7.4.1: the developer panel frame. With developer mode off there is no command, no
// "More" entry and no ::dev tab; on, the panel opens as an editor tab with its six views, and
// "Turn off developer mode" removes everything without a restart.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

// Monaco and the editor add-ons do not load outside the app (as in editorTabs.test.tsx).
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
vi.mock('../../src/renderer/ui/Gallery', () => ({ Gallery: () => <p>gallery</p> }));
// The confirmation answers what `answer.ok` says.
const answer = vi.hoisted(() => ({ ok: true, asked: [] as string[] }));
vi.mock('../../src/renderer/confirm', () => ({
  confirmDialog: (message: string) => {
    answer.asked.push(message);
    return Promise.resolve(answer.ok);
  },
}));
const said = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return { ...real, announce: (text: string) => void said.push(text) };
});

import { commands, runCommand } from '../../src/renderer/commands';
import { EditorArea } from '../../src/renderer/components/Editor';
import { DEV_VIEWS } from '../../src/renderer/components/dev/DevPanel';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import { AppsPanel } from '../../src/renderer/layout/AppsPanel';
import {
  DEV_TAB,
  GALLERY_TAB,
  getState,
  openDevTab,
  openGalleryTab,
  setState,
} from '../../src/renderer/store';
import type { Prefs } from '../../src/shared/api';

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

/** What reached the main process, in order. */
let calls: string[];
const setDev = (on: boolean) =>
  act(() => setState({ prefs: { ...getState().prefs, devMode: on } }));
const tabPaths = () => getState().tabs.map((x) => x.path);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  calls = [];
  said.length = 0;
  answer.ok = true;
  answer.asked = [];
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  const app = new Proxy(
    {
      about: async () => ({ packaged: true }),
      setPrefs: async (p: Partial<Prefs>) => {
        calls.push(`setPrefs:${JSON.stringify(p)}`);
        return { ...getState().prefs, ...p };
      },
    },
    { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => new Promise(() => {})) },
  );
  (window as unknown as { omni: unknown }).omni = {
    ...Object.fromEntries(['workspace', 'prefs', 'settings', 'ai'].map((k) => [k, never])),
    app,
    dev: {
      logFollow: async (on: boolean) => void calls.push(`logFollow:${on}`),
      requestsClear: async () => void calls.push('requestsClear'),
      redact: async (v: unknown) => v,
    },
    on: () => () => undefined,
  };
  setDev(false);
});

afterEach(() => {
  cleanup();
  act(() => setState({ tabs: [], active: null }));
  vi.restoreAllMocks();
});

const ids = () => commands().map((c) => c.id);

describe('developer panel frame (F7.4.1)', () => {
  it('with developer mode off nothing of the panel exists', () => {
    expect(ids()).not.toContain('dev.open');
    expect(ids()).not.toContain('dev.disable');
    openDevTab();
    expect(tabPaths()).not.toContain(DEV_TAB);
    render(<AppsPanel />);
    expect(screen.queryByRole('button', { name: new RegExp(tdev('appsName')) })).toBeNull();
  });

  it('with the mode on: the commands (with Ctrl+Alt+Shift+D) and the "More" entry', async () => {
    setDev(true);
    const open = commands().find((c) => c.id === 'dev.open');
    expect(open?.label).toBe(tdev('cmdOpen'));
    expect(open?.keys).toBe('Ctrl+Alt+Shift+D');
    expect(open?.altKeys).toBe('Ctrl+Alt+Shift+D');
    expect(ids()).toContain('dev.disable');
    render(<AppsPanel />);
    const tools = screen.getByRole('group', { name: 'Tools' });
    const entry = within(tools).getByRole('button', { name: new RegExp(tdev('appsName')) });
    act(() => fireEvent.click(entry));
    expect(getState().active).toBe(DEV_TAB);
    expect(getState().tabs.find((x) => x.path === DEV_TAB)?.name).toBe(tdev('title'));
  });

  it('the shortcut opens the panel as an editor tab with its header and six views', async () => {
    setDev(true);
    render(<EditorArea />);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'D',
          code: 'KeyD',
          ctrlKey: true,
          altKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      );
    });
    expect(getState().active).toBe(DEV_TAB);
    const panel = await screen.findByRole('region', { name: tdev('title') });
    expect(within(panel).getByText(tdev('badge'))).toBeTruthy();
    expect(within(panel).getByText(tdev('privacy'))).toBeTruthy();
    expect(within(panel).getByRole('button', { name: tdev('disable') })).toBeTruthy();
    const list = within(panel).getByRole('tablist', { name: tdev('sections') });
    const views = within(list).getAllByRole('tab');
    expect(views.map((v) => v.textContent)).toEqual(DEV_VIEWS.map((v) => tdev(v.label)));
    // Arrow keys move between the views (Radix), each with its own panel.
    act(() => views[0]!.focus());
    fireEvent.keyDown(views[0]!, { key: 'ArrowRight' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(views[1]);
    // "Registro" (F7.4.3) and "Rendimiento" (F7.4.4) are filled in.
    expect(within(panel).getByRole('group', { name: tdev('lgToolbar') })).toBeTruthy();
    fireEvent.keyDown(views[1]!, { key: 'ArrowRight' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(within(panel).getByRole('group', { name: tdev('pfToolbar') })).toBeTruthy();
    // Back to "Estado": the panel remembers the last view, and the next tests start there.
    fireEvent.keyDown(views[2]!, { key: 'ArrowLeft' });
    fireEvent.keyDown(views[1]!, { key: 'ArrowLeft' });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(views[0]);
  });

  it('"Turn off developer mode" asks, then removes everything without a restart', async () => {
    setDev(true);
    act(() => openGalleryTab());
    await act(() => runCommand('dev.open'));
    render(<EditorArea />);
    const off = await screen.findByRole('button', { name: tdev('disable') });
    await act(async () => void fireEvent.click(off));
    await waitFor(() => expect(getState().prefs.devMode).toBe(false));
    expect(answer.asked).toEqual([tdev('disableAsk')]);
    // The log stops and the requests are erased while the main process still answers.
    expect(calls).toEqual(['logFollow:false', 'requestsClear', 'setPrefs:{"devMode":false}']);
    expect(tabPaths()).not.toContain(DEV_TAB);
    expect(tabPaths()).not.toContain(GALLERY_TAB);
    expect(said).toContain(tdev('announceOff'));
    expect(ids()).not.toContain('dev.open');
    expect(screen.queryByRole('region', { name: tdev('title') })).toBeNull();
  });

  it('cancelling the question keeps the mode on and the panel open', async () => {
    setDev(true);
    answer.ok = false;
    await act(() => runCommand('dev.open'));
    render(<EditorArea />);
    const off = await screen.findByRole('button', { name: tdev('disable') });
    await act(async () => void fireEvent.click(off));
    expect(getState().prefs.devMode).toBe(true);
    expect(calls).toEqual([]);
    expect(getState().active).toBe(DEV_TAB);
  });

  it('a ::dev tab with the mode off (another way it was turned off) closes by itself', async () => {
    setDev(true);
    await act(() => runCommand('dev.open'));
    render(<EditorArea />);
    await screen.findByRole('region', { name: tdev('title') });
    setDev(false);
    await waitFor(() => expect(tabPaths()).not.toContain(DEV_TAB));
    expect(screen.queryByRole('region', { name: tdev('title') })).toBeNull();
    // Even when the tab is put back by hand, the panel is never drawn with the mode off.
    act(() => setState({ tabs: [{ path: DEV_TAB, name: 'x', dirty: false }], active: DEV_TAB }));
    expect(screen.queryByRole('region', { name: tdev('title') })).toBeNull();
    await waitFor(() => expect(tabPaths()).not.toContain(DEV_TAB));
  });

  it('"dev.disable" from the palette does the same', async () => {
    setDev(true);
    await act(() => runCommand('dev.open'));
    await act(() => runCommand('dev.disable'));
    expect(getState().prefs.devMode).toBe(false);
    expect(tabPaths()).not.toContain(DEV_TAB);
  });
});
