// @vitest-environment jsdom
// Rediseño F8.1.3: accessibility of every component that ui/index.ts exports. For each one: it has
// an accessible name, its role is the expected one, it answers to the keys of its ARIA pattern and,
// when it closes, the focus goes back to where it was. Modal, Dialog, Menu, ContextMenu, Popover
// and Tooltip also check that the focus goes in and, for the modal ones, that Tab cannot leave.
// The last block lists the exports of ui/index.ts and fails when a component is left uncovered.
//
// Keys that the browser itself handles on native controls (Space on a <button> or a checkbox,
// typing in a text box) never fire in jsdom; for those the test checks the element is the native
// control, which is what gives the key.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as ui from '../../src/renderer/ui';
import {
  Badge,
  Button,
  Checkbox,
  ContextMenu,
  CopyButton,
  Dialog,
  DialogClose,
  DialogDescription,
  EmptyState,
  Field,
  IconButton,
  Input,
  Kbd,
  List,
  ListRow,
  Menu,
  Modal,
  Panel,
  PanelState,
  Popover,
  ProgressBar,
  SegmentedControl,
  Select,
  Skeleton,
  Spinner,
  SuccessCheck,
  Switch,
  Tabs,
  Textarea,
  ToastViewport,
  Tooltip,
  TooltipProvider,
  clearToasts,
  pushToast,
} from '../../src/renderer/ui';
import { t } from '../../src/renderer/i18n';
import { resetAnnouncer } from '../../src/renderer/announce';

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
  // Modal's focus helpers skip elements without boxes; jsdom gives none, so hand them one.
  Element.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
});

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  resetAnnouncer();
  document.getElementById('ui-portal')?.remove();
});

/** Radix moves the focus (and arms its listeners) on a timeout. */
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

/** A key pressed wherever the focus is. Returns false when the component prevented it. */
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

const focused = () => document.activeElement as HTMLElement | null;

/** The text of the elements an aria-describedby / aria-labelledby points at. */
const refText = (el: Element, attr: 'aria-describedby' | 'aria-labelledby') =>
  (el.getAttribute(attr) ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

// ---------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------

describe('Button', () => {
  it('is a native button named by its text, in the Tab order; Enter and Space are the browser’s', () => {
    render(<Button>Guardar</Button>);
    const b = screen.getByRole('button', { name: 'Guardar' });
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('type')).toBe('button');
    expect(b.tabIndex).toBe(0);
  });

  it('a toggle exposes aria-pressed; loading is aria-busy and keeps the focus', () => {
    const onClick = vi.fn();
    render(
      <>
        <Button pressed>Negrita</Button>
        <Button loading onClick={onClick}>
          Enviar
        </Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Negrita', pressed: true })).toBeTruthy();
    const busy = screen.getByRole('button', { name: 'Enviar' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(false);
    busy.focus();
    fireEvent.click(busy);
    expect(onClick).not.toHaveBeenCalled();
    expect(focused()).toBe(busy);
  });
});

describe('IconButton', () => {
  it('is named by aria-label (or label); its tooltip opens on focus and Esc keeps the focus', async () => {
    render(
      <>
        <IconButton aria-label="Buscar" icon={<span>🔍</span>} shortcut="Ctrl+F" />
        <IconButton label="Cerrar panel" icon={<span>×</span>} tooltip={false} />
      </>,
    );
    const search = screen.getByRole('button', { name: 'Buscar' });
    expect(screen.getByRole('button', { name: 'Cerrar panel' })).toBeTruthy();
    act(() => search.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('Buscar');
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    expect(focused()).toBe(search);
  });
});

describe('CopyButton', () => {
  it('is a button named "Copy" that becomes "Copied" and keeps the focus', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<CopyButton text="hola" />);
    const b = screen.getByRole('button', { name: t('copy') });
    b.focus();
    await act(async () => {
      fireEvent.click(b);
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('hola');
    expect(screen.getByRole('button', { name: t('copied') })).toBe(b);
    expect(focused()).toBe(b);
  });

  it('with showLabel the visible text is the name', () => {
    render(<CopyButton text="x" label="Copiar ruta" showLabel />);
    expect(screen.getByRole('button', { name: 'Copiar ruta' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------------------------

describe('Input, Textarea and Field', () => {
  it('Field names its control, describes it with the hint and announces the error', () => {
    render(
      <>
        <Field label="Nombre" hint="Como aparece en los commits">
          <Input />
        </Field>
        <Field label="Notas" error="Demasiado largo">
          <Textarea />
        </Field>
      </>,
    );
    const name = screen.getByRole('textbox', { name: 'Nombre' });
    expect(name.tagName).toBe('INPUT');
    expect(refText(name, 'aria-describedby')).toBe('Como aparece en los commits');
    const notes = screen.getByRole('textbox', { name: 'Notas' });
    expect(notes.tagName).toBe('TEXTAREA');
    expect(notes.getAttribute('aria-invalid')).toBe('true');
    expect(refText(notes, 'aria-describedby')).toBe('Demasiado largo');
    expect(screen.getByRole('alert').textContent).toBe('Demasiado largo');
  });

  it('Input and Textarea alone take aria-label and mark invalid values', () => {
    render(
      <>
        <Input aria-label="Puerto" invalid />
        <Textarea aria-label="Mensaje" />
      </>,
    );
    expect(screen.getByRole('textbox', { name: 'Puerto' }).getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(screen.getByRole('textbox', { name: 'Mensaje' })).toBeTruthy();
  });

  it('Field with a function child hands it the id and the description', () => {
    render(
      <Field label="Clave" hint="Se guarda cifrada">
        {(p) => <Input {...p} type="password" />}
      </Field>,
    );
    const input = document.querySelector('input')!;
    expect(document.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Clave');
    expect(refText(input, 'aria-describedby')).toBe('Se guarda cifrada');
  });
});

describe('Select', () => {
  it('is a native combobox named by its Field, with its options', () => {
    const onChange = vi.fn();
    render(
      <Field label="Tema">
        <Select
          value="dark"
          onChange={onChange}
          options={[
            { value: 'dark', label: 'Oscuro' },
            { value: 'light', label: 'Claro' },
          ]}
        />
      </Field>,
    );
    const sel = screen.getByRole('combobox', { name: 'Tema' });
    expect(sel.tagName).toBe('SELECT');
    expect(
      within(sel)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Oscuro', 'Claro']);
    fireEvent.change(sel, { target: { value: 'light' } });
    expect(onChange).toHaveBeenCalled();
  });
});

describe('Checkbox', () => {
  it('is a native checkbox named by its label (Space is the browser’s)', () => {
    const onCheckedChange = vi.fn();
    render(<Checkbox label="Recordar" onCheckedChange={onCheckedChange} />);
    const box = screen.getByRole('checkbox', { name: 'Recordar' });
    expect(box.getAttribute('type')).toBe('checkbox');
    expect(box.tabIndex).toBe(0);
    fireEvent.click(box);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});

describe('Switch', () => {
  it('is role="switch", named, and Space toggles it once per press', () => {
    const onCheckedChange = vi.fn();
    render(<Switch label="Modo compacto" onCheckedChange={onCheckedChange} />);
    const sw = screen.getByRole('switch', { name: 'Modo compacto' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    sw.focus();
    press(' ');
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    // Holding the key does not toggle it again; the key up does not either.
    press(' ', { repeat: true });
    expect(fireEvent.keyUp(sw, { key: ' ' })).toBe(false);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(focused()).toBe(sw);
  });
});

// ---------------------------------------------------------------------------------------------
// Tabs, segmented control and lists
// ---------------------------------------------------------------------------------------------

describe('Tabs', () => {
  function Closable() {
    const [items, setItems] = useState(['a.ts', 'b.ts', 'c.ts']);
    return (
      <Tabs
        label="Archivos"
        items={items.map((v) => ({
          value: v,
          label: v,
          content: `Panel ${v}`,
          closable: true,
          onClose: () => setItems((xs) => xs.filter((x) => x !== v)),
        }))}
      />
    );
  }

  it('a named tablist; arrows, Home and End move and select; the panel is named by its tab', async () => {
    render(<Closable />);
    expect(screen.getByRole('tablist', { name: 'Archivos' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((x) => x.textContent)).toEqual(['a.ts', 'b.ts', 'c.ts']);
    // One tab stop: Radix keeps it on the list until the focus first comes in, then on the
    // selected tab; focusing the list hands the focus to that tab.
    const list = screen.getByRole('tablist');
    expect([list, ...tabs].filter((x) => x.tabIndex === 0)).toHaveLength(1);
    act(() => list.focus());
    await waitFor(() => expect(focused()).toBe(tabs[0]));
    expect(tabs.map((x) => x.tabIndex)).toEqual([0, -1, -1]);
    press('ArrowRight');
    await waitFor(() => expect(focused()).toBe(tabs[1]));
    await waitFor(() => expect(tabs[1]!.getAttribute('aria-selected')).toBe('true'));
    press('End');
    await waitFor(() => expect(focused()).toBe(tabs[2]));
    press('Home');
    await waitFor(() => expect(focused()).toBe(tabs[0]));
    press('ArrowLeft');
    await waitFor(() => expect(focused()).toBe(tabs[2]));
    const panel = screen.getByRole('tabpanel');
    expect(panel.textContent).toBe('Panel c.ts');
    expect(refText(panel, 'aria-labelledby')).toBe('c.ts');
  });

  it('Delete closes the focused tab and the focus goes to its neighbor; the × is mouse-only', async () => {
    render(<Closable />);
    // The × keeps its name for the pointer, but a tablist may only hold tabs: it is hidden from
    // readers and out of the Tab order; the tab tells its keys instead.
    const x = screen.getByLabelText('Cerrar b.ts');
    expect(x.getAttribute('aria-hidden')).toBe('true');
    expect(x.tabIndex).toBe(-1);
    const b = screen.getAllByRole('tab')[1]!;
    expect(b.getAttribute('aria-keyshortcuts')).toBe('Delete Control+W');
    act(() => b.focus());
    await waitFor(() => expect(b.getAttribute('aria-selected')).toBe('true'));
    press('Delete');
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
    await waitFor(() => expect(focused()?.textContent).toBe('c.ts'));
    expect(focused()?.getAttribute('role')).toBe('tab');
  });
});

describe('SegmentedControl', () => {
  it('a named radiogroup with one tab stop; arrows, Home and End move and choose', () => {
    function Demo() {
      const [v, setV] = useState('list');
      return (
        <SegmentedControl
          label="Vista"
          value={v}
          onValueChange={setV}
          options={[
            { value: 'list', label: 'Lista' },
            { value: 'grid', label: 'Cuadrícula' },
            { value: 'icons', label: '', icon: <span>▦</span>, 'aria-label': 'Iconos' },
          ]}
        />
      );
    }
    render(<Demo />);
    expect(screen.getByRole('radiogroup', { name: 'Vista' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    expect(screen.getByRole('radio', { name: 'Iconos' })).toBe(radios[2]);
    radios[0]!.focus();
    press('ArrowRight');
    expect(focused()).toBe(radios[1]);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    press('End');
    expect(focused()).toBe(radios[2]);
    press('ArrowRight');
    expect(focused()).toBe(radios[0]);
    press('ArrowUp');
    expect(focused()).toBe(radios[2]);
    press('Home');
    expect(screen.getByRole('radio', { name: 'Lista', checked: true })).toBe(focused());
  });
});

describe('List and ListRow', () => {
  it('listbox: a named list of options, one tab stop, ↑/↓/Home/End move', () => {
    const onPress = vi.fn();
    render(
      <List aria-label="Modelos">
        <ListRow title="Uno" onPress={onPress} />
        <ListRow title="Dos" selected onPress={onPress} />
        <ListRow title="Tres" onPress={onPress} />
      </List>,
    );
    expect(screen.getByRole('listbox', { name: 'Modelos' })).toBeTruthy();
    const opts = screen.getAllByRole('option');
    expect(opts.map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(opts.map((o) => o.tabIndex)).toEqual([-1, 0, -1]);
    expect(screen.getByRole('option', { name: 'Dos' })).toBe(opts[1]);
    act(() => opts[1]!.focus());
    press('ArrowDown');
    expect(focused()).toBe(opts[2]);
    press('ArrowDown');
    expect(focused()).toBe(opts[2]);
    press('Home');
    expect(focused()).toBe(opts[0]);
    press('End');
    expect(focused()).toBe(opts[2]);
    press('ArrowUp');
    expect(focused()).toBe(opts[1]);
  });

  it('list: rows are named buttons in list items; a row with actions answers Enter and Space', () => {
    const onPress = vi.fn();
    render(
      <List role="list" aria-label="Recientes">
        <ListRow title="proyecto-a" selected onPress={onPress} />
        <ListRow
          title="proyecto-b"
          onPress={onPress}
          actions={<IconButton aria-label="Quitar" icon={<span>×</span>} tooltip={false} />}
        />
      </List>,
    );
    const list = screen.getByRole('list', { name: 'Recientes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    const a = screen.getByRole('button', { name: 'proyecto-a' });
    expect(a.getAttribute('aria-current')).toBe('true');
    const b = screen.getByRole('button', { name: /^proyecto-b/ });
    expect(screen.getByRole('button', { name: 'Quitar' })).toBeTruthy();
    act(() => b.focus());
    press('Enter');
    press(' ');
    expect(onPress).toHaveBeenCalledTimes(2);
    act(() => a.focus());
    press('ArrowDown');
    expect(focused()).toBe(b);
  });

  it('a ListRow outside a List is a button in the Tab order', () => {
    render(<ListRow title="Suelta" onPress={() => {}} />);
    expect(screen.getByRole('button', { name: 'Suelta' }).tabIndex).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Floating layers: Tooltip, Menu, ContextMenu, Popover, Dialog, Modal
// ---------------------------------------------------------------------------------------------

describe('Tooltip and TooltipProvider', () => {
  it('opens on focus as role="tooltip" that describes the trigger; the focus never moves into it; Esc closes', async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip content="Guardar el archivo" shortcut="Ctrl+S">
          <button>Guardar</button>
        </Tooltip>
      </TooltipProvider>,
    );
    const btn = screen.getByRole('button', { name: 'Guardar' });
    act(() => btn.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip.textContent).toContain('Guardar el archivo');
    expect(refText(btn, 'aria-describedby')).toContain('Guardar el archivo');
    // A tooltip is never focusable: the focus stays on the control.
    expect(focused()).toBe(btn);
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    expect(focused()).toBe(btn);
  });
});

describe('Menu', () => {
  const onOpen = vi.fn();
  function Demo() {
    return (
      <>
        <button>Antes</button>
        <Menu
          label="Acciones del archivo"
          trigger={<button>Más</button>}
          items={[
            { label: 'Abrir', onSelect: onOpen, shortcut: 'Ctrl+O' },
            { type: 'checkbox', label: 'Ajuste de línea', checked: false },
            { type: 'separator' },
            { type: 'radio', label: 'Claro', checked: true },
            { type: 'radio', label: 'Oscuro', checked: false },
            { label: 'Exportar', items: [{ label: 'PDF', onSelect: () => {} }] },
          ]}
        />
      </>
    );
  }
  const open = async () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Más' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    act(() => trigger.focus());
    press('Enter');
    const menu = await screen.findByRole('menu', { name: 'Acciones del archivo' });
    await tick();
    return { trigger, menu };
  };

  it('a named menu with menuitem, menuitemcheckbox and menuitemradio rows; the focus goes in', async () => {
    const { trigger, menu } = await open();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(within(menu).getByRole('menuitem', { name: /Abrir/ })).toBeTruthy();
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Ajuste de línea' })).toBeTruthy();
    expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(2);
    await waitFor(() => expect(menu.contains(focused())).toBe(true));
    expect(focused()?.textContent).toContain('Abrir');
  });

  it('arrows, Home and End move; Tab cannot leave; → opens the submenu and ← closes it', async () => {
    const { menu } = await open();
    await waitFor(() => expect(focused()?.textContent).toContain('Abrir'));
    press('ArrowDown');
    await waitFor(() => expect(focused()?.textContent).toBe('Ajuste de línea'));
    press('End');
    await waitFor(() => expect(focused()?.textContent).toContain('Exportar'));
    press('Home');
    await waitFor(() => expect(focused()?.textContent).toContain('Abrir'));
    // Tab is not a way through a menu: it is prevented and the focus stays inside.
    expect(press('Tab')).toBe(false);
    expect(menu.contains(focused())).toBe(true);
    press('End');
    await waitFor(() => expect(focused()?.textContent).toContain('Exportar'));
    press('ArrowRight');
    const sub = await screen.findByRole('menuitem', { name: 'PDF' });
    await waitFor(() => expect(focused()).toBe(sub));
    press('ArrowLeft');
    await waitFor(() => expect(focused()?.textContent).toContain('Exportar'));
  });

  it('Esc closes and gives the focus back to the trigger; so does choosing a row', async () => {
    const { trigger } = await open();
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(focused()).toBe(trigger));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    press('ArrowDown');
    await screen.findByRole('menu');
    await waitFor(() => expect(focused()?.textContent).toContain('Abrir'));
    press('Enter');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(onOpen).toHaveBeenCalled();
    await waitFor(() => expect(focused()).toBe(trigger));
  });
});

describe('ContextMenu', () => {
  it('Shift+F10 opens a named menu with the focus inside; Tab stays; Esc gives the focus back', async () => {
    render(
      <ContextMenu label="Acciones" items={[{ label: 'Renombrar', onSelect: () => {} }]}>
        <div tabIndex={0} data-testid="area">
          archivo.txt
        </div>
      </ContextMenu>,
    );
    const area = screen.getByTestId('area');
    act(() => area.focus());
    press('F10', { shiftKey: true });
    const menu = await screen.findByRole('menu', { name: 'Acciones' });
    await tick();
    await waitFor(() => expect(focused()?.textContent).toBe('Renombrar'));
    expect(focused()?.getAttribute('role')).toBe('menuitem');
    expect(press('Tab')).toBe(false);
    expect(menu.contains(focused())).toBe(true);
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(focused()).toBe(area));
  });
});

describe('Popover', () => {
  function Demo() {
    const [open, setOpen] = useState(false);
    return (
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Servidor de lenguaje"
        tooltip="Estado del servidor"
        trigger={<button>LSP</button>}
      >
        <button>Reiniciar</button>
        <button>Ver registro</button>
      </Popover>
    );
  }

  it('a named dialog; the focus goes in on opening; Esc closes and gives it back', async () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'LSP' });
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const pop = await screen.findByRole('dialog', { name: 'Servidor de lenguaje' });
    await tick();
    await waitFor(() => expect(focused()?.textContent).toBe('Reiniciar'));
    expect(pop.contains(focused())).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    // Esc belongs to the popover: the app-wide handlers do not see it.
    const appEsc = vi.fn();
    document.addEventListener('keydown', appEsc);
    press('Escape');
    document.removeEventListener('keydown', appEsc);
    expect(appEsc).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(focused()).toBe(trigger));
  });
});

describe('Dialog, DialogClose and DialogDescription', () => {
  function Demo({ label, title }: { label?: string; title?: ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Abrir</button>
        {open && (
          <Dialog label={label} title={title} onClose={() => setOpen(false)}>
            <DialogDescription>Se aplican al reiniciar.</DialogDescription>
            <button>Primero</button>
            <DialogClose>Listo</DialogClose>
          </Dialog>
        )}
      </>
    );
  }
  const open = async (props: { label?: string; title?: ReactNode }) => {
    render(<Demo {...props} />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    act(() => opener.focus());
    fireEvent.click(opener);
    await tick();
    return opener;
  };

  it('named by its title (or label) and described by DialogDescription', async () => {
    await open({ title: 'Ajustes' });
    const d = await screen.findByRole('dialog', { name: 'Ajustes' });
    expect(refText(d, 'aria-describedby')).toBe('Se aplican al reiniciar.');
    cleanup();
    await open({ label: 'Sin título visible' });
    expect(await screen.findByRole('dialog', { name: 'Sin título visible' })).toBeTruthy();
  });

  it('the focus goes in; Tab and Shift+Tab stay inside; DialogClose closes and gives it back', async () => {
    const opener = await open({ title: 'Ajustes' });
    const d = await screen.findByRole('dialog', { name: 'Ajustes' });
    await waitFor(() => expect(d.contains(focused())).toBe(true));
    const first = screen.getByRole('button', { name: 'Primero' });
    const last = screen.getByRole('button', { name: 'Listo' });
    act(() => last.focus());
    press('Tab');
    expect(focused()).toBe(first);
    press('Tab', { shiftKey: true });
    expect(focused()).toBe(last);
    // A focus that lands outside is pulled back in.
    act(() => opener.focus());
    expect(d.contains(focused())).toBe(true);
    fireEvent.click(last);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await tick();
    expect(focused()).toBe(opener);
  });

  it('Esc closes and gives the focus back', async () => {
    const opener = await open({ title: 'Ajustes' });
    await screen.findByRole('dialog');
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await tick();
    expect(focused()).toBe(opener);
  });
});

describe('Modal', () => {
  function Demo({ role }: { role?: 'dialog' | 'alertdialog' }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Abrir</button>
        {open && (
          <Modal
            title="Borrar rama"
            description="No se puede deshacer."
            role={role}
            onClose={() => setOpen(false)}
            footer={<Button onClick={() => setOpen(false)}>Borrar</Button>}
          >
            <Input aria-label="Nombre de la rama" />
          </Modal>
        )}
      </>
    );
  }
  const open = async (role?: 'dialog' | 'alertdialog') => {
    render(<Demo role={role} />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    act(() => opener.focus());
    fireEvent.click(opener);
    await tick();
    return opener;
  };

  it('a modal dialog (or alertdialog) named by its title and described; the close button is named', async () => {
    await open();
    const d = screen.getByRole('dialog', { name: 'Borrar rama' });
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(refText(d, 'aria-describedby')).toBe('No se puede deshacer.');
    expect(within(d).getByRole('button', { name: t('close') })).toBeTruthy();
    cleanup();
    await open('alertdialog');
    expect(screen.getByRole('alertdialog', { name: 'Borrar rama' })).toBeTruthy();
  });

  it('the focus goes to the first control; Tab and Shift+Tab stay inside', async () => {
    await open();
    const d = screen.getByRole('dialog', { name: 'Borrar rama' });
    const input = screen.getByRole('textbox', { name: 'Nombre de la rama' });
    // The content first; the × is the last resort.
    expect(focused()).toBe(input);
    const all = [...d.querySelectorAll<HTMLElement>('button, input')];
    const first = all[0]!;
    const last = all[all.length - 1]!;
    act(() => last.focus());
    expect(press('Tab')).toBe(false);
    expect(focused()).toBe(first);
    expect(press('Tab', { shiftKey: true })).toBe(false);
    expect(focused()).toBe(last);
    // From outside (the focus somehow left), Tab brings it back in.
    act(() => (document.activeElement as HTMLElement).blur());
    press('Tab');
    expect(d.contains(focused())).toBe(true);
  });

  it('Esc and the close button close it and the focus goes back to the opener', async () => {
    const opener = await open();
    press('Escape');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(focused()).toBe(opener);
    fireEvent.click(opener);
    await tick();
    fireEvent.click(screen.getByRole('button', { name: t('close') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(focused()).toBe(opener);
  });
});

// ---------------------------------------------------------------------------------------------
// Notices and status
// ---------------------------------------------------------------------------------------------

describe('ToastViewport', () => {
  it('a named region; notices go to a polite status, errors to an alert; buttons are named', () => {
    const run = vi.fn();
    render(<ToastViewport label="Notificaciones" closeLabel="Cerrar aviso" />);
    act(() => {
      pushToast('Guardado', { action: { label: 'Deshacer', run } });
      pushToast('No se pudo guardar', { kind: 'error' });
    });
    const region = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(region).getByRole('status').textContent).toContain('Guardado');
    expect(within(region).getByRole('alert').textContent).toContain('No se pudo guardar');
    expect(within(region).getAllByRole('button', { name: 'Cerrar aviso' })).toHaveLength(2);
    fireEvent.click(within(region).getByRole('button', { name: 'Deshacer' }));
    expect(run).toHaveBeenCalled();
    expect(within(region).queryByText('Guardado')).toBeNull();
  });
});

describe('PanelState', () => {
  it('loading exposes role="status" named "Loading…" (or its label); the skeleton is hidden', () => {
    const { container } = render(<PanelState kind="loading" />);
    const s = screen.getByRole('status');
    expect(s.textContent).toBe(t('loading'));
    expect(container.querySelector('.ui-skeleton-group')?.getAttribute('aria-hidden')).toBe('true');
    cleanup();
    render(<PanelState kind="loading" label="Cargando ramas…" />);
    expect(screen.getByRole('status').textContent).toBe('Cargando ramas…');
  });

  it('error exposes role="alert" with the message and a named Retry button', () => {
    const onRetry = vi.fn();
    render(
      <PanelState kind="error" message="Sin conexión" detail="ECONNRESET" onRetry={onRetry} />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Sin conexión');
    expect(alert.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(within(alert).getByRole('button', { name: t('panelRetry') }));
    expect(onRetry).toHaveBeenCalled();
    // The technical detail is a native disclosure (Enter and Space are the browser's).
    expect(alert.querySelector('details > summary')?.textContent).toBe(t('uiPanelDetails'));
  });

  it('empty is neither a status nor an alert: a title and an action', () => {
    render(<PanelState kind="empty" title="Sin cambios" action={<Button>Actualizar</Button>} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Sin cambios')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeTruthy();
  });
});

describe('Spinner', () => {
  it('with a label it is a status read aloud; without one it is hidden decoration', () => {
    const { container } = render(
      <>
        <Spinner label="Cargando archivos…" />
        <Spinner />
      </>,
    );
    expect(screen.getByRole('status').textContent).toBe('Cargando archivos…');
    const rings = container.querySelectorAll('.ui-spinner');
    expect([...rings].every((r) => r.getAttribute('aria-hidden') === 'true')).toBe(true);
  });
});

describe('ProgressBar', () => {
  it('a named progressbar with its value as a percentage; unknown progress has no value', () => {
    render(
      <>
        <ProgressBar label="Descargando" value={0.426} />
        <ProgressBar label="Indexando" />
      </>,
    );
    const bar = screen.getByRole('progressbar', { name: 'Descargando' });
    expect(bar.getAttribute('aria-valuenow')).toBe('43');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(
      screen.getByRole('progressbar', { name: 'Indexando' }).hasAttribute('aria-valuenow'),
    ).toBe(false);
  });
});

describe('Skeleton', () => {
  it('is hidden from screen readers and never takes the focus', () => {
    const { container } = render(<Skeleton variant="row" lines={3} />);
    const group = container.firstElementChild!;
    expect(group.getAttribute('aria-hidden')).toBe('true');
    expect(group.querySelectorAll('[tabindex], button, a, input')).toHaveLength(0);
  });
});

describe('Badge, Kbd and SuccessCheck', () => {
  it('Badge reads as its text; the icon is hidden', () => {
    const { container } = render(
      <Badge tone="ok" icon={<span>✓</span>}>
        Activo
      </Badge>,
    );
    const badge = container.querySelector('.ui-badge')!;
    expect(badge.textContent).toContain('Activo');
    expect(badge.querySelector('.ui-badge-icon')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('Kbd is named by the whole shortcut, its key caps hidden; on macOS the names are spelled out', () => {
    const { container } = render(
      <>
        <Kbd keys="Ctrl+Shift+P" mac={false} />
        <Kbd keys="Ctrl+Shift+P" mac />
      </>,
    );
    const [win, mac] = [...container.querySelectorAll('kbd')];
    expect(win!.getAttribute('aria-label')).toBe('Ctrl+Shift+P');
    expect(mac!.getAttribute('aria-label')).toBe('Cmd+Shift+P');
    for (const k of [win!, mac!])
      expect(
        [...k.querySelectorAll('.ui-kbd-key')].every((x) => x.getAttribute('aria-hidden')),
      ).toBe(true);
  });

  it('SuccessCheck with a label is a named image; without one it is hidden', () => {
    const { container } = render(
      <>
        <SuccessCheck label="Guardado" />
        <SuccessCheck />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Guardado' })).toBeTruthy();
    expect(container.querySelectorAll('svg')[1]!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Panel and EmptyState', () => {
  it('Panel is a region named by its <h2> title', () => {
    render(
      <Panel title="Git" actions={<IconButton aria-label="Actualizar" icon={<span>↻</span>} />}>
        cuerpo
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Git' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Git' })).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'Actualizar' })).toBeTruthy();
  });

  it('EmptyState shows its title and text, hides the icon and keeps its action reachable', () => {
    const { container } = render(
      <EmptyState
        icon={<span>📁</span>}
        title="No hay carpeta abierta"
        hint="Abre una para empezar"
        action={<Button>Abrir carpeta</Button>}
      />,
    );
    expect(screen.getByText('No hay carpeta abierta')).toBeTruthy();
    expect(screen.getByText('Abre una para empezar')).toBeTruthy();
    expect(container.querySelector('.ui-empty-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Abrir carpeta' }).tabIndex).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Coverage: every export of ui/index.ts is covered above or exempt with a reason.
// ---------------------------------------------------------------------------------------------

/** The components this file checks, by their export name. */
const COVERED = [
  'Badge',
  'Button',
  'Checkbox',
  'ContextMenu',
  'CopyButton',
  'Dialog',
  'DialogClose',
  'DialogDescription',
  'EmptyState',
  'Field',
  'IconButton',
  'Input',
  'Kbd',
  'List',
  'ListRow',
  'Menu',
  'Modal',
  'Panel',
  'PanelState',
  'Popover',
  'ProgressBar',
  'SegmentedControl',
  'Select',
  'Skeleton',
  'Spinner',
  'SuccessCheck',
  'Switch',
  'Tabs',
  'Textarea',
  'ToastViewport',
  'Tooltip',
  'TooltipProvider',
];

/** Exports that are not components, and why they need no check of their own here. */
const EXEMPT: Record<string, string> = {
  modalOpen: 'function: tells whether a Modal is open; no markup',
  pushToast: 'function: queues a notice; drawn by ToastViewport (covered)',
  dismissToast: 'function: removes a notice; no markup',
  clearToasts: 'function: empties the queue; no markup',
  useToasts: 'hook: reads the queue; no markup',
  MAX_TOASTS: 'constant',
  useFlash: 'hook: a timed state for CopyButton (covered); no markup',
  announceFeedback: 'function: speaks through the central announcer (announce.ts has its tests)',
  FLASH_MS: 'constant',
  portalContainer: 'function: returns the shared portal node; no markup of its own',
};

describe('coverage of ui/index.ts', () => {
  it('every export is a covered component or exempt with a reason', () => {
    const exported = Object.keys(ui).sort();
    const known = [...COVERED, ...Object.keys(EXEMPT)].sort();
    const missing = exported.filter((n) => !known.includes(n));
    expect(missing, 'add a test above and list it in COVERED (or exempt it)').toEqual([]);
    const stale = known.filter((n) => !exported.includes(n));
    expect(stale, 'no longer exported: remove it from the lists').toEqual([]);
    for (const [name, why] of Object.entries(EXEMPT)) expect(why, name).toMatch(/\S{3,}/);
  });

  it('nothing that renders is hidden among the exemptions', () => {
    // Components start with a capital letter and are functions or forwardRef/memo objects;
    // constants are ALL_CAPS. An exempt name must be neither a component.
    const isComponent = (name: string, v: unknown) =>
      /^[A-Z][a-z]/.test(name) &&
      (typeof v === 'function' || (typeof v === 'object' && v !== null && '$$typeof' in v));
    const rec = ui as Record<string, unknown>;
    for (const name of Object.keys(EXEMPT)) expect(isComponent(name, rec[name]), name).toBe(false);
    for (const name of COVERED) expect(isComponent(name, rec[name]), name).toBe(true);
  });
});
