// @vitest-environment jsdom
// Fase 2.3: the context collections panel (create, add items, save, size, delete) and the
// "@colección:" / "@carpeta/" entries of the chat's "@" menu and the context they send.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectionEntry, ContextCollection } from '../../src/shared/collections';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
const confirm = vi.fn(async () => true);
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => confirm() }));
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Problems', () => ({ currentProblems: () => [] }));
vi.mock('../../src/renderer/components/Terminal', () => ({
  activeTerminalId: () => null,
  terminalContext: () => null,
  terminalIdByNumber: () => null,
  runInTerminal: vi.fn(),
}));

const { CollectionsPanel } = await import('../../src/renderer/components/CollectionsPanel');
const { COLLECTIONS_TAB, getState, openCollectionsTab, setState } =
  await import('../../src/renderer/store');
const { suggestFor, mentionContext } = await import('../../src/renderer/components/chat/context');

const FILES = ['src/pagos/cobro.ts', 'src/pagos/stripe.ts', 'src/main.ts'];
let stored: CollectionEntry[];
let omni: Record<
  'collections' | 'workspace' | 'knowledge',
  Record<string, ReturnType<typeof vi.fn>>
>;

beforeEach(() => {
  stored = [
    {
      slug: 'login',
      name: 'Login',
      description: 'Sesiones y contraseñas',
      items: [{ type: 'file', path: 'src/main.ts' }],
    },
  ];
  confirm.mockClear();
  omni = {
    collections: {
      list: vi.fn(async () => stored.map((c) => ({ ...c }))),
      save: vi.fn(async (c: ContextCollection, previous: string | null) => {
        const slug = c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        stored = stored.filter((x) => x.slug !== previous && x.slug !== slug);
        const e = { slug, ...c };
        stored.push(e);
        return e;
      }),
      remove: vi.fn(async (slug: string) => {
        stored = stored.filter((x) => x.slug !== slug);
        return true;
      }),
      preview: vi.fn(async () => ({
        chars: 4000,
        tokens: 1000,
        included: 2,
        omitted: [{ label: 'https://x.dev', reason: 'HTTP 404' }],
      })),
      mention: vi.fn(async (kind: string, arg: string) => `${kind}=${arg}`),
    },
    workspace: { listFiles: vi.fn(async () => FILES), readFile: vi.fn() },
    knowledge: {
      docs: vi.fn(async () => [{ id: 'd1', name: 'stripe', url: 'https://docs.stripe.com' }]),
      docsPages: vi.fn(async () => [
        { url: 'https://docs.stripe.com/webhooks', title: 'Webhooks' },
      ]),
    },
  };
  (window as unknown as { omni: unknown }).omni = omni;
  setState({ workspace: { root: 'C:/shop', name: 'shop' } as never });
});
afterEach(() => {
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('Fase 2.3 collections panel', () => {
  it('opens as a tab of the editor area', () => {
    openCollectionsTab();
    openCollectionsTab();
    expect(getState().active).toBe(COLLECTIONS_TAB);
    expect(getState().tabs.filter((t) => t.path === COLLECTIONS_TAB)).toHaveLength(1);
  });

  it('creates a collection with a file, a folder, a docs page, a note and a link', async () => {
    render(<CollectionsPanel />);
    await screen.findByRole('button', { name: /Login/ });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Pagos' } });
    expect(screen.getByText('Mention: @colección:pagos')).toBeTruthy();
    expect(screen.getByText(/\.zinarix\/collections\/pagos\.json/)).toBeTruthy();

    const path = () => screen.getByLabelText('Path in the project');
    const add = () => screen.getByRole('button', { name: 'Add' });
    // a file that is not in the project cannot be added
    fireEvent.change(path(), { target: { value: 'src/nada.ts' } });
    expect(screen.getByText('It is not in the project.')).toBeTruthy();
    expect((add() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(path(), { target: { value: 'src/pagos/cobro.ts' } });
    fireEvent.click(add());
    // a folder
    fireEvent.click(screen.getByRole('radio', { name: /Folder/ }));
    fireEvent.change(path(), { target: { value: 'src/pagos/' } });
    fireEvent.click(add());
    // a page of the indexed docs
    fireEvent.click(screen.getByRole('radio', { name: /Docs/ }));
    await screen.findByRole('option', { name: 'Webhooks' });
    fireEvent.change(screen.getByLabelText('Page'), {
      target: { value: 'https://docs.stripe.com/webhooks' },
    });
    fireEvent.click(add());
    // a note
    fireEvent.click(screen.getByRole('radio', { name: /Note/ }));
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Montos en centavos.' } });
    fireEvent.click(add());
    // a link (a bad address first)
    fireEvent.click(screen.getByRole('radio', { name: /Link/ }));
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'notaurl' } });
    expect(screen.getByText('Type an http(s) address.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'https://x.dev' } });
    fireEvent.click(add());

    const items = within(screen.getByRole('list', { name: 'Contents' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('src/pagos/cobro.ts'),
      expect.stringContaining('src/pagos/'),
      expect.stringContaining('@docs:stripe https://docs.stripe.com/webhooks'),
      expect.stringContaining('Montos en centavos.'),
      expect.stringContaining('https://x.dev'),
    ]);
    // reorder and remove
    fireEvent.click(within(items[4]!).getByRole('button', { name: 'Move up' }));
    fireEvent.click(within(items[0]!).getByRole('button', { name: 'Remove src/pagos/cobro.ts' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(omni.collections.save).toHaveBeenCalled());
    expect(omni.collections.save).toHaveBeenCalledWith(
      {
        name: 'Pagos',
        items: [
          { type: 'folder', path: 'src/pagos' },
          { type: 'docs', source: 'stripe', page: 'https://docs.stripe.com/webhooks' },
          { type: 'link', url: 'https://x.dev' },
          { type: 'note', text: 'Montos en centavos.' },
        ],
      },
      null,
    );
    // listed, and its size can be worked out once saved
    await screen.findByRole('button', { name: /Pagos/ });
    fireEvent.click(screen.getByRole('button', { name: 'Work out the size' }));
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('≈ 1,000 tokens · 2 of 4 items');
    expect(status.textContent).toContain('https://x.dev — HTTP 404');
  });

  it('edits, renames (keeping its old file name to move) and deletes a collection', async () => {
    render(<CollectionsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Login/ }));
    await waitFor(() =>
      expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Login'),
    );
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe(
      'Sesiones y contraseñas',
    );
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acceso' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    // switching away with unsaved changes asks first
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'New collection' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Acceso');
    fireEvent.click(save);
    await waitFor(() =>
      expect(omni.collections.save).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Acceso' }),
        'login',
      ),
    );
    await screen.findByRole('button', { name: /Acceso/ });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(omni.collections.remove).toHaveBeenCalledWith('acceso'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Acceso/ })).toBeNull());
  });

  it('says to open a folder without one', () => {
    setState({ workspace: null });
    render(<CollectionsPanel />);
    expect(screen.getByText('Open a folder to create its collections.')).toBeTruthy();
  });
});

describe('Fase 2.3 "@" menu and context', () => {
  const src = (over = {}) => ({
    commands: [],
    skills: [],
    files: FILES,
    docNames: [],
    loadDocs: () => undefined,
    folders: ['src', 'src/pagos'],
    ...over,
  });

  it('offers @colección, then the collections; and folders as "@carpeta/"', () => {
    const top = suggestFor('@col', 4, src())!;
    const special = top.items.find((i) => i.label === '@colección')!;
    expect(special.insert).toBe('@colección:');
    // typed without the accent too
    expect(suggestFor('@coleccion', 10, src())!.items[0]!.label).toBe('@colección');

    const loadCollections = vi.fn();
    expect(suggestFor('usa @colección:', 15, src({ loadCollections }))).toBeNull();
    expect(loadCollections).toHaveBeenCalled();
    const s = suggestFor('usa @colección:lo', 17, src({ collections: stored, loadCollections }))!;
    expect(s.items.map((i) => i.label)).toEqual(['@colección:login']);
    expect(s.items[0]!.hint).toBe('Sesiones y contraseñas');
    expect(s.from).toBe(4);

    const f = suggestFor('mira @pag', 9, src())!;
    const folder = f.items.find((i) => i.id === 'src/pagos/')!;
    expect(folder.label).toBe('pagos/');
    expect(folder.hint).toContain('Whole folder');
  });

  it('sends the collection and the folder as context', async () => {
    const ctx = await mentionContext('arregla @colección:pagos con @src/pagos/ ya', FILES);
    expect(omni.collections.mention).toHaveBeenCalledWith(
      'coleccion',
      'pagos',
      'arregla con @src/pagos/ ya',
    );
    expect(ctx).toEqual([
      { source: 'coleccion:pagos', content: 'coleccion=pagos' },
      { source: 'folder:src/pagos', content: 'carpeta=src/pagos' },
    ]);
  });
});
