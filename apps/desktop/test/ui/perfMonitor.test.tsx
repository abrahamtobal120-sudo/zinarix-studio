// @vitest-environment jsdom
// Rediseño F7.4.4: "Rendimiento" of the developer panel, with React's real <Profiler> in the
// zones' error boundaries. Typing in the chat moves the "chat" counter and not the editor's
// (the panel lives in the editor, its own redraws count as "dev"); with the panel closed no
// counter moves and no frame loop runs; memory comes from dev:metrics every 2 s, with an error
// and "Reintentar"; "Copiar instantánea" copies the JSON of everything.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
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

import { ErrorBoundary } from '../../src/renderer/components/ErrorBoundary';
import { DevPanel } from '../../src/renderer/components/dev/DevPanel';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import { profiling, resetZoneCounts, zoneCounts } from '../../src/renderer/components/dev/perf';
import type { DevMetricsView } from '../../src/shared/api';

const METRICS: DevMetricsView = {
  processes: [
    { pid: 1, type: 'Browser', memoryKb: 81_920, cpuPercent: 2.5 },
    { pid: 7, type: 'Tab', memoryKb: 153_600, cpuPercent: 10 },
    { pid: 9, type: 'Utility', name: 'Audio Service', memoryKb: 4096, cpuPercent: 0 },
  ],
  main: {
    rss: 120 * 1024 * 1024,
    heapTotal: 40 * 1024 * 1024,
    heapUsed: 30 * 1024 * 1024,
    external: 1024 * 1024,
    arrayBuffers: 0,
  },
};

let metricsCalls: number;
let metrics: () => Promise<DevMetricsView>;
let copied: string[];
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;

/** Runs the pending animation frames at `t` ms (performance.now() clock). */
const runFrames = (t: number) =>
  act(() => {
    const due = [...frames.values()];
    frames.clear();
    for (const cb of due) cb(t);
  });

/** Frame callbacks of the monitor's loop (Radix and others ask for frames too). */
const loops = () => [...frames.values()].filter((cb) => cb.name === 'frame').length;

const count = (zone: string) => zoneCounts().find((z) => z.zone === zone)!.count.renders;

/** A text box in the chat zone, like the composer. */
function ChatBox() {
  const [text, setText] = useState('');
  return <textarea aria-label="Mensaje" value={text} onChange={(e) => setText(e.target.value)} />;
}

/** The editor with the developer panel open (or another tab), next to the chat. */
function Shell({ dev }: { dev: boolean }) {
  return (
    <>
      <ErrorBoundary scope="editor">{dev ? <DevPanel /> : <p>hola.txt</p>}</ErrorBoundary>
      <ErrorBoundary scope="chat">
        <ChatBox />
      </ErrorBoundary>
    </>
  );
}

const type = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Mensaje' }), { target: { value: text } });

async function openPerf() {
  fireEvent.mouseDown(screen.getByRole('tab', { name: tdev('tabPerf') }), { button: 0 });
  await screen.findByRole('heading', { name: tdev('pfFps') });
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  resetZoneCounts();
  said.length = 0;
  copied = [];
  metricsCalls = 0;
  metrics = async () => METRICS;
  frames = new Map();
  nextFrame = 1;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    const id = nextFrame++;
    frames.set(id, cb);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void frames.delete(id));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t: string) => void copied.push(t) },
  });
  (window as unknown as { omni: unknown }).omni = {
    dev: {
      metrics: () => {
        metricsCalls++;
        return metrics();
      },
    },
    on: () => () => undefined,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Rendimiento (F7.4.4)', () => {
  it('typing in the chat moves the "chat" counter and not the editor one', async () => {
    render(<Shell dev />);
    await openPerf();
    expect(profiling()).toBe(true);
    // The view settles (metrics arrive, the monitor redraws): those renders are the panel's.
    await screen.findByRole('table', { name: tdev('pfProcesses') });
    const editor0 = count('editor');
    const chat0 = count('chat');
    type('h');
    type('ho');
    type('hol');
    expect(count('chat')).toBe(chat0 + 3);
    expect(count('editor')).toBe(editor0);
    // The monitor redrawing its numbers counts as the developer panel, not as the editor.
    const dev0 = count('dev');
    runFrames(performance.now() + 1500);
    expect(count('dev')).toBeGreaterThan(dev0);
    expect(count('editor')).toBe(editor0);
    // The table shows it.
    const table = screen.getByRole('table', { name: tdev('pfRendersTable') });
    const chatRow = within(table).getByRole('row', { name: new RegExp(`^${tdev('pfZoneChat')} `) });
    expect(within(chatRow).getAllByRole('cell')[0]!.textContent).toBe(String(chat0 + 3));
  });

  it('with the panel closed no counter moves and no frame loop runs', async () => {
    const view = render(<Shell dev />);
    await openPerf();
    expect(loops()).toBe(1);
    view.rerender(<Shell dev={false} />);
    expect(profiling()).toBe(false);
    expect(loops()).toBe(0);
    const chat0 = count('chat');
    const editor0 = count('editor');
    type('sin panel');
    type('sin panel, otra vez');
    expect(count('chat')).toBe(chat0);
    expect(count('editor')).toBe(editor0);
  });

  it('only the Rendimiento view runs the frame loop and asks for metrics', async () => {
    render(<Shell dev />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: tdev('tabState') }), { button: 0 });
    await waitFor(() => expect(screen.queryByRole('heading', { name: tdev('pfFps') })).toBeNull());
    expect(loops()).toBe(0);
    const before = metricsCalls;
    await openPerf();
    expect(loops()).toBe(1);
    await waitFor(() => expect(metricsCalls).toBe(before + 1));
    fireEvent.mouseDown(screen.getByRole('tab', { name: tdev('tabState') }), { button: 0 });
    await waitFor(() => expect(loops()).toBe(0));
  });

  it('shows FPS with a chart that has a text summary', async () => {
    render(<Shell dev />);
    await openPerf();
    const t0 = performance.now();
    // 30 frames in a second (and a bit more, so the once-a-second tick runs).
    for (let i = 1; i <= 31; i++) runFrames(t0 + i * 33.3);
    const now = Number(document.querySelector('[data-perf="fps-now"]')?.textContent);
    expect(now).toBeGreaterThanOrEqual(29);
    expect(now).toBeLessThanOrEqual(32);
    const chart = screen.getByRole('img');
    expect(chart.getAttribute('aria-label')).toBe(
      tdev('pfFpsChart', { min: String(now), max: String(now), last: String(now) }),
    );
  });

  it('memory every 2 s; an error shows "Reintentar"', async () => {
    metrics = async () => {
      throw new Error('dev mode is off');
    };
    render(<Shell dev />);
    await openPerf();
    expect(await screen.findByText(tdev('pfLoadFailed'))).toBeTruthy();
    expect(screen.getByText('dev mode is off')).toBeTruthy();
    metrics = async () => METRICS;
    fireEvent.click(screen.getByRole('button', { name: /Reintentar|Retry/ }));
    const table = await screen.findByRole('table', { name: tdev('pfProcesses') });
    expect(within(table).getByRole('rowheader', { name: 'Utility · Audio Service' })).toBeTruthy();
    expect(within(table).getByText('150')).toBeTruthy(); // 153 600 KB
    const calls = metricsCalls;
    await waitFor(() => expect(metricsCalls).toBe(calls + 1), { timeout: 3000 });
  });

  it('"Reiniciar contadores" and "Copiar instantánea"', async () => {
    render(<Shell dev />);
    await openPerf();
    await screen.findByRole('table', { name: tdev('pfProcesses') });
    type('x');
    expect(count('chat')).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: tdev('pfReset') }));
    expect(count('chat')).toBe(0);
    expect(said).toContain(tdev('pfResetDone'));
    type('xy');
    fireEvent.click(screen.getByRole('button', { name: tdev('pfCopy') }));
    await waitFor(() => expect(copied).toHaveLength(1));
    const snap = JSON.parse(copied[0]!);
    expect(Object.keys(snap).sort()).toEqual(['at', 'fps', 'longTasks', 'memory', 'renders']);
    expect(snap.memory.processes).toHaveLength(3);
    expect(Object.keys(snap.renders)).toEqual(['sidebar', 'editor', 'panel', 'chat', 'dev']);
    expect(said).toContain(tdev('pfCopied'));
  });
});
