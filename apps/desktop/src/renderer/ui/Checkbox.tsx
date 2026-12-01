import { forwardRef } from 'react';
import type { ChangeEvent, InputHTMLAttributes, ReactNode } from 'react';
import './fields.css';

export type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  /** Text beside the box. Leave it out inside a Field, or pass aria-label. */
  label?: ReactNode;
  /** Called with the new state, besides onChange. */
  onCheckedChange?: (checked: boolean) => void;
  /** Marks the value as wrong (red border, aria-invalid). */
  invalid?: boolean;
};

/** The native checkbox with the look of the other fields. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, invalid, className, onChange, onCheckedChange, ...rest },
  ref,
) {
  const input = (
    <input
      ref={ref}
      type="checkbox"
      data-ui="checkbox"
      className={!label && className ? `ui-checkbox ${className}` : 'ui-checkbox'}
      aria-invalid={invalid || undefined}
      {...rest}
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        onChange?.(e);
        onCheckedChange?.(e.target.checked);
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
