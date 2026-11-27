import { Tabs as R } from 'radix-ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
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
   * Panel shared by every tab that has no `content` of its own: for an owner that already draws
   * the selected view itself. Only the selected tab's panel is mounted, so it appears once.
   */
  children?: ReactNode;
};

/** Room kept for the "more" button before it is on screen and can be measured. */
const MORE_WIDTH = 28;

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
  children,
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
      const widths = items.map((it) => wraps.current.get(it.value)?.offsetWidth ?? 0);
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
    >
      <div className="ui-tabs-bar" ref={barRef} data-overflow={overflow}>
        <R.List className="ui-tabs-list" aria-label={label}>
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
            >
              <R.Trigger
                value={it.value}
                disabled={it.disabled}
                className="ui-tabs-trigger"
                data-ui="tab"
                onKeyDown={(e) => onTabKeyDown(e, it)}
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
                  tabIndex={-1}
                  disabled={it.disabled}
                  onClick={() => requestClose(it)}
                />
              )}
            </div>
          ))}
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
              disabled: it.disabled,
              onSelect: () => change(it.value),
            }))}
          />
        )}
      </div>
      {items.map((it) => (
        <R.Content key={it.value} value={it.value} className="ui-tabs-content">
          {it.content === undefined ? children : it.content}
        </R.Content>
      ))}
    </R.Root>
  );
}
