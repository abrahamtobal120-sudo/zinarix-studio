import { useSyncExternalStore } from 'react';
import { getState } from '../../store';

/**
 * The failures the developer panel can force on the interface (Rediseño F7.4.8), in a store of
 * their own (the app store is big and every boundary would re-render with it):
 * - `crash` (`devCrash` in the plan): the scope, or scope prefix such as "sidebar", whose error
 *   boundary makes its child throw while drawing. Only ONE boundary takes it (the first that
 *   draws: the outer one when they nest, the first message of the chat), and it is cleared by
 *   "Retry", by the boundary resetting, or when no boundary took it in CLAIM_MS.
 * - `panel`: "loading", "empty" or "error" forced on the side panel for FORCE_MS.
 * Neither can be set with developer mode off, and both are ignored while it is off.
 */

export type ForcedPanelState = 'loading' | 'empty' | 'error';

export interface DevFaults {
  crash: string | null;
  panel: ForcedPanelState | null;
}

/** How long the side panel keeps a forced state. */
export const FORCE_MS = 10_000;
/** A crash no boundary took by then is dropped (its zone is not on screen). */
export const CLAIM_MS = 1500;

let faults: DevFaults = { crash: null, panel: null };
/** The `useId` of the boundary that took the current crash. */
let owner: string | null = null;
let panelTimer: ReturnType<typeof setTimeout> | undefined;
let claimTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Partial<DevFaults>): void {
  faults = { ...faults, ...next };
  for (const fn of [...listeners]) fn();
}

/** Developer mode, read now (no store: tests and early boot have none, so it is off). */
export function devModeOn(): boolean {
  try {
    return getState().prefs.devMode === true;
  } catch {
    return false;
  }
}

export function getDevFaults(): DevFaults {
  return faults;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useDevFaults(): DevFaults {
  return useSyncExternalStore(subscribe, getDevFaults, getDevFaults);
}

/**
 * Makes the boundary of `target` (or of the first scope under it) fail while drawing.
 * Resolves with whether a boundary took it within CLAIM_MS; false right away with the mode off.
 */
export function simulateCrash(target: string): Promise<boolean> {
  if (!devModeOn()) return Promise.resolve(false);
  clearTimeout(claimTimer);
  owner = null;
  set({ crash: target });
  return new Promise((resolve) => {
    claimTimer = setTimeout(() => {
      const taken = owner !== null;
      if (!taken && faults.crash === target) clearCrash();
      resolve(taken);
    }, CLAIM_MS);
  });
}

/**
 * Called while a boundary's child draws: true when this one (by its stable `useId`) is the
 * boundary that fails. The first caller takes the crash; the same id keeps it on React's retry
 * of a failed render, so the error does not slip away the second time.
 */
export function takeCrash(id: string): boolean {
  if (owner === null) owner = id;
  return owner === id;
}

/** Drops the crash ("Retry", the boundary reset, or nobody took it). */
export function clearCrash(): void {
  clearTimeout(claimTimer);
  owner = null;
  if (faults.crash !== null) set({ crash: null });
}

/** Shows `kind` instead of the side panel for FORCE_MS. False with the mode off. */
export function forcePanelState(kind: ForcedPanelState, ms = FORCE_MS): boolean {
  if (!devModeOn()) return false;
  clearTimeout(panelTimer);
  set({ panel: kind });
  panelTimer = setTimeout(clearPanelState, ms);
  return true;
}

export function clearPanelState(): void {
  clearTimeout(panelTimer);
  if (faults.panel !== null) set({ panel: null });
}

/** Everything back (developer mode went off, tests). */
export function resetDevFaults(): void {
  clearCrash();
  clearPanelState();
}
