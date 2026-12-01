// @vitest-environment jsdom
// F5.2.5: the full-window studios come in with m-scale-in (0.985, --motion-long, --ease-enter),
// leave with --motion-medium / --ease-exit, never block their own controls while entering, and
// the 3D studio stays mounted until its exit animation ends.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/components/three/Studio3D', () => ({
  Studio3D: () => <div className="s3-root" data-testid="studio" />,
}));
vi.mock('../../src/renderer/store', () => ({ api: () => ({ on: () => () => {} }) }));

import { Studio3DHost } from '../../src/renderer/components/three/Host3D';
import { set3 } from '../../src/renderer/components/three/store3d';

const css = (rel: string) =>
  readFileSync(join(__dirname, '../../src/renderer/components', rel), 'utf8');

/** The declarations of the first rule whose selector is exactly `sel`. */
function rule(text: string, sel: string): string {
  const i = text.indexOf(`${sel} {`);
  expect(i, sel).toBeGreaterThan(-1);
  return text.slice(i, text.indexOf('}', i));
}

afterEach(() => {
  act(() => set3({ open: false, render: null }));
  cleanup();
  vi.useRealTimers();
});

describe('studio entry and exit (CSS)', () => {
  it('Video Studio: m-scale-in from 0.985 on entry, medium/exit on leaving', () => {
    const v = css('video/video.css');
    const base = rule(v, '.vs-root');
    expect(base).toMatch(/--m-scale: 0\.985/);
    const inRule = rule(v, '.vs-root.vs-in');
    expect(inRule).toMatch(/animation: m-scale-in var\(--motion-long\) var\(--ease-enter\)/);
    // Entering, the controls take clicks from the first frame.
    expect(inRule).toMatch(/pointer-events: auto/);
    const out = rule(v, '.vs-host[data-out] .vs-root');
    expect(out).toMatch(/m-scale-out var\(--motion-medium\) var\(--ease-exit\)/);
    expect(out).toMatch(/pointer-events: none/);
    // Minimized, it shrinks toward the pill.
    expect(rule(v, '.vs-host[data-out][data-min] .vs-root')).toMatch(/transform-origin/);
  });

  it('3D studio: same entry, and only the leaving studio ignores clicks', () => {
    const t = css('three/studio3d.css');
    const root = rule(t, '.s3-root');
    expect(root).toMatch(/animation: m-scale-in var\(--motion-long\) var\(--ease-enter\)/);
    expect(root).toMatch(/--m-scale: 0\.985/);
    expect(root).not.toMatch(/pointer-events/);
    const out = rule(t, '.s3-host[data-out] .s3-root');
    expect(out).toMatch(/m-scale-out var\(--motion-medium\) var\(--ease-exit\)/);
    expect(out).toMatch(/pointer-events: none/);
  });
});

describe('Studio3DHost', () => {
  it('keeps the studio mounted while it animates out', async () => {
    const { findByTestId, queryByTestId, container } = render(<Studio3DHost />);
    act(() => set3({ open: true }));
    const studio = await findByTestId('studio');
    const host = container.querySelector('.s3-host')!;
    expect(host.hasAttribute('data-out')).toBe(false);
    act(() => set3({ open: false }));
    expect(queryByTestId('studio')).not.toBeNull();
    expect(host.hasAttribute('data-out')).toBe(true);
    expect(studio.isConnected).toBe(true);
    // (jsdom has no AnimationEvent, so React never sees animationend here: the timer below ends it.)
  });

  it('unmounts after a while even when no animation runs', async () => {
    const { findByTestId, queryByTestId } = render(<Studio3DHost />);
    act(() => set3({ open: true }));
    await findByTestId('studio');
    vi.useFakeTimers();
    act(() => set3({ open: false }));
    act(() => vi.advanceTimersByTime(700));
    expect(queryByTestId('studio')).toBeNull();
  });
});
