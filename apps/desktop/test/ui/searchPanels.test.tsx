// @vitest-environment jsdom
// Rediseño F4.3.3: search, meaning search, outline and problems use ui/ and PanelState. A failed
// search is an error with "Reintentar", never "Sin resultados"; the outline shows a loading state
// while the language server starts; Problems tells "no problems" apart from "nothing matches the
// filter" and filters by severity with pressed buttons.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    workspace: { name: 'proj', root: '/proj' } as { name: string; root: string } | null,
    fsVersion: 0,
    active: 'src/a.ts' as string | null,
    tabs: [] as { path: string }[],
    cursor: { line: 1, column: 1 },
    editorFocus: 0,
    split: false,
  };
  const workspace = {
    search: vi.fn((): Promise<unknown[]> => Promise.resolve([])),
    searchPaths: vi.fn((): Promise<string[]> => Promise.resolve([])),
    downloadFile: vi.fn(() => Promise.resolve('/downloads/a.ts')),
    readFile: vi.fn(() =>
      Promise.resolve({ content: 'hola hola', binary: false, tooLarge: false }),
    ),
    writeFile: vi.fn(() => Promise.resolve()),
    listFiles: vi.fn((): Promise<string[]> => Promise.resolve([])),
    openDialog: () => Promise.resolve(),
  };
  const knowledge = {
    search: vi.fn((): Promise<{ hits: unknown[]; semantic: boolean; files: number }> =>
      Promise.resolve({ hits: [], semantic: true, files: 3 }),
    ),
  };
  const symbols = { symbols: [] as unknown[], loading: false };
  const markers: {
    resource: { scheme: string; path: string };
    startLineNumber: number;
    startColumn: number;
    message: string;
    severity: number;
    owner: string;
  }[] = [];
  return { state, workspace, knowledge, symbols, markers };
});

vi.mock('../../src/renderer/store', () => ({
  api: () => ({ workspace: h.workspace, knowledge: h.knowledge }),
  getMainEditor: () => null,
  getState: () => h.state,
  openFile: () => Promise.resolve(),
  reloadFromDisk: () => Promise.resolve(),
  toast: () => undefined,
  useStore: (sel: (s: typeof h.state) => unknown) => sel(h.state),
}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));
vi.mock('../../src/renderer/components/QuickPick', () => ({ fuzzy: () => -1 }));
vi.mock('../../src/renderer/components/SymbolCrumbs', () => ({
  useDocumentSymbolsState: () => h.symbols,
}));
vi.mock('../../src/renderer/debug', () => ({
  clearConsole: () => undefined,
  evaluateInConsole: () => Promise.resolve(),
  useDebug: () => [],
}));
vi.mock('../../src/renderer/monaco', () => ({
  monaco: {
    MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
    editor: {
      getModelMarkers: () => h.markers,
      onDidChangeMarkers: () => ({ dispose() {} }),
    },
  },
}));

import { Outline } from '../../src/renderer/components/Outline';
import { currentProblems, ProblemsView } from '../../src/renderer/components/Problems';
import { SearchView } from '../../src/renderer/components/Search';

const marker = (path: string, severity: number, message: string) => ({
  resource: { scheme: 'file', path: `/${path}` },
  startLineNumber: 1,
  startColumn: 1,
  message,
  severity,
  owner: 'ts',
});

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // Node's own (empty) localStorage hides jsdom's: a plain one in its place.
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
});

beforeEach(() => {
  h.state.workspace = { name: 'proj', root: '/proj' };
  h.workspace.search.mockReset();
  h.workspace.search.mockResolvedValue([]);
  h.knowledge.search.mockReset();
  h.knowledge.search.mockResolvedValue({ hits: [], semantic: true, files: 3 });
  h.symbols.symbols = [];
  h.symbols.loading = false;
  h.markers.length = 0;
  localStorage.clear();
});
afterEach(cleanup);

// Strings are resolved when i18n loads: the test environment reads them in English.
// The search box is a combobox (F6.1.3): its results are a listbox driven by aria-activedescendant.
const query = () => screen.getAllByRole('combobox')[0]!;

describe('SearchView', () => {
  it('draws the modes as tabs and the options as pressed buttons', () => {
    render(<SearchView />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    const regex = screen.getByRole('button', { name: 'Use regular expression' });
    expect(regex.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(regex);
    expect(regex.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a failed search as an error with Reintentar, never as "Sin resultados"', async () => {
    h.workspace.search.mockRejectedValueOnce(new Error('rg: not found'));
    render(<SearchView />);
    fireEvent.change(query(), { target: { value: 'hola' } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The search failed.');
    expect(screen.queryByText('No results')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('No results');
    expect(h.workspace.search).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('downloads a matching file and replaces text in that file', async () => {
    h.workspace.search.mockResolvedValueOnce([
      { path: 'src/a.ts', line: 1, column: 1, text: 'hola hola' },
    ]);
    render(<SearchView />);
    fireEvent.change(query(), { target: { value: 'hola' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Download a.ts' }));
    expect(h.workspace.downloadFile).toHaveBeenCalledWith('src/a.ts');
    fireEvent.click(screen.getByRole('button', { name: /toggle replace/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /replace with/i }), {
      target: { value: 'adiós' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Replace in this file' }));
    });
    expect(h.workspace.writeFile).toHaveBeenCalledWith('src/a.ts', 'adiós adiós');
  });

  it('replaces matches in every file, including files outside the preview', async () => {
    h.workspace.search.mockResolvedValueOnce([
      { path: 'src/a.ts', line: 1, column: 1, text: 'zinarix Zinarix' },
    ]);
    h.workspace.searchPaths.mockResolvedValueOnce(['src/a.ts', 'src/b.ts']);
    const file = { content: 'zinarix Zinarix', binary: false, tooLarge: false };
    h.workspace.readFile.mockResolvedValueOnce(file).mockResolvedValueOnce(file);

    render(<SearchView />);
    fireEvent.change(query(), { target: { value: 'zinarix' } });
    await screen.findByRole('button', { name: 'Download a.ts' });
    fireEvent.click(screen.getByRole('button', { name: /toggle replace/i }));
    fireEvent.change(screen.getByRole('textbox', { name: /replace with/i }), {
      target: { value: 'varen' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Replace all' }));
    });

    expect(h.workspace.searchPaths).toHaveBeenCalledWith('zinarix', false, false);
    expect(h.workspace.writeFile).toHaveBeenCalledWith('src/a.ts', 'varen varen');
    expect(h.workspace.writeFile).toHaveBeenCalledWith('src/b.ts', 'varen varen');
  });

  it('meaning mode has its own "nothing found" message and its own error', async () => {
    render(<SearchView />);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Meaning' }));
    fireEvent.change(query(), { target: { value: 'tokens refresh' } });
    await screen.findByText('No part of the project looks like what you describe.', undefined, {
      timeout: 2000,
    });
    h.knowledge.search.mockRejectedValueOnce(new Error('index broken'));
    fireEvent.change(query(), { target: { value: 'otra cosa' } });
    const alert = await screen.findByRole('alert', undefined, { timeout: 2000 });
    expect(alert.textContent).toContain('index broken');
    expect(screen.queryByText(/No part of the project/)).toBeNull();
  });
});

describe('Outline', () => {
  it('shows a loading state while the language server starts, then the empty text', () => {
    localStorage.setItem('zinarix.outline.open', '1');
    h.symbols.loading = true;
    const { rerender } = render(<Outline />);
    expect(screen.getByRole('status').textContent).toContain('Waiting for the language server');
    expect(screen.queryByRole('tree')).toBeNull();
    h.symbols.loading = false;
    rerender(<Outline />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('This file has no symbols.')).toBeTruthy();
  });
});

describe('ProblemsView', () => {
  it('says "no problems" when there are none', () => {
    act(() => void currentProblems());
    render(<ProblemsView />);
    expect(screen.getByText('No problems in the open files.')).toBeTruthy();
    expect(screen.queryByText('No problem matches the filter.')).toBeNull();
  });

  it('says "nothing matches the filter" when the filter hides them all, and clears it', () => {
    h.markers.push(marker('src/a.ts', 8, 'Falta un punto y coma'));
    h.markers.push(marker('src/b.ts', 4, 'Variable sin usar'));
    render(<ProblemsView />);
    act(() => void currentProblems());
    fireEvent.change(screen.getByRole('textbox', { name: /Filter/ }), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No problem matches the filter.')).toBeTruthy();
    expect(screen.queryByText('No problems in the open files.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filters' }));
    expect(screen.queryByText('No problem matches the filter.')).toBeNull();
  });

  it('filters by severity with pressed buttons that carry the count', () => {
    h.markers.push(marker('src/a.ts', 8, 'Falta un punto y coma'));
    render(<ProblemsView />);
    act(() => void currentProblems());
    const errors = screen.getByRole('button', { name: 'Errors: 1' });
    const warnings = screen.getByRole('button', { name: 'Warnings: 0' });
    expect(errors.getAttribute('aria-pressed')).toBe('true');
    expect(warnings.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(errors);
    expect(errors.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('No problem matches the filter.')).toBeTruthy();
    fireEvent.click(errors);
    expect(screen.queryByText('No problem matches the filter.')).toBeNull();
  });
});
