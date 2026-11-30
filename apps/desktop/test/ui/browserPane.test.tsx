// @vitest-environment jsdom
// Rediseño F4.5.1: the browser tabs are ui/Tabs (closable, Delete and middle click close, arrows
// move), the toolbar is IconButton with a name, the address bar keeps its combobox pattern with no
// click handler of its own, and the loading line is ui/ProgressBar. While the native page is on
// screen the toolbar uses `title` instead of tooltips (a tooltip below the bar would hide under it).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { domRoleProblems } from './ariaRoles';

const h = vi.hoisted(() => {
  type Tab = {
    id: string;
    title: string;
    url: string;
    loading: boolean;
    owner: string | null;
    label: string;
    ai: boolean;
  };
  const listeners: ((ev: Record<string, unknown>) => void)[] = [];
  const view = {
    state: {
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
    } as Record<string, unknown>,
    tabs: { tabs: [] as Tab[], active: null as string | null },
  };
  const browser = {
    state: vi.fn(() => Promise.resolve(view.state)),
    tabs: vi.fn(() => Promise.resolve(view.tabs)),
    bookmarks: vi.fn(() => Promise.resolve({ entries: [], icons: {} })),
    history: vi.fn(() => Promise.resolve({ entries: [], icons: {} })),
    suggest: vi.fn(() =>
      Promise.resolve({
        entries: [
          { url: 'https://example.com/', title: 'Example', at: 1 },
          { url: 'https://example.org/', title: 'Example org', at: 2 },
        ],
        icons: {},
      }),
    ),
    setBounds: vi.fn(() => Promise.resolve()),
    selectTab: vi.fn((_id: string) => Promise.resolve()),
    closeTab: vi.fn((_id: string) => Promise.resolve()),
    newTab: vi.fn(() => Promise.resolve()),
    navigate: vi.fn(() => Promise.resolve(view.state)),
    back: vi.fn(() => Promise.resolve()),
    forward: vi.fn(() => Promise.resolve()),
    reload: vi.fn(() => Promise.resolve()),
    stop: vi.fn(() => Promise.resolve()),
    openExternal: vi.fn((_id: string | null) => Promise.resolve()),
    forget: vi.fn(() => Promise.resolve()),
    home: vi.fn(() => Promise.resolve()),
    toggleBookmark: vi.fn(() => Promise.resolve()),
    cookieInfo: vi.fn(() => Promise.resolve({ count: 0, importedAt: 1 })),
  };
  return {
    listeners,
    view,
    browser,
    emit: (ev: Record<string, unknown>) => listeners.forEach((l) => l(ev)),
    store: { modal: null, inputBox: null },
  };
});

vi.mock('../../src/renderer/store', () => ({
  BROWSER_TAB: '::browser',
  api: () => ({
    on: (cb: (ev: Record<string, unknown>) => void) => {
      h.listeners.push(cb);
      return () => undefined;
    },
    browser: h.browser,
    app: { openExternal: vi.fn() },
  }),
  setState: () => undefined,
  toast: () => undefined,
  useStore: (sel: (s: typeof h.store) => unknown) => sel(h.store),
}));

import { BrowserPane } from '../../src/renderer/components/Browser';

const TABS = [
  {
    id: 'u1',
    title: 'Example Domain',
    url: 'https://example.com/',
    loading: false,
    owner: null,
    label: 'Tú',
    ai: false,
  },
  {
    id: 'c1',
    title: 'Docs',
    url: 'https://docs.example.com/',
    loading: true,
    owner: 'chat-1',
    label: 'openai/gpt-5',
    ai: true,
  },
];

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  h.listeners.length = 0;
  h.view.state = { url: '', title: '', loading: false, canGoBack: false, canGoForward: false };
  h.view.tabs = { tabs: TABS.map((x) => ({ ...x })), active: 'u1' };
  for (const f of Object.values(h.browser)) f.mockClear();
});
afterEach(cleanup);

async function mount(state: Record<string, unknown> = {}) {
  h.view.state = { ...h.view.state, ...state };
  render(<BrowserPane visible />);
  await screen.findByRole('tab', { name: /Example Domain/ });
}

describe('browser tabs (ui/Tabs)', () => {
  it('draws one tab per page in a named tab list, the AI one with its model and loading state', async () => {
    await mount();
    expect(screen.getByRole('tablist', { name: 'Browser tabs' })).toBeTruthy();
    const mine = screen.getByRole('tab', { name: /Example Domain/ });
    expect(mine.getAttribute('aria-selected')).toBe('true');
    const ai = screen.getByRole('tab', { name: /Docs/ });
    expect(ai.textContent).toContain('gpt-5');
    // Loading: a spinner on screen, the word for screen readers.
    expect(ai.textContent).toContain('loading');
    expect(ai.querySelector('[data-ui="spinner"]')).toBeTruthy();
    // The tabs point at the page area.
    expect(mine.getAttribute('aria-controls')).toBe('browser-page');
    expect(document.getElementById('browser-page')?.getAttribute('role')).toBe('tabpanel');
  });

  it('arrow keys move between tabs and select the page', async () => {
    await mount();
    const mine = screen.getByRole('tab', { name: /Example Domain/ });
    act(() => mine.focus());
    fireEvent.keyDown(mine, { key: 'ArrowRight' });
    await waitFor(() => expect(h.browser.selectTab).toHaveBeenCalledWith('c1'));
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Docs/ }));
  });

  it('Delete, the × and a middle click close a tab', async () => {
    await mount();
    const mine = screen.getByRole('tab', { name: /Example Domain/ });
    fireEvent.keyDown(mine, { key: 'Delete' });
    expect(h.browser.closeTab).toHaveBeenLastCalledWith('u1');
    fireEvent.click(screen.getByRole('button', { name: 'Close tab Docs' }));
    expect(h.browser.closeTab).toHaveBeenLastCalledWith('c1');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Docs/ }), { button: 1 });
    expect(h.browser.closeTab).toHaveBeenCalledTimes(3);
  });

  it('the roles nest right: no close button or spinner control inside a tab (F6.2.5, M-11)', async () => {
    await mount();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(domRoleProblems(document.body)).toEqual([]);
  });

  it('"+" opens a new tab', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }));
    expect(h.browser.newTab).toHaveBeenCalled();
  });
});

describe('browser toolbar', () => {
  it('every button is a named ui/ button; the start page uses tooltips, not title', async () => {
    await mount();
    for (const name of ['Back', 'Forward', 'Reload', 'Home', 'Bookmarks', 'History'])
      expect(screen.getByRole('button', { name }).getAttribute('data-ui')).toBe('button');
    // No page on screen yet: nothing native covers a tooltip under the bar.
    expect(screen.getByRole('button', { name: 'Back' }).getAttribute('title')).toBeNull();
  });

  it('with a page on screen the buttons fall back to title', async () => {
    await mount({ url: 'https://example.com/', title: 'Example Domain' });
    expect(screen.getByRole('button', { name: 'Reload' }).getAttribute('title')).toBe('Reload');
    const star = screen.getByRole('button', { name: 'Bookmark this page' });
    expect(star.getAttribute('aria-pressed')).toBe('false');
  });

  it('history and bookmarks are toggle buttons', async () => {
    await mount();
    const hist = screen.getByRole('button', { name: 'History' });
    expect(hist.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(hist);
    expect(hist.getAttribute('aria-pressed')).toBe('true');
  });

  it('the loading line is a ProgressBar only while the page loads', async () => {
    await mount({ url: 'https://example.com/', loading: true });
    expect(screen.getByRole('progressbar', { name: 'Loading the page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    act(() => h.emit({ type: 'browser:state', state: { ...h.view.state, loading: false } }));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});

describe('address bar (combobox)', () => {
  it('is a named combobox tied to its suggestions, with arrows picking an option', async () => {
    await mount({ url: 'https://example.com/', title: 'Example Domain' });
    const box = screen.getByRole('combobox', { name: 'Type an address or search the web' });
    // The shown address is a label of the input: a click on it reaches the input natively.
    const shown = document.querySelector('.browser-url-view');
    expect(shown?.tagName).toBe('LABEL');
    expect(shown?.getAttribute('for')).toBe(box.id);
    // The frame around it has no click handler of its own any more (it was a div with onClick).
    act(() => box.focus());
    fireEvent.change(box, { target: { value: 'exa' } });
    const list = await screen.findByRole('listbox');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    expect(box.getAttribute('aria-controls')).toBe(list.id);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const first = screen.getAllByRole('option')[0]!;
    expect(first.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(first.id);
  });
});

// Rediseño F4.5.2: a page that did not load shows why in the tab (with Retry and the system
// browser); the history panel is a named region with a skeleton, an error state and Esc.
describe('page that did not load', () => {
  const error = { code: -102, reason: 'ERR_CONNECTION_REFUSED', url: 'http://127.0.0.1:1/' };

  it('draws the error view with the reason, the address and both ways out', async () => {
    await mount({ url: error.url, error });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The page could not be opened.');
    expect(alert.textContent).toContain('refused the connection');
    expect(alert.textContent).toContain('http://127.0.0.1:1/');
    expect(alert.textContent).toContain('ERR_CONNECTION_REFUSED');
    // The native page stays hidden (it would cover the view).
    expect(h.browser.setBounds).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(h.browser.navigate).toHaveBeenCalledWith(error.url, 'u1'));
    fireEvent.click(screen.getByRole('button', { name: 'Open in the system browser' }));
    expect(h.browser.openExternal).toHaveBeenCalledWith('u1');
  });

  it('is not drawn while the page loads again', async () => {
    await mount({ url: error.url, error, loading: true });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('history panel', () => {
  it('is a named region: skeleton first, then the list; Esc closes it and gives the focus back', async () => {
    let answer: (v: unknown) => void = () => {};
    h.browser.history.mockImplementationOnce(() => new Promise((r) => (answer = r)) as never);
    await mount({ url: 'https://example.com/', title: 'Example' });
    const btn = screen.getByRole('button', { name: 'History' });
    fireEvent.click(btn);
    const region = await screen.findByRole('region', { name: 'History' });
    expect(region.querySelector('[data-ui="panel-state"][role="status"]')).toBeTruthy();
    await act(async () =>
      answer({
        entries: [{ url: 'https://example.com/a', title: 'A page', at: Date.now() }],
        icons: {},
      }),
    );
    expect(await screen.findByRole('button', { name: /^A page/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove from history: A page' })).toBeTruthy();
    // The search box has the focus; Esc closes the panel and the History button gets it back.
    const search = screen.getByRole('searchbox', { name: 'Search history' });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'History' })).toBeNull();
    // The toolbar is drawn anew (title instead of tooltips): the new History button has it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'History' }));
  });

  it('a failure to read the list is an error with Retry, not "no history"', async () => {
    h.browser.history.mockImplementationOnce(() => Promise.reject(new Error('disk full')) as never);
    await mount({ url: 'https://example.com/', title: 'Example' });
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The list could not be read.');
    expect(alert.textContent).toContain('disk full');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(h.browser.history).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('No pages in the history yet.')).toBeTruthy();
  });
});
