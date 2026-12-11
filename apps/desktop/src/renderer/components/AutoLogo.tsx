import { useId } from 'react';

/**
 * The mark of "Auto" (the model that picks the model): a tile in the Varen blue → cyan
 * gradient with a white "A" drawn as a chevron (the brand's V turned up), a light-cyan bar
 * (the routes that merge into one choice) and a four-point spark for the smart choice.
 */
export function AutoLogo({ size = 24, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const bg = `auto-bg-${id}`;
  const shine = `auto-shine-${id}`;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={bg} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#1f3fc4" />
          <stop offset="0.55" stopColor="#1f7ce5" />
          <stop offset="1" stopColor="#00d0f8" />
        </linearGradient>
        <radialGradient id={shine} cx="0.25" cy="0.15" r="0.8">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="0.6" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="48" height="48" rx="13" fill={`url(#${bg})`} />
      <rect width="48" height="48" rx="13" fill={`url(#${shine})`} />
      {/* The "A": a chevron pointing up. */}
      <path
        d="M11 37 L22 12.5 L33 37"
        fill="none"
        stroke="#ffffff"
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Its bar: routes that merge into one. */}
      <path d="M17 28.4 H27" stroke="#9be4fc" strokeWidth="4" strokeLinecap="round" />
      {/* The spark. */}
      <path
        d="M36 6.5 C36.7 10.6 37.4 11.3 41.5 12 C37.4 12.7 36.7 13.4 36 17.5 C35.3 13.4 34.6 12.7 30.5 12 C34.6 11.3 35.3 10.6 36 6.5 Z"
        fill="#ffffff"
      />
      <circle cx="40.5" cy="19.5" r="1.6" fill="#bfeefe" />
    </svg>
  );
}
