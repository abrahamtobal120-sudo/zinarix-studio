// @vitest-environment jsdom
// Redesign F6.1.5: ui/Popover (focus in, Esc closes and gives the focus back, click outside closes)
// and the three floating windows that use it: help bubble, language server and bridge.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useRef, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HelperBubble } from '../../src/renderer/components/helper/HelperBubble';
import { Popover } from '../../src/renderer/ui/Popover';

// Some modules read the saved settings while they load, before any test hook runs.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

// The bubble's answers use Markdown, which pulls in Monaco; the tests never draw an answer.
vi.mock('../../src/renderer/components/Markdown', () => ({ Markdown: () => null }));
vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

beforeAll(() => {
  // jsdom lacks what Radix' positioning and pointer code call.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function Demo({ withInitial = false }: { withInitial?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  return (
    <>
      <button>Fuera</button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Servidor de lenguaje"
        initialFocus={withInitial ? box : undefined}
        trigger={<button>Abrir</button>}
      >
        <button>Primero</button>
        <input ref={box} aria-label="Caja" />
        <button onClick={() => setOpen(false)}>Cerrar</button>
      </Popover>
    </>
  );
}

async function openDemo(withInitial = false) {
  render(<Demo withInitial={withInitial} />);
  const trigger = screen.getByRole('button', { name: 'Abrir' });
  trigger.focus();
  fireEvent.click(trigger);
  await screen.findByRole('dialog', { name: 'Servidor de lenguaje' });
  await tick();
  return trigger;
}

describe('Popover', () => {
  it('the trigger says it opens a dialog and whether it is open', async () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Abrir' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    await tick();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('the focus goes into the window on opening (first control)', async () => {
    await openDemo();
    expect(document.activeElement?.textContent).toBe('Primero');
  });

  it('initialFocus picks where the focus lands', async () => {
    await openDemo(true);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Caja' }));
  });

  it('Esc closes it and gives the focus back to the trigger, without reaching the window', async () => {
    const seen: string[] = [];
    const onWin = (e: KeyboardEvent) => seen.push(e.key);
    window.addEventListener('keydown', onWin);
    try {
      const trigger = await openDemo(true);
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await tick();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(seen).not.toContain('Escape');
    } finally {
      window.removeEventListener('keydown', onWin);
    }
  });

  it('a button inside that closes it also gives the focus back', async () => {
    const trigger = await openDemo();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('a click outside closes it without pulling the focus back', async () => {
    await openDemo();
    const outside = screen.getByRole('button', { name: 'Fuera' });
    // A whole click: this Radix closes once the click ends, not on pointerdown.
    fireEvent.pointerDown(outside);
    fireEvent.mouseDown(outside);
    outside.focus();
    fireEvent.pointerUp(outside);
    fireEvent.mouseUp(outside);
    fireEvent.click(outside);
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });
});

describe('help bubble', () => {
  const stub = () =>
    ((window as unknown as { omni: unknown }).omni = {
      on: () => () => {},
      helper: {
        status: () =>
          Promise.resolve({
            ollama: 'running',
            installed: true,
            hasModel: true,
            chunks: 3,
            models: [],
          }),
      },
    });
  const bubble = () => document.querySelector<HTMLButtonElement>('.hlp-bubble')!;

  it('opens as a popover with the focus in the question box; Esc gives it back to the bubble', async () => {
    stub();
    render(<HelperBubble />);
    const b = bubble();
    b.focus();
    fireEvent.click(b);
    await screen.findByRole('dialog');
    await tick();
    await tick();
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(b);
  });

  it('the arrows move the bubble, Shift moves it more, Home puts it back; the spot is saved', () => {
    stub();
    render(<HelperBubble />);
    const b = bubble();
    const right0 = parseFloat(b.style.right);
    const bottom0 = parseFloat(b.style.bottom);
    fireEvent.keyDown(b, { key: 'ArrowLeft' });
    expect(parseFloat(b.style.right)).toBe(right0 + 10);
    fireEvent.keyDown(b, { key: 'ArrowUp', shiftKey: true });
    expect(parseFloat(b.style.bottom)).toBe(bottom0 + 50);
    expect(JSON.parse(localStorage.getItem('zs.helperPos')!)).toEqual({
      right: right0 + 10,
      bottom: bottom0 + 50,
    });
    // Moving does not open the window.
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(b, { key: 'Home' });
    expect(parseFloat(b.style.right)).toBe(right0);
    expect(localStorage.getItem('zs.helperPos')).toBeNull();
    expect(b.getAttribute('aria-describedby')).toBe('hlp-bubble-keys');
    expect(document.getElementById('hlp-bubble-keys')?.textContent).toMatch(/Home|Inicio/);
  });

  it('says where it went', async () => {
    stub();
    render(<HelperBubble />);
    fireEvent.keyDown(bubble(), { key: 'ArrowLeft' });
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    expect(document.querySelector('[data-announce="polite"]')?.textContent).toMatch(/px/);
  });
});

describe('the three floating windows use ui/Popover', () => {
  const src = (p: string) =>
    readFileSync(join(import.meta.dirname, '../../src/renderer/components', p), 'utf8');
  it.each(['helper/HelperBubble.tsx', 'LspStatusItem.tsx', 'BridgeStatus.tsx'])('%s', (file) => {
    const s = src(file);
    expect(s).toMatch(/<Popover\b/);
    // No hand-made dialog, outside-click listener or Esc handling left behind.
    expect(s).not.toMatch(/role="dialog"/);
    expect(s).not.toMatch(/addEventListener\('pointerdown'/);
    expect(s).not.toMatch(/key === 'Escape'/);
  });
});
