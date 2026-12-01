// @vitest-environment jsdom
// Rediseño F7.4.2: what the state inspector of the developer panel shows. `sanitize` hides the
// value of every key named like a secret (rule 4 of Fase 7), runs every string through
// `redact` (rule 2), cuts long strings and lists, sums up deep levels and turns what JSON
// cannot hold into its kind. The tree is a role="tree" walked with the arrows, and chat content
// is only a count unless "Show chat content" is on.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

// Monaco does not load outside the app (the store imports it).
vi.mock('../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));

import {
  cutMark,
  hideChatText,
  isSecretKey,
  LIMITS,
  MASK,
  sanitize,
} from '../src/renderer/components/dev/sanitize';
import {
  buildTree,
  LIVE_MS,
  StateInspector,
  stateSnapshot,
  visibleRows,
} from '../src/renderer/components/dev/StateInspector';
import { handles, type ChatHandle } from '../src/renderer/components/chat/handles';
import { getState, setState } from '../src/renderer/store';

afterEach(() => {
  cleanup();
  handles.clear();
  vi.useRealTimers();
});

describe('sanitize', () => {
  it('hides apiKey, accessToken, Authorization, licenseKey and password', () => {
    const out = sanitize({
      // zinarix-ignore: valor falso de la prueba
      apiKey: 'sk-live-1',
      accessToken: 'tok',
      Authorization: 'Bearer abc',
      licenseKey: 'ZS-1234',
      password: 'hunter2',
      name: 'visible',
    }) as Record<string, unknown>;
    for (const k of ['apiKey', 'accessToken', 'Authorization', 'licenseKey', 'password'])
      expect(out[k]).toBe(MASK);
    expect(out.name).toBe('visible');
  });

  it('matches the words of rule 4 anywhere in the name, in any case', () => {
    for (const k of [
      'KEY',
      'x-api-key',
      'refresh_token',
      'clientSecret',
      'PASSWORD',
      'oauth',
      'cookies',
      'credentials',
      'license',
    ])
      expect(isSecretKey(k), k).toBe(true);
    for (const k of ['name', 'theme', 'tabs', 'model']) expect(isSecretKey(k), k).toBe(false);
  });

  it('hides a secret value whatever its type, deep inside', () => {
    const out = sanitize({
      a: { b: [{ token: { nested: 'x' } }, { secretCount: 3 }] },
    }) as { a: { b: Record<string, unknown>[] } };
    expect(out.a.b[0]!.token).toBe(MASK);
    expect(out.a.b[1]!.secretCount).toBe(MASK);
  });

  it('runs every string (and key name) through redact', () => {
    const key = 'sk-ant-' + 'a'.repeat(40);
    const out = sanitize({ cmd: `curl -H x ${key}`, [`url ${key}`]: 1 }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toContain(key);
    expect(out.cmd).toContain('[REDACTADO]');
  });

  it('cuts strings over 500 characters and lists over 100 items', () => {
    const out = sanitize({
      s: 'x'.repeat(620),
      list: Array.from({ length: 130 }, (_, i) => i),
    }) as {
      s: string;
      list: unknown[];
    };
    expect(out.s).toBe('x'.repeat(LIMITS.string) + cutMark(120));
    expect(out.list).toHaveLength(LIMITS.list + 1);
    expect(out.list.at(-1)).toBe(cutMark(30));
    expect(sanitize('y'.repeat(500))).toBe('y'.repeat(500));
  });

  it('sums up levels below the 6th', () => {
    const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: 1 } }, arr: [[1, 2]] } } } } };
    const out = JSON.parse(JSON.stringify(sanitize(deep)));
    expect(out.l1.l2.l3.l4.l5.l6).toBe('[Object(1)]');
    expect(out.l1.l2.l3.l4.arr).toEqual(['[Array(2)]']);
  });

  it('turns functions and values JSON cannot hold into their kind', () => {
    class Model {}
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    const out = sanitize({
      fn: function open() {},
      arrow: () => 1,
      map: new Map([[1, 2]]),
      set: new Set([1, 2, 3]),
      model: new Model(),
      date: new Date('2026-11-30T10:00:00Z'),
      big: 10n,
      nan: NaN,
      undef: undefined,
      err: new Error('boom'),
      el: document.createElement('div'),
      loop,
    }) as Record<string, unknown>;
    expect(out).toMatchObject({
      fn: '[Function open]',
      arrow: '[Function arrow]',
      map: '[Map(1)]',
      set: '[Set(3)]',
      model: '[Model]',
      date: '2026-11-30T10:00:00.000Z',
      big: '10n',
      nan: 'NaN',
      undef: null,
      err: { name: 'Error', message: 'boom' },
      el: '[HTMLDivElement]',
      loop: { name: 'loop', self: '[Circular]' },
    });
    // The result is plain JSON.
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it('does not change what it is given', () => {
    const src = { apiKey: 'k', list: [1, 2] };
    sanitize(src);
    expect(src).toEqual({ apiKey: 'k', list: [1, 2] });
  });
});

describe('hideChatText', () => {
  const label = {
    turns: (n: number) => `${n} turns`,
    queued: (n: number) => `${n} queued`,
    hidden: (n: number) => `hidden (${n})`,
  };
  it('leaves counts and lengths instead of what was written', () => {
    const [c] = hideChatText(
      [
        {
          id: 'c1',
          title: 'Chat',
          turns: new Array(42).fill({ text: 'private' }),
          queued: ['next one'],
          resume: 'half sent',
          initial: { prompt: 'do it', send: true, context: [{ text: 'file' }] },
        },
      ],
      label,
    );
    expect(c).toMatchObject({
      id: 'c1',
      title: 'Chat',
      turns: '42 turns',
      queued: '1 queued',
      resume: 'hidden (9)',
      initial: { prompt: 'hidden (5)', send: true },
    });
    expect(JSON.stringify(c)).not.toMatch(/private|next one|half sent|do it|file/);
  });
});

describe('tree', () => {
  const roots = buildTree(
    sanitize({
      state: { workspace: '/p', tabs: [{ path: 'a.ts' }], settings: { theme: 'dark' } },
      prefs: { theme: 'dark', fontSize: 13 },
    }) as Record<string, unknown>,
  );

  it('shows the children of open nodes only', () => {
    const { rows } = visibleRows(roots, new Set(['state']), '');
    expect(rows.map((r) => r.path)).toEqual([
      'state',
      'state.workspace',
      'state.tabs',
      'state.settings',
      'prefs',
    ]);
    expect(rows.map((r) => r.level)).toEqual([1, 2, 2, 2, 1]);
  });

  it('a search opens the way to every key that matches', () => {
    const { rows, matches } = visibleRows(roots, new Set(), 'THEME');
    expect(rows.map((r) => r.path)).toEqual([
      'state',
      'state.settings',
      'state.settings.theme',
      'prefs',
      'prefs.theme',
    ]);
    expect(matches).toBe(2);
    expect(visibleRows(roots, new Set(), 'nothing').rows).toEqual([]);
  });
});

function fakeChat(turns: unknown[]): ChatHandle {
  return { turns: () => turns } as unknown as ChatHandle;
}

describe('StateInspector', () => {
  // F7.4.10: a key only the main process knows (the vault's), and its redactor standing in.
  const VAULT_ONLY = 'vault-' + 'only-Xq7Lm2Pz9Rk4';
  let redactCalls = 0;
  let redactFails = false;
  const mainRedact = async (v: unknown) => {
    redactCalls++;
    if (redactFails) throw new Error('dev mode is off');
    return JSON.parse(JSON.stringify(v).split(VAULT_ONLY).join('[REDACTADO]')) as unknown;
  };
  (window as unknown as { omni: unknown }).omni = { dev: { redact: mainRedact } };
  afterEach(() => {
    redactCalls = 0;
    redactFails = false;
  });

  /** Renders it and waits for the main-process pass of the first snapshot. */
  const setup = async () => {
    const onShowChats = vi.fn();
    const view = render(createElement(StateInspector, { showChats: false, onShowChats }));
    await act(async () => undefined);
    return { ...view, onShowChats };
  };

  it('snapshots the store, the layout and the preferences, with chats as counts', () => {
    const id = getState().chats[0]?.id ?? 'c1';
    if (!getState().chats.length)
      setState({ chats: [{ id, title: 'T', busy: false } as never], activeChat: id });
    handles.set(id, fakeChat([{ content: 'secret talk' }, { content: 'more' }]));
    setState((s) => ({ prefs: { ...s.prefs, devMode: true } }));
    const snap = JSON.parse(JSON.stringify(stateSnapshot(false)));
    expect(Object.keys(snap)).toEqual(['state', 'layout', 'prefs']);
    expect(snap.state.prefs).toBeUndefined();
    expect(snap.prefs.devMode).toBe(true);
    expect(snap.state.chats[0].turns).toBe('2 turns');
    expect(JSON.stringify(snap)).not.toContain('secret talk');
    expect(stateSnapshot(true).state).toMatchObject({
      chats: [{ turns: [{ content: 'secret talk' }, { content: 'more' }] }],
    });
  });

  it('is a role="tree" walked with the arrows, Enter opens a row', async () => {
    await setup();
    const tree = screen.getByRole('tree', { name: 'App state, layout and preferences' });
    const first = within(tree).getAllByRole('treeitem')[0]!;
    expect(first?.getAttribute('aria-level')).toBe('1');
    expect(first?.getAttribute('aria-expanded')).toBe('true');
    expect(first?.getAttribute('tabindex')).toBe('0');
    expect(first.textContent).toContain('App state');
    // Only one row is in the Tab order.
    expect(tree.querySelectorAll('[tabindex="0"]')).toHaveLength(1);

    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(within(tree).getAllByRole('treeitem')[0]?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(within(tree).getAllByRole('treeitem')[0]?.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    const second = within(tree).getAllByRole('treeitem')[1]!;
    expect(document.activeElement).toBe(second);
    expect(second?.getAttribute('aria-level')).toBe('2');
    expect(second?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(second, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(within(tree).getAllByRole('treeitem')[0]);
  });

  it('searches by key name, hides secret values and copies the branch', async () => {
    setState((s) => ({ prefs: { ...s.prefs, telemetryKey: 'zzz-very-private' } as never }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await setup();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by key name' }), {
      target: { value: 'telemetryKey' },
    });
    const rows = within(screen.getByRole('tree')).getAllByRole('treeitem');
    expect(rows.map((r) => r.getAttribute('data-path'))).toEqual(['prefs', 'prefs.telemetryKey']);
    expect(rows[1]!.textContent).toContain('hidden');
    expect(document.body.textContent).not.toContain('zzz-very-private');

    rows[0]!.focus();
    await act(async () => {
      fireEvent.keyDown(rows[0]!, { key: 'c', ctrlKey: true });
    });
    const json = String(writeText.mock.calls[0]?.[0]);
    expect(JSON.parse(json).telemetryKey).toBe(MASK);
    expect(json).not.toContain('zzz-very-private');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing-like-this' } });
    expect(screen.queryByRole('tree')).toBeNull();
    expect(screen.getByText('No key contains “nothing-like-this”')).toBeTruthy();
  });

  it('refreshes by hand or every 2 s with Live on, not on every setState', async () => {
    vi.useFakeTimers();
    setState({ fsVersion: 101 });
    await setup();
    const flush = () => act(async () => undefined);
    const value = () =>
      screen.getAllByRole('treeitem').find((r) => r.dataset.path === 'state.fsVersion')!
        .textContent;
    expect(value()).toContain('101');
    act(() => setState({ fsVersion: 202 }));
    expect(value()).toContain('101');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await flush();
    expect(value()).toContain('202');

    fireEvent.click(screen.getByRole('switch', { name: 'Live (every 2 s)' }));
    act(() => setState({ fsVersion: 303 }));
    act(() => void vi.advanceTimersByTime(LIVE_MS - 10));
    await flush();
    expect(value()).toContain('202');
    act(() => void vi.advanceTimersByTime(20));
    await flush();
    expect(value()).toContain('303');
  });

  it('draws and copies nothing before the main process redacts the snapshot (F7.4.10)', async () => {
    setState((s) => ({ prefs: { ...s.prefs, fontFamily: `Consolas, ${VAULT_ONLY}` } }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(createElement(StateInspector, { showChats: false, onShowChats: vi.fn() }));
    // Before the answer: a loading state, no tree and no key.
    expect(screen.queryByRole('tree')).toBeNull();
    expect(screen.getByText('Reading the state…')).toBeTruthy();
    expect(document.body.textContent).not.toContain(VAULT_ONLY);
    await act(async () => undefined);
    expect(redactCalls).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    const font = screen
      .getAllByRole('treeitem')
      .find((r) => r.dataset.path === 'prefs.fontFamily')!;
    expect(font.textContent).toContain('Consolas, [REDACTADO]');
    expect(document.body.textContent).not.toContain(VAULT_ONLY);
    font.focus();
    await act(async () => {
      fireEvent.keyDown(font, { key: 'c', ctrlKey: true });
    });
    expect(String(writeText.mock.calls[0]?.[0])).not.toContain(VAULT_ONLY);
  });

  it('a failed main-process pass is an error with Retry, never the raw snapshot', async () => {
    setState((s) => ({ prefs: { ...s.prefs, fontFamily: `Consolas, ${VAULT_ONLY}` } }));
    redactFails = true;
    render(createElement(StateInspector, { showChats: false, onShowChats: vi.fn() }));
    await act(async () => undefined);
    expect(screen.getByText('Could not read the state')).toBeTruthy();
    expect(screen.queryByRole('tree')).toBeNull();
    expect(document.body.textContent).not.toContain(VAULT_ONLY);
    redactFails = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await act(async () => undefined);
    expect(screen.getByRole('tree')).toBeTruthy();
    expect(document.body.textContent).not.toContain(VAULT_ONLY);
  });

  it('"Show chat content" is asked of the panel', async () => {
    const { onShowChats } = await setup();
    fireEvent.click(screen.getByRole('switch', { name: 'Show chat content' }));
    expect(onShowChats).toHaveBeenCalledWith(true);
  });
});
