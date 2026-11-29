// @vitest-environment jsdom
// Rediseño F3.2.3 (VA de la Fase 3): a folder given at start reached the store twice (as the
// window's folder and as a 'workspace' event), the two restores ran at once and the saved tabs
// came back duplicated. Each file must come back once, in the saved order.
import { describe, expect, it, vi } from 'vitest';

// Node's own localStorage is off in the tests: a small one in memory, before the store loads.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { getState, initWorkspace, switchWorkspace } from '../src/renderer/store';
import type { WorkspaceInfo } from '../src/shared/api';

describe('restoring the tabs of a folder', () => {
  it('does not open a tab twice when two restores of the same folder overlap', async () => {
    const root = 'C:/demo';
    // Notebooks open in their own viewer: no file read, no Monaco model.
    const paths = ['b.ipynb', 'a.ipynb', 'c.ipynb', 'd.ipynb'].map((p) => `${root}/${p}`);
    localStorage.setItem(
      'zs.tabs',
      JSON.stringify({
        [root]: { tabs: paths.map((path) => ({ path })), active: paths[1], at: 1 },
      }),
    );
    const ws = { root, name: 'demo' } as WorkspaceInfo;

    // As in the app: the event first (no folder yet), then the folder the window loaded with.
    switchWorkspace(ws);
    initWorkspace(ws);
    await vi.waitFor(() => expect(getState().tabs).toHaveLength(paths.length));
    await new Promise((r) => setTimeout(r, 20));

    expect(getState().tabs.map((x) => x.path)).toEqual(paths);
    expect(getState().active).toBe(paths[1]);
  });
});
