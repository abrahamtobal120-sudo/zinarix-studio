/**
 * The central announcer (F6.2.1): one polite and one assertive live region, hidden from view and
 * mounted once in App.tsx (<AnnounceRegions />). Everything the app wants a screen reader to say
 * without moving the focus goes through `announce()`.
 *
 * - `prefs.announce` decides how much is said: 'off' says only what is urgent, 'brief' skips the
 *   messages of level 'full', 'full' says everything.
 * - The same text twice in a row is read twice: the region is emptied and written again on the
 *   next frame.
 * - At most one non-urgent message every 500 ms; when several come closer together, the last one
 *   wins. Urgent messages are never held back.
 */
import { Fragment, createElement, useEffect, useRef, type ReactElement } from 'react';

export type AnnounceMode = 'off' | 'brief' | 'full';
export type AnnounceLevel = 'brief' | 'full';
export interface AnnounceOptions {
  /** Assertive: interrupts the reader, and is said even with announcements off. */
  urgent?: boolean;
  /** 'full' messages are extra detail, said only when the user asked for everything. */
  level?: AnnounceLevel;
}

/** Shortest time between two non-urgent announcements. */
export const ANNOUNCE_GAP_MS = 500;

type Kind = 'polite' | 'assertive';

let mode: AnnounceMode = 'brief';
const regions: Record<Kind, HTMLElement | null> = { polite: null, assertive: null };
const frames: Record<Kind, number | undefined> = { polite: undefined, assertive: undefined };
let lastPolite = -Infinity;
let pending: string | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;

/** Follows `prefs.announce` (App.tsx keeps it in step). */
export function setAnnounceMode(next: AnnounceMode): void {
  mode = next;
  // Turning announcements off drops what was waiting.
  if (next === 'off') dropPending();
}

export function getAnnounceMode(): AnnounceMode {
  return mode;
}

/** Whether a message of this kind is said with the current mode. */
export function shouldAnnounce(opts: AnnounceOptions = {}, m: AnnounceMode = mode): boolean {
  if (opts.urgent) return true;
  if (m === 'off') return false;
  if (m === 'brief' && opts.level === 'full') return false;
  return true;
}

/** Says `text` to screen readers. See the top of the file for the rules. */
export function announce(text: string, opts: AnnounceOptions = {}): void {
  const words = text.trim();
  if (!words || typeof document === 'undefined') return;
  if (!shouldAnnounce(opts)) return;
  if (opts.urgent) {
    write('assertive', words);
    return;
  }
  const now = Date.now();
  const wait = lastPolite + ANNOUNCE_GAP_MS - now;
  if (wait <= 0 && pendingTimer === undefined) {
    lastPolite = now;
    write('polite', words);
    return;
  }
  // Too soon after the last one: keep only the newest and say it when the gap is over.
  pending = words;
  if (pendingTimer === undefined) {
    pendingTimer = setTimeout(flushPending, Math.max(0, wait));
  }
}

function flushPending(): void {
  pendingTimer = undefined;
  const words = pending;
  pending = null;
  if (words === null || !shouldAnnounce()) return;
  lastPolite = Date.now();
  write('polite', words);
}

function dropPending(): void {
  clearTimeout(pendingTimer);
  pendingTimer = undefined;
  pending = null;
}

const nextFrame = (fn: () => void): number =>
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(fn)
    : (setTimeout(fn, 16) as unknown as number);
const cancelFrame = (id: number | undefined): void => {
  if (id === undefined) return;
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
};

function write(kind: Kind, words: string): void {
  const region = regionFor(kind);
  // Emptied first and written on the next frame, so the same words twice are read twice.
  region.textContent = '';
  cancelFrame(frames[kind]);
  frames[kind] = nextFrame(() => {
    frames[kind] = undefined;
    region.textContent = words;
  });
}

function makeRegion(kind: Kind): HTMLElement {
  const el = document.createElement('div');
  setUp(el, kind);
  document.body.appendChild(el);
  return el;
}

function setUp(el: HTMLElement, kind: Kind): void {
  el.className = 'ui-sr-only';
  el.dataset.announce = kind;
  el.setAttribute('role', kind === 'assertive' ? 'alert' : 'status');
  el.setAttribute('aria-live', kind);
  el.setAttribute('aria-atomic', 'true');
}

/** The mounted region, or one made on the spot (windows and tests without <AnnounceRegions />). */
function regionFor(kind: Kind): HTMLElement {
  const el = regions[kind];
  if (el && el.isConnected) return el;
  regions[kind] = makeRegion(kind);
  return regions[kind];
}

/** For tests: forget the timers, the regions and the mode. */
export function resetAnnouncer(): void {
  dropPending();
  cancelFrame(frames.polite);
  cancelFrame(frames.assertive);
  frames.polite = frames.assertive = undefined;
  for (const kind of ['polite', 'assertive'] as const) {
    const el = regions[kind];
    if (el && !el.dataset.mounted) el.remove();
    regions[kind] = null;
  }
  lastPolite = -Infinity;
  mode = 'brief';
}

/**
 * The two live regions, mounted once in App.tsx. They must exist before anything is said into
 * them (a region that appears together with its text is often not read), so they are rendered
 * empty from the start and `announce()` only changes their text.
 */
export function AnnounceRegions({ mode: m }: { mode: AnnounceMode }): ReactElement {
  const polite = useRef<HTMLDivElement>(null);
  const assertive = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setAnnounceMode(m);
  }, [m]);
  useEffect(() => {
    const els: [Kind, HTMLDivElement | null][] = [
      ['polite', polite.current],
      ['assertive', assertive.current],
    ];
    for (const [kind, el] of els) {
      if (!el) continue;
      const old = regions[kind];
      if (old && old !== el && !old.dataset.mounted) old.remove();
      el.dataset.mounted = 'true';
      regions[kind] = el;
    }
    return () => {
      for (const [kind, el] of els) if (regions[kind] === el) regions[kind] = null;
    };
  }, []);
  const props = (kind: Kind) => ({
    className: 'ui-sr-only',
    'data-announce': kind,
    role: kind === 'assertive' ? 'alert' : 'status',
    'aria-live': kind,
    'aria-atomic': true,
  });
  return createElement(
    Fragment,
    null,
    createElement('div', { ref: polite, ...props('polite') }),
    createElement('div', { ref: assertive, ...props('assertive') }),
  );
}
