import { forwardRef, useState } from 'react';
import type { ChangeEvent, InputHTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import './fields.css';

export type SwitchProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> & {
  /** Text beside the switch. Leave it out inside a Field, or pass aria-label. */
  label?: ReactNode;
  /** Called with the new state, besides onChange. */
  onCheckedChange?: (checked: boolean) => void;
  /** Marks the value as wrong (aria-invalid). */
  invalid?: boolean;
};

/**
 * An on/off switch: the native checkbox with role="switch". Works controlled (`checked`) or not
 * (`defaultChecked`); aria-checked always mirrors the state.
 */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(function Switch(
  {
    label,
    invalid,
    className,
    checked,
    defaultChecked,
    onChange,
    onCheckedChange,
    onKeyDown,
    onKeyUp,
    ...rest
  },
  ref,
) {
  const [inner, setInner] = useState(!!defaultChecked);
  const on = checked ?? inner;
  const input = (
    <input
      ref={ref}
      type="checkbox"
      role="switch"
      data-ui="switch"
      className={!label && className ? `ui-switch ${className}` : 'ui-switch'}
      aria-checked={on}
      aria-invalid={invalid || undefined}
      checked={checked}
      defaultChecked={checked === undefined ? defaultChecked : undefined}
      {...rest}
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        setInner(e.target.checked);
        onChange?.(e);
        onCheckedChange?.(e.target.checked);
      }}
      // Space toggles on key down, once per press. The native toggle (on key up) is cancelled so
      // the two never add up.
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        if (e.key !== ' ' || e.defaultPrevented) return;
        e.preventDefault();
        if (!e.repeat) e.currentTarget.click();
      }}
      onKeyUp={(e: KeyboardEvent<HTMLInputElement>) => {
        onKeyUp?.(e);
        if (e.key === ' ') e.preventDefault();
      }}
    />
  );
  if (!label) return input;
  return (
    <label className={className ? `ui-check ${className}` : 'ui-check'}>
      {input}
      <span className="ui-check-label">{label}</span>
    </label>
  );
});
