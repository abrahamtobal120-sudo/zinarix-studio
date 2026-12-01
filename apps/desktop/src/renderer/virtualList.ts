import { useCallback, useLayoutEffect, useState } from 'react';
import type { UIEvent } from 'react';

/**
 * Maths for the long lists of the window (C5): the explorer tree, whose rows all have the
 * same height, and the chat, whose turns do not. The two hooks at the end feed that maths with
 * what a scroller shows, for the lists that are windowed in the flow (search, history, problems).
 */

export interface RowRange {
  /** First row to mount (inclusive). */
  start: number;
  /** Last row to mount (exclusive). */
  end: number;
}

/** Height assumed while the list is hidden or not measured yet (so it never mounts nothing). */
export const FALLBACK_VIEWPORT = 600;

/**
 * Rows of a fixed-height list that must be in the DOM: the ones on screen plus `overscan` rows
 * on each side, so a wheel tick never shows a blank strip before React catches up.
 */
export function rowRange(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  count: number,
  overscan = 12,
): RowRange {
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const view = viewport > 0 ? viewport : FALLBACK_VIEWPORT;
  // The browser may report a scrollTop beyond the list right after it shrinks (a folder closed).
  const top = Math.max(0, Math.min(scrollTop, Math.max(0, count * rowHeight - view)));
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil((top + view) / rowHeight);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) };
}

/**
 * scrollTop that brings row `index` fully into view, or null when it already is (focus moved
 * with the keyboard must scroll as little as a native list does).
 */
export function scrollToRow(
  index: number,
  scrollTop: number,
  viewport: number,
  rowHeight: number,
): number | null {
  const view = viewport > 0 ? viewport : FALLBACK_VIEWPORT;
  const top = index * rowHeight;
  if (top < scrollTop) return top;
  if (top + rowHeight > scrollTop + view) return top + rowHeight - view;
  return null;
}

/** Largest row whose top is at or above `y` (`tops` has one entry per row plus the total). */
export function rowAt(tops: readonly number[], y: number): number {
  if (tops.length < 2) return 0;
  let lo = 0;
  let hi = tops.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * `rowRange` for a list whose rows have a few different heights (search results: a file row is
 * taller than a match). `tops[i]` is where row `i` starts and `tops[count]` the whole height.
 */
export function offsetRange(
  tops: readonly number[],
  scrollTop: number,
  viewport: number,
  overscan = 12,
): RowRange {
  const count = tops.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const view = viewport > 0 ? viewport : FALLBACK_VIEWPORT;
  const top = Math.max(0, Math.min(scrollTop, Math.max(0, tops[count]! - view)));
  const first = rowAt(tops, top);
  const reach = rowAt(tops, top + view);
  const last = tops[reach]! < top + view ? reach + 1 : reach;
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) };
}

/**
 * Rows to mount, in order: the range plus the `pinned` ones that fall outside it (the row the
 * keyboard is on, a sticky header), so moving the wheel never unmounts the active row.
 */
export function mountedRows(range: RowRange, count: number, pinned: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = range.start; i < range.end; i++) out.push(i);
  let extra = false;
  for (const p of pinned) {
    if (!Number.isInteger(p) || p < 0 || p >= count) continue;
    if ((p >= range.start && p < range.end) || out.includes(p)) continue;
    out.push(p);
    extra = true;
  }
  return extra ? out.sort((a, b) => a - b) : out;
}

/** Turns of a chat mounted at once, and how many more each step up brings back. */
export const TURN_PAGE = 40;

/**
 * How many turns at the start of a conversation stay out of the DOM.
 *
 * Chat turns have unknown heights (markdown, code, tool cards), so the chat is not windowed row
 * by row: it mounts the tail and brings older turns back as the reader scrolls up.
 *  - A conversation that shrank below the hidden count (rewind, another one loaded) starts over.
 *  - Reading at the bottom, the mounted part is cut back to one page once it passes two pages
 *    (nothing above the fold moves: the view is pinned to the end).
 *  - Scrolled up, nothing is ever unmounted: that would move the text being read.
 */
export function hiddenTurns(
  hidden: number,
  total: number,
  atBottom: boolean,
  page = TURN_PAGE,
): number {
  if (total <= page) return 0;
  if (hidden >= total) return total - page;
  if (atBottom && total - hidden > page * 2) return total - page;
  return Math.max(0, hidden);
}

/** One step up: `page` more turns come back. */
export function showEarlier(hidden: number, page = TURN_PAGE): number {
  return Math.max(0, hidden - page);
}

export interface ListWindow<E extends HTMLElement> {
  /** Goes on the scroller (`ref={win.ref}`); a callback, so a list mounted later is seen too. */
  ref: (el: E | null) => void;
  el: E | null;
  onScroll: (ev: UIEvent<E>) => void;
  /** scrollTop, refreshed only once it has moved by `step` (so a wheel tick is one render). */
  top: number;
  /** clientHeight; 0 while the list is hidden. */
  height: number;
}

/** What a scroller shows, for `rowRange` / `offsetRange`. `step` is about one row. */
export function useListWindow<E extends HTMLElement>(step: number): ListWindow<E> {
  const [el, setEl] = useState<E | null>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () =>
      setView((v) =>
        v.height === el.clientHeight && Math.abs(v.top - el.scrollTop) < 1
          ? v
          : { top: el.scrollTop, height: el.clientHeight },
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  const onScroll = useCallback(
    (ev: UIEvent<E>) => {
      const top = ev.currentTarget.scrollTop;
      setView((v) => (Math.abs(v.top - top) < step ? v : { ...v, top }));
    },
    [step],
  );
  return { ref: setEl, el, onScroll, top: view.top, height: view.height };
}

/**
 * Height of the rows that match `selector` inside `el`, read from the first one mounted, so the
 * window follows the stylesheet (density, text size) instead of repeating its numbers. Until a
 * row is on screen it is `fallback`.
 */
export function useRowHeight(el: HTMLElement | null, selector: string, fallback: number): number {
  const [height, setHeight] = useState(fallback);
  // Runs after every render on purpose: rows appear, and the density or the text size change,
  // without any value this hook can list. It only sets state when the height really differs.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  useLayoutEffect(() => {
    const row = el?.querySelector<HTMLElement>(selector);
    if (!row) return;
    // The box as laid out; offsetHeight when an animation is scaling the panel.
    const box = row.getBoundingClientRect().height;
    const now = Math.abs(box - row.offsetHeight) < 1 ? box : row.offsetHeight;
    if (now > 0 && Math.abs(now - height) > 0.25) setHeight(now);
  });
  return height;
}
