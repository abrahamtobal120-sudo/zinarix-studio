// @vitest-environment jsdom
// F4.13.2: the vector and paint editors name every button, their tools say which one is on, and
// the shapes menu of the vector editor works with the keyboard.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PaintView } from '../../src/renderer/components/paint/PaintView';
import { VectorEditor } from '../../src/renderer/components/vector/VectorEditor';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(cleanup);

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

/** Buttons with no accessible name: aria-label, or text that is not a lone symbol. */
function unnamed(root: HTMLElement): string[] {
  return [...root.querySelectorAll('button')]
    .filter((b) => {
      const name = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
      return !/[\p{L}\p{N}]/u.test(name);
    })
    .map((b) => b.outerHTML.slice(0, 80));
}

describe('VectorEditor', () => {
  it('names every button and marks the active tool', () => {
    const { container } = render(<VectorEditor path="C:/a.svg" />);
    expect(unnamed(container)).toEqual([]);
    const tools = screen.getByRole('radiogroup', { name: /herramientas|tools/i });
    const on = [...tools.querySelectorAll('[role="radio"]')].filter(
      (r) => r.getAttribute('aria-checked') === 'true',
    );
    expect(on).toHaveLength(1);
    expect(on[0]!.getAttribute('aria-label')).toMatch(/\(V\)/);
    expect(screen.getByRole('button', { name: /acercar|zoom in/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /alejar|zoom out/i })).toBeTruthy();
  });

  it('opens, walks and closes the shapes menu with the keyboard', async () => {
    render(<VectorEditor path="C:/a.svg" />);
    const trigger = screen.getByRole('button', { name: /formas|shapes/i });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    await screen.findByRole('menu');
    await tick();
    expect(screen.getAllByRole('menuitem').length).toBe(6);
    const first = document.activeElement;
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await tick();
    expect(document.activeElement).not.toBe(first);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

/** window.omni for PaintView: reading the drawing fails, or never ends. */
function paintApi(read: () => Promise<unknown>): void {
  (window as unknown as { omni: unknown }).omni = {
    workspace: { readFile: read, readBytes: read },
    on: () => () => {},
  };
}

describe('PaintView', () => {
  it('shows a load failure as an alert with Retry', async () => {
    paintApi(() => Promise.reject(new Error('kaput')));
    render(<PaintView path="C:/a.zdraw" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/kaput/);
    expect(screen.getByRole('button', { name: /reintentar|retry/i })).toBeTruthy();
  });

  it('names every swatch and tool button', () => {
    paintApi(() => new Promise(() => {}));
    const { container } = render(<PaintView path="C:/a.zdraw" />);
    expect(unnamed(container)).toEqual([]);
    expect(screen.getByRole('button', { name: /^(rojo|red) #e74c3c$/i })).toBeTruthy();
    const tools = screen.getByRole('radiogroup', { name: /herramientas|tools/i });
    const on = [...tools.querySelectorAll('[role="radio"]')].filter(
      (r) => r.getAttribute('aria-checked') === 'true',
    );
    expect(on).toHaveLength(1);
  });
});
