import './feedback.css';

export type SpinnerSize = 'sm' | 'md' | 'lg';

/**
 * A turning ring for work without a known length. With `label` it is a role="status" that screen
 * readers announce; without it, it is decoration and whoever draws it says what is loading.
 */
export function Spinner({
  size = 'md',
  label,
  className,
}: {
  size?: SpinnerSize;
  /** Text for screen readers, such as "Loading files…". */
  label?: string;
  className?: string;
}) {
  const ring = `ui-spinner ui-spinner-${size}`;
  if (!label) {
    return (
      <span
        data-ui="spinner"
        className={className ? `${ring} ${className}` : ring}
        aria-hidden="true"
      />
    );
  }
  return (
    <span
      data-ui="spinner"
      role="status"
      className={className ? `ui-spinner-status ${className}` : 'ui-spinner-status'}
    >
      <span className={ring} aria-hidden="true" />
      <span className="ui-sr-only">{label}</span>
    </span>
  );
}
