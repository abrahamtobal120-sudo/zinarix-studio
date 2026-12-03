// @vitest-environment jsdom
// Fase 1.1c: the "Agentes" board view (columns, cards, filters and the card buttons).
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentsBoardSnapshot, AppEvent } from '../../src/shared/api';
import { buildBoard, newCard, type BoardCard } from '../../src/shared/agentsBoard';
import { AgentsBoard } from '../../src/renderer/components/AgentsBoard';
import { AudioSummaryHost } from '../../src/renderer/components/audioSummary/AudioSummary';
import { AGENTS_TAB, getState, openAgentsTab, setState } from '../../src/renderer/store';
import { ToastViewport } from '../../src/renderer/ui/Toast';
import { AgentsPendingStatus } from '../../src/renderer/components/agents/AgentsPendingStatus';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
const confirm = vi.fn(async () => true);
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => confirm() }));

const NOW = 1_000_000;
const ROOT = 'C:/proj';

function card(
  kind: BoardCard['kind'],
  src: string,
  title: string,
  over: Partial<BoardCard> = {},
): BoardCard {
  return { ...newCard(kind, src, title, NOW - 60_000), updatedAt: NOW - 1000, ...over };
}

const CARDS: BoardCard[] = [
  card('chat', '7:c1', 'Arreglar el login', {
    state: 'working',
    windowId: 7,
    folder: ROOT,
    model: 'ollama/qwen2.5-coder:7b',
    startedAt: NOW - 90_000,
    usd: 0.0123,
    last: '$ pnpm test',
    conversationId: 'conv-1',
  }),
  card('subagent', 'call-1', 'Revisar pruebas', {
    state: 'waiting',
    windowId: 7,
    folder: ROOT,
    parent: 'chat:7:c1',
    approvals: [{ id: 'a1', name: 'run_command', detail: 'git status' }],
  }),
  card('task', 't2', 'Migrar a Vite 7', {
    state: 'review',
    folder: ROOT,
    branch: 'zinarix/vite-7',
    files: 3,
    stats: { files: 3, added: 40, removed: 12 },
    usd: 0.5,
    conversationId: 'conv-t2',
  }),
  card('task', 't1', 'Traducir textos', {
    state: 'working',
    folder: ROOT,
    branch: 'zinarix/i18n',
    startedAt: NOW - 5000,
  }),
  card('task', 't3', 'Subir cobertura', { state: 'queued', note: 'paused', folder: ROOT }),
  card('automation', 'au1', 'Resumen diario', {
    state: 'failed',
    folder: 'D:/otro',
    error: 'El modelo no respondió.',
  }),
  card('chat', '9:c5', 'Otra ventana', {
    state: 'done',
    windowId: 9,
    folder: 'D:/otro',
    conversationId: 'conv-5',
  }),
];

function snapshot(cards: BoardCard[]): AgentsBoardSnapshot {
  return { cards, view: buildBoard(cards), now: NOW, self: 7 };
}

let listeners: ((ev: AppEvent) => void)[] = [];
let omni: Record<string, Record<string, ReturnType<typeof vi.fn>>> & { on?: unknown };

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  listeners = [];
  confirm.mockClear();
  omni = {
    // 4.4a: the board lists this window's ACP sessions.
    acp: { list: vi.fn(async () => []) },
    agents: {
      subscribe: vi.fn(async () => snapshot(CARDS)),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      dismiss: vi.fn(async () => undefined),
      focus: vi.fn(async () => undefined),
      approve: vi.fn(async () => undefined),
      pending: vi.fn(async () => 2),
    },
    tasks: {
      merge: vi.fn(async () => ({ ok: true })),
      diff: vi.fn(
        async () => 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n',
      ),
      output: vi.fn(async () => ''),
    },
  };
  omni.on = (fn: (ev: AppEvent) => void) => {
    listeners.push(fn);
    return () => (listeners = listeners.filter((l) => l !== fn));
  };
  (window as unknown as { omni: unknown }).omni = omni;
  setState({ workspace: { root: ROOT, name: 'proj' } as never, sidebar: null });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

const column = (name: RegExp) => screen.getByRole('region', { name });
const cardOf = (title: string) => screen.getByRole('article', { name: title });

describe('Fase 1.1c agents board', () => {
  it('shows six columns with their cards, the details of each card and a summary', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Arreglar el login' });
    for (const name of [/queued/i, /^working/i, /waiting/i, /review/i, /^done/i, /failed/i])
      expect(column(name)).toBeTruthy();
    expect(within(column(/^working/i)).getAllByRole('article')).toHaveLength(2);
    const chat = cardOf('Arreglar el login');
    expect(chat.textContent).toContain('ollama/qwen2.5-coder:7b');
    expect(chat.textContent).toContain('1 min'); // 90 s worked
    expect(chat.textContent).toContain('$0.01');
    expect(chat.textContent).toContain('$ pnpm test');
    const task = cardOf('Migrar a Vite 7');
    expect(task.textContent).toContain('zinarix/vite-7');
    expect(task.textContent).toMatch(/3 files \+40 −12/);
    expect(cardOf('Revisar pruebas').textContent).toContain('git status');
    expect(cardOf('Revisar pruebas').textContent).toContain('Arreglar el login'); // its parent
    expect(cardOf('Resumen diario').textContent).toContain('El modelo no respondió.');
    expect(cardOf('Subir cobertura').textContent).toMatch(/paused/i);
    expect(cardOf('Otra ventana').textContent).toMatch(/another window/i);
    expect(screen.getByText(/4 active/)).toBeTruthy();
    expect(screen.getByText(/1 waiting for approval/)).toBeTruthy();
  });

  it('each card offers only the buttons that apply', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Arreglar el login' });
    const names = (title: string) =>
      within(cardOf(title))
        .queryAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names('Arreglar el login')).toEqual(['Stop', 'Open chat', 'Listen to the summary']);
    expect(names('Traducir textos')).toEqual(['Pause', 'Stop', 'Listen to the summary']);
    expect(names('Subir cobertura')).toEqual(['Resume', 'Stop', 'Listen to the summary']);
    expect(names('Migrar a Vite 7')).toEqual([
      'Open chat',
      'View diff',
      'Merge',
      'Listen to the summary',
    ]);
    expect(names('Otra ventana')).toEqual([
      'Remove from the board',
      'Open chat',
      'Listen to the summary',
    ]);
  });

  it('3.3: "Escuchar el resumen" of a task card and of the day opens the player', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    const make = vi.fn(async (_id: string, source: { kind: string }) => ({
      path: 'C:/proj/media/generated/resumen-tarea-x.wav',
      text: source.kind === 'day' ? 'Hoy trabajaste mucho.' : 'La tarea terminó.',
      title: source.kind === 'day' ? 'Resumen del día' : 'Traducir textos',
      writer: 'mock/cheap',
      voice: { provider: 'system', model: 'voz-del-sistema' },
      usd: 0,
      seconds: 4.2,
      bytes: new Uint8Array([1, 2, 3]),
      mime: 'audio/wav',
    }));
    omni.audioSummary = {
      voices: vi.fn(async () => ({ localOnly: false, voices: [] })),
      make,
      abort: vi.fn(async () => undefined),
      reveal: vi.fn(async () => undefined),
    };
    render(
      <>
        <AgentsBoard />
        <AudioSummaryHost />
      </>,
    );
    await screen.findByRole('article', { name: 'Traducir textos' });
    fireEvent.click(
      within(cardOf('Traducir textos')).getByRole('button', { name: 'Listen to the summary' }),
    );
    await waitFor(() =>
      expect(make).toHaveBeenCalledWith(
        expect.any(String),
        { kind: 'task', taskId: 't1' },
        undefined,
      ),
    );
    const dlg = await screen.findByRole('dialog', { name: /Traducir textos/ });
    expect(await within(dlg).findByText('La tarea terminó.')).toBeTruthy();
    expect(within(dlg).getByLabelText('Summary audio').getAttribute('src')).toBe('blob:x');
    expect(within(dlg).getByText('Text by mock/cheap')).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Show the file' }));
    expect(omni.audioSummary.reveal).toHaveBeenCalledWith(
      'C:/proj/media/generated/resumen-tarea-x.wav',
    );
    fireEvent.click(screen.getByRole('button', { name: "Today's summary" }));
    await waitFor(() =>
      expect(make).toHaveBeenLastCalledWith(expect.any(String), { kind: 'day' }, undefined),
    );
    expect(await screen.findByText('Hoy trabajaste mucho.')).toBeTruthy();
  });

  it('Pausar, Reanudar, Detener and Unir reach main', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Traducir textos' });
    fireEvent.click(within(cardOf('Traducir textos')).getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(omni.agents!.pause).toHaveBeenCalledWith('task:t1'));
    fireEvent.click(within(cardOf('Subir cobertura')).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(omni.agents!.resume).toHaveBeenCalledWith('task:t3'));
    // Stopping a task asks first; a chat stops right away.
    fireEvent.click(within(cardOf('Traducir textos')).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(omni.agents!.stop).toHaveBeenCalledWith('task:t1'));
    expect(confirm).toHaveBeenCalledTimes(1);
    fireEvent.click(within(cardOf('Arreglar el login')).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(omni.agents!.stop).toHaveBeenCalledWith('chat:7:c1'));
    expect(confirm).toHaveBeenCalledTimes(1);
    fireEvent.click(within(cardOf('Migrar a Vite 7')).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(omni.tasks!.merge).toHaveBeenCalledWith('t2'));
    fireEvent.click(
      within(cardOf('Otra ventana')).getByRole('button', { name: 'Remove from the board' }),
    );
    await waitFor(() => expect(omni.agents!.dismiss).toHaveBeenCalledWith('chat:9:c5'));
  });

  it('Ver diff of a task shows its diff; of a chat opens Source Control', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Migrar a Vite 7' });
    fireEvent.click(within(cardOf('Migrar a Vite 7')).getByRole('button', { name: 'View diff' }));
    const dlg = await screen.findByRole('dialog', { name: /Migrar a Vite 7/ });
    await waitFor(() => expect(omni.tasks!.diff).toHaveBeenCalledWith('t2'));
    expect(await within(dlg).findByText('a.ts')).toBeTruthy();
  });

  it('Abrir chat of a chat in another window brings that window to the front', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Otra ventana' });
    fireEvent.click(within(cardOf('Otra ventana')).getByRole('button', { name: 'Open chat' }));
    await waitFor(() => expect(omni.agents!.focus).toHaveBeenCalledWith('chat:9:c5'));
  });

  it('filters by project and by window', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Otra ventana' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Window' }), {
      target: { value: 'mine' },
    });
    expect(screen.queryByRole('article', { name: 'Otra ventana' })).toBeNull();
    // Tasks and automations belong to no window: they stay.
    expect(screen.getByRole('article', { name: 'Resumen diario' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), {
      target: { value: ROOT },
    });
    expect(screen.queryByRole('article', { name: 'Resumen diario' })).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(5);
    const projects = within(screen.getByRole('combobox', { name: 'Project' }))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(projects).toEqual(['All projects', 'This project (proj)', 'otro']);
  });

  it('follows main: a card moves when an `agents` event arrives', async () => {
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Arreglar el login' });
    const moved = CARDS.map((c) =>
      c.id === 'chat:7:c1' ? { ...c, state: 'review' as const, startedAt: undefined, files: 1 } : c,
    );
    act(() => {
      for (const l of listeners)
        l({ type: 'agents', snapshot: { ...snapshot(moved), self: undefined } });
    });
    expect(
      within(column(/review/i)).getByRole('article', { name: 'Arreglar el login' }),
    ).toBeTruthy();
    // The window it learnt from subscribe is kept: this chat is still "this window".
    expect(cardOf('Arreglar el login').textContent).not.toMatch(/another window/i);
  });

  it('says so when there are no agents, with a way to start a task', async () => {
    omni.agents!.subscribe = vi.fn(async () => snapshot([]));
    render(<AgentsBoard />);
    expect(await screen.findByText(/no agents right now/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /new background task/i })).toBeTruthy();
  });

  it('unsubscribes when the tab closes', async () => {
    const { unmount } = render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Arreglar el login' });
    unmount();
    expect(omni.agents!.subscribe).toHaveBeenLastCalledWith(false);
    expect(listeners).toHaveLength(0);
  });

  it('opens as a tab of the editor with Ctrl+Shift+A', () => {
    openAgentsTab();
    expect(getState().active).toBe(AGENTS_TAB);
    expect(getState().tabs.filter((x) => x.path === AGENTS_TAB)).toHaveLength(1);
    openAgentsTab();
    expect(getState().tabs.filter((x) => x.path === AGENTS_TAB)).toHaveLength(1);
    const cmds = readFileSync('apps/desktop/src/renderer/commands.ts', 'utf8');
    expect(cmds).toMatch(/id: 'agents\.open',[\s\S]{0,120}keys: `\$\{mod\}\+Shift\+A`/);
  });
});

describe('Fase 1.1d: approve from the board and the status bar counter', () => {
  const WAITING: BoardCard[] = [
    card('chat', '7:c2', 'Publicar la rama', {
      state: 'waiting',
      windowId: 7,
      folder: ROOT,
      conversationId: 'conv-2',
      approvals: [
        { id: 'p1', name: 'run_command', detail: '$ pnpm test' },
        {
          id: 'p2',
          name: 'run_command',
          detail: '$ git push',
          noAlways: true,
          risk: 'high',
          warning: 'Sube la rama al remoto.',
        },
        { id: 'p3', name: 'ask_user', detail: '¿Qué rama?', noAlways: true },
      ],
    }),
    card('task', 't9', 'Tarea con pregunta', {
      state: 'waiting',
      folder: ROOT,
      approvals: [{ id: 'q', name: 'ask_user', detail: '¿Postgres o SQLite?', noAlways: true }],
    }),
  ];

  it('answers each approval right on its card, with "Always" only where the rule allows it', async () => {
    omni.agents!.subscribe!.mockResolvedValue(snapshot(WAITING));
    render(<AgentsBoard />);
    await screen.findByRole('article', { name: 'Publicar la rama' });
    const group = (what: string) => screen.getByRole('group', { name: `Approval for ${what}` });
    const names = (g: HTMLElement) =>
      within(g)
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(names(group('$ pnpm test'))).toEqual(['Approve', 'Always', 'Deny']);
    expect(names(group('$ git push'))).toEqual(['Approve', 'Deny']);
    const c = cardOf('Publicar la rama');
    expect(c.textContent).toContain('High risk');
    expect(c.textContent).toContain('Sube la rama al remoto.');
    expect(c.textContent).toContain('Approved one at a time.');

    fireEvent.click(within(group('$ pnpm test')).getByRole('button', { name: 'Always' }));
    await waitFor(() =>
      expect(omni.agents!.approve).toHaveBeenCalledWith('chat:7:c2', 'p1', 'always'),
    );
    fireEvent.click(within(group('$ git push')).getByRole('button', { name: 'Deny' }));
    await waitFor(() =>
      expect(omni.agents!.approve).toHaveBeenCalledWith('chat:7:c2', 'p2', 'deny'),
    );
    expect(omni.agents!.approve).toHaveBeenCalledTimes(2);

    // ask_user needs words: the chat card opens its chat, the task points to Tareas.
    expect(c.textContent).toContain('It asks you: ¿Qué rama?');
    expect(within(c).getByRole('button', { name: 'Answer' })).toBeTruthy();
    const t = cardOf('Tarea con pregunta');
    expect(t.textContent).toContain('Tasks panel');
    expect(within(t).queryByRole('button', { name: /Approve|Answer/ })).toBeNull();
  });

  it('a refused answer shows the reason main gives', async () => {
    omni.agents!.subscribe!.mockResolvedValue(snapshot(WAITING));
    omni.agents!.approve!.mockRejectedValueOnce(new Error('Esa aprobación ya no está pendiente.'));
    render(
      <>
        <AgentsBoard />
        <ToastViewport />
      </>,
    );
    await screen.findByRole('article', { name: 'Publicar la rama' });
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Approval for $ pnpm test' })).getByRole('button', {
        name: 'Approve',
      }),
    );
    await waitFor(() => expect(omni.agents!.approve).toHaveBeenCalled());
    await waitFor(() => expect(document.body.textContent).toContain('ya no está pendiente'));
  });

  it('the status bar counts the approvals of every window and opens the board', async () => {
    render(<AgentsPendingStatus />);
    const btn = await screen.findByRole('button', { name: '2 waiting for approval' });
    expect(btn.textContent).toBe('2');
    act(() => listeners.forEach((l) => l({ type: 'agents:pending', n: 5 })));
    expect(screen.getByRole('button', { name: '5 waiting for approval' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '5 waiting for approval' }));
    expect(getState().active).toBe(AGENTS_TAB);
    act(() => listeners.forEach((l) => l({ type: 'agents:pending', n: 0 })));
    expect(screen.queryByRole('button', { name: /waiting for approval/ })).toBeNull();
  });
});
