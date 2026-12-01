import type { CSSProperties, ReactNode } from 'react';
import { Modal } from '../ui/Modal';

export { focusables } from '../ui/Modal';

/**
 * The old name of the modal, kept so its callers do not change: a thin adapter over `Modal` from
 * `ui/`, which now owns the behavior (focus in and back, Tab trap, Esc, the stack of open modals,
 * the confirmation box on top).
 *
 * It keeps the markup the existing modals style: `.modal-backdrop` > `<div className={className}>`,
 * mounted in place and with nothing added inside (`bare`); each modal still draws its own title
 * and close button.
 * - Esc calls `onClose`, wherever the focus is (also on <body>).
 * - A click on the backdrop calls `onBackdrop` (default `onClose`; `null` = does nothing).
 */
export function ModalShell({
  onClose,
  onBackdrop,
  className,
  backdropClassName,
  labelledBy,
  label,
  describedBy,
  style,
  children,
}: {
  onClose: () => void;
  onBackdrop?: (() => void) | null;
  className?: string;
  backdropClassName?: string;
  /** id of the element that names the dialog (its title). */
  labelledBy?: string;
  /** Accessible name when there is no visible title. */
  label?: string;
  describedBy?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <Modal
      bare
      portal={false}
      onClose={onClose}
      onBackdrop={onBackdrop}
      className={className}
      backdropClassName={backdropClassName}
      labelledBy={labelledBy}
      label={label}
      describedBy={describedBy}
      style={style}
    >
      {children}
    </Modal>
  );
}
