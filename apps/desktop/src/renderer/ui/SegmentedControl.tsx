import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import './tabs.css';

export type SegmentOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** Accessible name, for an option that shows only an icon. */
  'aria-label'?: string;
};

export type SegmentedControlProps<T extends string = string> = {
  /** From 2 to 5 choices; with more, use a Select. */
  options: SegmentOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** Accessible name of the group. */
  label: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
};

/**
 * A row of 2 to 5 exclusive choices for switching views. It is a radio group: Tab enters on the
 * chosen option, the arrows (and Home/End) move and choose.
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  label,
  size = 'md',
  disabled = false,
  className,
}: SegmentedControlProps<T>) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const usable = options.filter((o) => !disabled && !o.disabled);
  // The one stop in the Tab order: the chosen option, or the first usable one.
  const stop = usable.find((o) => o.value === value) ?? usable[0];

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, option: SegmentOption<T>) => {
    const at = usable.findIndex((o) => o.value === option.value);
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    let next: SegmentOption<T> | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = usable[(at + 1) % usable.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = usable[(at - 1 + usable.length) % usable.length];
    else if (e.key === 'Home') next = usable[0];
    else if (e.key === 'End') next = usable[usable.length - 1];
    if (!next) return;
    e.preventDefault();
    buttons.current.get(next.value)?.focus();
    if (next.value !== value) onValueChange(next.value);
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={['ui-segmented', `ui-segmented-${size}`, className].filter(Boolean).join(' ')}
    >
      {options.map((o) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-ui="segment"
            className="ui-segment"
            aria-checked={checked}
            aria-label={o['aria-label']}
            disabled={disabled || o.disabled}
            tabIndex={o.value === stop?.value ? 0 : -1}
            onClick={() => {
              if (!checked) onValueChange(o.value);
            }}
            onKeyDown={(e) => onKeyDown(e, o)}
            ref={(el) => {
              if (el) buttons.current.set(o.value, el);
              else buttons.current.delete(o.value);
            }}
          >
            {o.icon !== undefined && o.icon !== null && (
              <span className="ui-segment-icon" aria-hidden="true">
                {o.icon}
              </span>
            )}
            {o.label !== undefined && o.label !== null && (
              <span className="ui-segment-label">{o.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
