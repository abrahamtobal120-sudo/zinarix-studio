import type { ReactNode } from 'react';
import { Field, Switch, type FieldProps } from '../../ui';

/**
 * One row of Settings: its name, the help dimmed under it and the control on the right. A Field,
 * so the name labels the control and the help describes it.
 */
export function SettingRow({
  label,
  hint,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
  /** The control, or a function that spreads the Field's id and description onto it. */
  children: FieldProps['children'];
}) {
  return (
    <Field
      className={className ? `settings-field ${className}` : 'settings-field'}
      label={label}
      hint={hint}
    >
      {children}
    </Field>
  );
}

/** A setting that is on or off: a row with a switch. */
export function Toggle({
  label,
  hint,
  checked,
  disabled,
  className,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  className?: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <SettingRow
      label={label}
      hint={hint}
      className={className ? `settings-toggle ${className}` : 'settings-toggle'}
    >
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </SettingRow>
  );
}
