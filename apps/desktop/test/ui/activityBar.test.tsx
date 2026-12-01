// @vitest-environment jsdom
// F3.1.5: the activity bar is a vertical toolbar (one Tab stop, arrows, Home/End) whose pinned
// buttons reorder with Alt+arrows or their context menu, saved in the profile.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// profile.ts reads the saved answers when it loads, before any test hook runs.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  localStorage.setItem(
    'zs.profile',
    JSON.stringify({
      answers: { uses: [], level: 'some', ai: 'unsure', help: 'ask', look: 'dark' },
      pinned: ['docker', 'mail', 'cad'],
      start: null,
      at: 1,
    }),
  );
});
vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

import { ActivityBar } from '../../src/renderer/layout/ActivityBar';
import { getProfile, setPinned } from '../../src/renderer/profile';
import { t } from '../../src/renderer/i18n';

const savedPins = () =>
  (JSON.parse(localStorage.getItem('zs.profile') ?? '{}') as { pinned: string[] }).pinned;
const bar = () => screen.getByRole('toolbar');
const buttons = () => [...bar().querySelectorAll<HTMLButtonElement>('[data-bar-key]')];
const keyOf = (el: Element | null) => (el as HTMLElement | null)?.dataset.barKey;

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => setPinned(['docker', 'mail', 'cad']));
afterEach(cleanup);

describe('ActivityBar', () => {
  it('is a vertical toolbar with a single Tab stop', () => {
    render(<ActivityBar />);
    expect(bar().getAttribute('aria-orientation')).toBe('vertical');
    const stops = buttons().filter((b) => b.tabIndex === 0);
    expect(stops.map((b) => keyOf(b))).toEqual(['explorer']);
    // Every button has a name.
    for (const b of buttons()) expect(b.getAttribute('aria-label')).toBeTruthy();
  });

  it('moves the focus with the arrows, Home and End, and keeps the Tab stop on it', () => {
    render(<ActivityBar />);
    const [first] = buttons();
    act(() => first!.focus());
    fireEvent.keyDown(first!, { key: 'ArrowDown' });
    expect(keyOf(document.activeElement)).toBe('git');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(keyOf(document.activeElement)).toBe('settings');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(keyOf(document.activeElement)).toBe('explorer');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(keyOf(document.activeElement)).toBe('settings');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(keyOf(document.activeElement)).toBe('explorer');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(
      buttons()
        .filter((b) => b.tabIndex === 0)
        .map((b) => keyOf(b)),
    ).toEqual(['git']);
  });

  it('reorders a pinned button with Alt+arrows, saved in the profile', async () => {
    render(<ActivityBar />);
    const mail = bar().querySelector<HTMLElement>('[data-bar-key="mail"]')!;
    act(() => mail.focus());
    fireEvent.keyDown(mail, { key: 'ArrowUp', altKey: true });
    expect(savedPins()).toEqual(['mail', 'docker', 'cad']);
    expect(keyOf(document.activeElement)).toBe('mail');
    const order = buttons().map((b) => keyOf(b));
    expect(order.indexOf('mail')).toBeLessThan(order.indexOf('docker'));
    // Already first: nothing moves.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp', altKey: true });
    expect(savedPins()).toEqual(['mail', 'docker', 'cad']);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', altKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', altKey: true });
    expect(savedPins()).toEqual(['docker', 'cad', 'mail']);
    // A fixed button does not move.
    const git = bar().querySelector<HTMLElement>('[data-bar-key="git"]')!;
    act(() => git.focus());
    fireEvent.keyDown(git, { key: 'ArrowDown', altKey: true });
    expect(savedPins()).toEqual(['docker', 'cad', 'mail']);
    expect(getProfile()?.pinned).toEqual(['docker', 'cad', 'mail']);
    // A fresh start reads the new order back.
    vi.resetModules();
    const fresh = await import('../../src/renderer/profile');
    expect(fresh.getProfile()?.pinned).toEqual(['docker', 'cad', 'mail']);
  });

  it('has a context menu to unpin and move a pinned button', async () => {
    render(<ActivityBar />);
    fireEvent.contextMenu(bar().querySelector('[data-bar-key="cad"]')!);
    const up = await screen.findByRole('menuitem', { name: t('abMoveUp') });
    expect(
      screen.getByRole('menuitem', { name: t('abMoveDown') }).getAttribute('aria-disabled'),
    ).toBe('true');
    fireEvent.click(up);
    expect(savedPins()).toEqual(['docker', 'cad', 'mail']);
    fireEvent.contextMenu(bar().querySelector('[data-bar-key="docker"]')!);
    fireEvent.click(await screen.findByRole('menuitem', { name: t('abUnpin') }));
    expect(savedPins()).toEqual(['cad', 'mail']);
    expect(bar().querySelector('[data-bar-key="docker"]')).toBeNull();
  });
});
