import { cloneElement, forwardRef, isValidElement, useId } from 'react';
import type { InputHTMLAttributes, ReactElement, ReactNode, TextareaHTMLAttributes } from 'react';
import './fields.css';

export type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** Marks the value as wrong (red border, aria-invalid). */
  invalid?: boolean;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      data-ui="input"
      className={className ? `ui-input ${className}` : 'ui-input'}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
});

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean };

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, className, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      data-ui="input"
      className={className ? `ui-input ui-textarea ${className}` : 'ui-input ui-textarea'}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
});

/** What Field hands to its control when the child is a function. */
export type FieldControlProps = { id: string; 'aria-describedby'?: string; invalid: boolean };

export type FieldProps = {
  label: ReactNode;
  /** Help text under the control. */
  hint?: ReactNode;
  /** Older name of `hint`; both work. */
  help?: ReactNode;
  /** Error text: shown under the control, announced, and marks the control aria-invalid. */
  error?: ReactNode;
  className?: string;
  /**
   * The control. Either one element (`<Field label="Nombre"><Input /></Field>`), which gets `id`,
   * `aria-describedby` and `aria-invalid`, or a function that spreads them itself:
   * `{(p) => <Input {...p} />}`.
   */
  children: ReactElement | ((props: FieldControlProps) => ReactNode);
};

/** Label + control + hint + error, wired with htmlFor, aria-describedby and aria-invalid. */
export function Field({ label, hint, help, error, className, children }: FieldProps) {
  const id = useId();
  const hintText = hint ?? help;
  const hintId = hintText ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  let control: ReactNode;
  if (typeof children === 'function') {
    control = children({ id, 'aria-describedby': describedBy, invalid: !!error });
  } else if (isValidElement<Record<string, unknown>>(children)) {
    const own = children.props;
    control = cloneElement(children, {
      // An id the caller set wins, so its own references keep working.
      id: (own.id as string | undefined) ?? id,
      'aria-describedby':
        [own['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined,
      'aria-invalid': error ? true : own['aria-invalid'],
    });
  } else {
    control = children;
  }
  const controlId =
    typeof children !== 'function' && isValidElement<{ id?: string }>(children)
      ? (children.props.id ?? id)
      : id;
  return (
    <div className={className ? `ui-field ${className}` : 'ui-field'}>
      <label className="ui-field-label" htmlFor={controlId}>
        {label}
      </label>
      {control}
      {hintText && (
        <div className="ui-field-help" id={hintId}>
          {hintText}
        </div>
      )}
      {error && (
        <div className="ui-field-error" id={errorId} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
