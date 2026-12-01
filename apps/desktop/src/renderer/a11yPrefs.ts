// Redesign F1.5.2: the accessibility preferences, written on <html> as attributes and variables
// that the stylesheets read (table 0.7 of docs/rediseno/README.md).
import type { Prefs, ThemeId } from '../shared/api';

/** What the operating system asks for, read with matchMedia. */
export type SystemA11y = {
  reducedMotion: boolean;
  /** High contrast: Windows contrast themes (forced-colors) or prefers-contrast: more. */
  highContrast: boolean;
};

export type A11yPrefs = Pick<
  Prefs,
  'reduceMotion' | 'fontScale' | 'colorVision' | 'focusRing' | 'largeTargets' | 'devMode'
>;

/** Attributes of <html> (`data-*`, null = removed) and inline variables of its style. */
export type HtmlAttrs = {
  attrs: Record<
    'data-motion' | 'data-cv' | 'data-focus' | 'data-targets' | 'data-dev',
    string | null
  >;
  style: Record<'--font-scale', string>;
};

/**
 * Rediseño F6.3.1: the text size of Accessibility as a plain factor (80 % … 200 % → 0.8 … 2),
 * the same one --font-scale holds for the stylesheets.
 */
export function fontScaleFactor(prefs: Pick<Prefs, 'fontScale'> | undefined): number {
  // No preferences yet (a store still loading, a test): 100 %.
  const scale = prefs && Number.isFinite(prefs.fontScale) ? prefs.fontScale : 100;
  return Math.min(200, Math.max(80, scale)) / 100;
}

/** A pixel font size (Monaco, xterm, canvases) scaled by the text size of Accessibility. */
export function scaledFontSize(base: number, prefs: Pick<Prefs, 'fontScale'> | undefined): number {
  return Math.round(base * fontScaleFactor(prefs));
}

/** Rediseño F6.3.4: the smallest pointer target (--target-min), 32 px with "large targets". */
export const TARGET_MIN = 24;
export const LARGE_TARGET = 32;

/**
 * The height of a row that is also a pointer target (tree rows placed from code): the base
 * scaled by the text size, and never under --target-min (24 px, 32 with "large targets"), as
 * .tree-row in styles/03-layout.css.
 */
export function targetRowHeight(
  base: number,
  prefs: Pick<Prefs, 'fontScale' | 'largeTargets'> | undefined,
): number {
  return Math.max(prefs?.largeTargets ? LARGE_TARGET : TARGET_MIN, scaledFontSize(base, prefs));
}

/** Pure: the attributes and variables that a set of preferences puts on <html>. */
export function htmlAttrs(prefs: A11yPrefs, system: SystemA11y): HtmlAttrs {
  const reduce =
    prefs.reduceMotion === 'on' || (prefs.reduceMotion === 'system' && system.reducedMotion);
  return {
    attrs: {
      'data-motion': reduce ? 'reduce' : 'full',
      'data-cv': prefs.colorVision === 'none' ? null : prefs.colorVision,
      'data-focus': prefs.focusRing === 'thick' ? 'thick' : 'normal',
      'data-targets': prefs.largeTargets ? 'large' : null,
      'data-dev': prefs.devMode ? 'on' : null,
    },
    style: { '--font-scale': String(fontScaleFactor(prefs)) },
  };
}

/**
 * Pure: the theme to paint. While the system asks for high contrast and followSystemContrast is
 * on, a theme that is not already high contrast becomes hc-dark or hc-light by its brightness.
 * The saved theme does not change.
 */
export function contrastTheme(
  theme: ThemeId,
  dark: boolean,
  prefs: Pick<Prefs, 'followSystemContrast'>,
  system: SystemA11y,
): ThemeId {
  if (!prefs.followSystemContrast || !system.highContrast) return theme;
  if (theme === 'hc-dark' || theme === 'hc-light') return theme;
  return dark ? 'hc-dark' : 'hc-light';
}

const QUERIES = {
  motion: '(prefers-reduced-motion: reduce)',
  forced: '(forced-colors: active)',
  contrast: '(prefers-contrast: more)',
} as const;

function matches(query: string): boolean {
  return typeof matchMedia === 'function' && matchMedia(query).matches;
}

/** What the system asks for right now. */
export function readSystem(): SystemA11y {
  return {
    reducedMotion: matches(QUERIES.motion),
    highContrast: matches(QUERIES.forced) || matches(QUERIES.contrast),
  };
}

/** Writes the preferences on document.documentElement. */
export function applyA11yPrefs(prefs: A11yPrefs, system: SystemA11y = readSystem()): void {
  const root = document.documentElement;
  const { attrs, style } = htmlAttrs(prefs, system);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
  for (const [name, value] of Object.entries(style)) root.style.setProperty(name, value);
}

let watching = false;

/**
 * Calls `onChange` when the system changes its reduced motion or contrast setting. Only the
 * first call installs the listeners; the app has one document.
 */
export function watchSystem(onChange: () => void): void {
  if (watching || typeof matchMedia !== 'function') return;
  watching = true;
  for (const q of Object.values(QUERIES)) matchMedia(q).addEventListener?.('change', onChange);
}
