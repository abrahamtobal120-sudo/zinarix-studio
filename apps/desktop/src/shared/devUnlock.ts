/**
 * Unlocking developer mode by tapping the version number in "About" 7 times. Pure: the caller
 * keeps the state, passes the time of each tap and acts on the result (F7.3.2).
 */

/** Taps in a row that turn developer mode on. */
export const TAPS_NEEDED = 7;
/** From this tap on, the remaining count is shown. */
export const HINT_FROM = 4;
/** A longer pause than this between two taps starts the count again. */
export const RESET_MS = 1500;

export interface UnlockState {
  /** Taps counted so far in the current run. */
  count: number;
  /** Time of the last tap (ms), or null before the first one. */
  last: number | null;
  /** Developer mode is already on: every tap answers `already`. */
  active: boolean;
}

export type UnlockResult =
  | { kind: 'idle' }
  | { kind: 'countdown'; left: 3 | 2 | 1 }
  | { kind: 'unlocked' }
  | { kind: 'already' };

/** The state before any tap; `active` is the current value of `prefs.devMode`. */
export function initialUnlock(active = false): UnlockState {
  return { count: 0, last: null, active };
}

/** Counts one tap at time `now` (ms). */
export function tap(state: UnlockState, now: number): { state: UnlockState; result: UnlockResult } {
  if (state.active) return { state: { ...state, last: now }, result: { kind: 'already' } };
  const fresh = state.last === null || now - state.last > RESET_MS || now < state.last;
  const count = (fresh ? 0 : state.count) + 1;
  if (count >= TAPS_NEEDED) {
    return { state: { count: 0, last: now, active: true }, result: { kind: 'unlocked' } };
  }
  const next: UnlockState = { count, last: now, active: false };
  if (count < HINT_FROM) return { state: next, result: { kind: 'idle' } };
  return {
    state: next,
    result: { kind: 'countdown', left: (TAPS_NEEDED - count) as 3 | 2 | 1 },
  };
}

/**
 * The i18n keys `message` uses (F7.3.2 adds them to `i18n.ts`):
 * - `devUnlockLeft`: "Te faltan {n} toques para el modo desarrollador"
 * - `devUnlockLeftOne`: "Te falta 1 toque para el modo desarrollador"
 * - `devUnlockDone`: "¡Modo desarrollador activado!"
 * - `devUnlockAlready`: "El modo desarrollador ya está activo"
 */
export type DevUnlockKey =
  'devUnlockLeft' | 'devUnlockLeftOne' | 'devUnlockDone' | 'devUnlockAlready';

/** What to show for a result; '' for `idle` (no hint before tap 4). */
export function message(
  result: UnlockResult,
  t: (key: DevUnlockKey, vars?: Record<string, string | number>) => string,
): string {
  switch (result.kind) {
    case 'idle':
      return '';
    case 'countdown':
      return result.left === 1 ? t('devUnlockLeftOne') : t('devUnlockLeft', { n: result.left });
    case 'unlocked':
      return t('devUnlockDone');
    case 'already':
      return t('devUnlockAlready');
  }
}
