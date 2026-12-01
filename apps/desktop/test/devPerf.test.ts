// Rediseño F7.4.4: the numbers of "Rendimiento". Main side: dev:metrics sums up
// app.getAppMetrics() and process.memoryUsage(), only with developer mode on. Renderer side
// (perf.ts, no React): the zones' render counters move only while the panel is open, the
// panel's own renders do not count for the editor, and the FPS / long-task windows.
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type Prefs } from '../src/shared/api.js';
import {
  DEV_MODE_OFF,
  DevTools,
  summarizeMetrics,
  type AppProcessMetric,
} from '../src/main/devTools.js';
import {
  FrameWindow,
  LONG_TASKS,
  onZoneRender,
  profiling,
  pushLongTasks,
  pushPoint,
  resetZoneCounts,
  seriesRange,
  startProfiling,
  zoneCounts,
  zoneOf,
} from '../src/renderer/components/dev/perf.js';

const proc = (
  pid: number,
  type: string,
  kb: number,
  cpu: number,
  extra = {},
): AppProcessMetric => ({
  pid,
  type,
  cpu: { percentCPUUsage: cpu },
  memory: { workingSetSize: kb },
  ...extra,
});

function tools(on = { value: true }) {
  return new DevTools<object>({
    devMode: () => on.value,
    prefs: (): Prefs => ({ ...DEFAULT_PREFS, devMode: on.value }),
    about: () => {
      throw new Error('not needed');
    },
    send: () => undefined,
    appMetrics: () => [
      proc(30, 'Utility', 2048, 0.04, { serviceName: 'network.mojom.NetworkService' }),
      proc(20, 'GPU', 90_000, 3.26),
      proc(12, 'Tab', 150_000, 12.5),
      proc(11, 'Tab', 120_000, 1),
      proc(1, 'Browser', 80_000, 2.33),
    ],
    memoryUsage: () => ({
      rss: 100,
      heapTotal: 50,
      heapUsed: 40,
      external: 5,
      arrayBuffers: 2,
    }),
  });
}

const count = (zone: string) => zoneCounts().find((z) => z.zone === zone)!.count;

afterEach(() => resetZoneCounts());

describe('dev:metrics (F7.4.4)', () => {
  it('sums up every process, main first, then renderers, GPU and helpers', async () => {
    const m = await tools().metrics({});
    expect(m.processes.map((p) => `${p.type}:${p.pid}`)).toEqual([
      'Browser:1',
      'Tab:11',
      'Tab:12',
      'GPU:20',
      'Utility:30',
    ]);
    expect(m.processes[0]).toEqual({ pid: 1, type: 'Browser', memoryKb: 80_000, cpuPercent: 2.3 });
    expect(m.processes[4]).toMatchObject({ name: 'network.mojom.NetworkService', cpuPercent: 0 });
    expect(m.main).toEqual({ rss: 100, heapTotal: 50, heapUsed: 40, external: 5, arrayBuffers: 2 });
  });

  it('throws with developer mode off', async () => {
    await expect(tools({ value: false }).metrics({})).rejects.toThrow(DEV_MODE_OFF);
  });

  it('without app metrics (no Electron) it still gives main memory', async () => {
    const dev = new DevTools<object>({
      devMode: () => true,
      prefs: () => ({ ...DEFAULT_PREFS, devMode: true }),
      about: () => {
        throw new Error('not needed');
      },
      send: () => undefined,
    });
    const m = await dev.metrics({});
    expect(m.processes).toEqual([]);
    expect(m.main.rss).toBeGreaterThan(0);
  });

  it('never passes on extra fields of a metric', () => {
    const [p] = summarizeMetrics([
      { ...proc(5, 'Tab', 10, 1), sandboxed: true, integrityLevel: 'low' } as AppProcessMetric,
    ]);
    expect(Object.keys(p!).sort()).toEqual(['cpuPercent', 'memoryKb', 'pid', 'type']);
  });
});

describe('zones and render counters (F7.4.4)', () => {
  it('maps the error boundaries of App.tsx to zones', () => {
    expect(zoneOf('editor')).toBe('editor');
    expect(zoneOf('panel')).toBe('panel');
    expect(zoneOf('chat')).toBe('chat');
    expect(zoneOf('sidebar:git')).toBe('sidebar');
    expect(zoneOf('editor:dev-perf')).toBeNull();
    expect(zoneOf('statusbar')).toBeNull();
    expect(zoneOf('modals')).toBeNull();
  });

  it('with the panel closed no counter moves', () => {
    expect(profiling()).toBe(false);
    onZoneRender('chat', 'update', 3, 0, 0, 100);
    onZoneRender('editor', 'update', 3, 0, 0, 100);
    expect(count('chat').renders).toBe(0);
    expect(count('editor').renders).toBe(0);
  });

  it('with the panel open they count renders and milliseconds, until it closes', () => {
    const stop = startProfiling();
    expect(profiling()).toBe(true);
    onZoneRender('chat', 'update', 2, 0, 0, 100);
    onZoneRender('chat', 'update', 1.5, 0, 0, 200);
    expect(count('chat')).toEqual({ renders: 2, totalMs: 3.5, lastMs: 1.5 });
    stop();
    stop(); // twice is once
    expect(profiling()).toBe(false);
    onZoneRender('chat', 'update', 9, 0, 0, 300);
    expect(count('chat').renders).toBe(2);
  });

  it("the panel's own renders are not counted for the editor", () => {
    const stop = startProfiling();
    // The monitor redraws: React reports "dev" and then "editor" with the same commit time.
    onZoneRender('dev', 'update', 0.8, 0, 0, 500);
    onZoneRender('editor', 'update', 0.8, 0, 0, 500);
    expect(count('dev').renders).toBe(1);
    expect(count('editor').renders).toBe(0);
    // A commit where the editor did more than the panel: only the editor's part counts.
    onZoneRender('dev', 'update', 0.5, 0, 0, 600);
    onZoneRender('editor', 'update', 2.5, 0, 0, 600);
    expect(count('editor')).toEqual({ renders: 1, totalMs: 2, lastMs: 2 });
    // An editor render on its own.
    onZoneRender('editor', 'update', 1, 0, 0, 700);
    expect(count('editor').renders).toBe(2);
    stop();
  });

  it('"Reiniciar contadores" sets every zone back to zero; unknown ids are ignored', () => {
    const stop = startProfiling();
    onZoneRender('panel', 'mount', 4, 0, 0, 1);
    onZoneRender('nope', 'mount', 4, 0, 0, 1);
    expect(count('panel').renders).toBe(1);
    resetZoneCounts();
    expect(zoneCounts().every((z) => z.count.renders === 0 && z.count.totalMs === 0)).toBe(true);
    stop();
  });
});

describe('frames per second and long tasks (F7.4.4)', () => {
  it('current, mean and longest frame over the last 10 s', () => {
    const f = new FrameWindow();
    // 60 fps for 12 s, with one frame of 100 ms at second 5 and one of 250 ms at second 1.
    let t = 0;
    for (let i = 0; t < 12_000; i++) {
      t += t > 1000 && t < 1017 ? 250 : t > 5000 && t < 5017 ? 100 : 1000 / 60;
      f.push(t);
    }
    const s = f.stats(t);
    expect(s.current).toBeGreaterThanOrEqual(59);
    expect(s.current).toBeLessThanOrEqual(61);
    // The 250 ms frame is older than 10 s: only the 100 ms one is in the window.
    expect(s.longestMs).toBe(100);
    expect(s.mean).toBeGreaterThan(50);
    expect(s.mean).toBeLessThan(60);
  });

  it('an empty window gives zeros', () => {
    expect(new FrameWindow().stats(1000)).toEqual({ current: 0, mean: 0, longestMs: 0 });
  });

  it('the chart keeps one minute of points; the text has lowest, highest and last', () => {
    let p: number[] = [];
    for (let i = 0; i < 75; i++) p = pushPoint(p, i);
    expect(p).toHaveLength(60);
    expect(seriesRange(p)).toEqual({ min: 15, max: 74, last: 74 });
    expect(seriesRange([])).toBeNull();
  });

  it('keeps the last 20 long tasks', () => {
    let l = pushLongTasks([], [{ at: 1, durationMs: 60 }]);
    l = pushLongTasks(
      l,
      Array.from({ length: 25 }, (_, i) => ({ at: i + 2, durationMs: 51 + i })),
    );
    expect(l).toHaveLength(LONG_TASKS);
    expect(l[l.length - 1]).toEqual({ at: 26, durationMs: 75 });
  });
});
