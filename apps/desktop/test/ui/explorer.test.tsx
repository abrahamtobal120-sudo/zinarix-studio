// @vitest-environment jsdom
// Rediseño F4.3.2: the Explorer's context menu is ui/ContextMenu (right click, Shift+F10), the
// first read of a folder draws skeleton rows, a failed create / rename / delete shows its error
// next to the row, and typing letters jumps to the next row that starts with them.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state = {
    workspace: { name: 'proj', root: '/proj' } as { name: string; root: string } | null,
    fsVersion: 0,
    active: null as string | null,
    sidebar: 'explorer',
    tabs: [] as { path: string }[],
  };
  const workspace = {
    readDir: (_dir: string): Promise<unknown[]> => Promise.resolve([]),
    rename: (_from: string, _to: string): Promise<void> => Promise.resolve(),
    createFile: () => Promise.resolve(),
    createDir: () => Promise.resolve(),
    trash: () => Promise.resolve(),
    reveal: () => Promise.resolve(),
    openDialog: () => Promise.resolve(),
  };
  return {
    state,
    workspace,
    studio: [] as string[],
    askText: (_l: string, _v?: string) => Promise.resolve<string | null>(null),
  };
});

vi.mock('../../src/renderer/store', () => ({
  api: () => ({
    workspace: h.workspace,
    video: { workspacePath: (p: string) => Promise.resolve(`/proj/${p}`) },
  }),
  askText: (l: string, v?: string) => h.askText(l, v),
  closeTab: () => Promise.resolve(),
  getState: () => h.state,
  openFile: () => Promise.resolve(),
  renamePath: () => Promise.resolve(),
  setState: () => undefined,
  toast: () => undefined,
  useStore: (sel: (s: typeof h.state) => unknown) => sel(h.state),
}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));
vi.mock('../../src/renderer/extensions', () => ({
  extensionsVersion: () => 0,
  onExtensions: () => () => {},
  themedIcon: () => null,
}));
vi.mock('../../src/renderer/components/Outline', () => ({ Outline: () => null }));
vi.mock('../../src/renderer/components/Search', () => ({ SearchView: () => null }));
vi.mock('../../src/renderer/components/video/videoCommands', () => ({
  isStudioFile: (p: string) => p.endsWith('.mp4'),
}));
vi.mock('../../src/renderer/components/video/videoStore', () => ({
  openStudio: (abs: string) => void h.studio.push(abs),
}));

import { Explorer } from '../../src/renderer/components/Explorer';

const entry = (name: string, dir = false) => ({ name, path: name, dir });
const ROOT = [
  entry('src', true),
  entry('app.ts'),
  entry('package.json'),
  entry('readme.md'),
  entry('rest.ts'),
  entry('run.sh'),
];

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom has no layout: give the tree a height so every row is "on screen".
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('tree') ? 600 : 0;
    },
  });
});

beforeEach(() => {
  h.state.workspace = { name: 'proj', root: '/proj' };
  h.workspace.readDir = () => Promise.resolve(ROOT);
  h.workspace.rename = () => Promise.resolve();
  h.askText = () => Promise.resolve(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const row = (path: string) =>
  document.querySelector<HTMLElement>(`.tree-row[data-path="${CSS.escape(path)}"]`)!;
const focused = () => document.activeElement?.getAttribute('data-path');

async function mount() {
  render(<Explorer />);
  await waitFor(() => expect(row('app.ts')).toBeTruthy());
}

describe('Explorer (F4.3.2)', () => {
  it('draws skeleton rows while a folder is read for the first time', async () => {
    let finish!: (v: unknown[]) => void;
    h.workspace.readDir = () => new Promise((r) => (finish = r));
    render(<Explorer />);
    const tree = screen.getByRole('tree');
    expect(tree.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.tree-skeleton').length).toBeGreaterThan(0);
    // Screen readers hear it once, not once per placeholder row.
    expect(document.querySelectorAll('.tree-skeleton:not([aria-hidden])').length).toBe(1);
    await act(async () => finish(ROOT));
    expect(document.querySelectorAll('.tree-skeleton').length).toBe(0);
    expect(tree.getAttribute('aria-busy')).toBeNull();

    // A sub-folder opened for the first time gets its own placeholders under its row.
    let sub!: (v: unknown[]) => void;
    h.workspace.readDir = () => new Promise((r) => (sub = r));
    fireEvent.click(row('src'));
    const skel = document.querySelector('.tree-skeleton');
    expect(skel?.getAttribute('aria-level')).toBe('2');
    await act(async () => sub([{ name: 'main.ts', path: 'src/main.ts', dir: false }]));
    expect(row('src/main.ts')).toBeTruthy();
    expect(document.querySelectorAll('.tree-skeleton').length).toBe(0);
  });

  it('typing letters focuses the next row that starts with them', async () => {
    await mount();
    let now = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    row('src').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'r' });
    expect(focused()).toBe('readme.md');
    fireEvent.keyDown(document.activeElement!, { key: 'e' });
    expect(focused()).toBe('readme.md');
    fireEvent.keyDown(document.activeElement!, { key: 's' });
    expect(focused()).toBe('rest.ts');
    // A pause starts a new search; the same letter again goes on to the next one, and wraps.
    now += 2_000;
    fireEvent.keyDown(document.activeElement!, { key: 'r' });
    expect(focused()).toBe('run.sh');
    now += 2_000;
    fireEvent.keyDown(document.activeElement!, { key: 'r' });
    expect(focused()).toBe('readme.md');
    now += 2_000;
    fireEvent.keyDown(document.activeElement!, { key: 'P' });
    expect(focused()).toBe('package.json');
    // The arrows still work.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(focused()).toBe('app.ts');
  });

  it('Shift+F10 opens the ui/ContextMenu of the focused row', async () => {
    await mount();
    row('readme.md').focus();
    fireEvent.keyDown(row('readme.md'), { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu');
    expect(menu.getAttribute('aria-label')).toBe('readme.md');
    expect(menu.classList.contains('ui-menu')).toBe(true);
    // New file, new folder, rename, delete, two copy-path rows and reveal.
    expect(screen.getAllByRole('menuitem')).toHaveLength(7);
    expect(row('readme.md').getAttribute('aria-selected')).toBe('true');
  });

  it('a right click on the empty room only offers to create (or add a folder)', async () => {
    await mount();
    fireEvent.contextMenu(screen.getByRole('tree'));
    const menu = await screen.findByRole('menu');
    expect(menu.getAttribute('aria-label')).toBe('proj');
    // New file, new folder and (0B.5) add a folder to the workspace.
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    expect(items[2]!.textContent).toMatch(/Add folder to workspace/);
  });

  it('a failed rename shows its error next to the row', async () => {
    await mount();
    h.workspace.rename = () => Promise.reject(new Error('EPERM: denied'));
    row('readme.md').focus();
    await act(async () => {
      fireEvent.keyDown(row('readme.md'), { key: 'F2' });
    });
    const input = screen.getByRole('textbox', { name: 'Rename' });
    fireEvent.change(input, { target: { value: 'nuevo.md' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const err = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.tree-error');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(err.textContent).toContain('readme.md');
    expect(err.textContent).toContain('EPERM');
    // Right under its row.
    expect(row('readme.md').nextElementSibling).toBe(err);
    // Not aria-disabled: its dismiss button must stay usable.
    expect(err.closest('[aria-disabled="true"]')).toBeNull();
    fireEvent.click(err.querySelector('button')!);
    expect(document.querySelector('.tree-error')).toBeNull();
  });

  it('renames an expanded folder inline from its context menu', async () => {
    let name = 'src';
    h.workspace.readDir = async (dir) =>
      dir
        ? [{ name: 'main.ts', path: `${dir}/main.ts`, dir: false }]
        : [entry(name, true), ...ROOT.slice(1)];
    const rename = vi.fn(async (_from: string, to: string) => {
      name = to;
    });
    h.workspace.rename = rename;
    await mount();
    fireEvent.click(row('src'));
    await waitFor(() => expect(row('src/main.ts')).toBeTruthy());
    fireEvent.contextMenu(row('src'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Rename/ }));
    const input = screen.getByRole('textbox', { name: 'Rename' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'source' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(row('source/main.ts')).toBeTruthy());
    expect(rename).toHaveBeenCalledWith('src', 'source');
    expect(row('src')).toBeNull();
  });

  it('a folder that cannot be read shows an error with Retry, not an empty tree', async () => {
    h.workspace.readDir = () => Promise.reject(new Error('EACCES'));
    render(<Explorer />);
    const err = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.tree-error');
      expect(el).toBeTruthy();
      return el!;
    });
    h.workspace.readDir = () => Promise.resolve(ROOT);
    await act(async () => {
      fireEvent.click(err.querySelector('button')!);
    });
    await waitFor(() => expect(row('app.ts')).toBeTruthy());
  });

  it('without a folder it shows the empty state with "Open folder"', () => {
    h.state.workspace = null;
    render(<Explorer />);
    expect(document.querySelector('.tree')).toBeNull();
    expect(screen.getByRole('button', { name: /open folder|abrir carpeta/i })).toBeTruthy();
  });

  // F6.5.2: what the double-click does, Enter does too (keyboard and screen reader users).
  it('Enter on a video opens it in Video Studio, like the double-click', async () => {
    h.workspace.readDir = () => Promise.resolve([...ROOT, entry('clip.mp4')]);
    h.studio.length = 0;
    await mount();
    row('clip.mp4').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(h.studio).toEqual(['/proj/clip.mp4']));
    // Any other file still opens in the editor, not in the studio.
    row('app.ts').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await act(async () => {});
    expect(h.studio).toEqual(['/proj/clip.mp4']);
  });
});
