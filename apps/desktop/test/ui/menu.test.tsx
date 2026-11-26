// @vitest-environment jsdom
// Redesign F1.4.5: Menu with checkbox, radio and submenu rows, and ContextMenu.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from '../../src/renderer/ui/ContextMenu';
import { Menu } from '../../src/renderer/ui/Menu';
import type { MenuItem } from '../../src/renderer/ui/Menu';

beforeAll(() => {
  // jsdom lacks what Radix' positioning and pointer code call.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

/** Radix moves focus on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

afterEach(cleanup);

const noop = () => {};

/** One row of every kind, plus the ones the arrows must skip. */
const everyKind = (
  over: { onWrap?: (v: boolean) => void; onDark?: () => void } = {},
): MenuItem[] => [
  { type: 'label', label: 'Vista' },
  { type: 'item', label: 'Abrir', onSelect: noop, shortcut: 'Ctrl+O' },
  { type: 'checkbox', label: 'Ajuste de línea', checked: true, onCheckedChange: over.onWrap },
  { type: 'checkbox', label: 'Minimapa', checked: false },
  { type: 'separator' },
  { type: 'radio', label: 'Claro', checked: true },
  { type: 'radio', label: 'Oscuro', checked: false, onSelect: over.onDark },
  { type: 'item', label: 'Bloqueado', onSelect: noop, disabled: true },
  { type: 'submenu', label: 'Exportar', items: [{ label: 'PDF', onSelect: noop }] },
  { type: 'item', label: 'Borrar', onSelect: noop, danger: true },
];

async function openMenu(items: MenuItem[]) {
  render(<Menu trigger={<button>Ver</button>} items={items} />);
  const trigger = screen.getByRole('button', { name: 'Ver' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  await screen.findByRole('menu');
  await tick();
  return trigger;
}

const focusedText = () => document.activeElement?.textContent ?? '';

describe('Menu: kinds of row', () => {
  it('arrows walk every kind of row, checkboxes and radios included', async () => {
    await openMenu(everyKind());
    const seen: string[] = [focusedText()];
    for (let i = 0; i < 5; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      await tick();
      seen.push(focusedText());
    }
    // The label, the separator and the disabled row never take focus.
    expect(seen).toEqual([
      'AbrirCtrlO',
      'Ajuste de línea',
      'Minimapa',
      'Claro',
      'Oscuro',
      'Exportar›',
    ]);
    expect(document.activeElement!.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await tick();
    expect(focusedText()).toBe('Borrar');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    await tick();
    expect(focusedText()).toBe('Exportar›');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await tick();
    expect(focusedText()).toBe('AbrirCtrlO');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    await tick();
    expect(focusedText()).toBe('Borrar');
  });

  it('each kind has its role and state', async () => {
    await openMenu(everyKind());
    const wrap = screen.getByRole('menuitemcheckbox', { name: 'Ajuste de línea' });
    expect(wrap.getAttribute('aria-checked')).toBe('true');
    expect(wrap.querySelector('.ui-menu-check')).not.toBeNull();
    const map = screen.getByRole('menuitemcheckbox', { name: 'Minimapa' });
    expect(map.getAttribute('aria-checked')).toBe('false');
    expect(map.querySelector('.ui-menu-check')).toBeNull();
    const radios = screen.getAllByRole('menuitemradio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    // Radio rows that follow one another share one group.
    expect(radios[0]!.closest('[role="group"]')).toBe(radios[1]!.closest('[role="group"]'));
    expect(screen.getByRole('separator')).toBeTruthy();
    expect(screen.getByText('Vista').getAttribute('role')).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Bloqueado' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(screen.getByRole('menuitem', { name: 'Borrar' }).className).toContain('is-danger');
  });

  it('Escape closes and gives focus back to the trigger', async () => {
    const trigger = await openMenu(everyKind());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await tick();
    expect(screen.getByRole('menuitemcheckbox', { name: 'Ajuste de línea' })).toBe(
      document.activeElement,
    );
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('typing a letter jumps to the row that starts with it', async () => {
    await openMenu(everyKind());
    fireEvent.keyDown(document.activeElement!, { key: 'm' });
    await tick();
    // A checkbox: its mark is not part of the text the search reads.
    expect(focusedText()).toBe('Minimapa');
    // Radix remembers what was typed for a second; wait it out before the next letter.
    await act(() => new Promise<void>((r) => setTimeout(r, 1100)));
    fireEvent.keyDown(document.activeElement!, { key: 'e' });
    await tick();
    expect(focusedText()).toBe('Exportar›');
    await act(() => new Promise<void>((r) => setTimeout(r, 1100)));
    fireEvent.keyDown(document.activeElement!, { key: 'o' });
    await tick();
    expect(focusedText()).toBe('Oscuro');
  });

  it('a checkbox row reports the new value and a radio row its pick', async () => {
    const onWrap = vi.fn();
    const onDark = vi.fn();
    await openMenu(everyKind({ onWrap, onDark }));
    const wrap = screen.getByRole('menuitemcheckbox', { name: 'Ajuste de línea' });
    wrap.focus();
    fireEvent.keyDown(wrap, { key: 'Enter' });
    expect(onWrap).toHaveBeenCalledTimes(1);
    expect(onWrap).toHaveBeenLastCalledWith(false);
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Ver' }), { key: 'Enter' });
    const dark = await screen.findByRole('menuitemradio', { name: 'Oscuro' });
    dark.focus();
    fireEvent.keyDown(dark, { key: ' ' });
    fireEvent.keyUp(dark, { key: ' ' });
    expect(onDark).toHaveBeenCalledTimes(1);
  });

  it('a controlled checkbox row shows the new state the next time it opens', async () => {
    function Harness() {
      const [on, setOn] = useState(false);
      return (
        <Menu
          trigger={<button>Ver</button>}
          items={[{ type: 'checkbox', label: 'Minimapa', checked: on, onCheckedChange: setOn }]}
        />
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Ver' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const box = await screen.findByRole('menuitemcheckbox');
    fireEvent.keyDown(box, { key: 'Enter' });
    await tick();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect((await screen.findByRole('menuitemcheckbox')).getAttribute('aria-checked')).toBe('true');
  });

  it('a typed submenu opens with the right arrow and closes with the left one', async () => {
    await openMenu(everyKind());
    const sub = screen.getByRole('menuitem', { name: /Exportar/ });
    sub.focus();
    fireEvent.keyDown(sub, { key: 'ArrowRight' });
    const pdf = await screen.findByRole('menuitem', { name: 'PDF' });
    await tick();
    expect(document.activeElement).toBe(pdf);
    fireEvent.keyDown(pdf, { key: 'ArrowLeft' });
    await tick();
    expect(screen.queryByRole('menuitem', { name: 'PDF' })).toBeNull();
    expect(document.activeElement).toBe(sub);
  });
});

describe('ContextMenu', () => {
  function Harness({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
    return (
      <ContextMenu items={everyKind()} label="Acciones" onOpenChange={onOpenChange}>
        <div tabIndex={0} data-testid="area">
          archivo.txt
        </div>
      </ContextMenu>
    );
  }

  it('opens with the right button and takes the same items as Menu', async () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByTestId('area'));
    const menu = await screen.findByRole('menu', { name: 'Acciones' });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(menu.querySelectorAll('[role="menuitemcheckbox"]').length).toBe(2);
    expect(menu.querySelectorAll('[role="menuitemradio"]').length).toBe(2);
    expect(screen.getByRole('menuitem', { name: /Exportar/ })).toBeTruthy();
  });

  it.each([
    ['Shift+F10', { key: 'F10', shiftKey: true }],
    ['the menu key', { key: 'ContextMenu' }],
  ])('opens with %s, arrows move, Escape closes and focus returns', async (_name, key) => {
    render(<Harness />);
    const area = screen.getByTestId('area');
    area.focus();
    fireEvent.keyDown(area, key);
    await screen.findByRole('menu');
    await tick();
    // Opened from the keyboard, the first row already has focus.
    expect(focusedText()).toBe('AbrirCtrlO');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await tick();
    expect(focusedText()).toBe('Ajuste de línea');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(area);
  });

  it('plain F10 and other keys do not open it', () => {
    render(<Harness />);
    const area = screen.getByTestId('area');
    area.focus();
    fireEvent.keyDown(area, { key: 'F10' });
    fireEvent.keyDown(area, { key: 'Enter' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a right click inside the open menu does not reach the trigger', async () => {
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.contextMenu(screen.getByTestId('area'));
    const item = await screen.findByRole('menuitem', { name: /Abrir/ });
    onOpenChange.mockClear();
    const notPrevented = fireEvent.contextMenu(item);
    expect(notPrevented).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('menu', { name: 'Acciones' })).toBeTruthy();
  });

  it('disabled leaves the native menu alone', () => {
    render(
      <ContextMenu items={everyKind()} disabled>
        <div tabIndex={0} data-testid="area" />
      </ContextMenu>,
    );
    const area = screen.getByTestId('area');
    expect(fireEvent.contextMenu(area)).toBe(true);
    fireEvent.keyDown(area, { key: 'ContextMenu' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
