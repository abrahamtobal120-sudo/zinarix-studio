// @vitest-environment jsdom
// Phase 16C: keyboard and focus behavior of the primitives.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Kbd,
  MAX_TOASTS,
  Menu,
  SegmentedControl,
  Select,
  Skeleton,
  Switch,
  Tabs,
  Textarea,
  ToastViewport,
  Tooltip,
  clearToasts,
  pushToast,
} from '../../src/renderer/ui';

const UI_DIR = join(__dirname, '../../src/renderer/ui');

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
  // ModalShell-style focus helpers skip elements without boxes; give them one.
  Element.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
});

/** Radix moves focus and arms its outside-click listener on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.useRealTimers();
});

describe('Button and IconButton', () => {
  it('is type="button" by default and loading blocks clicks', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Guardar
      </Button>,
    );
    const b = screen.getByRole('button', { name: 'Guardar' });
    expect(b.getAttribute('type')).toBe('button');
    expect(b.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('loading keeps the button focusable (no disabled) and does not submit its form', () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading>
          Enviar
        </Button>
      </form>,
    );
    const b = screen.getByRole('button', { name: 'Enviar' }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    b.focus();
    expect(document.activeElement).toBe(b);
    fireEvent.click(b);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('a plain click still reaches onClick, and disabled still blocks it', () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Ir</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Ir' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        Ir
      </Button>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ir' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('variant danger and pressed reach the DOM', () => {
    render(
      <>
        <Button variant="danger">Borrar</Button>
        <Button pressed>Negrita</Button>
        <Button pressed={false}>Cursiva</Button>
        <Button>Normal</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Borrar' }).className).toContain('ui-btn-danger');
    expect(screen.getByRole('button', { name: 'Negrita' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Cursiva' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(screen.getByRole('button', { name: 'Normal' }).hasAttribute('aria-pressed')).toBe(false);
  });

  it('IconButton takes its accessible name from aria-label or from label', () => {
    render(
      <>
        <IconButton aria-label="Cerrar" icon={<svg />} />
        <IconButton label="Abrir" icon={<svg />} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Abrir' })).toBeTruthy();
  });

  it('IconButton without aria-label does not compile', () => {
    // @ts-expect-error an accessible name (aria-label or label) is required
    const el = <IconButton icon={<svg />} />;
    expect(el).toBeTruthy();
  });

  it('button heights come from the scaling tokens and never go under the minimum target', () => {
    const css = readFileSync(join(UI_DIR, 'ui.css'), 'utf8');
    const rule = (sel: string) =>
      css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
    expect(rule('  .ui-btn-md')).toContain('height: var(--control-h);');
    expect(rule('  .ui-btn-sm')).toContain('height: var(--control-h-sm);');
    for (const sel of ['  .ui-btn-md', '  .ui-btn-sm'])
      expect(rule(sel)).toContain('min-height: var(--target-min);');
    for (const sel of ['  .ui-icon-btn.ui-btn-md', '  .ui-icon-btn.ui-btn-sm'])
      expect(rule(sel)).toContain('min-width: var(--target-min);');
  });
});

describe('Field and Input', () => {
  it('wires label, help and error to the control', () => {
    render(
      <Field label="Nombre" help="Como aparece en el chat" error="Falta el nombre">
        {(p) => <Input {...p} />}
      </Field>,
    );
    const input = screen.getByLabelText('Nombre');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = input.getAttribute('aria-describedby')!.split(' ');
    expect(ids.map((id) => document.getElementById(id)!.textContent)).toEqual([
      'Como aparece en el chat',
      'Falta el nombre',
    ]);
  });
});

describe('Fields: Select, Checkbox, Switch and Field', () => {
  it('every field inside Field is found by its label, and hint and error are wired', () => {
    render(
      <>
        <Field label="Nombre" hint="Como aparece en el chat">
          <Input />
        </Field>
        <Field label="Notas" error="Falta el texto">
          <Textarea />
        </Field>
        <Field label="Tema">
          <Select
            defaultValue="dark"
            options={[
              { value: 'dark', label: 'Oscuro' },
              { value: 'light', label: 'Claro' },
            ]}
          />
        </Field>
        <Field label="Acepto">
          <Checkbox />
        </Field>
        <Field label="Sonidos" hint="Al terminar una tarea">
          {(p) => <Switch {...p} />}
        </Field>
      </>,
    );
    const name = screen.getByLabelText('Nombre');
    expect(name.tagName).toBe('INPUT');
    expect(document.getElementById(name.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Como aparece en el chat',
    );
    expect(name.hasAttribute('aria-invalid')).toBe(false);

    const notes = screen.getByLabelText('Notas');
    expect(notes.tagName).toBe('TEXTAREA');
    expect(notes.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(notes.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Falta el texto',
    );

    const theme = screen.getByLabelText('Tema') as HTMLSelectElement;
    expect(theme.tagName).toBe('SELECT');
    expect(theme.value).toBe('dark');
    expect([...theme.options].map((o) => o.textContent)).toEqual(['Oscuro', 'Claro']);

    expect((screen.getByLabelText('Acepto') as HTMLInputElement).type).toBe('checkbox');
    const sw = screen.getByLabelText('Sonidos');
    expect(sw.getAttribute('role')).toBe('switch');
    expect(document.getElementById(sw.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Al terminar una tarea',
    );
  });

  it('Select reports the chosen value', () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Idioma" defaultValue="es" onChange={(e) => onChange(e.target.value)}>
        <option value="es">Español</option>
        <option value="en">English</option>
      </Select>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Idioma' }), {
      target: { value: 'en' },
    });
    expect(onChange).toHaveBeenCalledWith('en');
  });

  it('Checkbox with its own label toggles on click', () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Recordar" onCheckedChange={onCheckedChange} />);
    const box = screen.getByLabelText('Recordar') as HTMLInputElement;
    expect(screen.getByRole('checkbox', { name: 'Recordar' })).toBe(box);
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
  });

  it('Switch answers to Space and exposes aria-checked', () => {
    const onCheckedChange = vi.fn();
    render(<Switch label="Modo compacto" onCheckedChange={onCheckedChange} />);
    const sw = screen.getByRole('switch', { name: 'Modo compacto' }) as HTMLInputElement;
    expect(sw.getAttribute('aria-checked')).toBe('false');
    sw.focus();
    fireEvent.keyDown(sw, { key: ' ' });
    fireEvent.keyUp(sw, { key: ' ' });
    expect(sw.checked).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
    // A held key (auto-repeat) does not flip it back and forth.
    fireEvent.keyDown(sw, { key: ' ', repeat: true });
    expect(sw.checked).toBe(true);
    fireEvent.keyDown(sw, { key: ' ' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
  });

  it('a controlled Switch mirrors `checked` and a disabled one ignores the click', () => {
    function Harness() {
      const [on, setOn] = useState(true);
      return (
        <>
          <Switch aria-label="Sonido" checked={on} onCheckedChange={setOn} />
          <Switch aria-label="Bloqueado" disabled />
        </>
      );
    }
    render(<Harness />);
    const sw = screen.getByRole('switch', { name: 'Sonido' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('false');
    const off = screen.getByRole('switch', { name: 'Bloqueado' }) as HTMLInputElement;
    off.click();
    expect(off.checked).toBe(false);
  });

  it('every field draws its focus ring with --focus-width', () => {
    const css = readFileSync(join(UI_DIR, 'fields.css'), 'utf8');
    for (const sel of [
      '.ui-input[data-ui]:focus-visible',
      '.ui-select-el:focus-visible',
      '.ui-checkbox:focus-visible',
      '.ui-switch:focus-visible',
    ]) {
      const at = css.indexOf(sel);
      expect(at, sel).toBeGreaterThan(-1);
      expect(css.slice(at, css.indexOf('}', at))).toContain(
        'outline: var(--focus-width) solid var(--focus);',
      );
    }
  });
});

describe('Dialog', () => {
  function Harness({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Abrir</button>
        {open && (
          <Dialog
            label="Ajustes"
            onClose={() => {
              onClose();
              setOpen(false);
            }}
          >
            <button>Primero</button>
            <button>Último</button>
          </Dialog>
        )}
      </>
    );
  }

  it('focus moves in, Escape closes and focus goes back to the opener', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Ajustes' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.closest('.modal-backdrop')).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    await tick();
    expect(document.activeElement).toBe(opener);
  });

  it('mounts in the shared #ui-portal', async () => {
    render(<Harness onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.closest('#ui-portal')).toBeTruthy();
  });

  it('a click on the backdrop closes it, a click inside does not', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const dialog = await screen.findByRole('dialog');
    await tick();
    const inside = screen.getByRole('button', { name: 'Primero' });
    fireEvent.pointerDown(inside);
    fireEvent.click(inside);
    await tick();
    expect(onClose).not.toHaveBeenCalled();
    // A mouse press counts once the click lands (Radix waits for it).
    const backdrop = dialog.closest('.modal-backdrop')!;
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    await tick();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Menu', () => {
  it('opens from the keyboard, arrows move, Enter picks and focus returns', async () => {
    const save = vi.fn();
    const close = vi.fn();
    render(
      <Menu
        trigger={<button>Archivo</button>}
        items={[
          { label: 'Guardar', onSelect: save, shortcut: 'Ctrl+S' },
          { separator: true },
          { label: 'Cerrar', onSelect: close },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Archivo' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['GuardarCtrlS', 'Cerrar']);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    await tick();
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'Enter' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    await tick();
    expect(document.activeElement).toBe(trigger);
  });

  it('Escape closes without picking', async () => {
    const save = vi.fn();
    render(<Menu trigger={<button>Más</button>} items={[{ label: 'Guardar', onSelect: save }]} />);
    const trigger = screen.getByRole('button', { name: 'Más' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const item = await screen.findByRole('menuitem');
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('a submenu opens with the right arrow', async () => {
    render(
      <Menu
        trigger={<button>Ver</button>}
        items={[{ label: 'Tema', items: [{ label: 'Oscuro', onSelect: () => {} }] }]}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'Ver' }), { key: 'Enter' });
    const sub = await screen.findByRole('menuitem', { name: /Tema/ });
    sub.focus();
    fireEvent.keyDown(sub, { key: 'ArrowRight' });
    expect(await screen.findByRole('menuitem', { name: 'Oscuro' })).toBeTruthy();
  });
});

describe('Tabs', () => {
  it('arrow keys move between tabs and show their panel', async () => {
    render(
      <Tabs
        label="Secciones"
        items={[
          { value: 'a', label: 'General', content: 'Panel general' },
          { value: 'b', label: 'Avanzado', content: 'Panel avanzado' },
        ]}
      />,
    );
    const [first, second] = screen.getAllByRole('tab');
    expect(first!.getAttribute('aria-selected')).toBe('true');
    first!.focus();
    fireEvent.keyDown(first!, { key: 'ArrowRight' });
    await tick();
    expect(document.activeElement).toBe(second);
    fireEvent.mouseDown(second!);
    fireEvent.focus(second!);
    expect(second!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toBe('Panel avanzado');
  });
});

describe('Tabs: close, extras and overflow', () => {
  function Closable({ onClose }: { onClose?: (value: string) => void }) {
    const [open, setOpen] = useState(['a', 'b', 'c', 'd']);
    return (
      <Tabs
        label="Archivos"
        onClose={(v) => {
          onClose?.(v);
          setOpen((list) => list.filter((x) => x !== v));
        }}
        items={open.map((v) => ({
          value: v,
          label: `Archivo ${v}`,
          content: `Contenido ${v}`,
          closable: true,
        }))}
      />
    );
  }
  const names = () => screen.getAllByRole('tab').map((t) => t.textContent);

  it('Left, Right, Home and End move the focus', async () => {
    render(<Closable />);
    const tabs = screen.getAllByRole('tab');
    tabs[0]!.focus();
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    await tick();
    expect(document.activeElement).toBe(tabs[1]);
    fireEvent.keyDown(tabs[1]!, { key: 'End' });
    await tick();
    expect(document.activeElement).toBe(tabs[3]);
    fireEvent.keyDown(tabs[3]!, { key: 'ArrowLeft' });
    await tick();
    expect(document.activeElement).toBe(tabs[2]);
    fireEvent.keyDown(tabs[2]!, { key: 'Home' });
    await tick();
    expect(document.activeElement).toBe(tabs[0]);
  });

  it('Delete closes the focused tab and the focus lands on its neighbor', () => {
    const onClose = vi.fn();
    render(<Closable onClose={onClose} />);
    const second = screen.getAllByRole('tab')[1]!;
    second.focus();
    fireEvent.keyDown(second, { key: 'Delete' });
    expect(onClose).toHaveBeenCalledWith('b');
    expect(names()).toEqual(['Archivo a', 'Archivo c', 'Archivo d']);
    const focused = document.activeElement as HTMLElement;
    expect(focused.getAttribute('role')).toBe('tab');
    expect(focused.textContent).toBe('Archivo c');
    expect(focused.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').textContent).toBe('Contenido c');
  });

  it('Ctrl+W closes too; closing the last tab moves the focus to the one before', () => {
    render(<Closable />);
    const last = screen.getAllByRole('tab')[3]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'w', ctrlKey: true });
    expect(names()).toEqual(['Archivo a', 'Archivo b', 'Archivo c']);
    expect((document.activeElement as HTMLElement).textContent).toBe('Archivo c');
    // A plain "w" is not a shortcut.
    fireEvent.keyDown(document.activeElement!, { key: 'w' });
    expect(names()).toHaveLength(3);
  });

  it('the close button sits beside its tab, never inside it', () => {
    const onClose = vi.fn();
    render(<Closable onClose={onClose} />);
    for (const tab of screen.getAllByRole('tab')) expect(tab.querySelector('button')).toBeNull();
    const close = screen.getByRole('button', { name: 'Cerrar Archivo b' });
    expect(close.closest('[role="tab"]')).toBeNull();
    expect(close.parentElement).toBe(screen.getAllByRole('tab')[1]!.parentElement);
    expect(close.getAttribute('tabindex')).toBe('-1');
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledWith('b');
    expect(names()).toEqual(['Archivo a', 'Archivo c', 'Archivo d']);
  });

  it('a tab that is not closable ignores Delete', () => {
    const onClose = vi.fn();
    render(
      <Tabs
        label="Secciones"
        onClose={onClose}
        items={[
          { value: 'a', label: 'General', content: 'x' },
          { value: 'b', label: 'Avanzado', content: 'y' },
        ]}
      />,
    );
    fireEvent.keyDown(screen.getAllByRole('tab')[0]!, { key: 'Delete' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws icon, badge and the unsaved mark', () => {
    const onItemClose = vi.fn();
    render(
      <Tabs
        label="Archivos"
        items={[
          {
            value: 'a',
            label: 'main.ts',
            content: 'x',
            icon: <svg data-testid="ico" />,
            badge: 3,
            dirty: true,
            closable: true,
            onClose: onItemClose,
          },
          { value: 'b', label: 'README', content: 'y' },
        ]}
      />,
    );
    const tab = screen.getAllByRole('tab')[0]!;
    expect(tab.querySelector('[data-testid="ico"]')).toBeTruthy();
    expect(tab.querySelector('.ui-tab-badge')!.textContent).toBe('3');
    expect(tab.querySelector('.ui-tab-dirty')!.getAttribute('aria-label')).toBe('Sin guardar');
    expect(screen.getAllByRole('tab')[1]!.querySelector('.ui-tab-dirty')).toBeNull();
    fireEvent.keyDown(tab, { key: 'Delete' });
    expect(onItemClose).toHaveBeenCalledTimes(1);
  });

  it('overflow="menu" moves the tabs that do not fit to the "more" list', async () => {
    // jsdom has no layout: every tab is 100 wide, the bar 250 and the "more" button 30.
    const width = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('ui-tab') ? 100 : 30;
      });
    const client = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('ui-tabs-bar') ? 250 : 0;
      });
    try {
      const onValueChange = vi.fn();
      render(
        <Tabs
          label="Archivos"
          overflow="menu"
          onValueChange={onValueChange}
          items={['a', 'b', 'c', 'd'].map((v) => ({
            value: v,
            label: `Archivo ${v}`,
            content: `Contenido ${v}`,
          }))}
        />,
      );
      const overflowed = () =>
        screen
          .getAllByRole('tab', { hidden: true })
          .filter((t) => t.parentElement!.hasAttribute('data-overflowed'))
          .map((t) => t.textContent);
      expect(overflowed()).toEqual(['Archivo c', 'Archivo d']);
      const more = screen.getByRole('button', { name: 'Más pestañas' });
      fireEvent.keyDown(more, { key: 'Enter' });
      const entries = await screen.findAllByRole('menuitem');
      expect(entries.map((e) => e.textContent)).toEqual(['Archivo c', 'Archivo d']);
      fireEvent.keyDown(entries[1]!, { key: 'Enter' });
      expect(onValueChange).toHaveBeenCalledWith('d');
      // The chosen tab comes back to the bar; another one leaves to make room.
      expect(overflowed()).toEqual(['Archivo b', 'Archivo c']);
    } finally {
      width.mockRestore();
      client.mockRestore();
    }
  });
});

describe('SegmentedControl', () => {
  function Harness({ onChange }: { onChange?: (v: string) => void }) {
    const [view, setView] = useState('list');
    return (
      <SegmentedControl
        label="Vista"
        value={view}
        onValueChange={(v) => {
          onChange?.(v);
          setView(v);
        }}
        options={[
          { value: 'list', label: 'Lista' },
          { value: 'tree', label: 'Árbol' },
          { value: 'graph', label: 'Gráfico', disabled: true },
          { value: 'grid', label: 'Cuadrícula' },
        ]}
      />
    );
  }

  it('is a radio group with one stop in the Tab order', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Vista' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
  });

  it('arrows, Home and End move and choose, skipping disabled options', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const [list, tree, , grid] = screen.getAllByRole('radio');
    list!.focus();
    fireEvent.keyDown(list!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tree);
    expect(tree!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(tree!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(grid);
    expect(onChange).toHaveBeenLastCalledWith('grid');
    fireEvent.keyDown(grid!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(list);
    fireEvent.keyDown(list!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid!, { key: 'Home' });
    expect(document.activeElement).toBe(list);
    fireEvent.keyDown(list!, { key: 'End' });
    expect(document.activeElement).toBe(grid);
    expect(grid!.getAttribute('tabindex')).toBe('0');
  });

  it('a click chooses, and a click on the chosen one reports nothing', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('tree');
    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('Tooltip', () => {
  it('shows on keyboard focus', async () => {
    render(
      <Tooltip content="Guardar (Ctrl+S)">
        <button>Guardar</button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Guardar' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Guardar (Ctrl+S)');
  });
});

describe('Toast', () => {
  it('a new notice does not erase the one before', () => {
    render(<ToastViewport />);
    act(() => {
      pushToast('Guardado');
      pushToast('Copiado');
    });
    expect(screen.getByText('Guardado')).toBeTruthy();
    expect(screen.getByText('Copiado')).toBeTruthy();
  });

  it('"Deshacer" runs its function and closes the notice', () => {
    const undo = vi.fn();
    render(<ToastViewport />);
    act(() => {
      pushToast('Archivo borrado', { action: { label: 'Deshacer', run: undo } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Archivo borrado')).toBeNull();
  });

  it(`keeps at most ${MAX_TOASTS}: the oldest goes`, () => {
    render(<ToastViewport />);
    act(() => {
      for (const t of ['uno', 'dos', 'tres', 'cuatro']) pushToast(t);
    });
    expect(screen.queryByText('uno')).toBeNull();
    for (const t of ['dos', 'tres', 'cuatro']) expect(screen.getByText(t)).toBeTruthy();
  });

  it('errors are announced at once and stay; the rest politely, and they leave on their own', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    act(() => {
      pushToast('Sin conexión', { kind: 'error' });
      pushToast('Listo', { kind: 'ok' });
    });
    expect(screen.getByText('Sin conexión').closest('[role="alert"]')).toBeTruthy();
    expect(screen.getByText('Listo').closest('[aria-live="polite"]')).toBeTruthy();
    act(() => vi.advanceTimersByTime(4100));
    expect(screen.queryByText('Listo')).toBeNull();
    expect(screen.getByText('Sin conexión')).toBeTruthy();
    // F5.2.4: an error does not close on its own.
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByText('Sin conexión')).toBeTruthy();
  });
});

describe('Badge, Kbd, Skeleton, EmptyState', () => {
  it('render their content', () => {
    render(
      <>
        <Badge tone="ok">Local</Badge>
        <Kbd keys="Ctrl+Shift+P" />
        <Skeleton lines={3} />
        <EmptyState title="Sin cambios" action={<Button>Actualizar</Button>}>
          No hay nada que confirmar.
        </EmptyState>
      </>,
    );
    expect(screen.getByText('Local').className).toContain('ui-badge-ok');
    const kbd = screen.getByLabelText('Ctrl+Shift+P');
    expect([...kbd.querySelectorAll('.ui-kbd-key')].map((k) => k.textContent)).toEqual([
      'Ctrl',
      'Shift',
      'P',
    ]);
    expect(document.querySelectorAll('.ui-skeleton')).toHaveLength(3);
    expect(screen.getByText('Sin cambios')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeTruthy();
  });
});
