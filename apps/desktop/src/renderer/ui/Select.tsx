import { forwardRef } from 'react';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import './fields.css';

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** The choices. `<option>` children work too. */
  options?: SelectOption[];
  /** Marks the value as wrong (red border, aria-invalid). */
  invalid?: boolean;
};

/**
 * The native <select> with the look of the other fields. `className` goes to the wrapper (it sets
 * the width); everything else, the ref included, goes to the <select>.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { options, invalid, className, children, ...rest },
  ref,
) {
  return (
    <span className={className ? `ui-select ${className}` : 'ui-select'}>
      <select
        ref={ref}
        data-ui="select"
        className="ui-select-el"
        aria-invalid={invalid || undefined}
        {...rest}
      >
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <span className="ui-select-arrow" aria-hidden="true" />
    </span>
  );
});
