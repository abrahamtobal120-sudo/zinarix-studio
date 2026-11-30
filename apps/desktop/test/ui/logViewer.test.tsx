// @vitest-environment jsdom
// Rediseño F7.4.3: "Registro" of the developer panel. It shows the end of the log and then the
// lines the main process sends (`dev:log`), filters by level and text, pauses, clears the view,
// copies the selected lines, opens the logs folder, and stops following when it goes away.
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

// Monaco does not load outside the app (the store imports it).
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
const said = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return { ...real, announce: (text: string) => void said.push(text) };
});

import { LogViewer } from '../../src/renderer/components/dev/LogViewer';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import type { AppEvent } from '../../src/shared/api';

const line = (level: string, msg: string, data?: unknown) =>
  JSON.stringify({ ts: '2026-11-30T15:04:05.123Z', level, msg, ...(data ? { data } : {}) });

const TAIL = [
  line('info', '[main] app started'),
  line('warn', '[updates] no network'),
  line('error', '[renderer:window] TypeError: boom\n    at f (app.js:1:2)'),
];

let calls: string[];
let listeners: Set<(ev: AppEvent) => void>;
let tail: () => Promise<string[]>;
let copied: string[];

const emit = (l: string) =>
  act(() => {
    for (const fn of listeners) fn({ type: 'dev:log', line: l });
  });
const options = () => screen.queryAllByRole('option');
const list = () => screen.getByRole('listbox', { name: tdev('lgList') });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  calls = [];
  said.length = 0;
  copied = [];
  listeners = new Set();
  tail = async () => TAIL;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t: string) => void copied.push(t) },
  });
  (window as unknown as { omni: unknown }).omni = {
    dev: {
      logTail: async (n: number) => {
        calls.push(`logTail:${n}`);
        return tail();
      },
      logFollow: async (on: boolean) => void calls.push(`logFollow:${on}`),
      openLogFolder: async () => void calls.push('openLogFolder'),
    },
    on: (fn: (ev: AppEvent) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
});

afterEach(() => cleanup());

async function shown() {
  render(<LogViewer />);
  await waitFor(() => expect(options()).toHaveLength(3));
}

describe('live log view (F7.4.3)', () => {
  it('shows the end of the log with time, level word and source, and follows it', async () => {
    await shown();
    expect(calls).toEqual(['logFollow:true', 'logTail:1000']);
    const [first, , third] = options();
    expect(first!.textContent).toContain('app started');
    expect(first!.textContent).toContain(tdev('lgInfo'));
    expect(first!.textContent).toContain('main');
    expect(third!.textContent).toContain(tdev('lgError'));
    expect(third!.textContent).toContain('renderer:window');
    // Only the first line of a stack in the row; the rest is in the details.
    expect(third!.textContent).not.toContain('app.js:1:2');
    expect(third!.getAttribute('aria-setsize')).toBe('3');
    expect(third!.getAttribute('aria-posinset')).toBe('3');
  });

  it('a new line shows up in less than a second', async () => {
    await shown();
    const t0 = Date.now();
    emit(line('error', '[dev] simulated failure'));
    await waitFor(() => expect(options()).toHaveLength(4), { timeout: 1000 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(options()[3]!.textContent).toContain('simulated failure');
  });

  it('a line that came while reading the end is not shown twice', async () => {
    let release = (_: string[]) => {};
    tail = () => new Promise((r) => (release = r));
    render(<LogViewer />);
    await waitFor(() => expect(calls).toContain('logTail:1000'));
    emit(TAIL[2]!);
    emit(line('info', '[x] after'));
    await act(async () => release(TAIL));
    await waitFor(() => expect(options()).toHaveLength(4));
  });

  it('filters by level and by text', async () => {
    await shown();
    const levels = screen.getByRole('toolbar', { name: tdev('lgLevels') });
    const info = within(levels).getByRole('button', { name: tdev('lgInfo') });
    expect(info.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(info);
    expect(info.getAttribute('aria-pressed')).toBe('false');
    expect(options()).toHaveLength(2);
    fireEvent.change(screen.getByRole('searchbox', { name: tdev('lgFilter') }), {
      target: { value: 'NETWORK' },
    });
    expect(options()).toHaveLength(1);
    fireEvent.change(screen.getByRole('searchbox', { name: tdev('lgFilter') }), {
      target: { value: 'nothing like this' },
    });
    expect(screen.getByText(tdev('lgNoMatch'))).toBeTruthy();
  });

  it('"Pausar" holds new lines until "Reanudar"', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: tdev('lgPause') }));
    expect(said).toContain(tdev('lgPaused'));
    emit(line('info', '[x] held'));
    await new Promise((r) => setTimeout(r, 250));
    expect(options()).toHaveLength(3);
    expect(screen.getByText(tdev('lgPending1'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: tdev('lgResume') }));
    await waitFor(() => expect(options()).toHaveLength(4));
  });

  it('"Limpiar vista" empties the list without touching the file', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: tdev('lgClear') }));
    expect(options()).toHaveLength(0);
    expect(screen.getByText(tdev('lgEmpty'))).toBeTruthy();
    expect(said).toContain(tdev('lgCleared'));
    expect(calls).toEqual(['logFollow:true', 'logTail:1000']);
  });

  it('is a multi-select listbox: arrows, Shift to extend, Ctrl+C copies the selection', async () => {
    await shown();
    const box = list();
    expect(box.getAttribute('aria-multiselectable')).toBe('true');
    box.focus();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const [first, second] = options();
    expect(first!.getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(first!.id);
    fireEvent.keyDown(box, { key: 'ArrowDown', shiftKey: true });
    expect(second!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(tdev('lgSelected', { n: 2 }))).toBeTruthy();
    // The details show the whole line of the keyboard's row.
    expect(screen.getByRole('region', { name: tdev('lgDetail') }).textContent).toContain(
      'no network',
    );
    fireEvent.keyDown(box, { key: 'c', ctrlKey: true });
    await waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]!.split('\n')).toHaveLength(2);
    expect(copied[0]).toMatch(/INFO \[main\] app started\n.*WARN \[updates\] no network$/);
    expect(said).toContain(tdev('lgCopied', { n: 2 }));
    fireEvent.keyDown(box, { key: 'End' });
    expect(options()[2]!.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(options().every((o) => o.getAttribute('aria-selected') === 'false')).toBe(true);
  });

  it('a click picks one line, Ctrl+click adds and "Copiar selección" copies them', async () => {
    await shown();
    fireEvent.click(options()[0]!);
    fireEvent.click(options()[2]!, { ctrlKey: true });
    fireEvent.click(screen.getByRole('button', { name: tdev('lgCopy') }));
    await waitFor(() => expect(copied).toHaveLength(1));
    // A copied stack keeps its lines.
    expect(copied[0]).toContain('app started');
    expect(copied[0]).toContain('at f (app.js:1:2)');
    expect(copied[0]).not.toContain('no network');
  });

  it('"Abrir carpeta de registros" asks the main process', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: tdev('lgFolder') }));
    await waitFor(() => expect(calls).toContain('openLogFolder'));
  });

  it('a failure to read is an error with "Reintentar", and stops following when it goes', async () => {
    tail = async () => {
      throw new Error('dev mode is off');
    };
    const { unmount } = render(<LogViewer />);
    await waitFor(() => expect(screen.getByText(tdev('lgLoadFailed'))).toBeTruthy());
    tail = async () => TAIL;
    fireEvent.click(screen.getByRole('button', { name: /Reintentar|Retry/ }));
    await waitFor(() => expect(options()).toHaveLength(3));
    unmount();
    await waitFor(() => expect(calls.at(-1)).toBe('logFollow:false'));
    expect(listeners.size).toBe(0);
  });
});
