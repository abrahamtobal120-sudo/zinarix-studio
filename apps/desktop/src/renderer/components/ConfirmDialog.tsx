import type { KeyboardEvent } from 'react';
import { answerConfirm, useConfirmRequest } from '../confirm';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * The in-app confirmation dialog (see `confirmDialog`), rendered once at the app root, on `Modal`
 * with role="alertdialog": its title names it and the question describes it. Esc cancels, Enter
 * confirms, Tab stays inside the dialog, and the focus goes back to where it was once answered.
 */
export function ConfirmDialog() {
  const req = useConfirmRequest();

  if (!req) return null;
  const answer = (ok: boolean) => answerConfirm(req.id, ok);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dialog = e.currentTarget;
    // The app's shortcuts do not run behind the dialog.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      answer(false);
      return;
    }
    // Enter confirms; on a focused button it presses that button (Cancel cancels).
    // With danger, Enter only works on a button: confirming needs focusing it on purpose.
    if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      if (!req.danger) answer(true);
      return;
    }
    if (e.key === 'Tab') {
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])'));
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey
        ? i <= 0
          ? items.length - 1
          : i - 1
        : i === -1 || i === items.length - 1
          ? 0
          : i + 1;
      e.preventDefault();
      items[next]!.focus();
    }
  };

  return (
    <Modal
      key={req.id}
      role="alertdialog"
      size="sm"
      portal={false}
      className="confirm-dialog"
      backdropClassName="confirm-backdrop"
      title={req.title ?? t('confirmTitle')}
      describedBy={`confirm-msg-${req.id}`}
      onClose={() => answer(false)}
      onKeyDown={onKeyDown}
      footer={
        <>
          {/* A destructive action starts on Cancel, so a reflex Enter does not confirm it. */}
          <Button autoFocus={!!req.danger} onClick={() => answer(false)}>
            {req.cancelLabel ?? t('cancel')}
          </Button>
          <Button
            autoFocus={!req.danger}
            variant={req.danger ? 'danger' : 'primary'}
            onClick={() => answer(true)}
          >
            {req.okLabel ?? t('accept')}
          </Button>
        </>
      }
    >
      <div className="confirm-message" id={`confirm-msg-${req.id}`}>
        {req.message}
      </div>
    </Modal>
  );
}
