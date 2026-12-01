import type { ReactNode } from 'react';
import './panel.css';

/** An icon, a title, a line of text and one action, centered in the free space. */
export function EmptyState({
  icon,
  title,
  hint,
  children,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  /** The line under the title. `children` does the same and wins when both are given. */
  hint?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const text = children ?? hint;
  return (
    <div className={className ? `ui-empty ${className}` : 'ui-empty'}>
      {icon && (
        <div className="ui-empty-icon" aria-hidden="true">
          {icon}
        </div>
      )}
      <div className="ui-empty-title">{title}</div>
      {text && <div className="ui-empty-text">{text}</div>}
      {action && <div className="ui-empty-action">{action}</div>}
    </div>
  );
}
