// @vitest-environment jsdom
// Fase 2.6: the history panel searches inside every message (words and meaning) with filters
// by project, model and date, shows each message found with its matched words, and "Retomar
// desde aquí" opens the chat at that message.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>([['zs.lang', 'es']]);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));

import type { ConversationView } from '../../src/shared/api';
import type {
  HistoryFacets,
  HistorySearchRequest,
  HistorySearchResult,
} from '../../src/shared/chatHistorySearch';
import { HIT_CLOSE, HIT_OPEN } from '../../src/shared/chatHistorySearch';
import { ChatHistory } from '../../src/renderer/components/ChatHistory';
import { setState } from '../../src/renderer/store';
import { ToastViewport, clearToasts } from '../../src/renderer/ui';

const conv = (
  id: string,
  title: string,
  project: string | null = 'C:/tienda',
): ConversationView => ({
  id,
  title,
  createdAt: Date.now() - 1000,
  updatedAt: Date.now() - 1000,
  messageCount: 4,
  model: 'openai/gpt-5',
  project,
});

const facets: HistoryFacets = {
  models: [
    { model: 'openai/gpt-5', count: 2 },
    { model: 'anthropic/claude-x', count: 1 },
  ],
  projects: [
    { project: 'C:/tienda', count: 2 },
    { project: 'C:/api', count: 1 },
  ],
  meaning: { available: true, embedded: 3, total: 8 },
};

let search: ReturnType<typeof vi.fn<(r: HistorySearchRequest) => Promise<HistorySearchResult>>>;
let conversations: ReturnType<typeof vi.fn>;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  conversations = vi.fn(() => Promise.resolve([conv('a', 'Pagos con Stripe')]));
  search = vi.fn((r: HistorySearchRequest) =>
    Promise.resolve<HistorySearchResult>({
      hits: r.query
        ? [
            {
              conversation: conv('a', 'Pagos con Stripe'),
              messageId: 11,
              role: 'assistant',
              ts: Date.now() - 5000,
              model: 'openai/gpt-5',
              snippet: `Agrega la columna con una ${HIT_OPEN}migración${HIT_CLOSE}.`,
              position: 3,
              via: 'both',
            },
            {
              conversation: conv('b', 'Mi coche', 'C:/api'),
              messageId: 12,
              role: 'user',
              ts: Date.now() - 9000,
              model: null,
              snippet: 'Quiero vender mi auto usado',
              position: 0,
              via: 'meaning',
            },
          ]
        : [],
      conversations: r.query ? [] : [conv('a', 'Pagos con Stripe')],
      meaning: { available: true, used: true, embedded: 3, total: 8 },
    }),
  );
  (window as unknown as { omni: unknown }).omni = {
    ai: {
      conversations,
      renameConversation: vi.fn(),
      deleteConversation: vi.fn(),
      exportConversation: vi.fn(),
    },
    chatSearch: { search, facets: vi.fn(() => Promise.resolve(facets)) },
    on: () => () => undefined,
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
  };
  setState({
    workspace: { root: 'C:/tienda', name: 'tienda' },
    chats: [],
    chatProjects: [],
  } as never);
});

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.restoreAllMocks();
});

const panel = (onOpen = vi.fn()) => {
  render(
    <>
      <ChatHistory onOpen={onOpen} onClose={() => undefined} onDeleted={() => undefined} />
      <ToastViewport />
    </>,
  );
  return onOpen;
};

const type = (text: string) =>
  fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar en tus chats…' }), {
    target: { value: text },
  });

describe('search in every past chat (2.6)', () => {
  it('without words it is the usual list (no deep search)', async () => {
    panel();
    await waitFor(() => expect(screen.getByText('Pagos con Stripe')).toBeTruthy());
    expect(conversations).toHaveBeenCalledWith('', true);
    expect(search).not.toHaveBeenCalled();
  });

  it('words search inside the messages; "Retomar desde aquí" opens the chat at the message', async () => {
    const onOpen = panel();
    type('migracion');
    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(search.mock.lastCall![0]).toMatchObject({
      query: 'migracion',
      project: 'C:/tienda',
      range: 'any',
      mode: 'all',
    });
    const list = await screen.findByRole('region', { name: 'Mensajes (2)' });
    const rows = within(list).getAllByRole('article');
    expect(rows).toHaveLength(2);
    // The matched word is marked; the control characters never show.
    expect(within(rows[0]!).getByText('migración').tagName).toBe('MARK');
    expect(rows[0]!.textContent).not.toMatch(/[\u0002\u0003]/);
    expect(rows[1]!.textContent).toContain('por significado');
    expect(rows[1]!.textContent).toContain('Tú:');
    // Background embedding still going: the user is told.
    expect(screen.getByText(/Por significado: 3 de 8 mensajes listos/)).toBeTruthy();
    fireEvent.click(
      within(rows[0]!).getByRole('button', { name: 'Retomar desde aquí: Pagos con Stripe' }),
    );
    expect(onOpen).toHaveBeenCalledWith('a', 'C:/tienda', 3);
  });

  it('filters by project, model, date and mode', async () => {
    panel();
    await waitFor(() => expect(conversations).toHaveBeenCalled());
    const toggle = screen.getByRole('button', { name: 'Filtros' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const group = screen.getByRole('group', { name: 'Filtros' });
    // The facets fill the options.
    await waitFor(() =>
      expect(within(group).getByRole('option', { name: 'anthropic/claude-x' })).toBeTruthy(),
    );
    fireEvent.change(within(group).getByRole('combobox', { name: 'Modelo' }), {
      target: { value: 'anthropic/claude-x' },
    });
    // A filter without words lists the chats that pass it.
    await waitFor(() =>
      expect(search.mock.lastCall?.[0]).toMatchObject({ query: '', model: 'anthropic/claude-x' }),
    );
    expect(await screen.findByText('Chats que cumplen los filtros (1)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filtros (1)' })).toBeTruthy();

    fireEvent.change(within(group).getByRole('combobox', { name: 'Proyecto' }), {
      target: { value: '' },
    });
    fireEvent.change(within(group).getByRole('combobox', { name: 'Fecha' }), {
      target: { value: 'custom' },
    });
    fireEvent.change(within(group).getByLabelText('Desde'), { target: { value: '2026-11-01' } });
    fireEvent.click(within(group).getByRole('radio', { name: 'Palabras' }));
    type('login');
    await waitFor(() =>
      expect(search.mock.lastCall?.[0]).toEqual({
        query: 'login',
        model: 'anthropic/claude-x',
        range: 'custom',
        from: '2026-11-01',
        to: '',
        mode: 'text',
      }),
    );
    // "Todos" in the switch and the project select are the same filter.
    expect(
      within(screen.getByRole('radiogroup', { name: 'Qué conversaciones mostrar' }))
        .getByRole('radio', {
          name: 'Todos',
        })
        .getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    await waitFor(() =>
      expect(search.mock.lastCall?.[0]).toEqual({
        query: 'login',
        project: 'C:/tienda',
        range: 'any',
        mode: 'all',
      }),
    );
  });

  it('nothing found, and a failure with Retry', async () => {
    search.mockResolvedValueOnce({
      hits: [],
      conversations: [],
      meaning: { available: false, used: false, embedded: 0, total: 0 },
    });
    panel();
    type('zzz');
    expect(await screen.findByText('Nada en tus chats coincide con «zzz».')).toBeTruthy();
    expect(screen.getByText(/Solo por palabras/)).toBeTruthy();
    search.mockRejectedValueOnce(new Error('db locked'));
    type('yyy');
    const alert = (await screen.findByText('db locked', { exact: false })).closest(
      '[role="alert"]',
    ) as HTMLElement;
    expect(alert.closest('.ch-list')).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByRole('region', { name: 'Mensajes (2)' })).toBeTruthy();
  });
});
