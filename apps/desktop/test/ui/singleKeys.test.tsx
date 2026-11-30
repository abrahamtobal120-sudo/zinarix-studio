// @vitest-environment jsdom
// Rediseño F6.1.4: configurable shortcuts and single keys (WCAG 2.1.4). A plain letter or symbol
// only acts with prefs.singleKeyShortcuts on and the focus inside its editor; the local
// shortcuts of the chat and Video Studio come from the command table, so Settings → Shortcuts
// can change them; that screen filters by area, exports, imports and resets them all.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  // The texts below are the Spanish ones (jsdom says en-US).
  Object.defineProperty(navigator, 'language', { value: 'es-MX', configurable: true });
  const state = {
    prefs: { keybindings: {} as Record<string, string>, singleKeyShortcuts: true },
  };
  const listeners = new Set<() => void>();
  return {
    state,
    listeners,
    set(patch: Partial<typeof state>) {
      Object.assign(state, patch);
      for (const l of listeners) l();
    },
  };
});

vi.mock('../../src/renderer/store', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    getState: () => fake.state,
    updatePrefs: async (p: Partial<typeof fake.state.prefs>) =>
      fake.set({ prefs: { ...fake.state.prefs, ...p } }),
    useStore: <T,>(sel: (s: typeof fake.state) => T): T =>
      useSyncExternalStore(
        (l) => {
          fake.listeners.add(l);
          return () => fake.listeners.delete(l);
        },
        () => sel(fake.state),
      ),
  };
});
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('../../src/renderer/keybindings', () => ({ openKeybindingsJson: vi.fn() }));
vi.mock('../../src/renderer/commands', async () => {
  const { localShortcuts } = await import('../../src/renderer/localShortcuts');
  const base = () => [
    { id: 'file.save', label: 'Guardar', keys: 'Ctrl+S', run() {} },
    { id: 'view.terminal', label: 'Terminal', keys: 'Ctrl+`', run() {} },
    ...localShortcuts().map((s) => ({ ...s, run() {} })),
  ];
  return {
    commands: () =>
      base().map((c) => {
        const own = fake.state.prefs.keybindings[c.id];
        return own ? { ...c, keys: own } : c;
      }),
    defaultKeys: () => Object.fromEntries(base().map((c) => [c.id, c.keys])),
  };
});

import { isSingleKeyCombo, keymapExport, keymapImport } from '../../src/renderer/keys';
import {
  localCommandFor,
  localKeysById,
  singleKeyAllowed,
} from '../../src/renderer/localShortcuts';
import { KeysSection } from '../../src/renderer/components/settings/KeysSection';

const key = (k: string, code: string, mods: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key: k, code, bubbles: true, ...mods });

beforeEach(() => {
  fake.state.prefs = { keybindings: {}, singleKeyShortcuts: true };
});
afterEach(cleanup);

describe('single-key combos', () => {
  it('a character key with or without Shift is a single key; the rest is not', () => {
    for (const c of ['S', 'Shift+Z', '?', 'Shift+?', '[', '+', 'Shift++', '1'])
      expect(isSingleKeyCombo(c), c).toBe(true);
    for (const c of ['Ctrl+S', 'Alt+S', 'Ctrl++', 'Space', 'Delete', 'Esc', 'F5', 'Shift+Tab'])
      expect(isSingleKeyCombo(c), c).toBe(false);
  });

  it('only acts with the preference on and the focus inside the editor', () => {
    const root = document.createElement('div');
    const inside = document.createElement('button');
    const outside = document.createElement('button');
    root.append(inside);
    document.body.append(root, outside);
    const s = key('s', 'KeyS');
    expect(singleKeyAllowed(s, root, inside)).toBe(true);
    expect(singleKeyAllowed(s, root, document.body)).toBe(true);
    expect(singleKeyAllowed(s, root, outside)).toBe(false);
    // Combinations and non-character keys are not single-key shortcuts.
    expect(singleKeyAllowed(key('s', 'KeyS', { ctrlKey: true }), root, outside)).toBe(true);
    expect(singleKeyAllowed(key(' ', 'Space'), root, outside)).toBe(true);
    fake.state.prefs.singleKeyShortcuts = false;
    expect(singleKeyAllowed(s, root, inside)).toBe(false);
    expect(singleKeyAllowed(key('Delete', 'Delete'), root, inside)).toBe(true);
    root.remove();
    outside.remove();
  });
});

describe('local shortcuts', () => {
  it('S splits in Video Studio, and does nothing with single keys off', () => {
    expect(localCommandFor(key('s', 'KeyS'), 'videoStudio')).toBe('video.split');
    expect(localCommandFor(key('b', 'KeyB', { ctrlKey: true }), 'videoStudio')).toBe('video.split');
    expect(localCommandFor(key(' ', 'Space'), 'videoStudio')).toBe('video.playPause');
    expect(localCommandFor(key('s', 'KeyS'), 'chat')).toBeNull();
    fake.state.prefs.singleKeyShortcuts = false;
    expect(localCommandFor(key('s', 'KeyS'), 'videoStudio')).toBeNull();
    // Space is not a character: play still works.
    expect(localCommandFor(key(' ', 'Space'), 'videoStudio')).toBe('video.playPause');
  });

  it('a changed shortcut replaces the built-in ones', () => {
    fake.state.prefs.keybindings = { 'video.split': 'Ctrl+Shift+S' };
    const ctrlShiftS = key('S', 'KeyS', { ctrlKey: true, shiftKey: true });
    expect(localCommandFor(ctrlShiftS, 'videoStudio')).toBe('video.split');
    expect(localCommandFor(key('s', 'KeyS'), 'videoStudio')).toBeNull();
    expect(localCommandFor(key('b', 'KeyB', { ctrlKey: true }), 'videoStudio')).toBeNull();
    expect(localKeysById('video.split')).toEqual(['Ctrl+Shift+S']);
  });

  it('a key given to another command of the area leaves its old owner', () => {
    fake.state.prefs.keybindings = { 'video.export': 'S' };
    expect(localCommandFor(key('s', 'KeyS'), 'videoStudio')).toBe('video.export');
    expect(localKeysById('video.split')).toEqual(['Ctrl+B']);
  });

  it('the chat box keys', () => {
    expect(localCommandFor(key('Enter', 'Enter', { ctrlKey: true }), 'chat')).toBe(
      'chat.sendParallel',
    );
    expect(localCommandFor(key('Tab', 'Tab', { shiftKey: true }), 'chat')).toBe('chat.cycleMode');
    expect(localCommandFor(key('Escape', 'Escape'), 'chat')).toBe('chat.stop');
    expect(localCommandFor(key('Enter', 'Enter'), 'chat')).toBeNull();
  });
});

describe('export and import', () => {
  it('a file made by Export imports back to the same shortcuts', () => {
    const own = { 'video.split': 'Ctrl+Shift+S', 'file.save': 'Ctrl+Alt+W' };
    const r = keymapImport(keymapExport(own), new Set(Object.keys(own)));
    expect(r).toEqual({ ok: true, keybindings: own, skipped: [] });
  });

  it('refuses a wrong file whole and leaves out unknown commands', () => {
    const known = new Set(['file.save']);
    expect(keymapImport('{nope', known)).toEqual({ ok: false, error: 'json' });
    expect(keymapImport('[1, 2]', known)).toEqual({ ok: false, error: 'shape' });
    expect(keymapImport('{"file.save": 3}', known)).toEqual({ ok: false, error: 'shape' });
    expect(keymapImport('{"file.save": "Ctrl+1", "gone.cmd": "Ctrl+2"}', known)).toEqual({
      ok: true,
      keybindings: { 'file.save': 'Ctrl+1' },
      skipped: ['gone.cmd'],
    });
  });
});

describe('Settings → Shortcuts', () => {
  const view = () => render(<KeysSection filter="" setFilter={() => {}} />);
  const rowOf = (label: RegExp) => screen.getByText(label).closest('tr')!;

  it('filters by the area where the shortcut acts', () => {
    view();
    // 7 of the chat; 19 of Video Studio (6, and 13 of a focused timeline clip: F6.4.3).
    expect(screen.getAllByRole('row')).toHaveLength(1 + 2 + 7 + 19);
    fireEvent.click(screen.getByRole('radio', { name: 'Video Studio' }));
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(19);
    expect(rows.every((r) => /Video Studio/.test(r.textContent ?? ''))).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'En toda la ventana' }));
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => (r as HTMLTableRowElement).cells[0]!.textContent),
    ).toEqual(['Guardar', 'Terminal']);
  });

  it('the recorder takes a single key for an area, and Esc cancels and says so', async () => {
    view();
    const btn = within(rowOf(/dividir clip/)).getByRole('button', { name: /dividir clip: S/ });
    fireEvent.click(btn);
    const rec = screen.getByRole('textbox', { name: /Esc cancela/ });
    fireEvent.keyDown(rec, { key: 'Escape', code: 'Escape' });
    expect(screen.getByRole('status').textContent).toMatch(/cancelada/);
    expect(fake.state.prefs.keybindings).toEqual({});
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(rowOf(/dividir clip/)).getByRole('button', { name: /dividir clip/ }),
      ),
    );
    fireEvent.click(within(rowOf(/dividir clip/)).getByRole('button', { name: /dividir clip/ }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: /Esc cancela/ }), {
      key: 'S',
      code: 'KeyS',
      ctrlKey: true,
      shiftKey: true,
    });
    await waitFor(() =>
      expect(fake.state.prefs.keybindings).toEqual({ 'video.split': 'Ctrl+Shift+S' }),
    );
  });

  it('a whole-window command still needs a combination', () => {
    view();
    fireEvent.click(within(rowOf(/^Terminal$/)).getByRole('button'));
    fireEvent.keyDown(screen.getByRole('textbox', { name: /Esc cancela/ }), {
      key: 'k',
      code: 'KeyK',
    });
    expect(screen.getByRole('textbox', { name: /Esc cancela/ })).toBeTruthy();
    expect(fake.state.prefs.keybindings).toEqual({});
  });

  it('export, reset all and import give back the same table', async () => {
    fake.state.prefs.keybindings = { 'video.split': 'Ctrl+Shift+S', 'file.save': 'Ctrl+Alt+W' };
    view();
    const table = () => screen.getAllByRole('row').map((r) => r.textContent);
    const before = table();
    let saved: Blob | null = null;
    URL.createObjectURL = vi.fn((b: Blob) => ((saved = b), 'blob:x'));
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Exportar' }));
    expect(click).toHaveBeenCalled();
    const text = await saved!.text();

    fireEvent.click(screen.getByRole('button', { name: 'Restablecer todos' }));
    await waitFor(() => expect(fake.state.prefs.keybindings).toEqual({}));
    expect(table()).not.toEqual(before);

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const f = new File([text], 'zinarix-atajos.json', { type: 'application/json' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [f] } });
    });
    await waitFor(() => expect(table()).toEqual(before));
    expect(screen.getByRole('status').textContent).toMatch(/importados: 2/);
    click.mockRestore();
  });

  it('with single keys off, the switch says so and a single-key shortcut looks off', () => {
    view();
    fireEvent.click(screen.getByRole('switch', { name: /una sola tecla/ }));
    expect(fake.state.prefs.singleKeyShortcuts).toBe(false);
    const kbd = rowOf(/dividir clip/).querySelector('kbd')!;
    expect(kbd.className).toMatch(/muted/);
    expect(rowOf(/reproducir/).querySelector('kbd')!.className).not.toMatch(/muted/);
    expect(screen.getByText(/están apagados/)).toBeTruthy();
  });
});
