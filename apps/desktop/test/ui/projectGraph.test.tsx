// @vitest-environment jsdom
// Fase 2.1c: the project graph tab (click a module, see its files, click a file to open it)
// and the "@wiki:" / "@mapa" entries of the chat's "@" menu.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEvent } from '../../src/shared/api';
import type { MapModule, ProjectMap } from '../../src/shared/projectMap';
import { mentionModules } from '../../src/shared/mentions';

// Some renderer modules read localStorage while they load.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
const opened = vi.fn(async (_path: string) => undefined);
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Problems', () => ({ currentProblems: () => [] }));
vi.mock('../../src/renderer/components/Terminal', () => ({
  activeTerminalId: () => null,
  terminalContext: () => null,
  terminalIdByNumber: () => null,
  runInTerminal: vi.fn(),
}));
vi.mock('../../src/renderer/store', async (orig) => ({
  ...(await orig<typeof import('../../src/renderer/store')>()),
  openFile: (path: string) => opened(path),
}));

const { ProjectGraph } = await import('../../src/renderer/components/ProjectGraph');
const { GRAPH_TAB, getState, openGraphTab, setState } = await import('../../src/renderer/store');
const { suggestFor } = await import('../../src/renderer/components/chat/context');

function mod(id: string, files: string[], over: Partial<MapModule> = {}): MapModule {
  return {
    id,
    kind: 'code',
    files,
    langs: ['ts'],
    symbols: files.length,
    top: [],
    uses: [],
    usedBy: [],
    packages: [],
    entries: [],
    fingerprint: 'f',
    ...over,
  };
}

const MAP: ProjectMap = {
  root: 'C:/shop',
  generatedAt: 0,
  files: 5,
  modules: [
    mod('src', ['src/main.ts'], {
      entries: ['src/main.ts'],
      uses: [{ id: 'src/orders', count: 1 }],
    }),
    mod('src/orders', ['src/orders/orders.ts', 'src/orders/list.ts'], {
      summary: 'Guarda y lista los pedidos.',
      uses: [{ id: 'src/db', count: 1 }],
      usedBy: [{ id: 'src', count: 1 }],
    }),
    mod('src/db', ['src/db/client.ts'], { usedBy: [{ id: 'src/orders', count: 1 }] }),
    mod('test', ['test/orders.test.ts'], { kind: 'test' }),
  ],
  edges: [
    ['src/main.ts', 'src/orders/orders.ts'],
    ['src/orders/orders.ts', 'src/orders/list.ts'],
    ['src/orders/list.ts', 'src/db/client.ts'],
    ['test/orders.test.ts', 'src/orders/orders.ts'],
  ],
  moduleEdges: [
    { from: 'src', to: 'src/orders', count: 1 },
    { from: 'src/orders', to: 'src/db', count: 1 },
    { from: 'test', to: 'src/orders', count: 1 },
  ],
  entries: [{ path: 'src/main.ts', module: 'src', why: 'package.json main' }],
  flows: [{ entry: 'src/main.ts', modules: ['src', 'src/orders', 'src/db'], reach: 3 }],
  summaries: { made: 0, cached: 4, failed: 0, skipped: 0, model: '', cost: 0 },
};

let listeners: ((ev: AppEvent) => void)[] = [];
let omni: Record<string, Record<string, ReturnType<typeof vi.fn>>> & { on?: unknown };

beforeEach(() => {
  listeners = [];
  opened.mockClear();
  omni = {
    knowledge: {
      projectMap: vi.fn(async () => MAP),
      wikiStatus: vi.fn(async () => ({
        exists: true,
        dir: '.zinarix/wiki',
        pages: 4,
        running: false,
      })),
    },
  };
  omni.workspace = {
    readFile: vi.fn(async (path: string) => ({
      path,
      content:
        path === '.zinarix/wiki/src-db.md'
          ? `<!-- zinarix-wiki: {} -->
# src/db

<!-- zinarix-wiki:ai -->
Abre la conexión a **PostgreSQL**.
<!-- zinarix-wiki:/ai -->
`
          : '',
    })),
  };
  omni.on = (fn: (ev: AppEvent) => void) => {
    listeners.push(fn);
    return () => (listeners = listeners.filter((l) => l !== fn));
  };
  (window as unknown as { omni: unknown }).omni = omni;
  setState({ workspace: { root: 'C:/shop', name: 'shop' } as never });
});
afterEach(() => {
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

const node = (name: RegExp) => screen.getByRole('button', { name });

describe('Fase 2.1c project graph', () => {
  it('opens as a tab of the editor area', () => {
    openGraphTab();
    expect(getState().active).toBe(GRAPH_TAB);
    expect(getState().tabs.filter((t) => t.path === GRAPH_TAB)).toHaveLength(1);
    openGraphTab();
    expect(getState().tabs.filter((t) => t.path === GRAPH_TAB)).toHaveLength(1);
  });

  it('draws the modules with arrows; tests only when asked', async () => {
    const { container } = render(<ProjectGraph />);
    await screen.findByRole('group', { name: /graph|grafo/i });
    expect(node(/^src\/orders:/)).toBeTruthy();
    expect(node(/^src\/db:/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^test:/ })).toBeNull();
    expect(container.querySelectorAll('.pg-edge')).toHaveLength(2);
    // the entry module carries its dot
    expect(container.querySelector('[data-id="src"] .pg-entry-dot')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch'));
    expect(node(/^test:/)).toBeTruthy();
    expect(container.querySelectorAll('.pg-edge')).toHaveLength(3);
  });

  it('a click selects a module and shows it on the side; its files open with a click', async () => {
    const { container } = render(<ProjectGraph />);
    await screen.findByRole('group', { name: /graph|grafo/i });
    fireEvent.click(node(/^src\/orders:/));
    const side = screen.getByRole('complementary', { name: 'src/orders' });
    expect(within(side).getByText('Guarda y lista los pedidos.')).toBeTruthy();
    // neighbours lit, the rest dimmed (none here: all three are linked)
    expect(container.querySelector('[data-id="src/orders"]')!.getAttribute('class')).toContain(
      'is-selected',
    );
    // a file in the side list opens it
    fireEvent.click(within(side).getByRole('button', { name: 'list.ts' }));
    expect(opened).toHaveBeenCalledWith('src/orders/list.ts');
    // its wiki page
    fireEvent.click(within(side).getByRole('button', { name: /wiki/i }));
    expect(opened).toHaveBeenLastCalledWith('.zinarix/wiki/src-orders.md');
    // a link to another module selects it
    fireEvent.click(within(side).getByRole('button', { name: 'src/db' }));
    const db = screen.getByRole('complementary', { name: 'src/db' });
    // no map summary: the description comes from its wiki page
    await within(db).findByText('Abre la conexión a PostgreSQL.');
  });

  it('a second click (or Enter) on the selected module shows its files; a file node opens the file', async () => {
    const { container } = render(<ProjectGraph />);
    await screen.findByRole('group', { name: /graph|grafo/i });
    fireEvent.click(node(/^src\/orders:/));
    fireEvent.keyDown(node(/^src\/orders:/), { key: 'Enter' });
    // files of the module plus the modules around it
    expect(node(/^src\/orders\/orders\.ts:/)).toBeTruthy();
    expect(node(/^src\/orders\/list\.ts:/)).toBeTruthy();
    expect(container.querySelector('[data-id="mod:src"]')).toBeTruthy();
    expect(container.querySelector('[data-id="mod:src/db"]')).toBeTruthy();
    fireEvent.click(node(/^src\/orders\/list\.ts:/));
    expect(opened).toHaveBeenCalledWith('src/orders/list.ts');
    // a neighbour module goes to its files
    fireEvent.click(container.querySelector('[data-id="mod:src/db"]')!);
    expect(node(/^src\/db\/client\.ts:/)).toBeTruthy();
    // back to the modules
    fireEvent.click(screen.getAllByRole('button', { name: /modules|módulos/i })[0]!);
    expect(node(/^src\/db:/)).toBeTruthy();
  });

  it('search dims the rest and Enter picks the first match; the wiki event reloads the map', async () => {
    const { container } = render(<ProjectGraph />);
    await screen.findByRole('group', { name: /graph|grafo/i });
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'db' } });
    expect(container.querySelector('[data-id="src"]')!.getAttribute('class')).toContain('is-dim');
    expect(container.querySelector('[data-id="src/db"]')!.getAttribute('class')).not.toContain(
      'is-dim',
    );
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('complementary', { name: 'src/db' })).toBeTruthy();
    expect(omni.knowledge!.projectMap).toHaveBeenCalledTimes(1);
    act(() => listeners.forEach((l) => l({ type: 'knowledge:wiki', result: {} as never })));
    await waitFor(() => expect(omni.knowledge!.projectMap).toHaveBeenCalledTimes(2));
  });

  it('says why when the map fails, and retries', async () => {
    omni.knowledge!.projectMap!.mockRejectedValueOnce(new Error('sin permiso'));
    render(<ProjectGraph />);
    await screen.findByText(/sin permiso/);
    fireEvent.click(screen.getByRole('button', { name: /retry|reintentar/i }));
    await screen.findByRole('group', { name: /graph|grafo/i });
  });
});

describe('Fase 2.1c "@" menu', () => {
  const src = (over = {}) => ({
    commands: [],
    skills: [],
    files: ['src/orders/orders.ts'],
    docNames: [],
    loadDocs: () => undefined,
    ...over,
  });

  it('offers @mapa and @wiki, and @wiki: lists the modules of the map', () => {
    const top = suggestFor('@', 1, src());
    expect(top!.items.map((i) => i.label)).toEqual(expect.arrayContaining(['@mapa', '@wiki']));
    expect(top!.items.find((i) => i.label === '@wiki')!.insert).toBe('@wiki:');
    expect(top!.items.find((i) => i.label === '@mapa')!.insert).toBeUndefined();

    const loadModules = vi.fn();
    expect(suggestFor('lee @wiki:', 10, src({ loadModules }))).toBeNull();
    expect(loadModules).toHaveBeenCalled();
    const modules = mentionModules(MAP);
    const s = suggestFor('lee @wiki:ord', 13, src({ modules, loadModules }))!;
    expect(s.items.map((i) => i.label)).toEqual(['@wiki:src/orders']);
    expect(s.items[0]!.hint).toBe('Guarda y lista los pedidos.');
    expect(s.from).toBe(4);
    const all = suggestFor('@mapa:', 6, src({ modules }))!;
    expect(all.items.map((i) => i.id)).toEqual([
      'mapa:src',
      'mapa:src/orders',
      'mapa:src/db',
      'mapa:test',
    ]);
    expect(all.items[2]!.hint).toMatch(/1/);
  });
});
