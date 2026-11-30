// @vitest-environment jsdom
// Redesign F1.4.4: the one Modal, and ModalShell as a thin adapter over it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../../src/renderer/components/ConfirmDialog';
import { ModalShell } from '../../src/renderer/components/ModalShell';
import { confirmDialog } from '../../src/renderer/confirm';
import { Modal } from '../../src/renderer/ui/Modal';

const UI_DIR = join(__dirname, '../../src/renderer/ui');

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // The focus helpers skip elements without boxes; jsdom gives none, so hand them one.
  Element.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
});

afterEach(() => cleanup());

const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

/** A key pressed wherever the focus is, as the browser sends it. Returns false when prevented. */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
}

/** An opener button plus whatever `children` draws while open. */
function Opener({
  name = 'Abrir',
  children,
}: {
  name?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>{name}</button>
      {open && children(() => setOpen(false))}
    </>
  );
}

function open(name = 'Abrir'): HTMLElement {
  const opener = screen.getByRole('button', { name });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

// The three shapes the app's modals use: Settings names itself with the id of its own title,
// Providers and Usage with a label; all draw their own close button.
const SHELLS = [
  { name: 'Ajustes', props: { className: 'settings', labelledBy: 'settings-title' } },
  { name: 'Proveedores', props: { className: 'providers', label: 'Proveedores' } },
  { name: 'Uso', props: { className: 'usage', label: 'Uso' } },
] as const;

describe('ModalShell (adapter over Modal)', () => {
  for (const { name, props } of SHELLS) {
    it(`${name}: focus moves in, Tab stays inside, Esc closes and focus returns to the opener`, () => {
      const onClose = vi.fn();
      render(
        <>
          <Opener>
            {(close) => (
              <ModalShell
                {...props}
                onClose={() => {
                  onClose();
                  close();
                }}
              >
                <h2 id="settings-title">{name}</h2>
                <button>Primero</button>
                <input aria-label="Buscar" />
                <button>Último</button>
              </ModalShell>
            )}
          </Opener>
          <button>Fuera</button>
        </>,
      );
      const opener = open();
      const dialog = screen.getByRole('dialog', { name });
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      // Same markup as always: .modal-backdrop > div.<className>, mounted in place.
      expect(dialog.className).toBe(props.className);
      expect(dialog.parentElement!.classList.contains('modal-backdrop')).toBe(true);
      expect(dialog.closest('#ui-portal')).toBeNull();

      const first = screen.getByRole('button', { name: 'Primero' });
      const last = screen.getByRole('button', { name: 'Último' });
      expect(document.activeElement).toBe(first);

      // Tab on the last control wraps to the first, Shift+Tab on the first to the last.
      last.focus();
      expect(press('Tab')).toBe(false);
      expect(document.activeElement).toBe(first);
      expect(press('Tab', { shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe(last);
      // In the middle the browser moves the focus itself.
      screen.getByLabelText('Buscar').focus();
      expect(press('Tab')).toBe(true);
      // Focus that ended outside (on <body>, or on the page behind) is pulled back in.
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
      expect(press('Tab')).toBe(false);
      expect(document.activeElement).toBe(first);
      screen.getByRole('button', { name: 'Fuera' }).focus();
      expect(press('Tab', { shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe(last);

      press('Escape');
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(opener);
    });
  }

  it('Esc closes with the focus on <body> too', () => {
    const onClose = vi.fn();
    render(
      <ModalShell onClose={onClose} label="Uso">
        <button>Único</button>
      </ModalShell>,
    );
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a child that already took the focus keeps it, and the opener still gets it back', () => {
    render(
      <Opener>
        {(close) => (
          <ModalShell onClose={close} label="Renombrar">
            <button>Primero</button>
            <input aria-label="Nombre" autoFocus />
          </ModalShell>
        )}
      </Opener>,
    );
    const opener = open();
    expect(document.activeElement).toBe(screen.getByLabelText('Nombre'));
    press('Escape');
    expect(document.activeElement).toBe(opener);
  });

  it('without controls the box itself takes the focus and Tab stays on it', () => {
    render(
      <ModalShell onClose={() => {}} label="Aviso">
        <p>Solo texto</p>
      </ModalShell>,
    );
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    expect(press('Tab')).toBe(false);
    expect(document.activeElement).toBe(dialog);
  });

  it('a field that uses Esc for itself keeps the modal open', () => {
    const onClose = vi.fn();
    render(
      <ModalShell onClose={onClose} label="Uso">
        {/* Like the budget field of Usage: Esc cancels the edit only. */}
        <input aria-label="Tope" onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} />
        {/* Like the reason field of the code review. */}
        <input aria-label="Motivo" onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} />
        <button>Otro</button>
      </ModalShell>,
    );
    screen.getByLabelText('Tope').focus();
    press('Escape');
    screen.getByLabelText('Motivo').focus();
    press('Escape');
    expect(onClose).not.toHaveBeenCalled();
    screen.getByRole('button', { name: 'Otro' }).focus();
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the backdrop: closes by default, runs onBackdrop when given, and null does nothing', () => {
    const onClose = vi.fn();
    const onBackdrop = vi.fn();
    const { rerender } = render(
      <ModalShell onClose={onClose} label="Uso">
        <button>Dentro</button>
      </ModalShell>,
    );
    const backdrop = () => screen.getByRole('dialog').parentElement!;
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Dentro' }));
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(backdrop());
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <ModalShell onClose={onClose} onBackdrop={onBackdrop} label="Uso">
        <button>Dentro</button>
      </ModalShell>,
    );
    fireEvent.mouseDown(backdrop());
    expect(onBackdrop).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <ModalShell onClose={onClose} onBackdrop={null} label="Uso">
        <button>Dentro</button>
      </ModalShell>,
    );
    fireEvent.mouseDown(backdrop());
    expect(onBackdrop).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    // onBackdrop={null} does not turn Esc off.
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps backdropClassName, describedBy and style', () => {
    render(
      <ModalShell
        onClose={() => {}}
        className="onboarding"
        backdropClassName="onboarding-backdrop"
        labelledBy="t"
        label="ignored"
        describedBy="d"
        style={{ width: 300 }}
      >
        <h2 id="t">Bienvenida</h2>
        <p id="d">Texto</p>
      </ModalShell>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Bienvenida' });
    expect(dialog.hasAttribute('aria-label')).toBe(false);
    expect(dialog.getAttribute('aria-describedby')).toBe('d');
    expect(dialog.style.width).toBe('300px');
    expect(dialog.style.outlineStyle).toBe('none');
    const backdrop = dialog.parentElement!;
    expect(backdrop.classList.contains('onboarding-backdrop')).toBe(true);
    // A caller with its own backdrop class places the box itself.
    expect(backdrop.classList.contains('ui-modal-backdrop-top')).toBe(false);
    expect(backdrop.classList.contains('ui-modal-backdrop')).toBe(true);
  });
});

describe('stack of modals', () => {
  it('only the top one answers Esc and traps Tab; closing it returns the focus below', () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    render(
      <ModalShell onClose={closeA} label="Abajo">
        <button>A1</button>
        <Opener name="Abrir B">
          {(close) => (
            <ModalShell
              label="Arriba"
              onClose={() => {
                closeB();
                close();
              }}
            >
              <button>B1</button>
              <button>B2</button>
            </ModalShell>
          )}
        </Opener>
      </ModalShell>,
    );
    const openerB = open('Abrir B');
    const b1 = screen.getByRole('button', { name: 'B1' });
    const b2 = screen.getByRole('button', { name: 'B2' });
    expect(document.activeElement).toBe(b1);
    b2.focus();
    press('Tab');
    expect(document.activeElement).toBe(b1);
    // Focus that slipped into the modal below goes back to the top one.
    screen.getByRole('button', { name: 'A1' }).focus();
    press('Tab');
    expect(document.activeElement).toBe(b1);

    press('Escape');
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Arriba' })).toBeNull();
    expect(document.activeElement).toBe(openerB);

    press('Escape');
    expect(closeA).toHaveBeenCalledTimes(1);
  });

  it('a Modal and a ModalShell share the same stack', () => {
    const closeShell = vi.fn();
    const closeModal = vi.fn();
    render(
      <>
        <ModalShell onClose={closeShell} label="Abajo">
          <button>A1</button>
        </ModalShell>
        <Modal onClose={closeModal} title="Arriba">
          <button>B1</button>
        </Modal>
      </>,
    );
    press('Escape');
    expect(closeModal).toHaveBeenCalledTimes(1);
    expect(closeShell).not.toHaveBeenCalled();
  });
});

describe('confirmation on top of a modal', () => {
  function Scene({ onClose }: { onClose: () => void }) {
    return (
      <>
        <Opener>
          {(close) => (
            <ModalShell
              label="Ajustes"
              onClose={() => {
                onClose();
                close();
              }}
            >
              <button>Borrar todo</button>
            </ModalShell>
          )}
        </Opener>
        <ConfirmDialog />
      </>
    );
  }

  it('Esc closes only the confirmation; the next Esc closes the modal', async () => {
    const onClose = vi.fn();
    render(<Scene onClose={onClose} />);
    const opener = open();
    const inModal = screen.getByRole('button', { name: 'Borrar todo' });
    expect(document.activeElement).toBe(inModal);

    let answer: boolean | undefined;
    act(() => {
      void confirmDialog('¿Borrar?').then((ok) => (answer = ok));
    });
    const confirm = screen.getByRole('alertdialog');
    // The modal below leaves the focus to the confirmation, and its buttons can be reached.
    expect(confirm.contains(document.activeElement)).toBe(true);
    expect(confirm.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe('none');
    // Tab belongs to the confirmation too: the modal does not pull the focus back.
    press('Tab');
    expect(confirm.contains(document.activeElement)).toBe(true);

    press('Escape');
    await flush();
    expect(answer).toBe(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
    expect(document.activeElement).toBe(inModal);

    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('Esc outside the confirmation cancels it, not the modal below', async () => {
    const onClose = vi.fn();
    render(<Scene onClose={onClose} />);
    open();
    let answer: boolean | undefined;
    act(() => {
      void confirmDialog('¿Borrar?', { danger: true }).then((ok) => (answer = ok));
    });
    // F4.14.1: the confirmation is a Modal on top of the stack, so Esc anywhere is its own.
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await flush();
    expect(answer).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
  });

  it('is an alertdialog named by its title and described by the question', () => {
    render(<ConfirmDialog />);
    act(() => {
      void confirmDialog('¿Borrar 3 archivos?', { danger: true, title: 'Borrar' });
    });
    const box = screen.getByRole('alertdialog', { name: 'Borrar' });
    const named = box.getAttribute('aria-labelledby');
    const described = box.getAttribute('aria-describedby');
    expect(named).toBeTruthy();
    expect(described).toBeTruthy();
    expect(named).not.toBe(described);
    expect(document.getElementById(described!)!.textContent).toBe('¿Borrar 3 archivos?');
    // A destructive question starts on Cancel, and Enter outside a button does not confirm it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /cancel/i }));
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
  });

  it('works the same over a Modal', async () => {
    const onClose = vi.fn();
    render(
      <>
        <Modal title="Ajustes" onClose={onClose}>
          <button>Borrar todo</button>
        </Modal>
        <ConfirmDialog />
      </>,
    );
    act(() => {
      void confirmDialog('¿Borrar?');
    });
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    press('Escape');
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Modal', () => {
  it('draws title, description, body, footer and its own close button', () => {
    const onClose = vi.fn();
    render(
      <Modal
        title="Exportar"
        description="Elige el formato"
        size="lg"
        onClose={onClose}
        footer={<button>Guardar</button>}
      >
        <input aria-label="Nombre" />
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Exportar' });
    expect(dialog.className).toBe('ui-modal ui-modal-lg');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const described = document.getElementById(dialog.getAttribute('aria-describedby')!);
    expect(described!.textContent).toBe('Elige el formato');
    expect(screen.getByRole('heading', { level: 2, name: 'Exportar' })).toBeTruthy();
    expect(dialog.querySelector('.ui-modal-foot')!.textContent).toBe('Guardar');
    // Mounted in the shared portal, on the old backdrop class.
    expect(dialog.closest('#ui-portal')).toBeTruthy();
    expect(dialog.parentElement!.className).toBe(
      'modal-backdrop ui-modal-backdrop ui-modal-backdrop-top',
    );
    // The content gets the first focus, not the close button.
    expect(document.activeElement).toBe(screen.getByLabelText('Nombre'));
    const close = dialog.querySelector<HTMLElement>('.ui-modal-close')!;
    expect(close.getAttribute('aria-label')).toBeTruthy();
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('focus moves in, Tab stays inside, Esc closes and focus returns to the opener', () => {
    render(
      <Opener>
        {(close) => (
          <Modal title="Ajustes" onClose={close} footer={<button>Listo</button>}>
            <button>Primero</button>
          </Modal>
        )}
      </Opener>,
    );
    const opener = open();
    const dialog = screen.getByRole('dialog', { name: 'Ajustes' });
    const closeBtn = dialog.querySelector<HTMLElement>('.ui-modal-close')!;
    const done = screen.getByRole('button', { name: 'Listo' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Primero' }));
    done.focus();
    expect(press('Tab')).toBe(false);
    expect(document.activeElement).toBe(closeBtn);
    expect(press('Tab', { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(done);
    press('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('with only text, the box takes the focus instead of the close button', () => {
    render(
      <Modal title="Aviso" onClose={() => {}}>
        Solo texto
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('dismissable={false}: neither Esc nor the backdrop close it, the close button does', () => {
    const onClose = vi.fn();
    render(
      <Modal title="Instalando" dismissable={false} onClose={onClose}>
        <button>Dentro</button>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    press('Escape');
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(dialog.querySelector<HTMLElement>('.ui-modal-close')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a click on the backdrop closes it, a click inside does not', () => {
    const onClose = vi.fn();
    render(
      <Modal label="Sin título" size="full" onClose={onClose}>
        <button>Dentro</button>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Sin título' });
    expect(dialog.parentElement!.classList.contains('ui-modal-backdrop-full')).toBe(true);
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Dentro' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the veil starts under the title bar (--safe-top), not at 0', () => {
    // F2.2.1: the rule now lives in the base `.modal-backdrop` rule itself.
    const css = readFileSync(join(UI_DIR, '../styles/07-modals.css'), 'utf8');
    const at = css.indexOf('.modal-backdrop {');
    expect(at).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf('}', at));
    expect(rule).toContain('inset: var(--safe-top) 0 0 0;');
    expect(rule).not.toContain('inset: 0');
  });
});
