import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DevMetricsView } from '../../../shared/api';
import { announce } from '../../announce';
import { api } from '../../store';
import { Button, PanelState } from '../../ui';
import { Icon } from '../Icon';
import { tdev, type KeyDev } from './devStrings';
import {
  FrameWindow,
  LONG_TASKS,
  mb,
  pushLongTasks,
  pushPoint,
  rememberPerf,
  resetZoneCounts,
  seriesRange,
  zoneCounts,
  type FpsStats,
  type LongTask,
  type PerfZone,
} from './perf';

/** `dev:metrics` is asked this often while the view is on screen. */
const METRICS_MS = 2000;
/** The figures on screen (FPS, renders, long tasks) are redrawn this often, not every frame. */
const TICK_MS = 1000;

const ZONE_LABEL: Record<PerfZone, KeyDev> = {
  sidebar: 'pfZoneSidebar',
  editor: 'pfZoneEditor',
  panel: 'pfZonePanel',
  chat: 'pfZoneChat',
  dev: 'pfZoneDev',
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const fmt = (n: number, digits = 1) =>
  n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: digits });

/** Whether the browser reports `longtask` entries (Chromium does). */
function longTasksSupported(): boolean {
  try {
    return (
      typeof PerformanceObserver !== 'undefined' &&
      (PerformanceObserver.supportedEntryTypes ?? []).includes('longtask')
    );
  } catch {
    return false;
  }
}

/** The FPS line chart: one point per second for the last minute, colours from the theme. */
function FpsChart({ points }: { points: readonly number[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const range = seriesRange(points);
  useLayoutEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cs = getComputedStyle(el);
    const line = cs.getPropertyValue('--accent').trim() || 'CanvasText';
    const grid = cs.getPropertyValue('--border').trim() || 'GrayText';
    // 0–60 fps, more when the screen runs faster.
    const top = Math.max(60, range?.max ?? 0);
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    for (const v of [0, 30, 60]) {
      const y = Math.round(h - 2 - (v / top) * (h - 4)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    if (points.length < 2) return;
    const step = w / (60 - 1);
    const x0 = w - (points.length - 1) * step;
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = x0 + i * step;
      const y = h - 2 - (p / top) * (h - 4);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }, [points, range?.max]);
  const summary = range
    ? tdev('pfFpsChart', {
        min: fmt(range.min, 0),
        max: fmt(range.max, 0),
        last: fmt(range.last, 0),
      })
    : tdev('pfFpsChartEmpty');
  return <canvas ref={canvas} className="dev-perf-chart" role="img" aria-label={summary} />;
}

/**
 * "Rendimiento" of the developer panel (Rediseño F7.4.4). Everything here runs only while this
 * view is mounted (the tab on screen): the requestAnimationFrame loop, the 2 s `dev:metrics`
 * poll and the long-task observer stop when it goes. The zones' render counters run while the
 * whole panel is open (DevPanel turns them on); this view reads them once a second.
 */
export function PerfMonitor() {
  const [fps, setFps] = useState<FpsStats>({ current: 0, mean: 0, longestMs: 0 });
  const [points, setPoints] = useState<number[]>([]);
  const [renders, setRenders] = useState(zoneCounts);
  const [longTasks, setLongTasks] = useState<LongTask[]>([]);
  const [now, setNow] = useState(() => performance.now());
  const [metrics, setMetrics] = useState<'loading' | DevMetricsView | { error: string }>('loading');
  const [attempt, setAttempt] = useState(0);
  const longSupported = useRef(longTasksSupported()).current;

  // Frames per second: one requestAnimationFrame loop, figures redrawn once a second.
  useEffect(() => {
    const frames = new FrameWindow();
    let raf = 0;
    let lastTick = performance.now();
    const frame = (t: number) => {
      frames.push(t);
      if (t - lastTick >= TICK_MS) {
        lastTick = t;
        const s = frames.stats(t);
        setFps(s);
        setPoints((p) => pushPoint(p, s.current));
        setRenders(zoneCounts());
        setNow(performance.now());
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Memory and CPU of the processes, every 2 s.
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const ask = async () => {
      try {
        const m = await api().dev.metrics();
        if (alive) setMetrics(m);
      } catch (err) {
        if (alive) setMetrics({ error: errorText(err) });
        return; // "Reintentar" starts again
      }
      if (alive) timer = window.setTimeout(() => void ask(), METRICS_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  // Long tasks (over 50 ms on the main thread of this window).
  useEffect(() => {
    if (!longSupported) return;
    const obs = new PerformanceObserver((list) => {
      const more = list.getEntries().map((e) => ({ at: e.startTime, durationMs: e.duration }));
      if (more.length) setLongTasks((l) => pushLongTasks(l, more));
    });
    try {
      obs.observe({ type: 'longtask', buffered: false });
    } catch {
      return;
    }
    return () => obs.disconnect();
  }, [longSupported]);

  const reset = () => {
    resetZoneCounts();
    setRenders(zoneCounts());
    announce(tdev('pfResetDone'));
  };

  const snapshot = useCallback(
    () => ({
      at: new Date().toISOString(),
      fps: { ...fps, lastMinute: points },
      memory: typeof metrics === 'object' && 'processes' in metrics ? metrics : null,
      renders: Object.fromEntries(
        zoneCounts().map(({ zone, count }) => [
          zone,
          {
            renders: count.renders,
            totalMs: Math.round(count.totalMs * 100) / 100,
            lastMs: Math.round(count.lastMs * 100) / 100,
          },
        ]),
      ),
      longTasks: longTasks.map((t) => ({
        agoMs: Math.round(now - t.at),
        durationMs: Math.round(t.durationMs),
      })),
    }),
    [fps, points, metrics, longTasks, now],
  );

  // F7.4.9: the diagnostic bundle carries the last snapshot of this view.
  useEffect(() => rememberPerf(snapshot()), [snapshot]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot(), null, 2));
      announce(tdev('pfCopied'));
    } catch {
      announce(tdev('pfCopyFailed'), { urgent: true });
    }
  };

  let memory;
  if (metrics === 'loading')
    memory = <PanelState kind="loading" rows={3} label={tdev('pfLoading')} />;
  else if ('error' in metrics)
    memory = (
      <PanelState
        kind="error"
        message={tdev('pfLoadFailed')}
        detail={metrics.error}
        onRetry={() => {
          setMetrics('loading');
          setAttempt((a) => a + 1);
        }}
      />
    );
  else
    memory = (
      <>
        <table className="dev-perf-table">
          <caption>{tdev('pfProcesses')}</caption>
          <thead>
            <tr>
              <th scope="col">{tdev('pfProcess')}</th>
              <th scope="col">{tdev('pfPid')}</th>
              <th scope="col" className="is-num">
                {tdev('pfMem')}
              </th>
              <th scope="col" className="is-num">
                {tdev('pfCpu')}
              </th>
            </tr>
          </thead>
          <tbody>
            {metrics.processes.map((p) => (
              <tr key={p.pid}>
                <th scope="row">{p.name ? `${p.type} · ${p.name}` : p.type}</th>
                <td>{p.pid}</td>
                <td className="is-num">{fmt(p.memoryKb / 1024)}</td>
                <td className="is-num">{fmt(p.cpuPercent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="dev-perf-stats" aria-label={tdev('pfMain')}>
          <div>
            <dt>{tdev('pfRss')}</dt>
            <dd>{tdev('pfMbValue', { n: fmt(mb(metrics.main.rss)) })}</dd>
          </div>
          <div>
            <dt>{tdev('pfHeap')}</dt>
            <dd>
              {tdev('pfMbOf', {
                used: fmt(mb(metrics.main.heapUsed)),
                total: fmt(mb(metrics.main.heapTotal)),
              })}
            </dd>
          </div>
          <div>
            <dt>{tdev('pfExternal')}</dt>
            <dd>{tdev('pfMbValue', { n: fmt(mb(metrics.main.external)) })}</dd>
          </div>
          <div>
            <dt>{tdev('pfBuffers')}</dt>
            <dd>{tdev('pfMbValue', { n: fmt(mb(metrics.main.arrayBuffers)) })}</dd>
          </div>
        </dl>
      </>
    );

  const newestFirst = [...longTasks].reverse();

  return (
    <div className="dev-perf">
      <div className="dev-perf-bar" role="group" aria-label={tdev('pfToolbar')}>
        <Button size="sm" start={<Icon name="refresh" size={14} />} onClick={reset}>
          {tdev('pfReset')}
        </Button>
        <Button size="sm" start={<Icon name="copy" size={14} />} onClick={() => void copy()}>
          {tdev('pfCopy')}
        </Button>
      </div>

      <section className="dev-perf-section" aria-labelledby="dev-perf-fps">
        <h3 id="dev-perf-fps" className="dev-perf-title">
          {tdev('pfFps')}
        </h3>
        <dl className="dev-perf-stats">
          <div>
            <dt>{tdev('pfFpsNow')}</dt>
            <dd data-perf="fps-now">{fmt(fps.current, 0)}</dd>
          </div>
          <div>
            <dt>{tdev('pfFpsMean')}</dt>
            <dd data-perf="fps-mean">{fmt(fps.mean)}</dd>
          </div>
          <div>
            <dt>{tdev('pfFpsLongest')}</dt>
            <dd data-perf="fps-longest">{`${fmt(fps.longestMs)} ms`}</dd>
          </div>
        </dl>
        <FpsChart points={points} />
      </section>

      <section className="dev-perf-section" aria-labelledby="dev-perf-renders">
        <h3 id="dev-perf-renders" className="dev-perf-title">
          {tdev('pfRenders')}
        </h3>
        <p className="dev-perf-hint">{tdev('pfRendersHint')}</p>
        <table className="dev-perf-table">
          <caption>{tdev('pfRendersTable')}</caption>
          <thead>
            <tr>
              <th scope="col">{tdev('pfZone')}</th>
              <th scope="col" className="is-num">
                {tdev('pfCount')}
              </th>
              <th scope="col" className="is-num">
                {tdev('pfTotalMs')}
              </th>
              <th scope="col" className="is-num">
                {tdev('pfLastMs')}
              </th>
            </tr>
          </thead>
          <tbody>
            {renders.map(({ zone, count }) => (
              <tr key={zone} data-zone={zone}>
                <th scope="row">{tdev(ZONE_LABEL[zone])}</th>
                <td className="is-num" data-perf="renders">
                  {count.renders}
                </td>
                <td className="is-num">{fmt(count.totalMs)}</td>
                <td className="is-num">{fmt(count.lastMs, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="dev-perf-section" aria-labelledby="dev-perf-memory">
        <h3 id="dev-perf-memory" className="dev-perf-title">
          {tdev('pfMemory')}
        </h3>
        {memory}
      </section>

      <section className="dev-perf-section" aria-labelledby="dev-perf-long">
        <h3 id="dev-perf-long" className="dev-perf-title">
          {tdev('pfLong')}
        </h3>
        {!longSupported ? (
          <p className="dev-perf-hint">{tdev('pfLongUnsupported')}</p>
        ) : !newestFirst.length ? (
          <p className="dev-perf-hint">{tdev('pfLongEmpty')}</p>
        ) : (
          <table className="dev-perf-table">
            <caption>{tdev('pfLongTable')}</caption>
            <thead>
              <tr>
                <th scope="col">{tdev('pfLongAt')}</th>
                <th scope="col" className="is-num">
                  {tdev('pfLongDuration')}
                </th>
              </tr>
            </thead>
            <tbody>
              {newestFirst.slice(0, LONG_TASKS).map((t, i) => (
                <tr key={`${t.at}-${i}`}>
                  <th scope="row">{tdev('pfAgoS', { n: fmt(Math.max(0, now - t.at) / 1000) })}</th>
                  <td className="is-num">{fmt(t.durationMs, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
