import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { animate, canAnimate, motionDistance, playFlip } from '../motion';
import type { Rects } from '../motion';

export type ToastKind = 'info' | 'ok' | 'error';

export type ToastItem = {
  id: number;
  text: string;
  kind: ToastKind;
  action?: { label: string; run: () => void };
  /** How long it stays, in ms; 0 = until closed. */
  duration: number;
};

/** At most this many on screen: a new one pushes the oldest out. */
export const MAX_TOASTS = 3;
/** How far a notice has to be swiped to the right to go away. */
const SWIPE_DISMISS = 64;

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();
/** Time left of each notice whose countdown is paused (pointer over it, or focus inside). */
const paused = new Map<number, number>();
const deadlines = new Map<number, number>();

function emit(next: ToastItem[]): void {
  items = next;
  for (const l of listeners) l();
}

function forget(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  paused.delete(id);
  deadlines.delete(id);
}

function schedule(id: number, ms: number): void {
  deadlines.set(id, Date.now() + ms);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
}

/** Removes one notice (its timer too). */
export function dismissToast(id: number): void {
  forget(id);
  if (items.some((t) => t.id === id)) emit(items.filter((t) => t.id !== id));
}

/** Stops the countdown of a notice (while it is hovered or focused). */
export function pauseToast(id: number): void {
  if (!timers.has(id)) return;
  clearTimeout(timers.get(id));
  timers.delete(id);
  paused.set(id, Math.max(0, (deadlines.get(id) ?? Date.now()) - Date.now()));
}

/** Starts the countdown again with the time it had left. */
export function resumeToast(id: number): void {
  const left = paused.get(id);
  if (left === undefined || !items.some((t) => t.id === id)) return;
  paused.delete(id);
  schedule(id, left);
}

/**
 * Queues a notice. Unlike the old single-text toast, a new one does not erase the one before.
 * Plain notices stay 4 s and those with an action 6 s; errors stay until closed (F5.2.4).
 */
export function pushToast(
  text: string,
  opts: { kind?: ToastKind; action?: ToastItem['action']; duration?: number } = {},
): number {
  const id = nextId++;
  const kind = opts.kind ?? 'info';
  const fallback = kind === 'error' ? 0 : opts.action ? 6000 : 4000;
  const raw = opts.duration ?? fallback;
  const duration = raw > 0 && Number.isFinite(raw) ? raw : 0;
  const item: ToastItem = { id, text, kind, action: opts.action, duration };
  const kept = [...items, item];
  for (const old of kept.slice(0, Math.max(0, kept.length - MAX_TOASTS))) forget(old.id);
  emit(kept.slice(-MAX_TOASTS));
  if (duration > 0) schedule(id, duration);
  return id;
}

/** Clears the queue (tests, or leaving a screen). */
export function clearToasts(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  paused.clear();
  deadlines.clear();
  emit([]);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    subscribe,
    () => items,
    () => items,
  );
}

/** A notice on screen: still in the queue, or playing its exit after leaving it. */
type Shown = ToastItem & { leaving?: boolean };

/**
 * The stack of notices, bottom right, above the status bar. Mount it once. Errors go to the
 * assertive live region (announced at once), the rest to the polite one. A notice enters from
 * the right; one that goes slides out to the right and the others move into its place (FLIP).
 */
export function ToastViewport({
  closeLabel = 'Cerrar',
  label = 'Notificaciones',
}: {
  closeLabel?: string;
  /** Accessible name of the region. */
  label?: string;
}) {
  const list = useToasts();
  // Notices that left the queue but still play their exit. Without Web Animations (tests) they
  // go at once.
  // Worked out while rendering, not in an effect, so the leaving notice keeps its DOM node and
  // the others never jump into its place before its exit.
  const [seen, setSeen] = useState({ list, leaving: [] as ToastItem[] });
  let leaving = seen.leaving;
  if (seen.list !== list) {
    const gone = canAnimate()
      ? seen.list.filter(
          (p) => !list.some((t) => t.id === p.id) && !leaving.some((x) => x.id === p.id),
        )
      : [];
    leaving = [...leaving, ...gone];
    setSeen({ list, leaving });
  }
  const root = useRef<HTMLDivElement>(null);
  const rects = useRef<Rects>(new Map());

  // After each change, the notices that stayed slide from where they were drawn.
  useLayoutEffect(() => {
    const els = root.current?.querySelectorAll<HTMLElement>('.ui-toast:not([data-state="closed"])');
    if (!els) return;
    const now: Rects = new Map();
    for (const el of els) now.set(el, el.getBoundingClientRect());
    if (canAnimate()) void playFlip(rects.current, now);
    rects.current = now;
  });

  const shown: Shown[] = [...list, ...leaving.map((t) => ({ ...t, leaving: true }))].sort(
    (a, b) => a.id - b.id,
  );
  const done = (id: number) =>
    setSeen((s) => ({ ...s, leaving: s.leaving.filter((t) => t.id !== id) }));
  const draw = (t: Shown) => (
    <Toast key={t.id} item={t} closeLabel={closeLabel} onExited={() => done(t.id)} />
  );
  return (
    <div className="ui-toasts" role="region" aria-label={label} ref={root}>
      <div className="ui-toasts-polite" role="status" aria-live="polite">
        {shown.filter((t) => t.kind !== 'error').map(draw)}
      </div>
      <div className="ui-toasts-assertive" role="alert" aria-live="assertive">
        {shown.filter((t) => t.kind === 'error').map(draw)}
      </div>
    </div>
  );
}

function Toast({
  item,
  closeLabel,
  onExited,
}: {
  item: Shown;
  closeLabel: string;
  onExited: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState({ hover: false, focus: false });
  const swipe = useRef<{ pointer: number; startX: number; dx: number } | null>(null);
  /** How far the last swipe left it, for the exit to carry on from there. */
  const swiped = useRef(0);
  const isPaused = hold.hover || hold.focus;

  useLayoutEffect(() => {
    if (item.leaving) return;
    if (isPaused) pauseToast(item.id);
    else resumeToast(item.id);
  }, [isPaused, item.id, item.leaving]);

  // The exit: a fade while it slides to the right, from wherever a swipe left it.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!item.leaving || !el) return;
    const from = swiped.current;
    void animate(
      el,
      [
        { opacity: Number(el.style.opacity || 1), transform: `translateX(${from}px)` },
        { opacity: 0, transform: `translateX(${from + motionDistance()}px)` },
      ],
      { duration: 'short', easing: 'exit', fill: 'forwards' },
    ).then(onExited);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it starts leaving
  }, [item.leaving]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (item.leaving || e.button !== 0 || (e.target as Element).closest('button')) return;
    swipe.current = { pointer: e.pointerId, startX: e.clientX, dx: 0 };
    ref.current?.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    const el = ref.current;
    if (!s || !el || e.pointerId !== s.pointer) return;
    // Only to the right; it follows the pointer and fades as it goes.
    s.dx = Math.max(0, e.clientX - s.startX);
    el.style.transform = s.dx ? `translateX(${s.dx}px)` : '';
    el.style.opacity = s.dx ? String(Math.max(0.3, 1 - s.dx / (SWIPE_DISMISS * 3))) : '';
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    const el = ref.current;
    if (!s || !el || e.pointerId !== s.pointer) return;
    swipe.current = null;
    if (s.dx >= SWIPE_DISMISS) {
      swiped.current = s.dx;
      dismissToast(item.id);
      return;
    }
    // Not far enough: it slides back into place.
    const back = el.style.transform;
    el.style.transform = '';
    el.style.opacity = '';
    if (back)
      void animate(el, [{ transform: back }, { transform: 'none' }], { easing: 'standard' });
  };

  const style =
    item.duration > 0 ? ({ '--ui-toast-ms': `${item.duration}ms` } as CSSProperties) : undefined;
  return (
    <div
      ref={ref}
      className={`ui-toast ui-toast-${item.kind}`}
      data-toast-id={item.id}
      data-state={item.leaving ? 'closed' : 'open'}
      data-paused={isPaused ? '' : undefined}
      aria-hidden={item.leaving ? true : undefined}
      inert={item.leaving ? true : undefined}
      style={style}
      onPointerEnter={() => setHold((h) => ({ ...h, hover: true }))}
      onPointerLeave={() => setHold((h) => ({ ...h, hover: false }))}
      onFocus={() => setHold((h) => ({ ...h, focus: true }))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setHold((h) => ({ ...h, focus: false }));
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <span className="ui-toast-text">{item.text}</span>
      {item.action && (
        <button
          type="button"
          data-ui="button"
          className="ui-toast-action"
          onClick={() => {
            item.action!.run();
            dismissToast(item.id);
          }}
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        data-ui="button"
        className="ui-toast-close"
        aria-label={closeLabel}
        onClick={() => dismissToast(item.id)}
      >
        ×
      </button>
      {item.duration > 0 && <span className="ui-toast-timer" aria-hidden="true" />}
    </div>
  );
}
