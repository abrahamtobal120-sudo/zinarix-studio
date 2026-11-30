// Success and error feedback (Rediseño F5.4.3): a short-lived flash state, a copy button that
// confirms with a mark that pops, and a check mark that draws itself.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { Icon } from '../components/Icon';
import { t } from '../i18n';
import './feedback.css';

export type FlashState = 'ok' | 'error';

/** How long a flash stays before the control goes back to how it was. */
export const FLASH_MS = 1200;

/**
 * `[state, trigger, key]`: `trigger('ok' | 'error')` sets the state for `ms` and then clears it.
 * Triggering again restarts the wait; `key` changes on every trigger, so an element keyed on it
 * plays its animation again.
 */
export function useFlash(
  ms: number = FLASH_MS,
): [FlashState | null, (s: FlashState) => void, number] {
  const [flash, setFlash] = useState<{ state: FlashState; n: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const count = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const trigger = useCallback(
    (state: FlashState) => {
      clearTimeout(timer.current);
      count.current += 1;
      setFlash({ state, n: count.current });
      timer.current = setTimeout(() => setFlash(null), ms);
    },
    [ms],
  );
  return [flash?.state ?? null, trigger, flash?.n ?? 0];
}

// Until the central announcer exists (F6.2.1), the feedback controls share one polite live
// region of their own, created the first time it is needed.
let liveRegion: HTMLElement | null = null;
let liveTimer: ReturnType<typeof setTimeout> | undefined;

/** Says `text` to screen readers without moving the focus. */
export function announceFeedback(text: string): void {
  if (typeof document === 'undefined') return;
  if (!liveRegion || !liveRegion.isConnected) {
    liveRegion = document.createElement('div');
    liveRegion.className = 'ui-sr-only ui-feedback-live';
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    document.body.appendChild(liveRegion);
  }
  const region = liveRegion;
  // Emptied first, so the same words said twice in a row are read twice.
  region.textContent = '';
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    region.textContent = text;
  }, 30);
}

/**
 * A check mark that draws itself with `stroke-dashoffset` (for saved, committed, exported).
 * With reduced motion it is simply shown.
 */
export function SuccessCheck({
  size = 16,
  className,
  label,
}: {
  size?: number;
  className?: string;
  /** Accessible name; without it the mark is decorative. */
  label?: string;
}) {
  return (
    <svg
      className={`ui-success-check${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path
        className="ui-success-check-path"
        d="M5 12.5l4.5 4.5L19 7.5"
        pathLength={1}
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export type CopyButtonProps = {
  /** What is copied: the text, or a function that returns it when the button is pressed. */
  text: string | (() => string);
  /** Name and visible text while idle. Defaults to "Copy". */
  label?: string;
  /** Shows the label next to the icon; without it the label is only the accessible name. */
  showLabel?: boolean;
  /** Class of the label span, so a container can hide it when it is narrow. */
  labelClassName?: string;
  iconSize?: number;
  className?: string;
  title?: string;
  /** Called after the text reached the clipboard. */
  onCopied?: () => void;
};

/**
 * Copies text. On success the icon becomes a mark that pops, the name and the visible text
 * become "Copied" and screen readers hear it; on failure the button shakes and says so. After
 * 1.2 s it goes back to how it was.
 */
export function CopyButton({
  text,
  label,
  showLabel = false,
  labelClassName,
  iconSize = 13,
  className,
  title,
  onCopied,
}: CopyButtonProps) {
  const [state, flash, key] = useFlash();
  const idle = label ?? t('copy');
  const name = state === 'ok' ? t('copied') : state === 'error' ? t('copyFailed') : idle;
  const copy = async (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const value = typeof text === 'function' ? text() : text;
    try {
      await navigator.clipboard.writeText(value);
      flash('ok');
      announceFeedback(t('copied'));
      onCopied?.();
    } catch {
      flash('error');
      announceFeedback(t('copyFailed'));
    }
  };
  return (
    <button
      type="button"
      className={`ui-copy-btn${state ? ` is-${state}` : ''}${className ? ` ${className}` : ''}`}
      // Also the name when a narrow bar hides the visible label.
      title={title ?? name}
      aria-label={showLabel ? undefined : name}
      data-feedback={state ?? undefined}
      onClick={(e) => void copy(e)}
    >
      {/* The button itself never remounts (it keeps the focus); its content does, so the
          mark pops and the shake plays again on every press. */}
      <span key={key} className={`ui-copy-body${state === 'error' ? ' m-shake' : ''}`}>
        <span className="ui-copy-icon" aria-hidden="true">
          {state === 'ok' ? (
            <span className="ui-copy-mark m-pop">
              <SuccessCheck size={iconSize} />
            </span>
          ) : (
            <Icon name={state === 'error' ? 'warning' : 'copy'} size={iconSize} />
          )}
        </span>
        {showLabel && <span className={labelClassName}>{name}</span>}
      </span>
    </button>
  );
}
