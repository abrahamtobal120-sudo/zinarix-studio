/**
 * Errors caused on purpose from the developer panel (Rediseño F7.4.8). Both processes throw
 * `SimulatedError`, and the log marks every line about one with the `simulated` scope suffix
 * ("renderer:sidebar:git:simulated", "main:uncaughtException:simulated"), so a simulated
 * failure is never mistaken for a real one.
 */

/** The start of every simulated error's message. */
export const SIMULATED_PREFIX = '[simulated]';

export class SimulatedError extends Error {
  override name = 'SimulatedError';
  constructor(what: string) {
    super(`${SIMULATED_PREFIX} ${what}`);
  }
}

/**
 * True for a SimulatedError, also across the IPC bridge or wrapped by another error (a lazy
 * chunk's ChunkLoadError keeps it as `cause`): the name or the message prefix says so.
 */
export function isSimulated(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 3) return false;
  if (error.name === 'SimulatedError' || error.message.includes(SIMULATED_PREFIX)) return true;
  return isSimulated((error as { cause?: unknown }).cause, depth + 1);
}

/** The log scope for an error: `scope:simulated` when it was simulated, else `scope`. */
export function simulatedScope(scope: string, error: unknown): string {
  return isSimulated(error) ? `${scope}:simulated` : scope;
}

/** Does a simulated crash aimed at `target` hit the error boundary of `scope`? */
export function crashHits(target: string, scope: string): boolean {
  return scope === target || scope.startsWith(`${target}:`);
}
