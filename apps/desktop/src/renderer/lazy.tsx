import { Suspense, lazy, type ComponentType, type ReactNode } from 'react';
import { PanelState } from './ui/PanelState';

/** The code of a deferred panel could not be loaded (network or file error). */
export class ChunkLoadError extends Error {
  override name = 'ChunkLoadError';
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

export function isChunkLoadError(error: unknown): error is ChunkLoadError {
  return error instanceof Error && error.name === 'ChunkLoadError';
}

/**
 * C2: load a panel or viewer only the first time it is shown, so its code (and what it pulls in:
 * three.js, the notebook, the paint tools...) stays out of the bundle the app starts with.
 *
 * `load` must return the module; `name` picks the named export. The wrapper brings its own
 * Suspense (a skeleton while the code arrives), so call sites keep rendering it like any other
 * component. A chunk that fails to load throws a ChunkLoadError into the nearest ErrorBoundary,
 * which offers "Retry"; React's lazy() keeps a failure forever, so a failed load swaps in a fresh
 * lazy component and the retry asks for the module again.
 */
export function lazyNamed<M, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
  fallback: ReactNode = <PanelState kind="loading" />,
): M[K] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const make = (): ComponentType<any> =>
    lazy(async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return { default: (await load())[name] as ComponentType<any> };
      } catch (e) {
        Inner = make();
        throw new ChunkLoadError(e);
      }
    });
  let Inner = make();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Wrapped = (props: any) => {
    const Current = Inner;
    return (
      <Suspense fallback={fallback}>
        <Current {...props} />
      </Suspense>
    );
  };
  Wrapped.displayName = `Lazy(${String(name)})`;
  return Wrapped as unknown as M[K];
}
