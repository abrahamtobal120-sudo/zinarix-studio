// @vitest-environment jsdom
// F4.13.3: the 3D studio's dialogs are Modals (focus trapped and given back) and its menus are
// Menus (keyboard), and every button has a name.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Studio3D } from '../../src/renderer/components/three/Studio3D';
import { get3, set3 } from '../../src/renderer/components/three/store3d';
import { makeMesh, newScene } from '../../src/shared/scene3d';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
// No WebGL in jsdom: the studio shows its "no WebGL" note instead of the viewport.
vi.mock('../../src/renderer/components/three/viewport3d', () => ({
  Viewport: class {
    constructor() {
      throw new Error('no webgl');
    }
  },
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  // focusables() skips elements without boxes; jsdom has none.
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
});

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  (window as unknown as { omni: unknown }).omni = {
    scene3d: { info: () => Promise.resolve({ blender: null, outDir: 'C:/out' }) },
    gen3d: { info: () => Promise.resolve({ connected: false, models: [] }) },
    on: () => () => {},
  };
});

afterEach(() => {
  act(() => set3({ dialog: false, genOpen: false, physOpen: false }));
  cleanup();
});

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

describe('Studio3D dialogs and menus', () => {
  it('the render dialog traps Tab and gives the focus back when it closes', async () => {
    render(<Studio3D />);
    const opener = screen.getByRole('button', { name: /renderizar|render/i });
    opener.focus();
    act(() => set3({ dialog: true }));
    const dlg = await screen.findByRole('dialog', { name: /renderizar a video|render to video/i });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(dlg.contains(document.activeElement)).toBe(true);
    // Tab on the last control wraps to the first one; Shift+Tab there goes back to the last.
    const all = [...dlg.querySelectorAll<HTMLElement>('button, select, input')];
    const first = all[0]!;
    const last = all[all.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    act(() => set3({ dialog: false }));
    expect(document.activeElement).toBe(opener);
  });

  it('the AI dialog is a modal too', async () => {
    render(<Studio3D />);
    act(() => set3({ genOpen: true }));
    const dlg = await screen.findByRole('dialog', { name: /generar|generate/i });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
  });

  it('the physics button bakes a fall into keys (one undoable step)', async () => {
    act(() =>
      set3({
        scene: newScene({ nodes: [makeMesh('box', { id: 'c1', position: [0, 3, 0] })] }),
        selected: null,
        past: [],
      }),
    );
    render(<Studio3D />);
    fireEvent.click(screen.getByRole('button', { name: /^(física|physics)$/i }));
    const dlg = await screen.findByRole('dialog', { name: /simular física|simulate physics/i });
    fireEvent.click(
      [...dlg.ownerDocument.querySelectorAll('button')].find((b) =>
        /^(simular|simulate)$/i.test(b.textContent ?? ''),
      )!,
    );
    const s = get3();
    expect(s.physOpen).toBe(false);
    expect(s.past.length).toBe(1);
    const py = s.scene.nodes[0]!.keys?.py;
    expect(py?.[0]?.v).toBeCloseTo(3, 3);
    expect(py![py!.length - 1]!.v).toBeCloseTo(0.5, 1);
    act(() => set3({ playing: false }));
  });

  it('opens the templates menu with the keyboard and closes it with Esc', async () => {
    render(<Studio3D />);
    const trigger = screen.getByRole('button', { name: /plantillas|templates/i });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    await screen.findByRole('menu');
    await tick();
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(1);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('names every button', () => {
    const { baseElement } = render(<Studio3D />);
    const bad = [...baseElement.querySelectorAll('button')].filter(
      (b) => !/[\p{L}\p{N}]/u.test((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()),
    );
    expect(bad.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
  });
});
