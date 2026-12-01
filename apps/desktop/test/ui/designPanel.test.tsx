// @vitest-environment jsdom
// F4.8.1: the Panel de Edición on ui/ — PanelState for its states (a failure to open has
// "Retry"), the ribbon as ui/Tabs walked with the arrows, the save state in role="status",
// layer rows whose twisty and eye are buttons, and property rows that are not <label>s (a click
// on "Size" used to press its "−").
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DesignPanel } from '../../src/renderer/components/DesignPanel';
import { setState } from '../../src/renderer/store';
import type { DesignSelection, DesignSessionView } from '../../src/shared/design';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/components/RunPanel', () => ({
  detectRunTasks: vi.fn().mockResolvedValue({ tasks: [] }),
  runTask: vi.fn(),
}));

const never = () => new Promise<never>(() => {});
const RETRY = { name: /reintentar|retry/i };

const view = (over: Partial<DesignSessionView> = {}): DesignSessionView => ({
  kind: 'html',
  editable: true,
  label: 'HTML',
  pages: [
    { file: 'index.html', path: '/', name: 'Inicio' },
    { file: 'about.html', path: '/about', name: 'Nosotros' },
  ] as DesignSessionView['pages'],
  base: 'zxp://site',
  history: { canUndo: false, canRedo: false, steps: [], redo: [] },
  mode: 'edit',
  app: null,
  apps: [],
  live: null,
  ...over,
});

function setOmni(design: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = {
    design: {
      open: vi.fn().mockResolvedValue(view()),
      close: vi.fn().mockResolvedValue(undefined),
      apply: vi.fn().mockResolvedValue(null),
      stale: vi.fn().mockResolvedValue(false),
      ...design,
    },
    workspace: { readDir: vi.fn().mockResolvedValue([]) },
    app: {},
  };
}

/** Sends a message to the panel as if the preview frame had posted it. */
function fromFrame(data: Record<string, unknown>) {
  const frame = document.querySelector('iframe')!;
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { zx: 1, ...data }, source: frame.contentWindow }),
    );
  });
}

const tree = [
  {
    src: '1',
    tag: 'header',
    text: '',
    children: [{ src: '2', tag: 'h1', text: 'Hola', children: [] }],
  },
];

const selection = (over: Partial<DesignSelection> = {}): DesignSelection => ({
  src: '2',
  tag: 'h1',
  text: 'Hola',
  editable: true,
  value: 'Hola',
  style: { 'font-size': '16px', color: 'rgb(0, 0, 0)', 'text-align': 'start' },
  inline: {},
  rect: { x: 0, y: 0, width: 100, height: 20 },
  parents: [{ src: '1', tag: 'header', text: '' }],
  outer: '<h1>Hola</h1>',
  ...over,
});

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
  setState({ workspace: { root: '/p', name: 'p' } as never });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('DesignPanel (F4.8.1)', () => {
  it('without a folder shows the empty state with "Open folder"', () => {
    setState({ workspace: null as never });
    setOmni({});
    render(<DesignPanel />);
    expect(screen.getByRole('button', { name: /abrir carpeta|open folder/i })).toBeTruthy();
  });

  it('shows a skeleton while the session opens', () => {
    setOmni({ open: vi.fn().mockImplementation(never) });
    render(<DesignPanel />);
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('a failure to open is an error with "Retry", never the empty state', async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error('kaput')).mockResolvedValue(view());
    setOmni({ open });
    render(<DesignPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/kaput/);
    fireEvent.click(within(alert).getByRole('button', RETRY));
    expect(await screen.findByRole('tablist')).toBeTruthy();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('the ribbon is a tab list walked with the arrows; a press on the chosen tab folds it', async () => {
    setOmni({});
    render(<DesignPanel />);
    const list = await screen.findByRole('tablist', { name: /cinta|ribbon/i });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    const home = tabs[1]!;
    expect(home.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(home.id);
    act(() => home.focus());
    fireEvent.keyDown(home, { key: 'ArrowRight' });
    await waitFor(() => expect(tabs[2]!.getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(tabs[2]);
    expect(screen.getByRole('group', { name: /dispositivo|device/i })).toBeTruthy();
    fireEvent.click(tabs[2]!);
    expect(document.getElementById('dz-ribbon')!.hidden).toBe(true);
    fireEvent.click(tabs[2]!);
    expect(document.getElementById('dz-ribbon')!.hidden).toBe(false);
  });

  it('says the save state in a status, and the layers load as a skeleton until the page answers', async () => {
    setOmni({});
    render(<DesignPanel />);
    await screen.findByRole('tablist');
    const statuses = screen.getAllByRole('status').map((s) => s.textContent ?? '');
    expect(statuses.some((s) => /guardado|saved/i.test(s))).toBe(true);
    expect(statuses.some((s) => /capas|layers/i.test(s))).toBe(true);
    fromFrame({ type: 'ready', title: 'Inicio', tree });
    expect(screen.getByRole('tree')).toBeTruthy();
  });

  it('layer rows: the twisty and the eye are buttons, and keys on the eye do not select the row', async () => {
    setOmni({});
    render(<DesignPanel />);
    await screen.findByRole('tablist');
    fromFrame({ type: 'ready', title: 'Inicio', tree });
    const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage');
    const t = screen.getByRole('tree');
    expect(within(t).getAllByRole('treeitem')).toHaveLength(2);
    const eyes = within(t).getAllByRole('button', { name: /ocultar|hide/i });
    fireEvent.keyDown(eyes[0]!, { key: 'Enter' });
    expect(post.mock.calls.some(([m]) => (m as { type: string }).type === 'select')).toBe(false);
    fireEvent.click(eyes[0]!);
    expect(
      post.mock.calls.some(([m]) => (m as { type: string; hidden?: boolean }).hidden === true),
    ).toBe(true);
    fireEvent.click(within(t).getByRole('button', { name: /plegar|collapse/i }));
    expect(within(t).getAllByRole('treeitem')).toHaveLength(1);
  });

  it('a click on a property name does not press its controls; the buttons say what they change', async () => {
    setOmni({});
    render(<DesignPanel />);
    await screen.findByRole('tablist');
    fromFrame({ type: 'ready', title: 'Inicio', tree });
    fromFrame({ type: 'select', selection: selection() });
    const post = vi.spyOn(document.querySelector('iframe')!.contentWindow!, 'postMessage');
    const row = screen.getByRole('group', { name: /^(tamaño|size)$/i });
    fireEvent.click(screen.getByText(/^(tamaño|size)$/i, { selector: '.dz-row-label' }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: /(tamaño|size): (más|more)/i }));
    expect(post.mock.calls.at(-1)![0]).toMatchObject({
      type: 'style',
      styles: { 'font-size': '17px' },
    });
    expect(screen.getByRole('radiogroup', { name: /alinea|align/i })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /fuente|font/i })).toBeTruthy();
  });
});
