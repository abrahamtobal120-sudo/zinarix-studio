// @vitest-environment jsdom
// Rediseño F7.4.7: the "Herramientas" view of the developer panel. DevTools, the three resets
// (each one only after a confirmation that names what is erased), reload, restart and the two
// folders; a failure is an alert, never a silent success.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
  return mem;
});

// Monaco does not load outside the app (the store imports it).
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
const said = vi.hoisted(() => [] as { text: string; urgent: boolean }[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return {
    ...real,
    announce: (text: string, o?: { urgent?: boolean }) =>
      void said.push({ text, urgent: !!o?.urgent }),
  };
});

import { ConfirmDialog } from '../../src/renderer/components/ConfirmDialog';
import { ToolsPanel } from '../../src/renderer/components/dev/ToolsPanel';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import { SAVED_SIZE_KEYS } from '../../src/renderer/layout/layoutStore';
import { getState, setState } from '../../src/renderer/store';

/** What reached the main process. */
let calls: string[];
let fail: boolean;

const btn = (name: string) => screen.getByRole('button', { name });
const dialog = () => screen.queryByRole('alertdialog') ?? screen.queryByRole('dialog');

beforeEach(() => {
  calls = [];
  fail = false;
  said.length = 0;
  const call =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args].join(' '));
      if (fail) throw new Error('refused');
    };
  (window as unknown as { omni: unknown }).omni = {
    app: { relaunch: call('relaunch') },
    dev: {
      openDevTools: call('openDevTools'),
      openDataFolder: call('openDataFolder'),
      openLogFolder: call('openLogFolder'),
      reset: call('reset'),
    },
    on: () => () => undefined,
  };
  act(() => setState({ prefs: { ...getState().prefs, devMode: true } }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mem.clear();
});

function renderView() {
  return render(
    <>
      <ToolsPanel />
      <ConfirmDialog />
    </>,
  );
}

describe('ToolsPanel', () => {
  it('has its groups as named regions and every action as a named button', () => {
    renderView();
    for (const g of ['tlDevTools', 'tlReset', 'tlWindow', 'tlFolders'] as const)
      expect(screen.getByRole('region', { name: tdev(g) })).toBeTruthy();
    for (const b of [
      'tlOpenDevTools',
      'tlCacheBtn',
      'tlLayoutBtn',
      'tlPrefsBtn',
      'tlReload',
      'tlRelaunch',
      'tlDataFolder',
      'tlLogFolder',
    ] as const)
      expect(btn(tdev(b))).toBeTruthy();
  });

  it('DevTools, restart and the folders go straight to main', async () => {
    renderView();
    fireEvent.click(btn(tdev('tlOpenDevTools')));
    await waitFor(() => expect(calls).toEqual(['openDevTools']));
    fireEvent.click(btn(tdev('tlDataFolder')));
    await waitFor(() => expect(calls).toContain('openDataFolder'));
    fireEvent.click(btn(tdev('tlLogFolder')));
    await waitFor(() => expect(calls).toContain('openLogFolder'));
    fireEvent.click(btn(tdev('tlRelaunch')));
    await waitFor(() => expect(calls).toContain('relaunch'));
  });

  it.each([
    ['cache', 'tlCacheBtn', 'tlCacheAsk', 'tlCacheTitle'],
    ['layout', 'tlLayoutBtn', 'tlLayoutAsk', 'tlLayoutTitle'],
    ['prefs', 'tlPrefsBtn', 'tlPrefsAsk', 'tlPrefsTitle'],
  ] as const)(
    'reset %s asks first, says what is erased, and Cancel does nothing',
    async (_k, b, ask, title) => {
      renderView();
      fireEvent.click(btn(tdev(b)));
      const d = await waitFor(() => {
        const el = dialog();
        expect(el).toBeTruthy();
        return el!;
      });
      expect(d.textContent).toContain(tdev(title));
      expect(d.textContent).toContain(tdev(ask));
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
      await waitFor(() => expect(dialog()).toBeNull());
      expect(calls).toEqual([]);
    },
  );

  it('confirming the interface reset calls main and announces it', async () => {
    renderView();
    fireEvent.click(btn(tdev('tlPrefsBtn')));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: tdev('tlResetOk') }));
    await waitFor(() => expect(calls).toEqual(['reset prefs']));
    await waitFor(() => expect(said).toContainEqual({ text: tdev('tlPrefsDone'), urgent: false }));
  });

  it('the layout reset forgets the saved layout and sizes before main reloads', async () => {
    mem.set('zs.layout', '{"v":1}');
    mem.set('zs.sideWidth', '300');
    for (const k of SAVED_SIZE_KEYS) mem.set(k, '1');
    mem.set('zs.hw.port', 'COM3'); // not a size: stays
    renderView();
    fireEvent.click(btn(tdev('tlLayoutBtn')));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: tdev('tlResetOk') }));
    await waitFor(() => expect(calls).toEqual(['reset layout']));
    expect([...mem.keys()]).toEqual(['zs.hw.port']);
  });

  it('a refused action is an urgent alert, not a silent success', async () => {
    fail = true;
    renderView();
    fireEvent.click(btn(tdev('tlCacheBtn')));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: tdev('tlResetOk') }));
    const msg = tdev('tlError', { action: tdev('tlCacheBtn') });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(msg));
    expect(said).toContainEqual({ text: msg, urgent: true });
    expect(said.some((s) => s.text === tdev('tlCacheDone'))).toBe(false);
  });
});
