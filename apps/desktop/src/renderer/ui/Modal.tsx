import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { IconButton } from './Button';
import { portalContainer } from './portal';
import './modal.css';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Focusable elements inside `root`, in DOM order, skipping hidden ones. */
export function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]'),
  );
}

// Open modals, innermost last: only the top one answers Esc and traps Tab.
const stack: object[] = [];

export type ModalSize = 'sm' | 'md' | 'lg' | 'full';

export type ModalProps = {
  onClose: () => void;
  /** Visible title, drawn as an <h2> in the header. It names the dialog. */
  title?: ReactNode;
  /** Text under the title, wired with aria-describedby. */
  description?: ReactNode;
  size?: ModalSize;
  /** Esc and a click on the backdrop close the modal. Default true. */
  dismissable?: boolean;
  /** Row of actions at the bottom. */
  footer?: ReactNode;
  /** Click on the backdrop. Default: `onClose` when dismissable. `null`: does nothing. */
  onBackdrop?: (() => void) | null;
  /** Class of the box (with `bare`, the only one it gets). */
  className?: string;
  backdropClassName?: string;
  /** id of the element that names the dialog, when the title is drawn by the caller. */
  labelledBy?: string;
  /** Accessible name when there is no visible title. */
  label?: string;
  describedBy?: string;
  style?: CSSProperties;
  /**
   * No header, close button, body or footer: the box is just `<div className>` around the
   * children. This is what ModalShell uses, so each old modal keeps its own markup and CSS.
   */
  bare?: boolean;
  /** Mount in the shared #ui-portal (default) or in place (`false`). */
  portal?: boolean;
  children?: ReactNode;
};

/**
 * The one modal of the app (role="dialog", aria-modal). It is open while mounted.
 * - Remembers the focused element when it opens and gives the focus back when it closes.
 * - Focuses the first control (unless a child already took the focus with autoFocus).
 * - Tab / Shift+Tab stay inside the dialog.
 * - Esc calls `onClose`, wherever the focus is (also on <body>), unless a child handled the key.
 * - A click on the backdrop calls `onBackdrop` (default `onClose`; `null` = does nothing).
 * - With several modals open, only the top one answers the keyboard.
 * - While a confirmation (`.confirm-dialog`) is open on top, the keys belong to it.
 *
 * The focus and keyboard handling is the one ModalShell always had, not Radix' Dialog: a Radix
 * modal traps the focus, turns off pointer events and hides everything outside it, which breaks
 * the confirmation box drawn above it, and it takes Esc in the capture phase, before a field
 * inside the modal can use Esc for itself (cancel an inline edit, clear a search).
 */
export function Modal({
  onClose,
  title,
  description,
  size = 'md',
  dismissable = true,
  footer,
  onBackdrop,
  className,
  backdropClassName,
  labelledBy,
  label,
  describedBy,
  style,
  bare = false,
  portal = true,
  children,
}: ModalProps) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  // Read during the first render, before any autoFocus child moves the focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  const escape = useEffectEvent(() => {
    if (dismissable) onClose();
  });
  const firstFocus = useEffectEvent((root: HTMLElement): HTMLElement => {
    const items = focusables(root);
    if (bare) return items[0] ?? root;
    // The close button is the last resort: the content comes first.
    return items.find((el) => !el.hasAttribute('data-modal-close')) ?? root;
  });

  useEffect(() => {
    const me = {};
    stack.push(me);
    const root = box.current;
    if (root && !root.contains(document.activeElement)) firstFocus(root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me || e.defaultPrevented) return;
      // The confirmation dialog on top handles its own keys.
      if (document.querySelector('.confirm-dialog')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        escape();
        return;
      }
      if (e.key !== 'Tab' || !box.current) return;
      const items = focusables(box.current);
      if (!items.length) {
        e.preventDefault();
        box.current.focus();
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const inside = !!active && box.current.contains(active);
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (!inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === box.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      // Back to where the user was (if it is still there).
      if (before && before.isConnected && before !== document.body) before.focus();
    };
  }, [before]);

  const backdrop = onBackdrop === undefined ? (dismissable ? onClose : null) : onBackdrop;
  const nameId = labelledBy ?? (!bare && title ? titleId : undefined);
  const describeId = describedBy ?? (!bare && description ? descId : undefined);
  const boxClass = bare
    ? className
    : ['ui-modal', `ui-modal-${size}`, className].filter(Boolean).join(' ');
  const backdropClass = [
    'modal-backdrop',
    'ui-modal-backdrop',
    // A caller with its own backdrop class also decides where the box sits.
    !backdropClassName && 'ui-modal-backdrop-top',
    !bare && size === 'full' && 'ui-modal-backdrop-full',
    backdropClassName,
  ]
    .filter(Boolean)
    .join(' ');

  const node = (
    <div className={backdropClass} onMouseDown={() => backdrop?.()}>
      <div
        ref={box}
        className={boxClass}
        style={{ outline: 'none', ...style }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={nameId}
        aria-label={nameId ? undefined : label}
        aria-describedby={describeId}
        tabIndex={-1}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
      >
        {bare ? (
          children
        ) : (
          <>
            <header className="ui-modal-head">
              <div className="ui-modal-heading">
                {title ? (
                  <h2 id={titleId} className="ui-modal-title">
                    {title}
                  </h2>
                ) : null}
                {description ? (
                  <p id={descId} className="ui-modal-desc">
                    {description}
                  </p>
                ) : null}
              </div>
              <IconButton
                aria-label={t('close')}
                className="ui-modal-close"
                data-modal-close=""
                size="sm"
                icon={<CloseIcon />}
                onClick={onClose}
              />
            </header>
            <div className="ui-modal-body">{children}</div>
            {footer ? <footer className="ui-modal-foot">{footer}</footer> : null}
          </>
        )}
      </div>
    </div>
  );

  const container = portal ? portalContainer() : undefined;
  return container ? createPortal(node, container) : node;
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M2 2l8 8M10 2l-8 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
