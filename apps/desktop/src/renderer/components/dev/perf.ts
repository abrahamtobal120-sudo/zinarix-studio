/**
 * Numbers of the "Rendimiento" view of the developer panel (Rediseño F7.4.4), without React:
 * render counters of the app's zones, the frames-per-second window and the long tasks.
 *
 * Render counters: ErrorBoundary wraps each zone (side bar, editor, bottom panel, chat) in a
 * React `<Profiler>` whose `onRender` is `onZoneRender`. That callback does nothing at all until
 * the developer panel is open (`startProfiling`, called by DevPanel while it is mounted), so with
 * the panel closed no counter moves. The developer panel is a zone of its own ("dev"): it lives
 * inside the editor, and the renders that only the panel made (the monitor redrawing its
 * numbers) are not counted for the editor.
 *
 * The app's bundle uses React's profiling build (main.tsx), the only one that calls `onRender`
 * outside development.
 */

export const PERF_ZONES = ['sidebar', 'editor', 'panel', 'chat', 'dev'] as const;
export type PerfZone = (typeof PERF_ZONES)[number];

/** Zone measured by the error boundary of `scope` (App.tsx), or null when it is not one. */
export function zoneOf(scope: string): PerfZone | null {
  if (scope === 'editor' || scope === 'panel' || scope === 'chat') return scope;
  if (scope.startsWith('sidebar:')) return 'sidebar';
  return null;
}

export interface ZoneCount {
  renders: number;
  /** Milliseconds of render summed up (React's actualDuration). */
  totalMs: number;
  /** Milliseconds of the last render. */
  lastMs: number;
}

const empty = (): ZoneCount => ({ renders: 0, totalMs: 0, lastMs: 0 });
const counts = new Map<PerfZone, ZoneCount>(PERF_ZONES.map((z) => [z, empty()]));

/** Open developer panels (one per window, but counted so a remount never leaves it on). */
let watchers = 0;

/** The renders of the developer panel in the commit being reported, so the editor skips them. */
let devCommit = Number.NaN;
let devMs = 0;

/**
 * Below this, an editor render in the same commit as one of the panel's is only the panel's
 * (the editor's actualDuration includes its descendants, the panel among them).
 */
const SAME_MS = 0.05;

/** Turns the counters on while the developer panel is open; returns the function that stops. */
export function startProfiling(): () => void {
  watchers += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    watchers = Math.max(0, watchers - 1);
  };
}

export function profiling(): boolean {
  return watchers > 0;
}

/**
 * `onRender` of the zones' `<Profiler>` (React calls it after each commit in which the zone
 * rendered; nested profilers first, so "dev" comes before "editor").
 */
export function onZoneRender(
  id: string,
  _phase: string,
  actualDuration: number,
  _baseDuration?: number,
  _startTime?: number,
  commitTime?: number,
): void {
  if (watchers === 0) return;
  const zone = counts.get(id as PerfZone);
  if (!zone) return;
  let ms = Math.max(0, actualDuration);
  if (id === 'dev') {
    devCommit = commitTime ?? Number.NaN;
    devMs = ms;
  } else if (id === 'editor' && commitTime !== undefined && commitTime === devCommit) {
    ms -= devMs;
    if (ms < SAME_MS) return;
  }
  zone.renders += 1;
  zone.totalMs += ms;
  zone.lastMs = ms;
}

/** A copy of the counters, in PERF_ZONES order. */
export function zoneCounts(): { zone: PerfZone; count: ZoneCount }[] {
  return PERF_ZONES.map((zone) => ({ zone, count: { ...(counts.get(zone) ?? empty()) } }));
}

/** "Reiniciar contadores". */
export function resetZoneCounts(): void {
  for (const z of PERF_ZONES) counts.set(z, empty());
  devCommit = Number.NaN;
  devMs = 0;
}

// ---------------------------------------------------------------- last snapshot (F7.4.9)

let lastSnapshot: unknown = null;

/** "Rendimiento" keeps here what "Copiar instantánea" would copy, each time it changes. */
export function rememberPerf(snapshot: unknown): void {
  lastSnapshot = snapshot;
}

/**
 * The `perf` section of the diagnostic bundle: the last snapshot of "Rendimiento", or, when
 * the view was not opened since the app started, the render counters alone.
 */
export function lastPerf(): unknown {
  if (lastSnapshot) return lastSnapshot;
  return {
    at: new Date().toISOString(),
    renders: Object.fromEntries(zoneCounts().map(({ zone, count }) => [zone, count])),
    note: 'Rendimiento was not opened: only the render counters',
  };
}

// ---------------------------------------------------------------- frames per second

/** The FPS figures are over the last 10 s of frames. */
export const FPS_WINDOW_MS = 10_000;
/** The chart keeps one point per second for the last minute. */
export const FPS_POINTS = 60;

export interface FpsStats {
  /** Frames in the last second. */
  current: number;
  /** Mean over the window (frames ÷ seconds covered). */
  mean: number;
  /** Longest frame of the window, in ms. */
  longestMs: number;
}

/** Frame times (performance.now()) of the last FPS_WINDOW_MS, oldest first. */
export class FrameWindow {
  private times: number[] = [];

  push(t: number): void {
    this.times.push(t);
    const from = t - FPS_WINDOW_MS;
    let cut = 0;
    while (cut < this.times.length && (this.times[cut] ?? 0) < from) cut++;
    if (cut) this.times.splice(0, cut);
  }

  clear(): void {
    this.times = [];
  }

  stats(now: number): FpsStats {
    const t = this.times;
    let current = 0;
    for (let i = t.length - 1; i >= 0 && (t[i] ?? 0) > now - 1000; i--) current++;
    let longestMs = 0;
    for (let i = 1; i < t.length; i++)
      longestMs = Math.max(longestMs, (t[i] ?? 0) - (t[i - 1] ?? 0));
    const first = t[0];
    const span = first === undefined ? 0 : now - first;
    // Under a second of frames is not a mean yet: show the frames of that second.
    const mean = span >= 1000 ? ((t.length - 1) * 1000) / span : current;
    return {
      current,
      mean: Math.round(mean * 10) / 10,
      longestMs: Math.round(longestMs * 10) / 10,
    };
  }
}

/** Appends one point and keeps the last FPS_POINTS. */
export function pushPoint(points: readonly number[], value: number): number[] {
  const next = [...points, value];
  return next.length > FPS_POINTS ? next.slice(next.length - FPS_POINTS) : next;
}

/** Lowest, highest and last value of a series (what the chart's text says), or null when empty. */
export function seriesRange(
  points: readonly number[],
): { min: number; max: number; last: number } | null {
  if (!points.length) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p);
    max = Math.max(max, p);
  }
  return { min, max, last: points[points.length - 1] ?? 0 };
}

// ---------------------------------------------------------------- long tasks

export interface LongTask {
  /** performance.now() when it started. */
  at: number;
  durationMs: number;
}

/** The list keeps the last 20 long tasks. */
export const LONG_TASKS = 20;

export function pushLongTasks(list: readonly LongTask[], more: readonly LongTask[]): LongTask[] {
  const next = [...list, ...more];
  return next.length > LONG_TASKS ? next.slice(next.length - LONG_TASKS) : next;
}

/** Bytes as "12,3 MB" style text (one decimal, MB). */
export function mb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}
