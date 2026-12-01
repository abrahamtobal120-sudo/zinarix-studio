/**
 * Fase 4 (mejora): level meters of the mixer (L / R per track and the master). One animation
 * loop writes straight into the bars (no React render per frame); the levels come from the
 * waveform peaks at the playhead (shared/videoMeter.ts), with peak hold and a slow fall.
 */
import { useEffect } from 'react';
import {
  METER_FLOOR_DB,
  METER_TOP_DB,
  meterFall,
  meterFrac,
  mixLevels,
  toDb,
} from '../../../shared/videoMeter';
import { getV, subscribeV } from './videoStore';

type Bar = {
  l: HTMLDivElement | null;
  r: HTMLDivElement | null;
  db: HTMLElement | null;
  meter?: HTMLElement | null;
};
const bars = new Map<string, Bar>();
/** Shown level per bar side (falls slowly), and the loudest peak of the last 1.5 s. */
const shown = new Map<string, { l: number; r: number; hold: number; holdAt: number }>();
export const MASTER = '__master__';

/** Where 0 dB sits on the bar (the marks and the colour change). */
const ZERO = (0 - METER_FLOOR_DB) / (METER_TOP_DB - METER_FLOOR_DB);

export function MeterBar({ id, label }: { id: string; label: string }) {
  const set = (k: keyof Bar) => (el: HTMLElement | null) => {
    const b: Bar = bars.get(id) ?? { l: null, r: null, db: null };
    (b[k] as HTMLElement | null) = el;
    bars.set(id, b);
  };
  useEffect(() => () => void bars.delete(id), [id]);
  return (
    <div
      className="vs-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={METER_FLOOR_DB}
      aria-valuemax={METER_TOP_DB}
      // The loop writes the held peak here as it changes (whole dB, so not every frame).
      aria-valuenow={METER_FLOOR_DB}
      aria-valuetext="−∞ dB"
      ref={set('meter')}
    >
      <div className="vs-meter-chs" style={{ ['--meter-0db' as string]: `${ZERO * 100}%` }}>
        <div className="vs-meter-ch">
          <div className="vs-meter-fill" ref={set('l')} />
        </div>
        <div className="vs-meter-ch">
          <div className="vs-meter-fill" ref={set('r')} />
        </div>
      </div>
      <code className="vs-meter-db" ref={set('db')}>
        −∞
      </code>
    </div>
  );
}

/** Runs while the mixer is open, and only while something moves: playing, a bar still
 * falling or a peak still held. Paused and settled, the loop stops; any change of the
 * video store (seek, play, edit) wakes it up again. Each bar is written only when it changes. */
export function useMeterLoop(): void {
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const written = new Map<HTMLElement, string>();
    const write = (el: HTMLElement, v: string, prop: 'transform' | 'text') => {
      if (written.get(el) === v) return;
      written.set(el, v);
      if (prop === 'text') el.textContent = v;
      else el.style.transform = v;
    };
    const tick = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(0.25, (now - last) / 1000) : 0;
      last = now;
      const s = getV();
      const lv = mixLevels(s.project, s.waves, s.playhead);
      const all: [string, { l: number; r: number }][] = [
        ...Object.entries(lv.tracks),
        [MASTER, lv.master],
      ];
      let moving = s.playing;
      for (const [id, v] of all) {
        const b = bars.get(id);
        if (!b) continue;
        const prev = shown.get(id) ?? { l: 0, r: 0, hold: 0, holdAt: 0 };
        const l = meterFall(prev.l, v.l, dt);
        const r = meterFall(prev.r, v.r, dt);
        const peak = Math.max(v.l, v.r);
        const hold = peak >= prev.hold || now - prev.holdAt > 1500 ? peak : prev.hold;
        const holdAt = hold === peak ? now : prev.holdAt;
        shown.set(id, { l, r, hold, holdAt });
        if (l > v.l || r > v.r || hold > peak) moving = true;
        for (const [el, x] of [
          [b.l, l],
          [b.r, r],
        ] as const) {
          if (!el) continue;
          // The bar is a cover over the coloured scale: it shrinks as the level rises.
          write(el, `scaleX(${(1 - meterFrac(x)).toFixed(4)})`, 'transform');
          el.parentElement?.classList.toggle('vs-meter-over', x > 1);
        }
        if (b.db) {
          const db = toDb(hold);
          write(
            b.db,
            Number.isFinite(db) && db > METER_FLOOR_DB ? `${db.toFixed(1)} dB` : '−∞',
            'text',
          );
          b.db.classList.toggle('vs-meter-over', hold > 1);
        }
        if (b.meter) {
          const db = toDb(hold);
          const now = Number.isFinite(db) && db > METER_FLOOR_DB ? Math.round(db) : METER_FLOOR_DB;
          if (b.meter.getAttribute('aria-valuenow') !== String(now)) {
            b.meter.setAttribute('aria-valuenow', String(now));
            b.meter.setAttribute('aria-valuetext', now > METER_FLOOR_DB ? `${now} dB` : '−∞ dB');
          }
        }
      }
      if (moving) raf = requestAnimationFrame(tick);
      else last = 0;
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    wake();
    const off = subscribeV(wake);
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, []);
}
