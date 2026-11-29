// @vitest-environment jsdom
// Rediseño F4.1.6: the chat tabs are ui/Tabs (close, status for screen readers, "more" menu) and
// the header buttons are IconButtons that fold into a "more" menu in a narrow panel. Kept from
// before: middle click closes, arrows move the focus, Enter shows the chat, Delete / Ctrl+W close
// the focused tab and the focus goes to its neighbor.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));
vi.mock('../../src/renderer/components/PhasesPanel', () => ({
  ps: () => ({ menu: 'Fases' }),
  PhasesPanel: () => null,
  PhasesPicker: () => null,
  usePhases: () => ({ plan: null }),
}));
vi.mock('../../src/renderer/components/OfflineGames', () => ({
  OfflineGames: () => null,
  useOnline: () => true,
}));
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));

import { ChatPanel } from '../../src/renderer/components/Chat';
import { getState, newChat, setState, updateChat } from '../../src/renderer/store';

/** Width the panel reports to its ResizeObserver (jsdom has no layout). */
let panelWidth = 0;
const observers: { cb: ResizeObserverCallback; el: Element }[] = [];

beforeAll(() => {
  // jsdom lacks what Radix' pointer code and the chat's scroller call.
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) {
      observers.push({ cb: this.cb, el });
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('chat-multi') ? panelWidth : 0;
    },
  });
});

/** The AI calls answer "nothing": no saved chats, no kit, no rules. */
const ai = new Proxy(
  {},
  {
    get: (_, key) => vi.fn(() => Promise.resolve(String(key).endsWith('onversations') ? [] : null)),
  },
) as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  (window as unknown as { omni: unknown }).omni = new Proxy(
    {
      ai,
      on: () => () => undefined,
      app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
    },
    {
      // Every other namespace answers null. No `workspace`: api() would copy the object then.
      get: (target, key) =>
        key === 'workspace'
          ? undefined
          : ((target as Record<string | symbol, unknown>)[key] ??
            new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })),
    },
  );
  panelWidth = 0;
  observers.length = 0;
  setState({ workspace: null, chats: [], chatSplit: null, chatFocus: 0, chatList: false } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function openChats(...titles: string[]): string[] {
  return titles.map((title) => newChat({ title }, true));
}

describe('chat tabs on ui/Tabs', () => {
  it('each tab points at its panel and the panel at its tab', () => {
    const [a, b] = openChats('Uno', 'Dos');
    render(<ChatPanel />);
    const list = screen.getByRole('tablist', { name: 'Open chats' });
    const tab = screen.getByRole('tab', { name: 'Uno' });
    expect(list.contains(tab)).toBe(true);
    expect(tab.id).toBe(`chat-tab-${a}`);
    expect(tab.getAttribute('aria-controls')).toBe(`chat-pane-${a}`);
    expect(document.getElementById(`chat-pane-${a}`)?.getAttribute('aria-labelledby')).toBe(
      `chat-tab-${a}`,
    );
    expect(screen.getByRole('tab', { name: 'Dos' }).getAttribute('aria-selected')).toBe('true');
    expect(getState().activeChat).toBe(b);
  });

  it('the state "waiting for your approval" is in the name of the tab', () => {
    const [a] = openChats('Uno', 'Dos');
    render(<ChatPanel />);
    act(() => updateChat(a!, { waiting: true }));
    expect(screen.getByRole('tab', { name: 'Uno, waiting for your approval' })).toBeTruthy();
    act(() => updateChat(a!, { waiting: false, busy: true }));
    expect(screen.getByRole('tab', { name: 'Uno, working…' })).toBeTruthy();
  });

  it('a single chat has no close button; with two, each tab has one', () => {
    openChats('Solo');
    const { unmount } = render(<ChatPanel />);
    expect(screen.queryByRole('button', { name: 'Close Solo' })).toBeNull();
    unmount();
    openChats('Otro');
    render(<ChatPanel />);
    expect(screen.getByRole('button', { name: 'Close Solo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close Otro' })).toBeTruthy();
  });

  it('arrows move the focus without switching; Enter shows that chat', async () => {
    const [a, b] = openChats('Uno', 'Dos');
    render(<ChatPanel />);
    const dos = screen.getByRole('tab', { name: 'Dos' });
    act(() => dos.focus());
    fireEvent.keyDown(dos, { key: 'ArrowLeft' });
    const uno = screen.getByRole('tab', { name: 'Uno' });
    await waitFor(() => expect(document.activeElement).toBe(uno));
    expect(getState().activeChat).toBe(b);
    fireEvent.keyDown(uno, { key: 'Enter' });
    expect(getState().activeChat).toBe(a);
  });

  it('Delete closes the focused tab and the focus goes to its neighbor', async () => {
    const [, b] = openChats('Uno', 'Dos', 'Tres');
    render(<ChatPanel />);
    const dos = screen.getByRole('tab', { name: 'Dos' });
    fireEvent.mouseDown(dos, { button: 0 });
    expect(getState().activeChat).toBe(b);
    fireEvent.keyDown(dos, { key: 'Delete' });
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Dos' })).toBeNull());
    expect(getState().chats.some((c) => c.id === b)).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Tres' }));
  });

  it('Ctrl+W closes the focused tab too', async () => {
    openChats('Uno', 'Dos');
    render(<ChatPanel />);
    const dos = screen.getByRole('tab', { name: 'Dos' });
    act(() => dos.focus());
    fireEvent.keyDown(dos, { key: 'w', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Dos' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Uno' }));
  });

  it('middle click on a tab closes its chat', async () => {
    openChats('Uno', 'Dos');
    render(<ChatPanel />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Uno' }), { button: 1 });
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Uno' })).toBeNull());
    expect(getState().chats.map((c) => c.title)).toEqual(['Dos']);
  });
});

describe('chat header', () => {
  it('wide: every action is an IconButton; toggles say whether they are on', () => {
    openChats('Uno');
    render(<ChatPanel />);
    for (const name of [
      'New parallel chat',
      'Normal chat: ask or talk about anything, no code or project',
      'New chat in another folder…',
      'Two chats side by side',
      'Chat history',
      'List of open chats',
      'Close',
    ])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    const list = screen.getByRole('button', { name: 'List of open chats' });
    expect(list.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(list);
    expect(getState().chatList).toBe(true);
    expect(list.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'More chat actions' })).toBeNull();
  });

  it('narrow (< 360 px): new chat stays, the rest goes to the "more" menu', async () => {
    openChats('Uno');
    render(<ChatPanel />);
    panelWidth = 300;
    act(() => {
      for (const o of observers.filter((x) => x.el.classList.contains('chat-multi')))
        o.cb([], {} as ResizeObserver);
    });
    expect(screen.getByRole('button', { name: 'New parallel chat' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chat history' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'List of open chats' })).toBeNull();
    const more = screen.getByRole('button', { name: 'More chat actions' });
    act(() => more.focus());
    fireEvent.keyDown(more, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    for (const name of [
      'Normal chat',
      'New chat in another folder…',
      'Two chats side by side',
      'Chat history',
      'List of open chats',
    ])
      expect(menu.textContent).toContain(name);
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Chat history/ }));
    expect(getState().chatHistoryFor).toBe(getState().activeChat);
  });
});
