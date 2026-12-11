import type { ReactNode } from 'react';
import { t } from '../i18n';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { Skeleton } from './Skeleton';
import './panel.css';

export type PanelStateProps =
  | {
      kind: 'loading';
      /** How many skeleton rows to draw. Defaults to 3. */
      rows?: number;
      /** Text for screen readers. Defaults to "Loading…". */
      label?: string;
      className?: string;
    }
  | {
      kind: 'empty';
      icon?: ReactNode;
      title: ReactNode;
      hint?: ReactNode;
      /** Usually one Button. */
      action?: ReactNode;
      className?: string;
    }
  | {
      kind: 'error';
      /** What failed, in plain words. */
      message: ReactNode;
      /** Technical text (the error itself), folded until the user opens it. */
      detail?: ReactNode;
      /** Draws the "Retry" button. */
      onRetry?: () => void;
      /** What else the user can do about it (install the missing tool, say), after "Retry". */
      action?: ReactNode;
      className?: string;
    };

function cls(base: string, extra?: string): string {
  return extra ? `${base} ${extra}` : base;
}

// Our own drawing (a triangle with an exclamation mark): the state never depends on color alone.
function ErrorIcon() {
  return (
    <svg
      className="ui-panel-error-icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="M12 3 2 21h20z" />
      <path d="M12 10v5" />
      <path d="M12 18v.5" />
    </svg>
  );
}

/**
 * The three states of a panel that has no content to show yet: loading (a skeleton), empty (icon,
 * sentence and action) and error (message, "Retry" and role="alert"). A failure is never drawn as
 * the empty state.
 */
export function PanelState(props: PanelStateProps) {
  if (props.kind === 'loading') {
    return (
      <div
        role="status"
        data-ui="panel-state"
        className={cls('ui-panel-state ui-panel-loading', props.className)}
      >
        <span className="ui-sr-only">{props.label ?? t('loading')}</span>
        <Skeleton variant="row" lines={props.rows ?? 3} />
      </div>
    );
  }
  if (props.kind === 'empty') {
    return (
      <EmptyState
        className={cls('ui-panel-state', props.className)}
        icon={props.icon}
        title={props.title}
        hint={props.hint}
        action={props.action}
      />
    );
  }
  return (
    <div
      role="alert"
      data-ui="panel-state"
      className={cls('ui-panel-state ui-panel-error', props.className)}
    >
      <ErrorIcon />
      <div className="ui-panel-error-message">{props.message}</div>
      {props.detail !== undefined && props.detail !== null && props.detail !== '' && (
        <details className="ui-panel-error-detail">
          <summary>{t('uiPanelDetails')}</summary>
          <pre>{props.detail}</pre>
        </details>
      )}
      {props.onRetry && (
        <Button className="ui-panel-error-retry" onClick={props.onRetry}>
          {t('panelRetry')}
        </Button>
      )}
      {props.action}
    </div>
  );
}
