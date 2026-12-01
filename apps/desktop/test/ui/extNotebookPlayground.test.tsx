// @vitest-environment jsdom
// F4.13.5: the Extensions panel and the Playground (with Build) on the ui/ components, with
// their states. The notebook needs Monaco, so it is checked in the app (VA) instead.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtensionsPanel } from '../../src/renderer/components/extensions/ExtensionsPanel';
import { PlaygroundPane } from '../../src/renderer/components/Playground';
import { BuildView } from '../../src/renderer/components/PlaygroundBuild';
import { loadExtensions } from '../../src/renderer/extensions';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({
  monaco: {
    languages: {
      register: vi.fn(),
      registerCompletionItemProvider: vi.fn(),
      getLanguages: () => [],
    },
  },
  addLanguageFiles: vi.fn(),
}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

const boom = () => Promise.reject(new Error("Error invoking remote method 'x': Error: kaput"));
const RETRY = { name: /reintentar|retry/i };

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = { on: () => () => undefined, ...over };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (window as unknown as { omni?: unknown }).omni;
  setState({ models: [], workspace: null } as never);
});

/** Native controls left outside ui/ (Radix' own tab buttons and the hidden file picker excepted). */
function rawControls(root: HTMLElement): Element[] {
  return [...root.querySelectorAll('button, input, select, textarea')].filter(
    (el) =>
      !el.closest('[data-ui]') &&
      !el.classList.contains('ui-input') &&
      el.getAttribute('role') !== 'tab',
  );
}

describe('Extensions panel', () => {
  it('a failed read of the installed list is an error with Retry, never "nothing installed"', async () => {
    // Fails on the first read and on the one the panel makes when it opens.
    const list = vi
      .fn()
      .mockImplementationOnce(boom)
      .mockImplementationOnce(boom)
      .mockResolvedValue([]);
    setOmni({ extensions: { list, search: vi.fn(), icon: vi.fn() } });
    await loadExtensions();
    const { container } = render(<ExtensionsPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/lista de extensiones|list of installed/i);
    expect(alert.textContent).not.toContain('Error invoking remote method');
    expect(screen.queryByText(/todavía no hay|no extensions installed yet/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    expect(
      await screen.findByText(/^(no hay extensiones instaladas|no extensions installed)$/i),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(rawControls(container)).toEqual([]);
  });

  it('search: failure is an error with Retry; no results offers to clear the search', async () => {
    const search = vi.fn().mockImplementationOnce(boom).mockResolvedValue([]);
    setOmni({ extensions: { list: vi.fn().mockResolvedValue([]), search, icon: vi.fn() } });
    await loadExtensions();
    render(<ExtensionsPanel />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'dracula' } });
    const alert = await screen.findByRole('alert', {}, { timeout: 2000 });
    expect(alert.textContent).toMatch(/open vsx/i);
    fireEvent.click(screen.getByRole('button', RETRY));
    const clear = await screen.findByRole(
      'button',
      { name: /quitar la búsqueda|clear the search/i },
      { timeout: 2000 },
    );
    fireEvent.click(clear);
    expect((box as HTMLInputElement).value).toBe('');
  });
});

describe('Playground', () => {
  it('modes are ui/Tabs pointing at one panel; no models is an empty state with an action', () => {
    setOmni({ playground: { templates: vi.fn().mockResolvedValue([]) } });
    const { container } = render(<PlaygroundPane visible />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    const panel = container.querySelector('#pg-view')!;
    expect(panel.getAttribute('role')).toBe('tabpanel');
    expect(tabs.every((t) => t.getAttribute('aria-controls') === 'pg-view')).toBe(true);
    expect(screen.getByRole('button', { name: /abrir proveedores|open providers/i })).toBeTruthy();
    expect(rawControls(container)).toEqual([]);
  });

  it('a failed read of the templates is shown with Retry', async () => {
    const templates = vi.fn().mockImplementationOnce(boom).mockResolvedValue([]);
    setOmni({ playground: { templates } });
    render(<PlaygroundPane visible />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/plantillas|templates/i);
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(templates).toHaveBeenCalledTimes(2);
  });

  it('Build: a failed read of the open app is an error, not "not made with Build"', async () => {
    const info = vi.fn().mockImplementationOnce(boom).mockResolvedValue(null);
    setOmni({
      build: {
        defaultParent: vi.fn().mockResolvedValue('C:/apps'),
        info,
        recent: vi.fn().mockResolvedValue([]),
      },
      vercel: { status: vi.fn().mockResolvedValue({ connected: false, teams: [] }) },
    });
    const { container } = render(<BuildView models={['openai/gpt']} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('Error invoking remote method');
    expect(screen.queryByText(/no se creó con build|not made with build/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    expect(await screen.findByText(/no se creó con build|not made with build/i)).toBeTruthy();
    expect(screen.getByLabelText(/modelo|model/i).tagName).toBe('SELECT');
    expect(rawControls(container)).toEqual([]);
  });
});
