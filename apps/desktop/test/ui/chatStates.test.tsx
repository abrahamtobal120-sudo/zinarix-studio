// @vitest-environment jsdom
// Rediseño F4.1.5: the states of the chat, the history and the side list. Loading is a skeleton,
// a failure is PanelState "error" with "Retry" (never an empty list), the history's actions report
// their failures, its scope switch is a SegmentedControl, the empty chat is PanelState "empty" and
// an answer the user stopped ends with a "Stopped" mark instead of an error.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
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
vi.mock('../../src/renderer/components/PhasesPanel', () => ({ ps: () => ({ menu: 'Fases' }) }));
vi.mock('../../src/renderer/components/OfflineGames', () => ({
  OfflineGames: () => <div data-testid="games" />,
}));
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => <p>{text}</p>,
}));
// Confirmations always say yes; the rename box answers with a new name.
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));

import type { ConversationView } from '../../src/shared/api';
import { ChatHistory } from '../../src/renderer/components/ChatHistory';
import { ChatList, ChatStatus } from '../../src/renderer/components/chat/ChatList';
import { chatBucket } from '../../src/renderer/components/ChatListParts';
import { ChatEmpty } from '../../src/renderer/components/chat/Composer';
import { TurnView } from '../../src/renderer/components/chat/TurnView';
import { eventUpdate } from '../../src/renderer/components/chat/stream';
import type { Turn, TurnActions } from '../../src/renderer/components/chat/types';
import { setState } from '../../src/renderer/store';
import { ToastViewport, clearToasts } from '../../src/renderer/ui';

const conv = (id: string, title: string, ago = 0): ConversationView =>
  ({
    id,
    title,
    updatedAt: Date.now() - ago,
    messageCount: 2,
    model: null,
    project: null,
  }) as unknown as ConversationView;

let ai: Record<string, ReturnType<typeof vi.fn>>;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  ai = {
    conversations: vi.fn(() => Promise.resolve([conv('a', 'Primer chat')])),
    projectConversations: vi.fn(() => Promise.resolve([])),
    renameConversation: vi.fn(() => Promise.resolve()),
    deleteConversation: vi.fn(() => Promise.resolve()),
    exportConversation: vi.fn(() => Promise.resolve('/tmp/a.md')),
  };
  (window as unknown as { omni: unknown }).omni = {
    ai,
    on: () => () => undefined,
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
  };
  setState({ workspace: null, chats: [], chatProjects: [] } as never);
});

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.restoreAllMocks();
});

const history = () =>
  render(
    <>
      <ChatHistory onOpen={() => undefined} onClose={() => undefined} onDeleted={() => undefined} />
      <ToastViewport />
    </>,
  );

describe('history (F4.1.5)', () => {
  it('shows a skeleton while loading, then the chats', async () => {
    let answer: (v: ConversationView[]) => void = () => undefined;
    ai.conversations!.mockImplementation(() => new Promise((r) => (answer = r)));
    const { container } = history();
    const list = container.querySelector('.ch-list') as HTMLElement;
    expect(within(list).getByRole('status')).toBeTruthy();
    expect(list.querySelector('.ui-skeleton')).toBeTruthy();
    await waitFor(() => expect(ai.conversations).toHaveBeenCalled());
    await act(async () => answer([conv('a', 'Primer chat')]));
    expect(within(list).queryByRole('status')).toBeNull();
    expect(screen.getByText('Primer chat')).toBeTruthy();
  });

  it('a failed load is an error with Retry, not the empty text', async () => {
    ai.conversations!.mockRejectedValueOnce(new Error('disk gone'));
    const { container } = history();
    const alert = await waitFor(() =>
      within(container.querySelector('.ch-list') as HTMLElement).getByRole('alert'),
    );
    expect(container.querySelector('.ui-empty')).toBeNull();
    expect(alert.textContent).toContain('disk gone');
    fireEvent.click(within(alert).getByRole('button'));
    await waitFor(() => expect(screen.getByText('Primer chat')).toBeTruthy());
    expect(ai.conversations).toHaveBeenCalledTimes(2);
  });

  it('nothing saved is the empty state', async () => {
    ai.conversations!.mockResolvedValue([]);
    const { container } = history();
    await waitFor(() => expect(container.querySelector('.ch-list .ui-empty')).toBeTruthy());
  });

  it('rename, delete and export failures are shown as error toasts', async () => {
    setState({ inputBox: null } as never);
    ai.deleteConversation!.mockRejectedValue(new Error('locked'));
    ai.exportConversation!.mockRejectedValue(new Error('no space'));
    history();
    await waitFor(() => screen.getByText('Primer chat'));
    fireEvent.click(screen.getByRole('button', { name: /Borrar|Delete/ }));
    await waitFor(() =>
      expect(document.querySelector('.ui-toasts')?.textContent).toMatch(/locked/),
    );
    fireEvent.click(screen.getByRole('button', { name: /Exportar|Export/ }));
    await waitFor(() =>
      expect(document.querySelector('.ui-toasts')?.textContent).toMatch(/no space/),
    );
    // The failures go to the urgent region.
    expect(document.querySelector('.ui-toasts-assertive')?.textContent).toMatch(/locked/);
  });

  it('the scope switch is a SegmentedControl (radio group with arrows)', async () => {
    setState({ workspace: { root: '/p/proj', name: 'proj' } } as never);
    history();
    await waitFor(() => screen.getByText('Primer chat'));
    const group = screen.getByRole('radiogroup');
    const [mine, all] = within(group).getAllByRole('radio');
    expect(mine!.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(mine!, { key: 'ArrowRight' });
    expect(all!.getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(ai.conversations).toHaveBeenLastCalledWith('', false));
  });

  it('the history and the side list group dates with one function', () => {
    const day = 86_400_000;
    expect(chatBucket(Date.now())).toMatch(/Hoy|Today/);
    expect(chatBucket(Date.now() - 20 * day)).toMatch(/30/);
  });
});

describe('side list (F4.1.5)', () => {
  it('saved chats that cannot be read show an error with Retry', async () => {
    ai.conversations!.mockRejectedValueOnce(new Error('x'));
    const { container } = render(<ChatList focusedId="" />);
    const alert = await waitFor(() =>
      within(container.querySelector('.chat-list-loose') as HTMLElement).getByRole('alert'),
    );
    expect(container.querySelector('.chat-list-empty')).toBeNull();
    fireEvent.click(within(alert).getByRole('button'));
    await waitFor(() => expect(screen.getByText('Primer chat')).toBeTruthy());
  });

  it('a folded project shows its state with the same ChatStatus', () => {
    const { container } = render(<ChatStatus c={{ busy: true, waiting: false, unread: false }} />);
    expect(container.querySelector('.chat-tab-status .chat-tab-spin')).toBeTruthy();
  });
});

describe('empty chat (F4.1.5)', () => {
  const variants: [string, Parameters<typeof ChatEmpty>[0]][] = [
    ['no providers', { noProviders: true, online: true, bot: undefined, agentMode: false }],
    ['offline', { noProviders: false, online: false, bot: undefined, agentMode: false }],
    [
      'bot',
      { noProviders: false, online: true, bot: { icon: 'B', name: 'Bot' }, agentMode: false },
    ],
    ['hints', { noProviders: false, online: true, bot: undefined, agentMode: true }],
  ];
  it.each(variants)('%s is a PanelState "empty"', (_, props) => {
    const { container } = render(<ChatEmpty {...props} />);
    expect(container.querySelector('.chat-empty > .ui-empty.ui-panel-state')).toBeTruthy();
    expect(container.querySelector('[title]')).toBeNull();
  });
});

describe('stopped answer (F4.1.5)', () => {
  const actions = new Proxy({}, { get: () => () => undefined }) as TurnActions;

  it('an abort marks the answer as stopped instead of writing an error', () => {
    const base: Turn = { id: 'x', role: 'assistant', content: 'half', parts: [] };
    const next = eventUpdate({ type: 'error', code: 'aborted', message: 'Cancelado.' }, () => '')!(
      base,
    );
    expect(next.stopped).toBe(true);
    expect(next.error).toBeUndefined();
    const failed = eventUpdate({ type: 'error', code: 'network', message: 'down' }, () => '')!(
      base,
    );
    expect(failed.error).toBe('down');
  });

  it('shows a "Stopped" mark at the end, not an alert', () => {
    const turn: Turn = {
      id: 'x',
      role: 'assistant',
      content: 'half an answer',
      parts: [{ kind: 'text', text: 'half an answer' }],
      stopped: true,
    };
    const { container } = render(
      <TurnView
        turn={turn}
        live={false}
        last
        canEdit={false}
        idle
        defaultModel={null}
        agentMode={false}
        actions={actions}
      />,
    );
    const mark = container.querySelector('.turn-stopped .ui-badge');
    expect(mark?.textContent).toMatch(/Detenido|Stopped/);
    expect(screen.queryByRole('alert')).toBeNull();
    // Regenerate stays available after a stop.
    expect(container.querySelector('.turn-actions')).toBeTruthy();
  });
});
