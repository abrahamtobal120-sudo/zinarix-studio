// @vitest-environment jsdom
// Redesign F5.1.2: the motion helpers of motion.ts.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  animate,
  flip,
  motionMs,
  reducedMotion,
  useReducedMotion,
  usePresence,
  withViewTransition,
} from '../src/renderer/motion';

type Call = { frames: Keyframe[]; opts: KeyframeAnimationOptions };

/** jsdom has no Web Animations: a fake el.animate that records its calls and ends at once. */
function fakeAnimate(el: HTMLElement): Call[] {
  const calls: Call[] = [];
  el.animate = ((frames: Keyframe[], opts: KeyframeAnimationOptions) => {
    calls.push({ frames, opts });
    return { finished: Promise.resolve(), addEventListener() {} } as unknown as Animation;
  }) as HTMLElement['animate'];
  return calls;
}

function setMotion(value: 'reduce' | 'full' | null): void {
  if (value === null) delete document.documentElement.dataset.motion;
  else document.documentElement.dataset.motion = value;
}

afterEach(() => {
  cleanup();
  setMotion(null);
  vi.useRealTimers();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

describe('reducedMotion', () => {
  it('reads data-motion on <html>', () => {
    expect(reducedMotion()).toBe(false);
    setMotion('reduce');
    expect(reducedMotion()).toBe(true);
    setMotion('full');
    expect(reducedMotion()).toBe(false);
  });

  it('useReducedMotion follows the attribute', async () => {
    const { result } = renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
    await act(async () => setMotion('reduce'));
    expect(result.current).toBe(true);
    await act(async () => setMotion('full'));
    expect(result.current).toBe(false);
  });

  it('the token fallbacks match table 0.6', () => {
    expect([motionMs('micro'), motionMs('short'), motionMs('medium'), motionMs('long')]).toEqual([
      80, 140, 220, 360,
    ]);
  });
});

describe('animate', () => {
  const rise = [
    { opacity: 0, transform: 'translateY(8px)' },
    { opacity: 1, transform: 'none' },
  ];

  it('runs the keyframes with token durations and curves', async () => {
    const el = document.createElement('div');
    const calls = fakeAnimate(el);
    await animate(el, rise, { duration: 'medium', easing: 'enter' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.frames).toEqual(rise);
    expect(calls[0]!.opts.duration).toBe(220);
    expect(calls[0]!.opts.easing).toBe('cubic-bezier(0, 0, 0, 1)');
    expect(el.style.willChange).toBe('');
  });

  it('with reduced motion it does not move: only a short fade', async () => {
    setMotion('reduce');
    const el = document.createElement('div');
    const calls = fakeAnimate(el);
    await animate(el, rise, { duration: 'long' });
    expect(calls).toHaveLength(1);
    for (const f of calls[0]!.frames) expect(f.transform).toBeUndefined();
    expect(calls[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(calls[0]!.opts.duration).toBe(80);
  });

  it('with reduced motion a transform-only animation does not run', async () => {
    setMotion('reduce');
    const el = document.createElement('div');
    const calls = fakeAnimate(el);
    await animate(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }]);
    expect(calls).toHaveLength(0);
  });

  it('always resolves: no element, no Web Animations, or an animation that never ends', async () => {
    await expect(animate(null, rise)).resolves.toBeUndefined();
    await expect(animate(document.createElement('div'), rise)).resolves.toBeUndefined();
    vi.useFakeTimers();
    const el = document.createElement('div');
    el.animate = (() =>
      ({
        finished: new Promise(() => {}),
        addEventListener() {},
      }) as unknown as Animation) as HTMLElement['animate'];
    let done = false;
    void animate(el, rise).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
  });
});

describe('withViewTransition', () => {
  it('with reduced motion calls update at once, without a transition', () => {
    setMotion('reduce');
    const start = vi.fn();
    (document as { startViewTransition?: unknown }).startViewTransition = start;
    const update = vi.fn();
    void withViewTransition(update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it('without the API calls update at once', () => {
    const update = vi.fn();
    void withViewTransition(update);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('with the API and full motion goes through startViewTransition', async () => {
    const start = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    (document as { startViewTransition?: unknown }).startViewTransition = start;
    const update = vi.fn();
    await withViewTransition(update);
    expect(start).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('usePresence', () => {
  it('stays mounted as "closed" for exitMs, then unmounts', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 150), {
      initialProps: { open: true },
    });
    expect(result.current).toEqual({ mounted: true, state: 'open' });
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, state: 'closed' });
    act(() => vi.advanceTimersByTime(149));
    expect(result.current.mounted).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.mounted).toBe(false);
  });

  it('opening again during the exit keeps it mounted', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 150), {
      initialProps: { open: true },
    });
    rerender({ open: false });
    act(() => vi.advanceTimersByTime(100));
    rerender({ open: true });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toEqual({ mounted: true, state: 'open' });
  });

  it('starts unmounted when closed', () => {
    const { result } = renderHook(() => usePresence(false, 150));
    expect(result.current.mounted).toBe(false);
  });
});

describe('flip', () => {
  it('animates the moved element from its old place with a transform', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const calls = fakeAnimate(el);
    let top = 100;
    el.getBoundingClientRect = () => ({ left: 0, top, width: 10, height: 10 }) as DOMRect;
    await flip(el, () => (top = 60));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.frames).toEqual([
      { transform: 'translate(0px, 40px)' },
      { transform: 'none' },
    ]);
    el.remove();
  });

  it('an element that did not move is left alone', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const calls = fakeAnimate(el);
    el.getBoundingClientRect = () => ({ left: 0, top: 5, width: 10, height: 10 }) as DOMRect;
    await flip([el], () => {});
    expect(calls).toHaveLength(0);
    el.remove();
  });
});
