import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentsBoardHub, type BoardControls } from '../src/main/agentsBoard';
import { Automations, type AutomationRunner } from '../src/main/automations';
import { TaskManager, type TaskRunner } from '../src/main/tasks';
import type { BoardCard } from '../src/shared/agentsBoard';
import type { AutoTask } from '../src/shared/automations';
import type { ChatEventView, ToolDecision } from '../src/shared/api';
import type { TaskView } from '../src/shared/tasks';

/** Fase 1.1b: the board's single source in main, fed with simulated events. */

const T0 = 1_700_000_000_000;

function setup(over: { throttleMs?: number } = {}) {
  let now = T0;
  const calls: string[] = [];
  const controls: BoardControls = {
    tasks: {
      pause: (id) => calls.push(`task.pause ${id}`),
      resume: (id) => calls.push(`task.resume ${id}`),
      cancel: (id) => calls.push(`task.cancel ${id}`),
      decide: (id, c, d) => calls.push(`task.decide ${id} ${c} ${d}`),
    },
    automations: { cancel: (id) => calls.push(`auto.cancel ${id}`) },
    chats: {
      abort: (rid) => calls.push(`chat.abort ${rid}`),
      decide: (rid, c, d) => calls.push(`chat.decide ${rid} ${c} ${d}`),
    },
  };
  const changes: BoardCard[][] = [];
  const hub = new AgentsBoardHub({
    controls,
    throttleMs: over.throttleMs ?? 0,
    now: () => now,
    onChange: (cards) => changes.push(cards),
  });
  return {
    hub,
    calls,
    changes,
    tick: (ms: number) => (now += ms),
    card: (id: string) => hub.card(id)!,
  };
}

const ev = (e: ChatEventView) => e;

const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: 't1',
  prompt: 'Arreglar el login',
  title: 'Arreglar el login',
  state: 'working',
  mode: 'agent',
  repo: 'C:\\proj\\app',
  path: 'C:\\data\\worktrees\\t1',
  branch: 'zinarix/arreglar-el-login-t1',
  baseRef: 'main',
  baseCommit: 'abc',
  createdAt: T0,
  workedMs: 0,
  usd: 0.02,
  port: 4100,
  pending: [],
  ...over,
});

const autoTask = (over: Partial<AutoTask> = {}): AutoTask => ({
  id: 'a1',
  name: 'Resumen diario',
  prompt: 'Resume los issues',
  schedule: { kind: 'daily', time: '09:00', days: [] },
  enabled: true,
  tools: 'none',
  deliver: [],
  createdAt: T0,
  nextRun: T0 + 86_400_000,
  ...over,
});

describe('agents board hub: chats', () => {
  it('follows a chat turn from start to review, with its approval answered from the board', () => {
    const { hub, calls, tick, card } = setup();
    const id = hub.chatStarted({
      windowId: 3,
      requestId: '3:r1',
      tab: 'tab-a',
      title: 'Refactor del store',
      folder: 'C:\\proj\\app',
      model: 'anthropic/claude-x',
      mode: 'agent',
    });
    expect(id).toBe('chat:3:tab-a');
    expect(card(id)).toMatchObject({ state: 'working', windowId: 3, title: 'Refactor del store' });

    hub.chatEvent('3:r1', ev({ type: 'start', provider: 'anthropic', model: 'claude-x' }));
    hub.chatEvent('3:r1', ev({ type: 'conversation', id: 'conv-9' }));
    hub.chatEvent(
      '3:r1',
      ev({ type: 'tool_call', id: 'c1', name: 'run_command', args: { command: 'pnpm test' } }),
    );
    hub.chatEvent(
      '3:r1',
      ev({
        type: 'tool_approval',
        id: 'c1',
        name: 'run_command',
        args: { command: 'pnpm test' },
        preview: {},
      }),
    );
    expect(card(id)).toMatchObject({ state: 'waiting', conversationId: 'conv-9' });
    expect(card(id).last).toBe('$ pnpm test');
    expect(hub.snapshot().view.pendingApprovals).toBe(1);

    hub.approve(id, 'c1', 'approve');
    expect(calls).toEqual(['chat.decide 3:r1 c1 approve']);
    // Out of "Esperando permiso" right away; the tool_result that follows changes nothing.
    expect(card(id).state).toBe('working');
    hub.chatEvent('3:r1', ev({ type: 'tool_result', id: 'c1', ok: true, summary: 'ok' }));
    expect(card(id).state).toBe('working');

    // The same file twice is one changed file.
    hub.chatEvent('3:r1', ev({ type: 'file_changed', path: 'src/a.ts' }));
    hub.chatEvent('3:r1', ev({ type: 'file_changed', path: 'src/a.ts' }));
    hub.chatEvent(
      '3:r1',
      ev({ type: 'cost', usd: 0.03, inputTokens: 1, outputTokens: 1, latencyMs: 1 }),
    );
    tick(90_000);
    hub.chatEvent('3:r1', ev({ type: 'done', stopReason: 'end_turn' }));
    expect(card(id)).toMatchObject({ state: 'review', files: 1, usd: 0.03, workedMs: 90_000 });
    expect(card(id).startedAt).toBeUndefined();

    // Next turn of the same tab: same card, time and cost add up; nothing changed this turn,
    // so it is done (not to review again).
    hub.chatStarted({ windowId: 3, requestId: '3:r2', tab: 'tab-a', prompt: 'gracias' });
    tick(10_000);
    hub.chatEvent(
      '3:r2',
      ev({ type: 'cost', usd: 0.01, inputTokens: 1, outputTokens: 1, latencyMs: 1 }),
    );
    hub.chatEvent('3:r2', ev({ type: 'done', stopReason: 'end_turn' }));
    expect(card(id)).toMatchObject({
      state: 'done',
      workedMs: 100_000,
      title: 'Refactor del store',
    });
    expect(card(id).usd).toBeCloseTo(0.04);
    expect(hub.cards().filter((c) => c.kind === 'chat')).toHaveLength(1);
  });

  it('text and tool output do not wake the board; events of unknown requests are ignored', () => {
    const { hub, changes } = setup();
    hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 't', prompt: 'Hola\nmás' });
    const n = changes.length;
    hub.chatEvent('1:r', ev({ type: 'text', delta: 'hola' }));
    hub.chatEvent('1:r', ev({ type: 'reasoning', delta: '…' }));
    hub.chatEvent('1:r', ev({ type: 'tool_output', id: 'c', chunk: 'x' }));
    hub.chatEvent('9:otro', ev({ type: 'done', stopReason: 'end' }));
    expect(changes.length).toBe(n);
    // Without a tab title, the first line of the prompt names the card.
    expect(hub.card('chat:1:t')!.title).toBe('Hola');
  });

  it('stops a working chat; "aborted" ends it as cancelled, not failed', () => {
    const { hub, calls, card } = setup();
    const id = hub.chatStarted({ windowId: 2, requestId: '2:r', tab: 't' });
    hub.stop(id);
    expect(calls).toEqual(['chat.abort 2:r']);
    hub.chatEvent('2:r', ev({ type: 'error', code: 'aborted', message: 'Cancelado' }));
    expect(card(id)).toMatchObject({ state: 'done', note: 'cancelled' });
    expect(() => hub.stop(id)).toThrow(/no está trabajando/);
    expect(() => hub.pause(id)).toThrow(/Solo las tareas/);

    hub.chatStarted({ windowId: 2, requestId: '2:r2', tab: 't' });
    hub.chatEvent('2:r2', ev({ type: 'error', code: 'http', message: 'Límite de la API' }));
    expect(card(id)).toMatchObject({ state: 'failed', error: 'Límite de la API' });
  });

  it('a chat stopped while it waits for approval ends as cancelled (1.1c, seen in the app)', () => {
    const { hub, card } = setup();
    const id = hub.chatStarted({ windowId: 2, requestId: '2:w', tab: 'w' });
    hub.chatEvent(
      '2:w',
      ev({ type: 'tool_call', id: 'c1', name: 'run_command', args: { command: 'git status' } }),
    );
    hub.chatEvent(
      '2:w',
      ev({
        type: 'tool_approval',
        id: 'c1',
        name: 'run_command',
        args: { command: 'git status' },
        preview: {},
      }),
    );
    expect(card(id)?.state).toBe('waiting');
    hub.stop(id);
    // The pending call is denied and the turn closes normally: no "aborted" error comes.
    hub.chatEvent('2:w', ev({ type: 'tool_result', id: 'c1', ok: false, summary: 'denegado' }));
    hub.chatEvent(
      '2:w',
      ev({ type: 'cost', usd: 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 }),
    );
    hub.chatEvent('2:w', ev({ type: 'done', stopReason: 'end' }));
    expect(card(id)).toMatchObject({ state: 'done', note: 'cancelled', approvals: [] });
    // The next turn is not marked.
    hub.chatStarted({ windowId: 2, requestId: '2:w2', tab: 'w' });
    hub.chatEvent('2:w2', ev({ type: 'done', stopReason: 'end' }));
    expect(card(id)?.note).toBeUndefined();
  });

  it('a request that ends without done / error stops as done', () => {
    const { hub, card } = setup();
    const id = hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 't' });
    hub.chatFinished('1:r');
    expect(card(id).state).toBe('done');
    // Already ended: nothing happens again.
    hub.chatFinished('1:r');
    expect(card(id).state).toBe('done');
  });

  it('closing a tab or the window takes its chats off the board', () => {
    const { hub } = setup();
    hub.chatStarted({ windowId: 1, requestId: '1:a', tab: 'a' });
    hub.chatStarted({ windowId: 1, requestId: '1:b', tab: 'b' });
    hub.chatStarted({ windowId: 2, requestId: '2:c', tab: 'c' });
    hub.forgetChat(1, 'a');
    expect(hub.cards().map((c) => c.id)).toEqual(['chat:1:b', 'chat:2:c']);
    hub.closeWindow(1);
    expect(hub.cards().map((c) => c.id)).toEqual(['chat:2:c']);
    // Late events of a closed window's request go nowhere.
    hub.chatEvent('1:b', ev({ type: 'done', stopReason: 'end' }));
    expect(hub.cards()).toHaveLength(1);
  });
});

describe('agents board hub: subagents', () => {
  it('a subagent is its own card: its approval, its stop and its end with the chat', () => {
    const { hub, calls, card } = setup();
    const chat = hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 't', folder: 'C:\\p' });
    hub.chatEvent(
      '1:r',
      ev({
        type: 'tool_call',
        id: 'k1',
        name: 'task',
        args: { subagent: 'tester', description: 'corre las pruebas' },
      }),
    );
    const sub = 'subagent:k1';
    expect(card(sub)).toMatchObject({ state: 'working', parent: chat, folder: 'C:\\p' });
    hub.chatEvent(
      '1:r',
      ev({ type: 'tool_call', id: 'k1>i1', name: 'run_command', args: { command: 'pnpm test' } }),
    );
    hub.chatEvent(
      '1:r',
      ev({
        type: 'tool_approval',
        id: 'k1>i1',
        name: 'run_command',
        args: { command: 'pnpm test' },
        preview: {},
      }),
    );
    // The approval is the subagent's: the chat keeps working and it is counted once.
    expect(card(sub).state).toBe('waiting');
    expect(card(chat).state).toBe('working');
    expect(card(chat).approvals).toEqual([]);
    expect(hub.snapshot().view.pendingApprovals).toBe(1);

    hub.approve(sub, 'k1>i1', 'deny');
    expect(calls).toEqual(['chat.decide 1:r k1>i1 deny']);
    expect(card(sub).state).toBe('working');

    // Stopping a subagent stops its chat's turn (it runs inside it).
    hub.stop(sub);
    expect(calls.at(-1)).toBe('chat.abort 1:r');
    hub.chatEvent('1:r', ev({ type: 'error', code: 'aborted', message: 'x' }));
    expect(card(sub)).toMatchObject({ state: 'done', note: 'cancelled' });
    expect(() => hub.stop(sub)).toThrow(/ya no está trabajando/);
  });
});

describe('agents board hub: tasks and automations', () => {
  it('sends pause, resume, stop and approve of a task card to the task manager', () => {
    const { hub, calls } = setup();
    hub.setTasks({
      tasks: [
        task({
          state: 'waiting',
          pending: [
            { id: 'p1', name: 'run_command', detail: 'pnpm build' },
            { id: 'q1', name: 'ask_user', detail: '¿Qué base de datos?' },
          ],
        }),
      ],
      maxParallel: 3,
    });
    const c = hub.card('task:t1')!;
    expect(c).toMatchObject({ state: 'waiting', branch: 'zinarix/arreglar-el-login-t1' });
    hub.approve(c.id, 'p1', 'always');
    hub.pause(c.id);
    hub.resume(c.id);
    hub.stop(c.id);
    expect(calls).toEqual([
      'task.decide t1 p1 always',
      'task.pause t1',
      'task.resume t1',
      'task.cancel t1',
    ]);
    expect(() => hub.approve(c.id, 'q1', 'approve')).toThrow(/en su chat/);
    expect(() => hub.approve(c.id, 'nope', 'approve')).toThrow(/ya no está pendiente/);
    expect(() => hub.stop('task:otra')).toThrow(/ya no está en el tablero/);
  });

  it('1.1d: refuses "always" where approvalPolicy asks every time, and counts what waits', () => {
    const { hub, calls } = setup();
    const id = hub.chatStarted({ windowId: 3, requestId: '3:r1', tab: 'a', title: 'Publicar' });
    hub.chatEvent(
      '3:r1',
      ev({
        type: 'tool_approval',
        id: 'c1',
        name: 'run_command',
        args: { command: 'git push origin main' },
        preview: {},
      }),
    );
    hub.setTasks({
      tasks: [
        task({
          state: 'waiting',
          pending: [
            { id: 'p1', name: 'run_command', detail: 'pnpm build' },
            { id: 'p2', name: 'mail_send', detail: 'a@b.c', noAlways: true },
          ],
        }),
      ],
      maxParallel: 3,
    });
    expect(hub.pending()).toBe(3);
    expect(hub.card(id)!.approvals[0]).toMatchObject({ noAlways: true });
    expect(() => hub.approve(id, 'c1', 'always')).toThrow(/una por una/);
    expect(() => hub.approve('task:t1', 'p2', 'always')).toThrow(/una por una/);
    expect(calls).toEqual([]);
    hub.approve(id, 'c1', 'approve');
    hub.approve('task:t1', 'p1', 'always');
    expect(calls).toEqual(['chat.decide 3:r1 c1 approve', 'task.decide t1 p1 always']);
    // The chat's approval left at once; the task's leaves with the next status of tasks.ts.
    expect(hub.pending()).toBe(2);
  });

  it('shows automations and stops a running one', () => {
    const { hub, calls } = setup();
    hub.setAutomations({ tasks: [autoTask()], runs: [], bots: [], running: ['a1'] });
    expect(hub.card('automation:a1')!.state).toBe('working');
    hub.stop('automation:a1');
    expect(calls).toEqual(['auto.cancel a1']);
    expect(() => hub.pause('automation:a1')).toThrow(/Solo las tareas/);
  });

  it('a chat on a task conversation is shown by the task card only; filters by project', () => {
    const { hub } = setup();
    hub.setTasks({ tasks: [task({ conversationId: 'conv-t' })], maxParallel: 3 });
    hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 'x', conversationId: 'conv-t' });
    hub.chatStarted({ windowId: 1, requestId: '1:s', tab: 'y', folder: 'D:\\otro' });
    expect(hub.cards().map((c) => c.id)).toEqual(['task:t1', 'chat:1:y']);
    const snap = hub.snapshot({ folder: 'c:/proj/app' });
    expect(snap.cards.map((c) => c.id)).toEqual(['task:t1']);
    expect(snap.view.live).toBe(1);
  });

  it('dismiss hides a finished card until it works again', () => {
    const { hub, tick } = setup();
    const id = hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 't' });
    expect(() => hub.dismiss(id)).toThrow(/Detén el agente/);
    hub.chatEvent('1:r', ev({ type: 'done', stopReason: 'end' }));
    hub.dismiss(id);
    expect(hub.cards()).toEqual([]);
    tick(1000);
    hub.chatStarted({ windowId: 1, requestId: '1:r2', tab: 't' });
    expect(hub.cards().map((c) => c.id)).toEqual([id]);
  });

  it('throttles: a burst of events is one change', () => {
    vi.useFakeTimers();
    try {
      const { hub, changes } = setup({ throttleMs: 100 });
      hub.chatStarted({ windowId: 1, requestId: '1:r', tab: 't' });
      for (let i = 0; i < 20; i++)
        hub.chatEvent('1:r', ev({ type: 'tool_call', id: `c${i}`, name: 'read_file', args: {} }));
      expect(changes).toHaveLength(0);
      vi.advanceTimersByTime(100);
      expect(changes).toHaveLength(1);
      expect(changes[0]![0]!.last).toBe('read_file');
      hub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------- With the real services ----------------

const until = async (cond: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('agents board hub with the real task manager and automations', () => {
  let tmp: string | undefined;
  afterEach(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  it('a git task asks for approval on the board, is approved there and ends to review', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'zx-board-'));
    const repo = join(tmp, 'repo');
    mkdirSync(repo);
    const git = (args: string[], cwd: string) =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git(['init', '-q', '-b', 'main'], repo);
    git(['config', 'user.email', 't@t'], repo);
    git(['config', 'user.name', 't'], repo);
    writeFileSync(join(repo, 'a.txt'), 'uno\n');
    git(['add', '.'], repo);
    git(['commit', '-qm', 'init'], repo);

    const decisions = new Map<string, (d: ToolDecision) => void>();
    const runner: TaskRunner = {
      async chat(rid, req, emit, scope) {
        const send = (e: ChatEventView) => emit(rid, e);
        send({ type: 'conversation', id: 'conv-1' });
        send({
          type: 'tool_approval',
          id: 'c1',
          name: 'run_command',
          args: { command: 'pnpm test' },
          preview: {},
        });
        const d = await new Promise<ToolDecision>((r) => decisions.set(`${rid}:c1`, r));
        send({ type: 'tool_result', id: 'c1', ok: d !== 'deny', summary: d });
        writeFileSync(join(scope.workspace()!.root, 'b.txt'), `${req.prompt}\n`);
        send({ type: 'cost', usd: 0.01, inputTokens: 1, outputTokens: 1, latencyMs: 1 });
        send({ type: 'done', stopReason: 'stop' });
      },
      abort: () => undefined,
      toolDecision: (rid, id, d) => decisions.get(`${rid}:${id}`)?.(d),
      answerQuestion: () => undefined,
      conversation: () => ({ messages: [] }),
    };
    const box: { hub?: AgentsBoardHub } = {};
    const m = new TaskManager({
      dir: join(tmp, 'data'),
      runner,
      git: async (args, cwd) => git(args, cwd),
      sandbox: async () => ({ fs: false, net: false, kind: 'none' }) as never,
      onChange: (s) => box.hub?.setTasks(s),
    });
    const hub = (box.hub = new AgentsBoardHub({
      throttleMs: 0,
      controls: {
        tasks: {
          pause: (id) => m.pause(id),
          resume: (id) => m.resume(id),
          cancel: (id) => m.cancel(id),
          decide: (id, c, d) => m.decide(id, c, d),
        },
      },
    }));
    hub.setTasks(m.status());
    const t = await m.create({ folder: repo, prompt: 'beta cambia algo' });
    const id = `task:${t.id}`;
    await until(() => hub.card(id)?.state === 'waiting');
    expect(hub.card(id)!.approvals).toEqual([
      { id: 'c1', name: 'run_command', detail: 'pnpm test' },
    ]);
    hub.approve(id, 'c1', 'approve');
    await until(() => hub.card(id)?.state === 'review');
    expect(hub.card(id)).toMatchObject({ files: 1, usd: 0.01 });
    expect(hub.snapshot().view.pendingApprovals).toBe(0);
  });

  it('a running automation shows as working and stops from the board', async () => {
    tmp = mkdtempSync(join(tmpdir(), 'zx-board-auto-'));
    const aborted: string[] = [];
    let release: () => void = () => undefined;
    const runner: AutomationRunner = {
      chat: (rid, _req, emit) =>
        new Promise<void>((res) => {
          emit(rid, { type: 'start', provider: 'p', model: 'm' });
          release = () => {
            emit(rid, { type: 'error', code: 'aborted', message: 'Cancelado' });
            res();
          };
        }),
      abort: (rid) => {
        aborted.push(rid);
        release();
      },
      toolDecision: () => undefined,
      answerQuestion: () => undefined,
    };
    const box: { hub?: AgentsBoardHub } = {};
    const auto = new Automations({
      dir: tmp,
      runner,
      notify: () => undefined,
      onChange: (s) => box.hub?.setAutomations(s),
    });
    const hub = (box.hub = new AgentsBoardHub({
      throttleMs: 0,
      controls: { automations: { cancel: (id) => void auto.cancel(id) } },
    }));
    const a = auto.createTask({
      name: 'Revisar issues',
      prompt: 'Resume',
      schedule: { kind: 'every', minutes: 60 },
      enabled: true,
      tools: 'none',
      deliver: [],
    }).tasks[0]!;
    auto.runNow(a.id);
    await until(() => hub.card(`automation:${a.id}`)?.state === 'working');
    hub.stop(`automation:${a.id}`);
    expect(aborted).toHaveLength(1);
    await until(() => hub.card(`automation:${a.id}`)?.state !== 'working');
    expect(hub.snapshot().view.live).toBe(0);
    auto.stop();
  });
});
