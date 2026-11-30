// @vitest-environment jsdom
// Rediseño F5.2.1: how the side bar, the bottom panel and the chat open and close.
import { act, cleanup, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAreaMotion } from '../src/renderer/layout/useAreaMotion';

type P = { open: boolean; view: string; quiet: string };

function setup(initial: P) {
  return renderHook(({ open, view, quiet }: P) => useAreaMotion(open, view, quiet), {
    initialProps: initial,
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useAreaMotion', () => {
  it('does not animate what is already open at start', () => {
    const { result } = setup({ open: true, view: 'explorer', quiet: 'a' });
    expect(result.current).toEqual({ mounted: true, state: 'open', anim: undefined });
  });

  it('opening plays the enter animation once, then drops the attribute', () => {
    vi.useFakeTimers();
    const { result, rerender } = setup({ open: false, view: 'explorer', quiet: 'a' });
    expect(result.current.mounted).toBe(false);
    rerender({ open: true, view: 'explorer', quiet: 'a' });
    expect(result.current).toEqual({ mounted: true, state: 'open', anim: 'open' });
    act(() => vi.advanceTimersByTime(400));
    expect(result.current.anim).toBeUndefined();
  });

  it('closing keeps the area while its content fades out, then removes it', () => {
    vi.useFakeTimers();
    const { result, rerender } = setup({ open: true, view: 'explorer', quiet: 'a' });
    rerender({ open: false, view: 'explorer', quiet: 'a' });
    expect(result.current).toEqual({ mounted: true, state: 'closed', anim: undefined });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current.mounted).toBe(false);
  });

  it('reopening while it fades out comes back without leaving it half done', () => {
    vi.useFakeTimers();
    const { result, rerender } = setup({ open: true, view: 'explorer', quiet: 'a' });
    rerender({ open: false, view: 'explorer', quiet: 'a' });
    act(() => vi.advanceTimersByTime(50));
    rerender({ open: true, view: 'explorer', quiet: 'a' });
    expect(result.current).toEqual({ mounted: true, state: 'open', anim: 'open' });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toEqual({ mounted: true, state: 'open', anim: undefined });
  });

  it('another view in an open area fades in', () => {
    const { result, rerender } = setup({ open: true, view: 'explorer', quiet: 'a' });
    rerender({ open: true, view: 'git', quiet: 'a' });
    expect(result.current.anim).toBe('swap');
  });

  it('Zen or maximize (quiet key) hides and shows it at once, with no motion', () => {
    const { result, rerender } = setup({ open: true, view: 'explorer', quiet: 'a' });
    rerender({ open: false, view: 'explorer', quiet: 'zen' });
    expect(result.current.mounted).toBe(false);
    rerender({ open: true, view: 'explorer', quiet: 'a' });
    expect(result.current).toEqual({ mounted: true, state: 'open', anim: undefined });
  });
});

describe('layout.css', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/layout/layout.css'), 'utf8');
  it('each area enters with its own keyframes from ui/motion.css', () => {
    expect(css).toMatch(/\.sidebar \{\s*--area-in: m-slide-in-left;/);
    expect(css).toMatch(/\.panel-wrap \{\s*--area-in: m-rise-in;/);
    expect(css).toMatch(/\.chat-wrap \{\s*--area-in: m-slide-in-right;/);
    expect(css).toMatch(
      /\[data-anim='open'\] > \* \{\s*animation: var\(--area-in\) var\(--motion-medium\)/,
    );
    expect(css).toMatch(
      /\[data-state='closed'\] > \* \{\s*animation: m-fade-out var\(--motion-short\)/,
    );
  });
  it('no transition runs while a separator is dragged', () => {
    expect(css).toMatch(
      /body:is\(\.dragging, \.dragging-y\) \.app \* \{\s*transition: none !important;/,
    );
  });
});
