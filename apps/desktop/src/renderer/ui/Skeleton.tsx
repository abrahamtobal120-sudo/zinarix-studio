import type { CSSProperties } from 'react';
import './panel.css';

/** `text` is a line of text, `row` a list row, `card` a block and `avatar` a circle. */
export type SkeletonVariant = 'text' | 'row' | 'card' | 'avatar';

/** Placeholder while something loads. Screen readers skip it: the caller says "loading". */
export function Skeleton({
  variant = 'text',
  width,
  height,
  radius,
  lines = 1,
  className,
}: {
  variant?: SkeletonVariant;
  width?: number | string;
  /** Defaults to the height of the variant (12 px for `text`). */
  height?: number | string;
  radius?: string;
  /** How many to stack. With `text`, more than one draws a paragraph whose last line is shorter. */
  lines?: number;
  className?: string;
}) {
  const n = Math.max(1, Math.floor(lines));
  const style = (last: boolean): CSSProperties => ({
    width: variant === 'text' && last && n > 1 ? '60%' : width,
    height,
    borderRadius: radius,
  });
  return (
    <span
      className={className ? `ui-skeleton-group ${className}` : 'ui-skeleton-group'}
      aria-hidden="true"
    >
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`ui-skeleton ui-skeleton-${variant}`} style={style(i === n - 1)} />
      ))}
    </span>
  );
}
