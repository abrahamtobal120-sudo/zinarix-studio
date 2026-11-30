import { useEffect, useState } from 'react';
import { useFlag } from '../../flags';
import { tdev } from './devStrings';
import { FrameWindow, type FpsStats } from './perf';
import './perfOverlay.css';

/** How often the numbers are redrawn (the frames are counted every frame). */
const REDRAW_MS = 500;

/** The counter itself: only mounted while the flag is on, so nothing runs otherwise. */
function Counter() {
  const [stats, setStats] = useState<FpsStats | null>(null);
  useEffect(() => {
    const frames = new FrameWindow();
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      frames.push(now);
      if (now - last >= REDRAW_MS) {
        last = now;
        setStats(frames.stats(now));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    // A visual aid only: it changes twice a second, so readers would hear it all the time. The
    // same numbers are in the "Rendimiento" tab of the developer panel, which is readable.
    <div className="dev-perf-overlay" aria-hidden="true" data-perf-overlay="">
      <span className="dev-perf-overlay-fps">{stats ? stats.current : '…'}</span>
      <span>{tdev('ovFps')}</span>
      {stats && (
        <span className="dev-perf-overlay-long">
          {tdev('ovLongest', { ms: Math.round(stats.longestMs) })}
        </span>
      )}
    </div>
  );
}

/**
 * The floating fps counter of the flag perfOverlay (Rediseño F7.4.6). Mounted once in App.tsx;
 * draws nothing, and runs no loop, unless the flag is on (and so developer mode).
 */
export function PerfOverlay() {
  return useFlag('perfOverlay') ? <Counter /> : null;
}
