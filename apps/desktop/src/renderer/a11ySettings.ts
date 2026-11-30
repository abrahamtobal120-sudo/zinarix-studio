// Rediseño F6.5.1: the logic behind Settings → Accessibility and its palette commands. Pure (no
// store, no DOM), so the tests can reach every rule.
import { DEFAULT_PREFS, type Prefs, type ThemeId } from '../shared/api';
import { tax } from './components/settings/a11yStrings';

/** The accessibility keys of table 0.7, the ones "Reset accessibility" puts back. */
export const A11Y_KEYS = [
  'reduceMotion',
  'fontScale',
  'colorVision',
  'followSystemContrast',
  'focusRing',
  'largeTargets',
  'singleKeyShortcuts',
  'announce',
  'captionsDefault',
] as const;
export type A11yKey = (typeof A11Y_KEYS)[number];
export type A11yValues = Pick<Prefs, A11yKey>;

/** The default value of each accessibility key. */
export function a11yDefaults(): A11yValues {
  return Object.fromEntries(A11Y_KEYS.map((k) => [k, DEFAULT_PREFS[k]])) as A11yValues;
}

/** The accessibility keys that differ from their default. */
export function changedA11yKeys(prefs: A11yValues): A11yKey[] {
  const d = a11yDefaults();
  return A11Y_KEYS.filter((k) => prefs[k] !== d[k]);
}

export const FONT_SCALE_MIN = 80;
export const FONT_SCALE_MAX = 200;
export const FONT_SCALE_STEP = 10;

/** The text size one step bigger (dir 1) or smaller (-1), kept on the 10 % grid and in range. */
export function stepFontScale(current: number, dir: 1 | -1): number {
  const base = Number.isFinite(current) ? current : 100;
  const snapped = Math.round(base / FONT_SCALE_STEP) * FONT_SCALE_STEP;
  // Off the grid (a hand-edited settings.json): the first step only snaps onto it.
  const next =
    snapped !== base && Math.sign(snapped - base) === dir
      ? snapped
      : snapped + dir * FONT_SCALE_STEP;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, next));
}

/** The four choices of "High contrast". */
export type ContrastChoice = 'system' | 'dark' | 'light' | 'off';

const isHc = (theme: ThemeId) => theme === 'hc-dark' || theme === 'hc-light';

/** Which of the four choices the saved theme and followSystemContrast amount to. */
export function contrastChoice(theme: ThemeId, followSystemContrast: boolean): ContrastChoice {
  if (theme === 'hc-dark') return 'dark';
  if (theme === 'hc-light') return 'light';
  return followSystemContrast ? 'system' : 'off';
}

/**
 * The saved theme and followSystemContrast for a choice. Leaving a high-contrast theme goes to the
 * plain theme of the same brightness; the other themes stay as they are.
 */
export function contrastPlan(
  choice: ContrastChoice,
  theme: ThemeId,
): { theme: ThemeId; followSystemContrast: boolean } {
  if (choice === 'dark') return { theme: 'hc-dark', followSystemContrast: false };
  if (choice === 'light') return { theme: 'hc-light', followSystemContrast: false };
  const plain: ThemeId = theme === 'hc-dark' ? 'dark' : theme === 'hc-light' ? 'light' : theme;
  return { theme: plain, followSystemContrast: choice === 'system' };
}

/**
 * The palette's "Toggle high contrast", from what is painted now (`shown`: the theme after
 * following the system): high contrast on screen → off; otherwise the high-contrast theme of the
 * same brightness.
 */
export function toggledContrast(
  theme: ThemeId,
  shown: ThemeId,
  dark: boolean,
): { theme: ThemeId; followSystemContrast: boolean; on: boolean } {
  if (isHc(shown)) return { ...contrastPlan('off', theme), on: false };
  return { ...contrastPlan(dark ? 'dark' : 'light', theme), on: true };
}

/** The palette's "Toggle reduce motion": always against what the app does right now. */
export function toggledMotion(reducingNow: boolean): Prefs['reduceMotion'] {
  return reducingNow ? 'off' : 'on';
}

/**
 * The rows the Settings search finds in this section: label as shown, help, and words people may
 * type (both languages, with and without accents, word stems like "daltón" or "animac").
 */
export function accessibilityRows(): [label: string, hint?: string, keywords?: string][] {
  return [
    [tax('fontScale'), tax('fontScaleHint'), 'texto letra fuente grande zoom font text size 200'],
    [tax('uiZoom'), undefined, 'zoom escala interfaz interface scale'],
    [tax('contrast'), tax('contrastHint'), 'contraste contrast hc oscuro claro dark light'],
    [
      tax('colorVision'),
      tax('colorVisionHint'),
      'daltonismo daltónico color blind protanopia deuteranopia tritanopia colores',
    ],
    [tax('focusRing'), tax('focusRingHint'), 'foco focus outline borde teclado keyboard'],
    [tax('largeTargets'), tax('largeTargetsHint'), 'objetivos clic click targets botones grandes'],
    [tax('motion'), tax('motionHint'), 'animaciones animations movimiento motion reduce'],
    [tax('singleKeys'), tax('singleKeysHint'), 'atajos teclas shortcuts single key dictado'],
    [tax('keysLink'), tax('keysLinkHint'), 'atajos shortcuts keyboard teclado'],
    [tax('navKeys'), undefined, 'F6 Alt teclas navegar navigation keys'],
    [
      tax('announce'),
      tax('announceHint'),
      'lector de pantalla screen reader nvda narrador voiceover anuncios announcements',
    ],
    [tax('announceTest'), undefined, 'probar anuncio test lector reader'],
    [tax('captions'), tax('captionsHint'), 'subtítulos captions video exportar export'],
    [tax('reset'), undefined, 'restablecer reset accesibilidad accessibility'],
  ];
}
