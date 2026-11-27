import { describe, expect, it } from 'vitest';
import {
  HINT_FROM,
  RESET_MS,
  TAPS_NEEDED,
  initialUnlock,
  message,
  tap,
  type DevUnlockKey,
  type UnlockResult,
  type UnlockState,
} from '../src/shared/devUnlock.js';

/** Taps at the given times, returning every result and the final state. */
function run(times: number[], state: UnlockState = initialUnlock()) {
  const results: UnlockResult[] = [];
  for (const now of times) {
    const step = tap(state, now);
    state = step.state;
    results.push(step.result);
  }
  return { results, state };
}

const es: Record<DevUnlockKey, string> = {
  devUnlockLeft: 'Te faltan {n} toques para el modo desarrollador',
  devUnlockLeftOne: 'Te falta 1 toque para el modo desarrollador',
  devUnlockDone: '¡Modo desarrollador activado!',
  devUnlockAlready: 'El modo desarrollador ya está activo',
};
const t = (key: DevUnlockKey, vars: Record<string, string | number> = {}) =>
  es[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));

describe('developer mode unlock', () => {
  it('uses the planned constants', () => {
    expect([TAPS_NEEDED, HINT_FROM, RESET_MS]).toEqual([7, 4, 1500]);
  });

  it('7 taps in a row count down and unlock', () => {
    const { results, state } = run([0, 200, 400, 600, 800, 1000, 1200]);
    expect(results).toEqual([
      { kind: 'idle' },
      { kind: 'idle' },
      { kind: 'idle' },
      { kind: 'countdown', left: 3 },
      { kind: 'countdown', left: 2 },
      { kind: 'countdown', left: 1 },
      { kind: 'unlocked' },
    ]);
    expect(state.active).toBe(true);
  });

  it('a 2 s pause starts the count again', () => {
    const { results, state } = run([0, 200, 400, 600, 800, 2800, 3000]);
    expect(results.slice(5)).toEqual([{ kind: 'idle' }, { kind: 'idle' }]);
    expect(state.active).toBe(false);
    expect(state.count).toBe(2);
  });

  it('a pause of exactly RESET_MS still counts', () => {
    const times = Array.from({ length: 7 }, (_, i) => i * RESET_MS);
    expect(run(times).results.at(-1)).toEqual({ kind: 'unlocked' });
  });

  it('with the mode already on, every tap answers already', () => {
    const { results } = run([0, 100, 200, 300, 400, 500, 600, 700], initialUnlock(true));
    expect(results.every((r) => r.kind === 'already')).toBe(true);
  });

  it('taps after unlocking answer already', () => {
    const { state } = run([0, 1, 2, 3, 4, 5, 6]);
    expect(tap(state, 7).result).toEqual({ kind: 'already' });
  });

  it('does not change the state it is given', () => {
    const s = initialUnlock();
    tap(s, 0);
    expect(s).toEqual(initialUnlock());
  });

  it('message gives the text of each result', () => {
    expect(message({ kind: 'idle' }, t)).toBe('');
    expect(message({ kind: 'countdown', left: 3 }, t)).toBe(
      'Te faltan 3 toques para el modo desarrollador',
    );
    expect(message({ kind: 'countdown', left: 2 }, t)).toBe(
      'Te faltan 2 toques para el modo desarrollador',
    );
    expect(message({ kind: 'countdown', left: 1 }, t)).toBe(
      'Te falta 1 toque para el modo desarrollador',
    );
    expect(message({ kind: 'unlocked' }, t)).toBe('¡Modo desarrollador activado!');
    expect(message({ kind: 'already' }, t)).toBe('El modo desarrollador ya está activo');
  });
});
