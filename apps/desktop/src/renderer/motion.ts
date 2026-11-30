// Redesign F5.1.2: motion helpers for TypeScript. They read the motion tokens of ui/tokens.css
// and the `data-motion` attribute that a11yPrefs.ts writes on <html>, so a component animates
// with the same durations and curves as the stylesheets and stops travelling with reduced motion.
// Only `transform` and `opacity` are meant to be animated through them.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { flagOn } from './flagSource';

export type MotionDuration = 'micro' | 'short' | 'medium' | 'long';
export type MotionEase = 'standard' | 'enter' | 'exit' | 'spring';

/** Values of table 0.6, used when the stylesheet is not loaded (tests, an early call). */
const DURATION_FALLBACK: Record<MotionDuration, number> = {
  micro: 80,
  short: 140,
  medium: 220,
  long: 360,
};
const EASE_FALLBACK: Record<MotionEase, string> = {
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  enter: 'cubic-bezier(0, 0, 0, 1)',
  exit: 'cubic-bezier(0.3, 0, 1, 1)',
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
};

function tokenValue(name: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** A duration token in milliseconds (`--motion-<name>`). */
export function motionMs(name: MotionDuration): number {
  const raw = tokenValue(`--motion-${name}`);
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return DURATION_FALLBACK[name];
  return raw.endsWith('ms') ? n : raw.endsWith('s') ? n * 1000 : n;
}

/** A curve token (`--ease-<name>`). */
export function motionEase(name: MotionEase): string {
  return tokenValue(`--ease-${name}`) || EASE_FALLBACK[name];
}

/** `--motion-distance` in pixels. */
export function motionDistance(): number {
  const n = Number.parseFloat(tokenValue('--motion-distance'));
  return Number.isFinite(n) ? n : 8;
}

/** True while <html> carries data-motion="reduce" (the user preference or the system one). */
export function reducedMotion(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce';
}

function subscribeMotion(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return () => {};
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
  return () => mo.disconnect();
}

/** reducedMotion() as a hook: renders again when the attribute changes. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, reducedMotion, () => false);
}

/** Whether this document can run the Web Animations API (jsdom cannot). */
export function canAnimate(): boolean {
  return typeof document !== 'undefined' && typeof document.documentElement.animate === 'function';
}

export type AnimateOptions = Omit<KeyframeAnimationOptions, 'duration' | 'easing'> & {
  /** A token name or milliseconds. Default: short. */
  duration?: MotionDuration | number;
  /** A token name or a CSS curve. Default: enter. */
  easing?: MotionEase | string;
};

const EASE_NAMES = new Set<string>(['standard', 'enter', 'exit', 'spring']);

function resolveDuration(d: AnimateOptions['duration']): number {
  return typeof d === 'number' ? d : motionMs(d ?? 'short');
}

function resolveEase(e: AnimateOptions['easing']): string {
  if (e === undefined) return motionEase('enter');
  return EASE_NAMES.has(e) ? motionEase(e as MotionEase) : e;
}

/** The opacity-only fade that stands in for keyframes under reduced motion (null: none). */
function reducedFrames(frames: Keyframe[]): Keyframe[] | null {
  const first = frames[0]?.opacity;
  const last = frames[frames.length - 1]?.opacity;
  if (first === undefined && last === undefined) return null;
  return [{ opacity: first ?? 1 }, { opacity: last ?? 1 }];
}

function toFrames(keyframes: Keyframe[] | PropertyIndexedKeyframes): Keyframe[] {
  if (Array.isArray(keyframes)) return keyframes;
  // Property-indexed form: { opacity: [0, 1], transform: [...] } → one frame per step.
  const steps = Math.max(
    0,
    ...Object.values(keyframes).map((v) => (Array.isArray(v) ? v.length : 1)),
  );
  return Array.from({ length: steps }, (_, i) => {
    const frame: Keyframe = {};
    for (const [prop, v] of Object.entries(keyframes)) {
      const list = Array.isArray(v) ? v : [v];
      frame[prop] = list[Math.min(i, list.length - 1)];
    }
    return frame;
  });
}

/**
 * Wraps el.animate with token durations and curves. With reduced motion the travel and the
 * scaling are dropped: only the opacity of the first and last frames is faded in --motion-micro
 * (nothing runs when the keyframes have no opacity). `will-change` is set only while it runs.
 * The promise always resolves: when it ends, is cancelled, or the element leaves the page.
 */
export function animate(
  el: Element | null | undefined,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  opts: AnimateOptions = {},
): Promise<void> {
  if (!el || typeof (el as HTMLElement).animate !== 'function') return Promise.resolve();
  const { duration, easing, ...rest } = opts;
  let frames: Keyframe[] | null = toFrames(keyframes);
  let ms = resolveDuration(duration);
  if (reducedMotion()) {
    frames = reducedFrames(frames);
    ms = motionMs('micro');
  }
  if (!frames || frames.length === 0) return Promise.resolve();
  const style = (el as HTMLElement).style;
  const before = style?.willChange ?? '';
  if (style) style.willChange = 'transform, opacity';
  return new Promise<void>((resolve) => {
    let done = false;
    let guard: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      if (style) style.willChange = before;
      resolve();
    };
    try {
      const anim = (el as HTMLElement).animate(frames, {
        ...rest,
        duration: ms,
        easing: resolveEase(easing),
      });
      anim.finished.then(finish, finish);
      anim.addEventListener?.('cancel', finish);
      // A detached element may never report its end: give up a little after it should have.
      const delay = typeof rest.delay === 'number' ? rest.delay : 0;
      const iterations = Number.isFinite(rest.iterations) ? (rest.iterations as number) : 1;
      guard = setTimeout(finish, delay + ms * iterations + 100);
    } catch {
      finish();
    }
  });
}

type ViewTransitionDoc = Document & {
  startViewTransition?: (update: () => void) => { finished: Promise<void> };
};

/**
 * Runs `update` inside a View Transition when the browser has them, motion is not reduced and the
 * flag viewTransitions is on; otherwise runs it right away. The promise resolves once the change
 * is on screen. Inside the transition React renders the change at once (flushSync), so the new
 * picture is the new state.
 */
export function withViewTransition(update: () => void): Promise<void> {
  const doc = typeof document === 'undefined' ? undefined : (document as ViewTransitionDoc);
  // F7.4.6: the developer panel can turn them off (flag viewTransitions).
  if (!doc?.startViewTransition || reducedMotion() || !flagOn('viewTransitions')) {
    update();
    return Promise.resolve();
  }
  try {
    return doc
      .startViewTransition(() => flushSync(update))
      .finished.then(
        () => {},
        () => {},
      );
  } catch {
    update();
    return Promise.resolve();
  }
}

export type PresenceState = 'open' | 'closed';

/**
 * Keeps an element mounted while it plays its exit animation. `mounted` says whether to render
 * it; `state` goes on the element as data-state, so its CSS can pick the enter or exit
 * animation. With reduced motion the exit lasts at most --motion-micro.
 */
export function usePresence(
  open: boolean,
  exitMs: number,
): { mounted: boolean; state: PresenceState } {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const ms = reduce ? Math.min(exitMs, motionMs('micro')) : exitMs;
    if (ms <= 0) {
      setMounted(false);
      return;
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, exitMs, reduce]);
  return { mounted: open || mounted, state: open ? 'open' : 'closed' };
}

export type Rects = Map<Element, DOMRect>;

/** Where each element sits now (its layout box, plus any running transform). */
export function measure(els: Iterable<Element>): Rects {
  const out: Rects = new Map();
  for (const el of els) out.set(el, el.getBoundingClientRect());
  return out;
}

/**
 * Animates each element of `before` from where it was to where it is (`after`, measured now when
 * left out) with a transform: the FLIP technique, so a list reorders without animating layout.
 * Elements that left the page or did not move are skipped.
 */
export function playFlip(before: Rects, after?: Rects, opts: AnimateOptions = {}): Promise<void> {
  const now = after ?? measure([...before.keys()].filter((el) => el.isConnected));
  const runs: Promise<void>[] = [];
  for (const [el, a] of now) {
    const b = before.get(el);
    if (!b || !el.isConnected) continue;
    const dx = b.left - a.left;
    const dy = b.top - a.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    runs.push(
      animate(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
        duration: 'short',
        easing: 'standard',
        ...opts,
      }),
    );
  }
  return Promise.all(runs).then(() => {});
}

/** Measures `els`, runs `mutate` (which must change the DOM synchronously) and plays the FLIP. */
export function flip(
  els: Element | Iterable<Element>,
  mutate: () => void,
  opts?: AnimateOptions,
): Promise<void> {
  const list = els instanceof Element ? [els] : [...els];
  const before = measure(list);
  mutate();
  return playFlip(before, undefined, opts);
}
