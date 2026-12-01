import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, ReactNode, SyntheticEvent } from 'react';
import { pressable } from '../a11y';
import './list.css';

type ListKind = 'listbox' | 'list';

type ListState = {
  kind: ListKind;
  /** The row that holds the single tab stop of the list (roving tabindex). */
  current: string | null;
  setCurrent: (id: string) => void;
};

const ListContext = createContext<ListState | null>(null);

const ROW = '[data-ui="list-row"]';

/** The rows the keyboard can land on, in document order. */
function rowsOf(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(`${ROW}:not([aria-disabled="true"])`)];
}

export type ListProps = {
  /**
   * `listbox` (the default) is a list where one row is chosen: its rows are options with
   * aria-selected. `list` is a plain list of rows that each do something.
   */
  role?: ListKind;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  children?: ReactNode;
  className?: string;
};

/**
 * Container of ListRow. It is one tab stop: ↑/↓ move the focus between rows, Home and End jump to
 * the first and the last, and Tab goes on to the actions of the focused row and then out.
 */
export function List({ role = 'listbox', children, className, ...aria }: ListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string | null>(null);

  // Keep exactly one row in the tab order: the selected one, else the first. Runs after every
  // render because rows come and go (filters, windowed lists) without the list knowing.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on purpose; it only sets state on a change
  useLayoutEffect(() => {
    const rows = ref.current ? rowsOf(ref.current) : [];
    if (rows.some((r) => r.dataset.rowId === current)) return;
    const pick = rows.find((r) => r.dataset.selected === 'true') ?? rows[0];
    const next = pick?.dataset.rowId ?? null;
    if (next !== current) setCurrent(next);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Keys pressed on a control inside a row (one of its actions) belong to that control.
    if (!(e.target instanceof HTMLElement) || !e.target.matches(ROW)) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = rowsOf(e.currentTarget);
    const i = rows.indexOf(e.target);
    let to: number;
    if (e.key === 'ArrowDown') to = Math.min(rows.length - 1, i + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, i - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = rows.length - 1;
    else return;
    e.preventDefault();
    rows[to]?.focus();
  };

  return (
    <ListContext.Provider value={{ kind: role, current, setCurrent }}>
      {/* The key handler only moves the focus between rows; each row is the interactive element. */}
      <div
        ref={ref}
        role={role}
        data-ui="list"
        className={className ? `ui-list ${className}` : 'ui-list'}
        onKeyDown={onKeyDown}
        {...aria}
      >
        {children}
      </div>
    </ListContext.Provider>
  );
}

export type ListRowProps = {
  icon?: ReactNode;
  title: ReactNode;
  /** Dimmer text after the title, on the same line. */
  subtitle?: ReactNode;
  /** Short text at the right edge: a count, a date, a shortcut. */
  meta?: ReactNode;
  /**
   * Buttons at the right edge, shown while the pointer is over the row or the focus is inside it.
   * A row with actions is a container that behaves like a button, since a <button> cannot hold
   * other buttons.
   */
  actions?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  /** Click, Enter or Space on the row. */
  onPress?: () => void;
  /** Indentation level, for rows that hang from another row. */
  depth?: number;
  className?: string;
};

function stop(e: SyntheticEvent): void {
  e.stopPropagation();
}

/** One row of a list, as tall as --row-h: icon, title, subtitle, meta and actions. */
export function ListRow({
  icon,
  title,
  subtitle,
  meta,
  actions,
  selected = false,
  disabled = false,
  onPress,
  depth = 0,
  className,
}: ListRowProps) {
  const list = useContext(ListContext);
  const id = useId();
  const press = () => {
    if (!disabled) onPress?.();
  };

  const option = list?.kind === 'listbox';
  const shared = {
    'data-ui': 'list-row',
    'data-row-id': id,
    'data-selected': selected ? 'true' : undefined,
    className: ['ui-list-row', selected && 'is-selected', disabled && 'is-disabled', className]
      .filter(Boolean)
      .join(' '),
    style: depth > 0 ? ({ '--ui-row-depth': depth } as CSSProperties) : undefined,
    'aria-disabled': disabled || undefined,
    // In a listbox the row is an option; anywhere else it is a button that can be the current one.
    'aria-selected': option ? selected : undefined,
    'aria-current': !option && selected ? ('true' as const) : undefined,
    // Inside a List only one row is in the tab order; the arrows reach the others.
    tabIndex: list ? (list.current === id ? 0 : -1) : 0,
    onFocus: list ? () => list.setCurrent(id) : undefined,
  };

  const content = (
    <>
      {icon !== undefined && icon !== null && icon !== false && (
        <span className="ui-list-row-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-list-row-text">
        <span className="ui-list-row-title">{title}</span>
        {subtitle !== undefined && subtitle !== null && subtitle !== false && (
          <span className="ui-list-row-subtitle">{subtitle}</span>
        )}
      </span>
      {meta !== undefined && meta !== null && meta !== false && (
        <span className="ui-list-row-meta">{meta}</span>
      )}
    </>
  );

  let row: ReactNode;
  if (actions !== undefined && actions !== null && actions !== false) {
    const p = pressable<HTMLDivElement>(press);
    row = (
      <div {...p} {...shared} role={option ? 'option' : 'button'}>
        {content}
        {/* Clicks and keys on an action belong to it, not to the row. The wrapper is not a
            control: it only keeps those events from reaching the row. */}
        <span className="ui-list-row-actions" onClick={stop}>
          {actions}
        </span>
      </div>
    );
  } else {
    row = (
      <button type="button" {...shared} role={option ? 'option' : undefined} onClick={press}>
        {content}
      </button>
    );
  }

  // role="list" wants its children to be list items; the item only wraps the row.
  return list?.kind === 'list' ? (
    <div role="listitem" className="ui-list-item">
      {row}
    </div>
  ) : (
    row
  );
}
