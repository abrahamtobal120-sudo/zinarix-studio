// @vitest-environment jsdom
// Rediseño F7.4.9: "Ver contenido" of the diagnostic bundle opens the read-only tab
// `::dev-bundle` (named like the file) with the JSON main built, only with developer mode on,
// and the tab is not kept with the session.
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));

import {
  bundleText,
  onBundleText,
  openBundleText,
} from '../../src/renderer/components/dev/bundleTab';
import { DEV_BUNDLE_TAB, getState, setState } from '../../src/renderer/store';

const devMode = (on: boolean) =>
  act(() => setState({ prefs: { ...getState().prefs, devMode: on } }));

afterEach(() => act(() => setState({ tabs: [], active: null })));

describe('the bundle content tab (F7.4.9)', () => {
  it('opens ::dev-bundle, named like the file, with the text, and tells its view', async () => {
    devMode(true);
    const seen: string[] = [];
    const stop = onBundleText(() => seen.push(bundleText()));
    await act(() => openBundleText('{"a":1}'));
    expect(getState().tabs.filter((t) => t.path === DEV_BUNDLE_TAB)).toEqual([
      { path: DEV_BUNDLE_TAB, name: 'zinarix-diagnostico.json', dirty: false },
    ]);
    expect(getState().active).toBe(DEV_BUNDLE_TAB);
    expect(bundleText()).toBe('{"a":1}');
    // A second time refreshes the same tab.
    await act(() => openBundleText('{"b":2}'));
    expect(getState().tabs.filter((t) => t.path === DEV_BUNDLE_TAB)).toHaveLength(1);
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    stop();
  });

  it('does not open with developer mode off', async () => {
    devMode(false);
    await act(() => openBundleText('{}'));
    expect(getState().tabs.some((t) => t.path === DEV_BUNDLE_TAB)).toBe(false);
  });

  it('is a "::" pseudo-tab, so the session does not keep it', () => {
    expect(DEV_BUNDLE_TAB.startsWith('::')).toBe(true);
  });
});
