import './feedback.css';

export type ProgressBarProps = {
  /** From 0 to 1. Leave it out (or pass null) while the length of the work is unknown. */
  value?: number | null;
  /** The accessible name: what is advancing. */
  label: string;
  /** `sm` is a hairline for tight rows; `md` is the default. */
  size?: 'sm' | 'md';
  className?: string;
};

/**
 * A progress bar. The fill is as wide as the track and is scaled with `transform: scaleX()`, so
 * advancing never triggers layout. Screen readers get the value as a whole percentage.
 */
export function ProgressBar({ value, label, size = 'md', className }: ProgressBarProps) {
  const known = typeof value === 'number' && Number.isFinite(value);
  const v = known ? Math.min(1, Math.max(0, value)) : 0;
  return (
    <div
      data-ui="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(v * 100) : undefined}
      className={[
        'ui-progress',
        `ui-progress-${size}`,
        !known && 'is-indeterminate',
        v >= 1 && 'is-complete',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span
        className="ui-progress-fill"
        style={known ? { transform: `scaleX(${v})` } : undefined}
      />
    </div>
  );
}
