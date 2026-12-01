import type { ReactNode } from 'react';
import './feedback.css';

/** `accent` is kept for existing callers; new code picks one of the five state tones. */
export type BadgeTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'accent';

export function Badge({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: BadgeTone;
  /** Drawn before the text, so the state does not depend on color alone. */
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={`ui-badge ui-badge-${tone}${className ? ` ${className}` : ''}`}>
      {icon !== undefined && icon !== null && icon !== false && (
        <span className="ui-badge-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
}
