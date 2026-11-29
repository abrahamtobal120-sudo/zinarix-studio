import type { ReactNode } from 'react';
import type { ToolDecision } from '../../../shared/api';
import { t } from '../../i18n';
import { Badge, Button, Tooltip } from '../../ui';
import { Icon } from '../Icon';

/**
 * Approve / Always / Deny for one action the AI wants to take. The same row is used by the tool
 * card of the chat and by the approvals of the background tasks (B-01). It only draws the choice:
 * what is being approved, and what "always" covers, is decided by the caller and by main.
 */
export function ApprovalRow({
  onDecide,
  always,
  risk,
  hint,
  alert = false,
  label,
  className,
}: {
  onDecide: (d: ToolDecision) => void;
  /** The "always" button. Left out when that choice is not offered (high-risk actions). */
  always?: { label: string; tooltip?: string };
  /** Shown as text and icon, never only as a colour. */
  risk?: 'medium' | 'high';
  /** Text after the buttons, such as which keys answer. */
  hint?: ReactNode;
  /** Announce the row when it appears (the chat does; the tasks list has its own title). */
  alert?: boolean;
  /** Name of the group for screen readers. */
  label?: string;
  className?: string;
}) {
  const alwaysBtn = always && (
    <Button size="sm" className="approval-always" onClick={() => onDecide('always')}>
      {always.label}
    </Button>
  );
  return (
    <div
      className={`tool-actions approval-row${className ? ` ${className}` : ''}`}
      role={alert ? 'alert' : 'group'}
      aria-label={label ?? t('approve')}
    >
      {risk && (
        <Badge
          tone={risk === 'high' ? 'danger' : 'warn'}
          icon={<Icon name={risk === 'high' ? 'shield' : 'warning'} size={12} />}
          className="approval-risk"
        >
          {risk === 'high' ? t('riskHigh') : t('riskMedium')}
        </Badge>
      )}
      <Button
        size="sm"
        variant="primary"
        className="approval-approve"
        start={<Icon name="check" size={14} />}
        onClick={() => onDecide('approve')}
      >
        {t('approve')}
      </Button>
      {alwaysBtn && always?.tooltip ? (
        <Tooltip content={always.tooltip}>{alwaysBtn}</Tooltip>
      ) : (
        alwaysBtn
      )}
      <Button
        size="sm"
        className="approval-deny"
        start={<Icon name="x" size={14} />}
        onClick={() => onDecide('deny')}
      >
        {t('reject')}
      </Button>
      {hint && <span className="approval-hint">{hint}</span>}
    </div>
  );
}
