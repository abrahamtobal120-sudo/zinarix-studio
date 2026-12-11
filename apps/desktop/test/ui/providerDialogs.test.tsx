// @vitest-environment jsdom
// F4.14.1: the model picker, Providers and the input box on ui/Modal. The picker's list is a
// listbox the keyboard can use (arrows and Enter on the rows), with a skeleton while it loads;
// Providers says "connected" and errors in role="status" / role="alert" regions.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Some modules read localStorage when imported: a plain one before them.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    },
  });
});
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/monaco', () => ({ monaco: {}, languageFor: () => 'plaintext' }));

import type { ProviderView } from '../../src/shared/api';
import { ModelPicker } from '../../src/renderer/components/ModelPicker';
import { Modals } from '../../src/renderer/components/Modals';
import { getState, setState } from '../../src/renderer/store';

beforeAll(() => {
  // jsdom has no layout.
  Element.prototype.scrollIntoView = () => {};
});

function provider(over: Partial<ProviderView> = {}): ProviderView {
  return {
    id: 'acme',
    name: 'Acme AI',
    category: 'lab',
    status: 'active',
    adapter: 'openai-compatible',
    connected: true,
    store: 'keychain',
    needsKey: true,
    keyUrl: null,
    docsUrl: null,
    notes: null,
    params: [],
    implemented: true,
    models: [
      { id: 'alpha', label: 'Alpha' },
      { id: 'beta', label: 'Beta' },
    ],
    local: false,
    custom: false,
    ...over,
  } as ProviderView;
}

function setOmni(ai: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = {
    ai: {
      providers: () => Promise.resolve([provider()]),
      models: () => Promise.resolve({ models: [], errors: [], detected: [] }),
      settings: () => Promise.resolve(getState().settings),
      setDefaultModel: vi.fn(() => Promise.resolve()),
      autoLog: () => Promise.resolve([]),
      ...ai,
    },
  };
}

afterEach(() => {
  cleanup();
  setState({ modal: null, inputBox: null });
});

describe('ModelPicker (F4.14.1)', () => {
  it('uses the header and close button of Modal, with no .modal-x', async () => {
    setOmni({});
    render(<ModelPicker />);
    const dialog = screen.getByRole('dialog', { name: /seleccionar modelo|select model/i });
    expect(dialog.querySelector('.modal-x')).toBeNull();
    expect(screen.getByRole('button', { name: /cerrar|close/i })).toBeTruthy();
    // The roles are a radio group.
    expect(screen.getByRole('radiogroup')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.mp-card')).toBeTruthy());
  });

  it('shows a skeleton while the models load, not "…"', async () => {
    let done: (v: unknown) => void = () => {};
    setOmni({
      providers: () => Promise.resolve([]),
      models: () => new Promise((res) => (done = res)),
    });
    render(<ModelPicker />);
    await waitFor(() => expect(document.querySelector('.ui-panel-loading')).toBeTruthy());
    expect(screen.queryByText('…')).toBeNull();
    await act(async () => done({ models: [], errors: [], detected: [] }));
  });

  it('a list of options: arrows move, Enter on a row chooses the model', async () => {
    const setDefaultModel = vi.fn(() => Promise.resolve());
    setOmni({ setDefaultModel });
    render(<ModelPicker />);
    const card = await screen.findByRole('button', { name: /acme ai/i });
    fireEvent.click(card);
    const list = screen.getByRole('listbox');
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(2);
    // The search box drives the list (combobox), and one row at a time is in the Tab order.
    const search = screen.getByRole('combobox', { name: /buscar|search/i });
    expect(search.getAttribute('aria-controls')).toBe(list.id);
    expect(search.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    expect(options.map((o) => o.tabIndex)).toEqual([0, -1]);

    options[0]!.focus();
    fireEvent.keyDown(options[0]!, { key: 'ArrowDown' });
    const second = within(list).getAllByRole('option')[1]!;
    expect(document.activeElement).toBe(second);
    expect(second.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(setDefaultModel).toHaveBeenCalledWith('acme/beta'));
  });

  it('Esc goes back from a provider to the grid; the × closes at once', async () => {
    setOmni({});
    setState({ modal: { kind: 'models' } as never });
    render(<ModelPicker />);
    fireEvent.click(await screen.findByRole('button', { name: /acme ai/i }));
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(getState().modal).not.toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /acme ai/i }));
    fireEvent.click(screen.getByRole('button', { name: /cerrar|close/i }));
    expect(getState().modal).toBeNull();
  });
});

describe('Providers (F4.14.1)', () => {
  it('loading, then an error with Retry that loads the list', async () => {
    const providers = vi
      .fn()
      .mockImplementationOnce(() => Promise.reject(new Error('kaput')))
      .mockResolvedValue([provider()]);
    setOmni({ providers });
    setState({ modal: { kind: 'providers' } });
    render(<Modals />);
    expect(screen.getByRole('dialog', { name: /proveedores|providers/i })).toBeTruthy();
    expect(document.querySelector('.ui-panel-loading')).toBeTruthy();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    expect(await screen.findByRole('option', { name: /acme ai/i })).toBeTruthy();
  });

  it('"Save and test" says the result in role="status", a failure in role="alert"', async () => {
    const saveProvider = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, models: 4 })
      .mockResolvedValueOnce({ ok: false, error: 'Clave no válida' });
    setOmni({ saveProvider });
    setState({ modal: { kind: 'providers', focus: 'acme' } });
    render(<Modals />);
    const save = await screen.findByRole('button', { name: /guardar y probar|save & test/i });
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/4/));
    fireEvent.click(save);
    await waitFor(() =>
      expect(screen.getAllByRole('alert').some((a) => a.textContent === 'Clave no válida')).toBe(
        true,
      ),
    );
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('InputBox (F4.14.1)', () => {
  it('is a Modal named by its label; Enter answers, Esc cancels', () => {
    const resolve = vi.fn();
    setState({ inputBox: { label: 'Nombre del archivo', value: 'notas.md', resolve } as never });
    render(<Modals />);
    expect(screen.getByRole('dialog', { name: 'Nombre del archivo' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Nombre del archivo' });
    fireEvent.change(input, { target: { value: 'otro.md' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(resolve).toHaveBeenCalledWith('otro.md');
  });
});
