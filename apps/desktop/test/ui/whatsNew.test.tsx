// @vitest-environment jsdom
// F9.1.1: "What's new" shows once per version (only for someone who used Zinarix before), and
// its five points of 0.7.0 each say where to try them.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    },
  });
});
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/monaco', () => ({ monaco: {}, languageFor: () => 'plaintext' }));

import { WhatsNew, introToShow } from '../../src/renderer/components/Plan';

afterEach(cleanup);

const base = { version: '0.7.0', onboarded: true, hasModels: true, usedBefore: true };

describe("What's new", () => {
  it('shows once per version: after an update, and not again for the same version', () => {
    expect(introToShow({ ...base, seen: '0.6.6' })).toBe('whatsNew');
    // introOnStart stores the version it saw: the next start of 0.7.0 shows nothing.
    expect(introToShow({ ...base, seen: '0.7.0' })).toBeNull();
    // The next version shows it again.
    expect(introToShow({ ...base, version: '0.7.1', seen: '0.7.0' })).toBe('whatsNew');
  });

  it('is not for a first start: the guide without an AI, nothing with one already found', () => {
    expect(introToShow({ ...base, seen: null, onboarded: false, hasModels: false })).toBe(
      'welcome',
    );
    expect(introToShow({ ...base, seen: null, onboarded: false, usedBefore: false })).toBeNull();
    // Without models there is nothing to try yet.
    expect(introToShow({ ...base, seen: '0.6.6', hasModels: false })).toBeNull();
  });

  it('lists five points, each with the place or keys to try it', () => {
    (window as unknown as { omni: unknown }).omni = {
      ai: { settings: () => Promise.resolve({ version: '0.7.0' }) },
    };
    render(<WhatsNew />);
    const cards = document.querySelectorAll('.news-card');
    expect(cards.length).toBe(5);
    for (const c of cards) expect(c.querySelector('kbd')?.textContent?.trim()).toBeTruthy();
    expect(screen.getByText('Settings → Accessibility')).toBeTruthy();
    expect(screen.getByText('Settings → About')).toBeTruthy();
  });
});
