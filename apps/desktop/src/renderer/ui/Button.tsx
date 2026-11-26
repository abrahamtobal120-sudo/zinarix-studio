import { forwardRef } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Tooltip } from './Tooltip';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  /** Defaults to "button", so a Button inside a <form> never submits by accident. */
  type?: 'button' | 'submit' | 'reset';
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * Shows a spinner, sets aria-busy and swallows clicks. The button is not `disabled`, so it keeps
   * the keyboard focus while the work runs.
   */
  loading?: boolean;
  /** For toggle buttons: sets aria-pressed. Leave undefined on plain buttons. */
  pressed?: boolean;
  /** Icon or other node before the label. */
  start?: ReactNode;
};

function cls(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    pressed,
    start,
    className,
    children,
    type = 'button',
    onClick,
    ...rest
  },
  ref,
) {
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      // Also stops a type="submit" button from sending its form twice.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onClick?.(e);
  };
  return (
    <button
      ref={ref}
      type={type}
      data-ui="button"
      className={cls(
        'ui-btn',
        `ui-btn-${variant}`,
        `ui-btn-${size}`,
        loading && 'is-loading',
        className,
      )}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      aria-pressed={pressed}
      {...rest}
      onClick={handleClick}
    >
      {loading ? <span className="ui-spinner" aria-hidden="true" /> : start}
      {children !== undefined && children !== null && (
        <span className="ui-btn-label">{children}</span>
      )}
    </button>
  );
});

/** The accessible name: `aria-label`, or `label` (the older spelling). One of the two is required. */
type IconButtonName =
  { 'aria-label': string; label?: string } | { label: string; 'aria-label'?: undefined };

export type IconButtonProps = Omit<ButtonProps, 'children' | 'start' | 'aria-label'> &
  IconButtonName & {
    icon: ReactNode;
    /** Extra text for the tooltip, such as the shortcut. */
    hint?: ReactNode;
  };

/**
 * A square button with only an icon, at least --target-min wide and tall. Its name is mandatory
 * (the compiler enforces it) and doubles as the tooltip.
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, 'aria-label': ariaLabel, icon, hint, variant = 'ghost', className, ...rest },
  ref,
) {
  const name = ariaLabel ?? label ?? '';
  return (
    <Tooltip
      content={
        hint ? (
          <>
            {name} {hint}
          </>
        ) : (
          name
        )
      }
    >
      <Button
        ref={ref}
        variant={variant}
        aria-label={name}
        className={cls('ui-icon-btn', className)}
        start={icon}
        {...rest}
      />
    </Tooltip>
  );
});
