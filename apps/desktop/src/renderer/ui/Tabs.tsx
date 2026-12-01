import { Tabs as R } from 'radix-ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { animate, canAnimate } from '../motion';
import { IconButton } from './Button';
import { Menu } from './Menu';
import './tabs.css';

export type TabItem = {
  value: string;
  label: ReactNode;
  /** The panel of this tab. Left out, the tab shows the `children` of Tabs. */
  content?: ReactNode;
  disabled?: boolean;
  /** Shows a close button beside the tab; Delete and Ctrl+W close it too. */
  closable?: boolean;
  /** Called when this tab asks to close. The owner removes it from `items`. */
  onClose?: () => void;
  /** Small counter or mark after the label. */
  badge?: ReactNode;
  /** Icon before the label. */
  icon?: ReactNode;
  /** Unsaved changes: draws a dot, named by `dirtyLabel`. */
  dirty?: boolean;
  /** Hover text of the tab (a file path, say) when the label alone is not enough. */
  title?: string;
  /**
   * State read after the label by screen readers ("waiting for your approval"); the icon shows
   * it on screen. It also goes beside the label in the overflow menu.
   */
  status?: string;
  /** Id of the tab element, for panels the owner draws that point back at it. */
  id?: string;
  /** Id of a panel of this tab that the owner draws and keeps mounted (no panel is drawn here). */
  controls?: string;
};

export type TabsProps = {
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name of the tab list. */
  label: string;
  className?: string;
  /** "menu": the tabs that do not fit move to a "more" button with a list. */
  overflow?: 'none' | 'menu';
  /** Called for any closable tab, after its own `onClose`. */
  onClose?: (value: string) => void;
  /** Name of the close button; the tab label is added when it is plain text. */
  closeLabel?: string;
  /** Name of the "more" button of overflow="menu". */
  moreLabel?: string;
  /** Name of the unsaved-changes dot. */
  dirtyLabel?: string;
  /**
   * Dragging a tab sideways reorders: called on drop with the tab and the index it should take.
   * The owner moves it in `items`. Left out, tabs do not drag.
   */
  onReorder?: (value: string, index: number) => void;
  /**
   * 0B.1: a drag that leaves the tab bar (to another editor group, say). Called while the
   * pointer moves ('move') and when it is released ('drop'), with its position. Returning true
   * means the owner takes the tab there: the bar does not reorder (and on 'move' the other tabs
   * stop stepping aside). 'end' tells the drag is over, however it ended. Needs `onReorder`.
   */
  onDragOutside?: (value: string, x: number, y: number, phase: 'move' | 'drop' | 'end') => boolean;
  /**
   * Panel shared by every tab that has no `content` of its own: for an owner that already draws
   * the selected view itself. Only the selected tab's panel is mounted, so it appears once.
   */
  children?: ReactNode;
  /**
   * The id of a panel the owner draws outside these tabs, kept mounted across tab changes (an
   * editor area, say). The tabs point at it and no panel of their own is drawn.
   */
  panelId?: string;
  /** "manual": arrow keys only move the focus; Enter or Space selects (Radix' default is on focus). */
  activationMode?: 'automatic' | 'manual';
};

/** Room kept for the "more" button before it is on screen and can be measured. */
const MORE_WIDTH = 28;
/** How far the pointer travels before a press on a tab becomes a drag. */
const DRAG_START = 4;
const SCALE_IN: Keyframe[] = [
  { opacity: 0, transform: 'scale(0.96)' },
  { opacity: 1, transform: 'none' },
];

/** Left edge of `el` as drawn (running transforms included), from the padding edge of `list`. */
function drawnLeft(el: HTMLElement, list: HTMLElement): number {
  return el.getBoundingClientRect().left - list.getBoundingClientRect().left - list.clientLeft;
}

/** Slides each tab from where it was drawn (`from`) to its place, with a transform (FLIP). */
function slideFrom(from: Map<string, number>, wraps: Map<string, HTMLDivElement>): void {
  for (const [value, left] of from) {
    const el = wraps.get(value);
    if (!el || el.hasAttribute('data-overflowed')) continue;
    const dx = left - el.offsetLeft;
    if (Math.abs(dx) < 0.5) continue;
    for (const a of el.getAnimations?.() ?? []) a.cancel();
    void animate(el, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], {
      duration: 'short',
      easing: 'standard',
    });
  }
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Tabs on Radix: arrow keys, Home/End and roving focus come with it. The close button sits beside
 * its tab, never inside the role="tab" element.
 */
export function Tabs({
  items,
  value,
  defaultValue,
  onValueChange,
  label,
  className,
  overflow = 'none',
  onClose,
  closeLabel = 'Cerrar',
  moreLabel = 'Más pestañas',
  dirtyLabel = 'Sin guardar',
  onReorder,
  onDragOutside,
  children,
  panelId,
  activationMode,
}: TabsProps) {
  const [inner, setInner] = useState(defaultValue ?? items[0]?.value ?? '');
  const current = value ?? inner;
  // Radix selects on focus, and closing a tab moves both: this keeps it to one report per change.
  const latest = useRef(current);
  latest.current = current;
  const change = (next: string) => {
    if (next === latest.current) return;
    latest.current = next;
    setInner(next);
    onValueChange?.(next);
  };

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const wraps = useRef(new Map<string, HTMLDivElement>());

  // ---- Closing: the focus goes to the neighbor once the owner has removed the tab. ----
  const pending = useRef<{ closed: string; neighbor?: string } | null>(null);
  const requestClose = (it: TabItem) => {
    const open = items.filter((x) => !x.disabled || x.value === it.value);
    const at = open.findIndex((x) => x.value === it.value);
    const neighbor = open[at + 1] ?? open[at - 1];
    pending.current = { closed: it.value, neighbor: neighbor?.value };
    it.onClose?.();
    onClose?.(it.value);
  };
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p || items.some((x) => x.value === p.closed)) return;
    pending.current = null;
    // The owner may have picked the next tab itself; otherwise it is the neighbor.
    const target = items.some((x) => x.value === current) ? current : p.neighbor;
    if (target === undefined || !items.some((x) => x.value === target)) return;
    change(target);
    // Only when the focus was on the closed tab (now nowhere) or is still inside these tabs.
    const active = document.activeElement;
    if (!active || active === document.body || rootRef.current?.contains(active))
      triggers.current.get(target)?.focus();
  });

  // ---- overflow="menu": which tabs do not fit. The selected one always stays in the bar. ----
  const [hidden, setHidden] = useState<string[]>([]);
  const measure = () => {
    const bar = barRef.current;
    let next: string[] = [];
    if (overflow === 'menu' && bar) {
      // offsetWidth rounds each tab; with fractional widths (text spacing, 125 % text) the sum
      // fell short and the last tab was cut. One pixel per tab covers the rounding (F6.3.2).
      const widths = items.map((it) => (wraps.current.get(it.value)?.offsetWidth ?? 0) + 1);
      const total = widths.reduce((a, b) => a + b, 0);
      if (total > bar.clientWidth) {
        const room = bar.clientWidth - (moreRef.current?.offsetWidth || MORE_WIDTH);
        const selected = items.findIndex((it) => it.value === current);
        let used = selected >= 0 ? widths[selected]! : 0;
        let full = false;
        next = items
          .filter((_, i) => {
            if (i === selected) return false;
            if (!full && used + widths[i]! <= room) {
              used += widths[i]!;
              return false;
            }
            full = true;
            return true;
          })
          .map((it) => it.value);
      }
    }
    setHidden((prev) => (sameList(prev, next) ? prev : next));
  };
  const measureRef = useRef(measure);
  measureRef.current = measure;
  // After every render (labels, badges and the selection change the widths)…
  useLayoutEffect(() => measureRef.current());
  // …and when the bar itself changes size.
  useEffect(() => {
    const bar = barRef.current;
    if (overflow !== 'menu' || !bar || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureRef.current());
    ro.observe(bar);
    return () => ro.disconnect();
  }, [overflow]);

  // ---- Motion (F5.2.2): one sliding indicator; tabs enter, close and reorder with FLIP. ----
  const placeIndicator = () => {
    const ind = indicatorRef.current;
    const list = listRef.current;
    const wrap = wraps.current.get(current);
    if (!ind || !list) return;
    if (!wrap || wrap.hasAttribute('data-overflowed') || wrap.offsetWidth === 0) {
      // No box to follow (or no layout, as in tests): the border of the selected tab shows instead.
      list.removeAttribute('data-indicator');
      return;
    }
    ind.style.transform = `translateX(${wrap.offsetLeft}px) scaleX(${wrap.offsetWidth})`;
    if (!list.hasAttribute('data-indicator')) {
      // The first placement must not slide in from the left edge: settle it before the
      // attribute that turns the transition on.
      void ind.getBoundingClientRect();
      list.setAttribute('data-indicator', '');
    }
  };
  const placeRef = useRef(placeIndicator);
  placeRef.current = placeIndicator;
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => placeRef.current());
    ro.observe(list);
    return () => ro.disconnect();
  }, []);

  /** Each tab's layout left at the last commit, and the order the tabs had then. */
  const lastLeft = useRef(new Map<string, number>());
  const lastOrder = useRef<string | null>(null);
  /** Where the tabs were drawn when a drag ended, for the slide into their new places. */
  const dropFrom = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const order = items.map((it) => it.value).join('|');
    const prev = lastLeft.current;
    const dropped = dropFrom.current;
    dropFrom.current = null;
    const changed = lastOrder.current !== null && (order !== lastOrder.current || dropped);
    if (list && changed && canAnimate()) {
      const from = new Map<string, number>();
      for (const it of items) {
        const el = wraps.current.get(it.value);
        if (!el || el.hasAttribute('data-overflowed')) continue;
        if (dropped?.has(it.value)) from.set(it.value, dropped.get(it.value)!);
        else if (prev.has(it.value))
          // Where it was, plus whatever slide was still running on it.
          from.set(it.value, prev.get(it.value)! + drawnLeft(el, list) - el.offsetLeft);
        else void animate(el, SCALE_IN, { duration: 'short', easing: 'enter' });
      }
      slideFrom(from, wraps.current);
    }
    lastOrder.current = order;
    const next = new Map<string, number>();
    for (const [value, el] of wraps.current) next.set(value, el.offsetLeft);
    lastLeft.current = next;
    placeRef.current();
  });

  // Dragging to reorder: the tab follows the pointer and the others step aside.
  const drag = useRef<{
    value: string;
    pointer: number;
    startX: number;
    startY: number;
    active: boolean;
    from: number;
    to: number;
  } | null>(null);
  const visibleOrder = () =>
    items.map((it) => it.value).filter((v) => !hidden.includes(v) && wraps.current.has(v));
  const onTabPointerDown = (e: PointerEvent<HTMLDivElement>, it: TabItem) => {
    if (!onReorder || it.disabled || e.button !== 0) return;
    if ((e.target as Element).closest('.ui-tab-close')) return;
    const from = visibleOrder().indexOf(it.value);
    drag.current = {
      value: it.value,
      pointer: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      from,
      to: from,
    };
  };
  const onTabPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const list = listRef.current;
    const el = d ? wraps.current.get(d.value) : undefined;
    if (!d || !list || !el || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.startX;
    if (!d.active) {
      const far = onDragOutside
        ? Math.hypot(dx, e.clientY - d.startY) >= DRAG_START
        : Math.abs(dx) >= DRAG_START;
      if (!far) return;
      d.active = true;
      el.setPointerCapture?.(e.pointerId);
      el.setAttribute('data-dragged', '');
      list.setAttribute('data-dragging', '');
    }
    el.style.transform = `translateX(${dx}px)`;
    const order = visibleOrder();
    if (onDragOutside?.(d.value, e.clientX, e.clientY, 'move')) {
      // Over another place that takes the tab: the bar stays as it is.
      d.to = d.from;
      el.style.transform = '';
      for (const v of order) if (v !== d.value) wraps.current.get(v)!.style.transform = '';
      return;
    }
    const center = el.offsetLeft + el.offsetWidth / 2 + dx;
    d.to = order.filter((v) => {
      if (v === d.value) return false;
      const o = wraps.current.get(v)!;
      return o.offsetLeft + o.offsetWidth / 2 < center;
    }).length;
    const step = el.offsetWidth + (Number.parseFloat(getComputedStyle(list).columnGap) || 0);
    order.forEach((v, i) => {
      if (v === d.value) return;
      const shift = i > d.from && i <= d.to ? -step : i < d.from && i >= d.to ? step : 0;
      wraps.current.get(v)!.style.transform = shift ? `translateX(${shift}px)` : '';
    });
  };
  const onTabPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const list = listRef.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    if (!d.active || !list) return;
    const from = new Map<string, number>();
    for (const [value, el] of wraps.current) {
      from.set(value, drawnLeft(el, list));
      el.style.transform = '';
      el.removeAttribute('data-dragged');
    }
    list.removeAttribute('data-dragging');
    const taken = !!onDragOutside?.(d.value, e.clientX, e.clientY, 'drop');
    onDragOutside?.(d.value, e.clientX, e.clientY, 'end');
    if (taken || d.to === d.from) {
      slideFrom(from, wraps.current);
      return;
    }
    dropFrom.current = from;
    onReorder?.(
      d.value,
      items.findIndex((x) => x.value === visibleOrder()[d.to]),
    );
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, it: TabItem) => {
    if (!it.closable) return;
    const closeKey =
      e.key === 'Delete' ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w');
    if (!closeKey) return;
    e.preventDefault();
    e.stopPropagation();
    requestClose(it);
  };

  const overflowed = items.filter((it) => hidden.includes(it.value));

  return (
    <R.Root
      ref={rootRef}
      className={className ? `ui-tabs ${className}` : 'ui-tabs'}
      value={current}
      onValueChange={change}
      activationMode={activationMode}
    >
      <div className="ui-tabs-bar" ref={barRef} data-overflow={overflow}>
        <R.List className="ui-tabs-list" aria-label={label} ref={listRef}>
          {items.map((it) => (
            <div
              key={it.value}
              role="presentation"
              className="ui-tab"
              data-active={it.value === current ? '' : undefined}
              data-overflowed={hidden.includes(it.value) ? '' : undefined}
              ref={(el) => {
                if (el) wraps.current.set(it.value, el);
                else wraps.current.delete(it.value);
              }}
              onPointerDown={(e) => onTabPointerDown(e, it)}
              onPointerMove={onTabPointerMove}
              onPointerUp={onTabPointerUp}
              onPointerCancel={onTabPointerUp}
            >
              <R.Trigger
                value={it.value}
                disabled={it.disabled}
                className="ui-tabs-trigger"
                data-ui="tab"
                title={it.title}
                // Radix points each tab at its own panel; an undefined value would erase that.
                {...((it.controls ?? panelId) ? { 'aria-controls': it.controls ?? panelId } : {})}
                {...(it.id ? { id: it.id } : {})}
                onKeyDown={(e) => onTabKeyDown(e, it)}
                {...(it.closable ? { 'aria-keyshortcuts': 'Delete Control+W' } : {})}
                ref={(el) => {
                  if (el) triggers.current.set(it.value, el);
                  else triggers.current.delete(it.value);
                }}
              >
                {it.icon !== undefined && it.icon !== null && (
                  <span className="ui-tab-icon" aria-hidden="true">
                    {it.icon}
                  </span>
                )}
                <span className="ui-tab-label">{it.label}</span>
                {it.status && <span className="ui-sr-only">, {it.status}</span>}
                {it.badge !== undefined && it.badge !== null && (
                  <span className="ui-tab-badge">{it.badge}</span>
                )}
                {it.dirty && <span className="ui-tab-dirty" role="img" aria-label={dirtyLabel} />}
              </R.Trigger>
              {it.closable && (
                <IconButton
                  size="sm"
                  className="ui-tab-close"
                  aria-label={
                    typeof it.label === 'string' ? `${closeLabel} ${it.label}` : closeLabel
                  }
                  icon={<span aria-hidden="true">×</span>}
                  // Out of the Tab order: the keyboard closes with Delete or Ctrl+W on the tab.
                  // Hidden from readers too: a tablist may hold only tabs (axe
                  // aria-required-children); the tab says its keys in aria-keyshortcuts.
                  tabIndex={-1}
                  aria-hidden="true"
                  disabled={it.disabled}
                  onClick={() => requestClose(it)}
                />
              )}
            </div>
          ))}
          <span className="ui-tabs-indicator" aria-hidden="true" ref={indicatorRef} />
        </R.List>
        {overflowed.length > 0 && (
          <Menu
            align="end"
            label={moreLabel}
            trigger={
              <IconButton
                ref={moreRef}
                size="sm"
                className="ui-tabs-more"
                aria-label={moreLabel}
                icon={<span aria-hidden="true">⋯</span>}
              />
            }
            items={overflowed.map((it) => ({
              label: it.label,
              icon: it.icon,
              hint: it.status,
              disabled: it.disabled,
              onSelect: () => change(it.value),
            }))}
          />
        )}
      </div>
      {!panelId &&
        items.map((it) =>
          it.controls ? null : (
            <R.Content key={it.value} value={it.value} className="ui-tabs-content">
              {it.content === undefined ? children : it.content}
            </R.Content>
          ),
        )}
    </R.Root>
  );
}
