// @vitest-environment jsdom
// F.8 (Phase 4 VA pass): a Modal opened from a menu item keeps the focus (the closing menu gave
// it back to its trigger right after the dialog took it) and returns it to the menu's trigger.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Menu } from '../../src/renderer/ui/Menu';
import { Modal } from '../../src/renderer/ui/Modal';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  // focusables() skips elements without client rects, and jsdom has none.
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
});
afterEach(cleanup);

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

function Host() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu
        label="Agregar"
        trigger={<button>Agregar</button>}
        items={[{ label: 'Generar con IA…', onSelect: () => setOpen(true) }]}
      />
      {open && (
        <Modal title="Generar" onClose={() => setOpen(false)} portal={false}>
          <input aria-label="Descripción" />
        </Modal>
      )}
    </>
  );
}

describe('Modal opened from a menu item', () => {
  it('keeps the focus inside and gives it back to the menu trigger', async () => {
    render(<Host />);
    const trigger = screen.getByRole('button', { name: 'Agregar' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    await screen.findByRole('menu');
    await tick();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await tick();
    await tick();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
