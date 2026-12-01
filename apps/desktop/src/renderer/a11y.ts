import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, SyntheticEvent } from 'react';

/**
 * Props that make a clickable non-button element (a row that also holds buttons of its own,
 * so it cannot be a <button>) usable from the keyboard: focusable, announced as a button,
 * and pressed with Enter or Space. Spread it in place of `onClick`.
 * `keys` adds more keys by `KeyboardEvent.key` (e.g. F2 to rename, the keyboard twin of a double
 * click); like Enter, they only act when the row itself has the focus.
 */
export function pressable<E extends HTMLElement = HTMLElement>(
  onPress: (e: SyntheticEvent<E>) => void,
  keys?: Record<string, (e: KeyboardEvent<E>) => void>,
): {
  role: 'button';
  tabIndex: 0;
  onClick: (e: SyntheticEvent<E>) => void;
  onKeyDown: (e: KeyboardEvent<E>) => void;
} {
  return {
    role: 'button',
    tabIndex: 0,
    onClick: onPress,
    onKeyDown: (e) => {
      // Keys pressed on a control inside the row (a button, an input) belong to that control.
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onPress(e);
      } else if (keys?.[e.key]) {
        e.preventDefault();
        keys[e.key]!(e);
      }
    },
  };
}

/**
 * Keyboard handling for one tab of a role="tablist" with a roving tabindex (the selected tab
 * has tabIndex 0, the others -1): ←/→/Home/End move the focus between tabs, Enter or Space
 * activate the focused one, and Delete or Ctrl+W close it when `close` is given.
 */
export function tabKeyDown(
  e: KeyboardEvent<HTMLElement>,
  activate: () => void,
  close?: () => void,
): void {
  // Keys pressed on a control inside the tab (its close button) belong to that control.
  if (e.target !== e.currentTarget) return;
  const tabs = [
    ...(e.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
  ];
  const i = tabs.indexOf(e.currentTarget);
  const move = (j: number) => tabs[(j + tabs.length) % tabs.length]?.focus();
  if (e.key === 'ArrowRight') move(i + 1);
  else if (e.key === 'ArrowLeft') move(i - 1);
  else if (e.key === 'Home') move(0);
  else if (e.key === 'End') move(tabs.length - 1);
  else if (e.key === 'Enter' || e.key === ' ') activate();
  else if (
    close &&
    (e.key === 'Delete' || (e.key.toLowerCase() === 'w' && (e.ctrlKey || e.metaKey)))
  ) {
    // The focus goes to a neighbour, so the keyboard user is not dropped to <body>.
    (tabs[i + 1] ?? tabs[i - 1])?.focus();
    close();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

/** A visible row of a tree, for `treeMove`: its depth (1 = top) and, for a parent, whether it is open. */
export type TreeRow = { level: number; expanded?: boolean };

/** What an arrow key does on a tree row: move the focus to another row, or open or close it. */
export type TreeMove = { focus: number } | { expand: boolean } | null;

const TREE_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End']);

/**
 * The tree keys of the WAI-ARIA pattern, on the visible rows in order: ↑/↓ the row above or
 * below, Home/End the first or last, → opens a closed row or goes to the first child of an open
 * one, ← closes an open row or goes to its parent. Null when the key does nothing there.
 */
export function treeMove(key: string, rows: readonly TreeRow[], i: number): TreeMove {
  const row = rows[i];
  if (!row) return null;
  const last = rows.length - 1;
  switch (key) {
    case 'ArrowDown':
      return i < last ? { focus: i + 1 } : null;
    case 'ArrowUp':
      return i > 0 ? { focus: i - 1 } : null;
    case 'Home':
      return i > 0 ? { focus: 0 } : null;
    case 'End':
      return i < last ? { focus: last } : null;
    case 'ArrowRight':
      if (row.expanded === false) return { expand: true };
      if (row.expanded && (rows[i + 1]?.level ?? 0) > row.level) return { focus: i + 1 };
      return null;
    case 'ArrowLeft':
      if (row.expanded) return { expand: false };
      for (let j = i - 1; j >= 0; j--) if (rows[j]!.level < row.level) return { focus: j };
      return null;
  }
  return null;
}

/**
 * Keyboard handling for row `i` of a role="tree" whose rows the owner knows by index (a
 * virtualized list, where most rows are not in the DOM): runs `treeMove` and calls `focus` or
 * `expand`. Returns true when the key was a tree key (its default is then prevented); Enter and
 * Space are left to the row.
 */
export function treeKeyDown(
  e: KeyboardEvent<HTMLElement>,
  rows: readonly TreeRow[],
  i: number,
  act: { focus: (index: number) => void; expand: (open: boolean) => void },
): boolean {
  if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
    return false;
  if (!TREE_KEYS.has(e.key)) return false;
  e.preventDefault();
  const m = treeMove(e.key, rows, i);
  if (m && 'focus' in m) act.focus(m.focus);
  else if (m) act.expand(m.expand);
  return true;
}

/** The kinds of group `useRovingGroup` drives. */
export type RovingMode = 'radio' | 'toolbar' | 'tree';

const ITEM: Record<RovingMode, string> = {
  radio: '[role="radio"]',
  // Fields (text, range, select) are left out: they keep their arrows and their own Tab stop.
  toolbar: 'button, [role="button"], a[href], input[type="checkbox"]',
  tree: '[role="treeitem"]',
};
// Another arrow-key widget inside the group keeps its own items.
const NESTED =
  '[role="radiogroup"], [role="tablist"], [role="toolbar"], [role="tree"], [role="menu"], [role="listbox"], [role="grid"]';

function groupItems(root: HTMLElement, mode: RovingMode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(ITEM[mode])].filter((el) => {
    if (el.matches(':disabled') || el.closest('[hidden]')) return false;
    const inner = el.parentElement?.closest(NESTED);
    return !inner || inner === root || !root.contains(inner);
  });
}

function levelOf(root: HTMLElement, el: HTMLElement): number {
  const aria = Number(el.getAttribute('aria-level'));
  if (aria > 0) return aria;
  // No aria-level: one more than the role="group" boxes around it inside the tree.
  let n = 1;
  for (let p = el.parentElement; p && p !== root; p = p.parentElement)
    if (p.getAttribute('role') === 'group') n++;
  return n;
}

/** Focuses an item, even one that showed up after the last pass that gave out the tabindexes. */
function focusItem(el: HTMLElement): void {
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus();
}

function expandedOf(el: HTMLElement): boolean | undefined {
  const v = el.getAttribute('aria-expanded');
  return v === null ? undefined : v === 'true';
}

/**
 * A group with one Tab stop whose items are walked with the arrows (roving tabindex), working on
 * the DOM so the items need no extra props:
 * - 'radio': role="radio" items; Tab enters on the checked one; ←/→/↑/↓ (and Home/End) move and
 *   choose, as a native radio group does.
 * - 'toolbar': its buttons; Tab enters on the last one used; ←/→/Home/End move. A field inside
 *   (text, range, select) keeps its arrows and its own Tab stop.
 * - 'tree': role="treeitem" rows (depth from aria-level, open from aria-expanded); the keys of
 *   `treeMove`. → and ← call `toggle`, or click the row when it is not given.
 * Spread the result on the group element (the ref works even when the group shows up later).
 */
export function useRovingGroup(
  mode: RovingMode,
  toggle?: (item: HTMLElement, open: boolean) => void,
): { ref: (el: HTMLElement | null) => void; onKeyDown: (e: KeyboardEvent<HTMLElement>) => void } {
  const root = useRef<HTMLElement | null>(null);
  const last = useRef<HTMLElement | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  const ref = useCallback(
    (el: HTMLElement | null) => {
      stop.current?.();
      stop.current = null;
      root.current = el;
      if (!el) return;
      // One item in the Tab order: the checked radio, else the last focused item, the selected
      // tree row, or the first.
      const apply = () => {
        const list = groupItems(el, mode);
        const tabStop =
          (mode === 'radio' && list.find((x) => x.getAttribute('aria-checked') === 'true')) ||
          (last.current && list.includes(last.current) ? last.current : undefined) ||
          (mode === 'tree' && list.find((x) => x.getAttribute('aria-selected') === 'true')) ||
          list[0];
        for (const x of list) {
          // By attribute: a <div> without one already reads tabIndex -1, yet cannot be focused.
          const want = x === tabStop ? '0' : '-1';
          if (x.getAttribute('tabindex') !== want) x.setAttribute('tabindex', want);
        }
      };
      apply();
      const onFocus = (e: FocusEvent) => {
        const t = e.target as HTMLElement;
        if (groupItems(el, mode).includes(t)) {
          last.current = t;
          apply();
        }
      };
      el.addEventListener('focusin', onFocus);
      // Items come and go and change state: keep a single Tab stop.
      const mo = new MutationObserver(apply);
      mo.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['tabindex', 'aria-checked', 'aria-selected', 'disabled', 'hidden'],
      });
      stop.current = () => {
        el.removeEventListener('focusin', onFocus);
        mo.disconnect();
      };
    },
    [mode],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      const el = root.current;
      if (!el || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const list = groupItems(el, mode);
      const t = e.target as HTMLElement;
      const i = list.indexOf(t);
      if (i < 0) return;
      if (mode === 'tree') {
        if (e.shiftKey || !TREE_KEYS.has(e.key)) return;
        e.preventDefault();
        const m = treeMove(
          e.key,
          list.map((x) => ({ level: levelOf(el, x), expanded: expandedOf(x) })),
          i,
        );
        if (m && 'focus' in m) focusItem(list[m.focus]!);
        else if (m) (toggleRef.current ?? ((x: HTMLElement) => x.click()))(t, m.expand);
        return;
      }
      const vertical = mode === 'radio';
      const n = list.length;
      const j =
        e.key === 'ArrowRight' || (vertical && e.key === 'ArrowDown')
          ? (i + 1) % n
          : e.key === 'ArrowLeft' || (vertical && e.key === 'ArrowUp')
            ? (i - 1 + n) % n
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? n - 1
                : -1;
      if (j < 0) return;
      e.preventDefault();
      const next = list[j]!;
      focusItem(next);
      // In a radio group the focus carries the choice.
      if (mode === 'radio' && next.getAttribute('aria-checked') !== 'true') next.click();
    },
    [mode],
  );

  return { ref, onKeyDown };
}

/**
 * The keys of a slider-like point (a curve point, a ramp point, a picture in the viewer), the
 * keyboard alternative to dragging it (WCAG 2.5.7): ←/→ give `x` −1/+1 and ↑/↓ give `y` +1/−1
 * (up is more); Page Up/Down are ±10 on `y`; Shift multiplies by 10. Home/End are reported apart
 * (`edge`), since what they mean depends on the slider. Null for any other key, so the caller
 * lets it go on. For a one-way slider use `x + y`.
 */
export function arrowStep(e: {
  key: string;
  shiftKey: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}): { x: number; y: number; edge?: 'min' | 'max' } | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const m = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'ArrowLeft':
      return { x: -m, y: 0 };
    case 'ArrowRight':
      return { x: m, y: 0 };
    case 'ArrowUp':
      return { x: 0, y: m };
    case 'ArrowDown':
      return { x: 0, y: -m };
    case 'PageUp':
      return { x: 0, y: 10 };
    case 'PageDown':
      return { x: 0, y: -10 };
    case 'Home':
      return { x: 0, y: 0, edge: 'min' };
    case 'End':
      return { x: 0, y: 0, edge: 'max' };
    default:
      return null;
  }
}

/**
 * `value`, but changing at most once every `ms`, counting from the mount (the latest value
 * always lands, at the end of the wait). For text a screen reader reads from something that changes many times a second,
 * like the summary of a live chart (F6.2.6).
 */
export function useThrottled<T>(value: T, ms = 1000): T {
  const [shown, setShown] = useState(value);
  // Mounting counts as the first change: the next one waits for the rest of that second.
  const last = useRef(0);
  if (!last.current) last.current = Date.now();
  useEffect(() => {
    if (Object.is(value, shown)) return;
    const take = () => {
      last.current = Date.now();
      setShown(value);
    };
    const wait = last.current + ms - Date.now();
    if (wait <= 0) {
      take();
      return;
    }
    const timer = window.setTimeout(take, wait);
    return () => window.clearTimeout(timer);
  }, [value, shown, ms]);
  return shown;
}
