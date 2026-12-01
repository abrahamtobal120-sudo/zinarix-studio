import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import {
  animate,
  canAnimate,
  motionDistance,
  motionMs,
  reducedMotion,
  usePresence,
} from '../motion';
import { IconButton } from './Button';
import { portalContainer } from './portal';
import './modal.css';
import { returnFocus } from './focusReturn';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Focusable elements inside `root`, in DOM order, skipping hidden ones. */
export function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]'),
  );
}

/**
 * Where the focus goes back to: `el` itself, or, for an item of a (sub)menu, the button that
 * opened the outermost menu (the item and its menu unmount when the dialog opens).
 */
function menuTrigger(el: HTMLElement | null): HTMLElement | null {
  let at = el;
  for (let i = 0; i < 4 && at; i++) {
    const menu = at.closest<HTMLElement>('[role="menu"]');
    if (!menu) return at;
    const by = menu.getAttribute('aria-labelledby');
    const trigger =
      (by && document.getElementById(by)) ||
      (menu.id && document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`));
    if (!trigger) return at;
    at = trigger as HTMLElement;
  }
  return at;
}

// Open modals, innermost last: only the top one answers Esc and traps Tab.
const stack: object[] = [];

/** True while a Modal is open: a window-level shortcut handler leaves the keys to it. */
export function modalOpen(): boolean {
  return stack.length > 0;
}

export type ModalSize = 'sm' | 'md' | 'lg' | 'full';
/** `studio`: a dialog of Video Studio, above the studio (--z-vs-dialog) and mounted inside it. */
export type ModalLayer = 'app' | 'studio';

/** How long the way out lasts: 70 % of the box' entry, or a short fade with reduced motion. */
export function modalExitMs(): number {
  return reducedMotion() ? motionMs('micro') : Math.round(motionMs('medium') * 0.7);
}

/**
 * F5.2.3b: the way out. The veil fades (the box inside fades with it) while the box sinks and
 * shrinks back to where it came from. Both stay as they end (`fill: forwards`) until removed.
 * The veil stops answering the pointer and the keyboard at once: leaving never blocks a click.
 * With reduced motion animate() keeps only the fade, in --motion-micro.
 */
function playExit(veil: HTMLElement, box: HTMLElement | null): Promise<void> {
  veil.dataset.state = 'closed';
  veil.setAttribute('aria-hidden', 'true');
  veil.inert = true;
  veil.style.pointerEvents = 'none';
  const ms = Math.round(motionMs('medium') * 0.7);
  const opts = { duration: ms, easing: 'exit', fill: 'forwards' } as const;
  const away = `translateY(${motionDistance()}px) scale(0.96)`;
  return Promise.all([
    animate(veil, [{ opacity: 1 }, { opacity: 0 }], opts),
    animate(box, [{ transform: 'none' }, { transform: away }], opts),
  ]).then(() => {});
}

export type ModalProps = {
  onClose: () => void;
  /** Visible title, drawn as an <h2> in the header. It names the dialog. */
  title?: ReactNode;
  /** Text under the title, wired with aria-describedby. */
  description?: ReactNode;
  size?: ModalSize;
  /** Esc and a click on the backdrop close the modal. Default true. */
  dismissable?: boolean;
  /** Esc. Default: `onClose`. The close button and the backdrop still call `onClose`. */
  onEscape?: () => void;
  /** `alertdialog`: a question that interrupts (a confirmation). Default `dialog`. */
  role?: 'dialog' | 'alertdialog';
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
  /** Keys pressed inside the box, before the modal's own Esc and Tab (which listen on document). */
  onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  /**
   * No header, close button, body or footer: the box is just `<div className>` around the
   * children. This is what ModalShell uses, so each old modal keeps its own markup and CSS.
   */
  bare?: boolean;
  /**
   * `studio` puts the veil on --z-vs-dialog, above Video Studio and under its confirmations and
   * toasts. It also mounts in place by default, so the dialog hides with the studio.
   */
  layer?: ModalLayer;
  /** Mount in the shared #ui-portal (default; in place with `layer="studio"`) or in place (`false`). */
  portal?: boolean;
  /**
   * Default true. A caller that keeps the Modal mounted and passes `false` gets the way out
   * played before it unmounts. A caller that simply stops rendering it gets the same way out.
   */
  open?: boolean;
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
 * - Closing plays a short way out (F5.2.3b) on an inert, hidden copy of the veil; the focus goes
 *   back and the keys are released at once, not when the animation ends.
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
  onEscape,
  role = 'dialog',
  footer,
  onBackdrop,
  className,
  backdropClassName,
  labelledBy,
  label,
  describedBy,
  style,
  onKeyDown,
  bare = false,
  layer = 'app',
  portal = layer !== 'studio',
  open = true,
  children,
}: ModalProps) {
  const { mounted, state } = usePresence(open, modalExitMs());
  const isOpen = state === 'open';
  const veil = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  // Read during the first render, before any autoFocus child moves the focus. Opened from a
  // menu item, that item is about to unmount: the way back is the button that opened the menu.
  const [before] = useState(() => menuTrigger(document.activeElement as HTMLElement | null));
  const escape = useEffectEvent(() => {
    if (dismissable) (onEscape ?? onClose)();
  });
  const firstFocus = useEffectEvent((root: HTMLElement): HTMLElement => {
    const items = focusables(root);
    if (bare) return items[0] ?? root;
    // The close button is the last resort: the content comes first.
    return items.find((el) => !el.hasAttribute('data-modal-close')) ?? root;
  });

  useEffect(() => {
    if (!isOpen) return;
    const me = {};
    stack.push(me);
    const root = box.current;
    if (root && !root.contains(document.activeElement)) firstFocus(root).focus();
    // A menu that opened this dialog gives the focus back to its trigger when it closes, in a
    // timeout of its own (Radix FocusScope), after the line above: take it back once.
    const reclaim = window.setTimeout(() => {
      const active = document.activeElement;
      if (root?.isConnected && (!active || active === before || active === document.body))
        if (!root.contains(active)) firstFocus(root).focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me || e.defaultPrevented) return;
      // The confirmation dialog on top handles its own keys (unless this modal is that one).
      const confirm = document.querySelector('.confirm-dialog');
      if (confirm && !box.current?.contains(confirm)) return;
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
      window.clearTimeout(reclaim);
      document.removeEventListener('keydown', onKey);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      // Back to where the user was (if it is still there).
      if (before && before.isConnected && before !== document.body) returnFocus(before);
    };
  }, [before, isOpen]);

  // open={false}: play the way out on the mounted nodes; usePresence unmounts when it is over.
  // Opening again before that drops the half-played exit.
  useLayoutEffect(() => {
    const v = veil.current;
    if (!v) return;
    if (!isOpen) {
      void playExit(v, box.current);
      return;
    }
    for (const el of [v, box.current]) el?.getAnimations?.().forEach((a) => a.cancel());
    v.removeAttribute('data-state');
    v.removeAttribute('aria-hidden');
    v.inert = false;
    v.style.pointerEvents = '';
  }, [isOpen]);

  // The caller stopped rendering the Modal while it was open: React has just removed the veil
  // from the page. Put that same node back, hidden and inert, play the way out, and remove it.
  // Layout cleanup (not a passive one) so nothing is painted in between; checked a microtask
  // later so StrictMode's rehearsal unmount, which leaves the node in place, does nothing.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const v = veil.current;
    const b = box.current;
    const parent = v?.parentNode;
    if (!v || !parent || !canAnimate()) return;
    return () => {
      const next = v.nextSibling;
      queueMicrotask(() => {
        if (v.isConnected || !parent.isConnected) return;
        // The copy must not answer for the dialog: no role, no ids that a new one may reuse.
        b?.removeAttribute('role');
        for (const el of v.querySelectorAll('[id]')) el.removeAttribute('id');
        playExit(v, b).then(
          () => v.remove(),
          () => v.remove(),
        );
        parent.insertBefore(v, next && next.parentNode === parent ? next : null);
      });
    };
  }, [isOpen]);

  if (!mounted) return null;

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
    layer === 'studio' && 'ui-modal-backdrop-studio',
    backdropClassName,
  ]
    .filter(Boolean)
    .join(' ');

  const node = (
    <div
      ref={veil}
      className={backdropClass}
      onMouseDown={() => (isOpen ? backdrop?.() : undefined)}
    >
      <div
        ref={box}
        className={boxClass}
        style={{ outline: 'none', ...style }}
        role={role}
        aria-modal="true"
        aria-labelledby={nameId}
        aria-label={nameId ? undefined : label}
        aria-describedby={describeId}
        tabIndex={-1}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onKeyDown={onKeyDown}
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
              <ModalCloseButton className="ui-modal-close" onClick={onClose} />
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

/**
 * The close button of Modal (×, "Cerrar"). Modals that draw their own markup (ModalShell) use it
 * too, with `corner` to pin it to the top right of the box, so there is one close button (B-05).
 */
export function ModalCloseButton({
  onClick,
  disabled,
  className,
  corner = false,
}: {
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  /** Pinned to the top right corner of a box with its own layout. */
  corner?: boolean;
}) {
  return (
    <IconButton
      aria-label={t('close')}
      className={[corner && 'ui-modal-corner-close', className].filter(Boolean).join(' ')}
      data-modal-close=""
      size="sm"
      icon={<CloseIcon />}
      disabled={disabled}
      onClick={onClick}
    />
  );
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
