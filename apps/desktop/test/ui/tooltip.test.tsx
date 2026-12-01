// @vitest-environment jsdom
// Rediseño F1.4.7: the tooltip shows on keyboard focus, closes with Esc and names icon buttons.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IconButton, Tooltip, TooltipProvider } from '../../src/renderer/ui';

const RENDERER = join(__dirname, '../../src/renderer');

beforeAll(() => {
  // jsdom lacks what Radix' positioning code calls.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

/** Moves the keyboard focus the way Tab does: onto the next button of the page. */
function tabTo(el: HTMLElement): void {
  act(() => el.focus());
}

/** The visible bubble (Radix also keeps a hidden copy with role="tooltip" for screen readers). */
const bubble = () => document.querySelector('.ui-tooltip');

describe('Tooltip', () => {
  it('appears when the control takes the keyboard focus and Esc closes it', async () => {
    render(
      <TooltipProvider delayDuration={400} skipDelayDuration={150}>
        <button>Antes</button>
        <Tooltip content="Guardar el archivo">
          <button>Guardar</button>
        </Tooltip>
      </TooltipProvider>,
    );
    expect(screen.queryByRole('tooltip')).toBeNull();

    tabTo(screen.getByRole('button', { name: 'Antes' }));
    expect(screen.queryByRole('tooltip')).toBeNull();

    const save = screen.getByRole('button', { name: 'Guardar' });
    tabTo(save);
    expect(document.activeElement).toBe(save);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Guardar el archivo');
    expect(bubble()).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(bubble()).toBeNull();
    // Esc closes the tooltip only: the focus stays where it was.
    expect(document.activeElement).toBe(save);
  });

  it('closes when the focus leaves', async () => {
    render(
      <Tooltip content="Guardar el archivo">
        <button>Guardar</button>
      </Tooltip>,
    );
    const save = screen.getByRole('button', { name: 'Guardar' });
    tabTo(save);
    await screen.findByRole('tooltip');
    act(() => save.blur());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('draws the shortcut as keys and opens on the side it is told', async () => {
    render(
      <Tooltip content="Guardar" shortcut="Ctrl+S" side="bottom">
        <button>Guardar</button>
      </Tooltip>,
    );
    tabTo(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByRole('tooltip');
    const tip = bubble()!;
    expect(tip.getAttribute('data-side')).toBe('bottom');
    const kbd = tip.querySelector('kbd.ui-kbd')!;
    expect(kbd.getAttribute('aria-label')).toBe('Ctrl+S');
    expect([...kbd.querySelectorAll('.ui-kbd-key')].map((k) => k.textContent)).toEqual([
      'Ctrl',
      'S',
    ]);
  });

  it('with no content it renders the child alone', () => {
    render(
      <Tooltip content="">
        <button>Guardar</button>
      </Tooltip>,
    );
    tabTo(screen.getByRole('button', { name: 'Guardar' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('IconButton tooltip', () => {
  it('uses its aria-label when no tooltip is given', async () => {
    render(<IconButton aria-label="Cerrar" icon={<svg />} />);
    tabTo(screen.getByRole('button', { name: 'Cerrar' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Cerrar');
  });

  it('shows `tooltip` and the shortcut, and keeps aria-label as its name', async () => {
    render(
      <IconButton
        aria-label="Guardar"
        tooltip="Guardar el archivo"
        shortcut="Ctrl+S"
        icon={<svg />}
      />,
    );
    const b = screen.getByRole('button', { name: 'Guardar' });
    tabTo(b);
    await screen.findByRole('tooltip');
    expect(bubble()!.textContent).toContain('Guardar el archivo');
    expect(bubble()!.querySelector('kbd')!.getAttribute('aria-label')).toBe('Ctrl+S');
    expect(b.getAttribute('aria-label')).toBe('Guardar');
  });

  it('tooltip={false} shows none', () => {
    render(<IconButton aria-label="Cerrar" tooltip={false} icon={<svg />} />);
    tabTo(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('the app', () => {
  it('wraps <App /> in one TooltipProvider with the delays of the spec', () => {
    const main = readFileSync(join(RENDERER, 'main.tsx'), 'utf8');
    expect(main).toMatch(
      /<TooltipProvider delayDuration=\{400\} skipDelayDuration=\{150\}>\s*<App \/>\s*<\/TooltipProvider>/,
    );
  });

  it('keeps tooltips out of the title bar: the top collision edge is --safe-top', () => {
    const src = readFileSync(join(RENDERER, 'ui/Tooltip.tsx'), 'utf8');
    expect(src).toContain("getPropertyValue('--safe-top')");
    expect(src).toMatch(/collisionPadding=\{\{ top: safeTop\(\) \+ EDGE/);
  });
});
