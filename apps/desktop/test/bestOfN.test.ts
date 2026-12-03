import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatEventView, ToolDecision } from '../src/shared/api.js';
import {
  bestOfGroup,
  bestOfModels,
  modelShort,
  type TaskView,
  type TasksStatusView,
} from '../src/shared/tasks.js';
import {
  buildBoard,
  cardActions,
  collectCards,
  fromTaskGroup,
  groupState,
} from '../src/shared/agentsBoard.js';
import { Agent } from '../src/main/agent.js';
import { AgentsBoardHub } from '../src/main/agentsBoard.js';
import { TaskManager, type TaskRunner } from '../src/main/tasks.js';

/**
 * 1.3a "Resolver con varios modelos": the same task to 2–4 models, each in its worktree, as
 * one card of the board. Real git, the real agent loop and a simulated provider that answers
 * differently for each model.
 */

const git = (args: string[], cwd: string) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const gitAsync = (args: string[], cwd: string) =>
  new Promise<string>((res, rej) => {
    try {
      res(git(args, cwd));
    } catch (e) {
      rej(new Error(String((e as { stderr?: string }).stderr || e)));
    }
  });

let tmp: string;
let repo: string;
let data: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'zx-bestof-'));
  repo = join(tmp, 'repo');
  data = join(tmp, 'data');
  mkdirSync(repo);
  git(['init', '-q', '-b', 'main'], repo);
  git(['config', 'user.email', 't@t'], repo);
  git(['config', 'user.name', 't'], repo);
  git(['config', 'core.autocrlf', 'false'], repo);
  writeFileSync(join(repo, 'suma.js'), 'export const suma = (a, b) => a - b;\n');
  git(['add', '.'], repo);
  git(['commit', '-qm', 'init'], repo);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const until = async (cond: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

type Call = { name: string; args: Record<string, unknown> };

/**
 * The simulated provider: what each model answers. Step 1 calls tools, step 2 ends. It
 * records the model of every request, so the test sees what reached the provider.
 */
const ANSWERS: Record<string, { usd: number; calls: Call[] }> = {
  'sim/rapido': {
    usd: 0.001,
    calls: [
      {
        name: 'write_file',
        args: { path: 'suma.js', content: 'export const suma = (a, b) => a + b;\n' },
      },
    ],
  },
  'sim/cuidadoso': {
    usd: 0.004,
    calls: [
      {
        name: 'write_file',
        args: {
          path: 'suma.js',
          content: 'export const suma = (a, b) => Number(a) + Number(b);\n',
        },
      },
      {
        name: 'write_file',
        args: { path: 'suma.test.js', content: '// prueba: suma(2, 3) === 5\n' },
      },
    ],
  },
  'sim/caro': {
    usd: 0.05,
    // 1.6a: a command that changes the repository, so auto mode still asks.
    calls: [{ name: 'run_command', args: { command: 'git add -A' } }],
  },
};

function simulatedCore(seen: string[]): OmniCore {
  const steps = new Map<string, number>();
  let n = 0;
  return {
    async *stream(req: { model?: string; messages: unknown[] }) {
      const model = String(req.model ?? '');
      seen.push(model);
      const a = ANSWERS[model];
      // One step per call of the run: the conversation tells which step this is.
      const key = `${model}:${JSON.stringify(req.messages[1] ?? '').slice(0, 80)}`;
      const step = steps.get(key) ?? 0;
      steps.set(key, step + 1);
      yield { type: 'start', provider: 'sim', model };
      if (a && step === 0)
        for (const c of a.calls)
          yield {
            type: 'tool_call',
            id: `c${++n}`,
            name: c.name,
            argsDelta: JSON.stringify(c.args),
          };
      else yield { type: 'text', delta: `Listo (${model}).` };
      yield { type: 'cost', usd: a?.usd ?? 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      yield { type: 'done', stopReason: a && step === 0 ? 'tool_use' : 'stop' };
    },
  } as unknown as OmniCore;
}

/**
 * A TaskRunner over the real agent loop: each run gets its own Agent on its worktree, the
 * provider is simulated. Approvals wait for decide() (like AiService.toolDecision).
 */
function agentRunner() {
  const seen: string[] = [];
  const decisions = new Map<string, (d: ToolDecision) => void>();
  const requests: { model?: string; root: string }[] = [];
  let conv = 0;
  const runner: TaskRunner = {
    async chat(rid, req, emit, scope) {
      const ws = scope.workspace()!;
      requests.push({ model: req.model, root: ws.root });
      const agent = new Agent(simulatedCore(seen), () => ws);
      agent.userKitRoot = null;
      const id = req.conversationId ?? `conv-${++conv}`;
      emit(rid, { type: 'conversation', id });
      await agent.run({
        conversationId: id,
        model: req.model,
        userMessage: { role: 'user', content: req.prompt },
        fallbackHistory: [],
        signal: new AbortController().signal,
        emit: (e) => emit(rid, e as ChatEventView),
        ask: (callId) => new Promise((r) => decisions.set(`${rid}:${callId}`, r)),
        scope,
        mode: req.mode,
      });
    },
    abort: () => undefined,
    toolDecision: (rid, id, d) => decisions.get(`${rid}:${id}`)?.(d),
    answerQuestion: () => undefined,
    conversation: () => ({ messages: [] }),
  };
  return { runner, seen, requests };
}

describe('bestOfN (real git, real agent loop, simulated provider)', () => {
  it('runs the same task on 3 models, each in its own worktree and branch, as one board card', async () => {
    let status: TasksStatusView | undefined;
    const { runner, seen, requests } = agentRunner();
    const m = new TaskManager({
      dir: data,
      runner,
      git: gitAsync,
      maxParallel: 3,
      sandbox: async () => ({ kind: 'none' }) as never,
      onChange: (s) => (status = s),
    });
    // The board, wired to the real manager (what main.ts does).
    const hub = new AgentsBoardHub({
      throttleMs: 0,
      controls: {
        tasks: {
          pause: (id) => m.pause(id),
          resume: (id) => m.resume(id),
          cancel: (id) => m.cancel(id),
          decide: (id, c, d) => m.decide(id, c, d),
        },
      },
    });
    const feed = () => hub.setTasks(m.status());

    const runs = await m.bestOfN({
      folder: repo,
      prompt: 'Arregla suma() en suma.js',
      models: ['sim/rapido', 'sim/cuidadoso', 'sim/caro'],
      mode: 'auto',
    });
    expect(runs).toHaveLength(3);
    const group = runs[0]!.bestOf!.group;
    expect(runs.map((r) => r.bestOf)).toEqual([
      { group, index: 1, of: 3 },
      { group, index: 2, of: 3 },
      { group, index: 3, of: 3 },
    ]);
    expect(runs.map((r) => r.model)).toEqual(['sim/rapido', 'sim/cuidadoso', 'sim/caro']);
    expect(runs.map((r) => r.title)).toEqual([
      'Arregla suma() en suma.js · rapido',
      'Arregla suma() en suma.js · cuidadoso',
      'Arregla suma() en suma.js · caro',
    ]);
    // Same starting point for all of them.
    const head = git(['rev-parse', 'HEAD'], repo).trim();
    expect(new Set(runs.map((r) => r.baseCommit))).toEqual(new Set([head]));
    // Branches tell the model apart.
    expect(runs[0]!.branch).toMatch(/^zinarix\/rapido-arregla-suma/);

    // "caro" runs a command: in auto mode it still asks. It waits on the board, in ONE card.
    await until(() => m.status().tasks.some((t) => t.pending.length > 0));
    feed();
    const cards = hub.snapshot().cards.filter((c) => c.kind === 'task');
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.id).toBe(`task:bon:${group}`);
    expect(card.members?.map((x) => x.model)).toEqual(['sim/rapido', 'sim/cuidadoso', 'sim/caro']);
    expect(card.state).toBe('waiting');
    expect(card.approvals).toHaveLength(1);
    expect(card.approvals[0]!.owner).toBe(`task:${runs[2]!.id}`);
    expect(card.approvals[0]!.detail).toContain('sim/caro');
    expect(hub.pending()).toBe(1);

    // Approved from the group card: it reaches the "caro" run.
    hub.approve(card.id, card.approvals[0]!.id, 'approve');
    await until(() => m.status().tasks.every((t) => t.state === 'done'));
    feed();

    // Three worktrees, outside the repository, each with its own model's work.
    const done = bestOfGroup(m.status().tasks, group);
    expect(new Set(done.map((t) => t.path)).size).toBe(3);
    for (const t of done) {
      expect(t.path.startsWith(data)).toBe(true);
      expect(existsSync(t.path)).toBe(true);
    }
    expect(new Set(requests.map((r) => r.root))).toEqual(new Set(done.map((t) => t.path)));
    // The provider got each run's model (and nothing else).
    expect(new Set(seen)).toEqual(new Set(['sim/rapido', 'sim/cuidadoso', 'sim/caro']));
    expect(git(['worktree', 'list'], repo).trim().split('\n')).toHaveLength(4);

    const show = (t: TaskView, f: string) => git(['show', `${t.branch}:${f}`], repo);
    expect(show(done[0]!, 'suma.js')).toBe('export const suma = (a, b) => a + b;\n');
    expect(show(done[1]!, 'suma.js')).toContain('Number(a) + Number(b)');
    expect(show(done[1]!, 'suma.test.js')).toContain('suma(2, 3)');
    expect(done.map((t) => t.stats?.files)).toEqual([1, 2, 0]);
    // Each model was called twice (tools, then the final answer): its price, twice.
    expect(done.map((t) => Number(t.usd?.toFixed(6)))).toEqual([0.002, 0.008, 0.1]);
    // The user's tree is untouched.
    expect(readFileSync(join(repo, 'suma.js'), 'utf8')).toBe(
      'export const suma = (a, b) => a - b;\n',
    );

    // The card: ready for review, the cost of the three, one row per model with its own
    // diff and merge; "caro" changed nothing, so it has neither.
    const after = hub.card(card.id)!;
    expect(after.state).toBe('review');
    expect(after.usd).toBeCloseTo(0.11, 6);
    expect(after.members!.map((x) => x.state)).toEqual(['review', 'review', 'done']);
    expect(after.members!.map((x) => cardActions(x).filter((a) => a !== 'open'))).toEqual([
      ['diff', 'merge'],
      ['diff', 'merge'],
      [],
    ]);
    expect(cardActions(after)).toEqual([]);
    // A run of the group is reachable by its own card id (its diff, its merge).
    expect(hub.card(`task:${done[1]!.id}`)?.model).toBe('sim/cuidadoso');

    // The user picks "cuidadoso": it merges like any task.
    expect(await m.merge(done[1]!.id)).toEqual({ ok: true });
    expect(readFileSync(join(repo, 'suma.js'), 'utf8')).toContain('Number(a) + Number(b)');
    expect(status?.tasks.find((t) => t.id === done[1]!.id)?.closed).toBe('merged');
  }, 60_000);

  it('pause, resume and stop on the group card reach every run', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const aborted: string[] = [];
    const runner: TaskRunner = {
      async chat(rid, _req, emit) {
        emit(rid, { type: 'conversation', id: `c-${rid}` });
        await hold;
        emit(rid, { type: 'done', stopReason: 'stop' });
      },
      abort: (rid) => aborted.push(rid),
      toolDecision: () => undefined,
      answerQuestion: () => undefined,
      conversation: () => ({ messages: [] }),
    };
    const m = new TaskManager({
      dir: data,
      runner,
      git: gitAsync,
      maxParallel: 2,
      sandbox: async () => ({ kind: 'none' }) as never,
    });
    const hub = new AgentsBoardHub({
      throttleMs: 0,
      controls: {
        tasks: {
          pause: (id) => m.pause(id),
          resume: (id) => m.resume(id),
          cancel: (id) => m.cancel(id),
          decide: (id, c, d) => m.decide(id, c, d),
        },
      },
    });
    const runs = await m.bestOfN({ folder: repo, prompt: 'x', models: ['a/1', 'b/2', 'c/3'] });
    // maxParallel 2: two work, the third waits in the queue.
    await until(() => m.status().tasks.filter((t) => t.state === 'working').length === 2);
    hub.setTasks(m.status());
    const id = `task:bon:${runs[0]!.bestOf!.group}`;
    expect(hub.card(id)!.state).toBe('working');
    expect(cardActions(hub.card(id)!)).toEqual(['pause', 'stop']);

    hub.pause(id);
    expect(aborted).toHaveLength(2);
    hub.setTasks(m.status());
    expect(m.status().tasks.filter((t) => t.state === 'paused')).toHaveLength(2);

    hub.stop(id);
    release();
    await until(() => m.status().tasks.every((t) => t.state === 'cancelled'));
  }, 30_000);

  it('refuses fewer than 2 or more than 4 models, and creates nothing', async () => {
    const { runner } = agentRunner();
    const m = new TaskManager({
      dir: data,
      runner,
      git: gitAsync,
      sandbox: async () => ({ kind: 'none' }) as never,
    });
    await expect(m.bestOfN({ folder: repo, prompt: 'x', models: ['a/1'] })).rejects.toThrow(
      /de 2 a 4/,
    );
    await expect(
      m.bestOfN({ folder: repo, prompt: 'x', models: ['a', 'b', 'c', 'd', 'e'] }),
    ).rejects.toThrow(/de 2 a 4/);
    expect(m.status().tasks).toHaveLength(0);
  });
});

describe('bestOfN pure parts', () => {
  it('bestOfModels trims, drops empty ones and keeps repeats', () => {
    expect(bestOfModels([' a/x ', '', 'b/y'])).toEqual(['a/x', 'b/y']);
    expect(bestOfModels(['a/x', 'a/x'])).toEqual(['a/x', 'a/x']);
    expect(() => bestOfModels(['a/x', ' '])).toThrow(/elegiste 1/);
    expect(modelShort('openrouter/anthropic/claude-x')).toBe('claude-x');
    expect(modelShort('llama3')).toBe('llama3');
  });

  it('groupState: the most urgent run wins', () => {
    expect(groupState([{ state: 'working' }, { state: 'waiting' }])).toEqual({ state: 'waiting' });
    expect(groupState([{ state: 'review' }, { state: 'working' }])).toEqual({ state: 'working' });
    expect(groupState([{ state: 'queued' }, { state: 'done' }])).toEqual({ state: 'queued' });
    expect(groupState([{ state: 'queued', note: 'paused' }, { state: 'done' }])).toEqual({
      state: 'queued',
      note: 'paused',
    });
    expect(groupState([{ state: 'review' }, { state: 'failed' }])).toEqual({ state: 'review' });
    expect(groupState([{ state: 'failed' }, { state: 'failed' }])).toEqual({ state: 'failed' });
    expect(groupState([{ state: 'done' }, { state: 'failed' }])).toEqual({ state: 'done' });
  });

  it('collectCards puts a group in one card and leaves other tasks alone', () => {
    const base: TaskView = {
      id: 'x',
      prompt: 'Hacer algo\nmás detalle',
      title: 'Hacer algo',
      state: 'working',
      mode: 'agent',
      repo: '/r',
      path: '/d/x',
      branch: 'zinarix/x',
      baseRef: 'HEAD',
      baseCommit: 'abc',
      createdAt: 10,
      workedMs: 0,
      usd: 0.01,
      port: 4100,
      pending: [],
    };
    const g = (i: number, over: Partial<TaskView> = {}): TaskView => ({
      ...base,
      id: `g${i}`,
      model: `m/${i}`,
      conversationId: `conv-g${i}`,
      bestOf: { group: 'G', index: i, of: 2 },
      ...over,
    });
    const now = 100_000;
    const cards = collectCards({
      tasks: [
        { ...base, id: 'solo' },
        g(2, { startedAt: now - 5000, workedMs: 1000 }),
        g(1, { state: 'done', stats: { files: 1, added: 1, removed: 0 }, workedMs: 2000 }),
      ],
      // The chat of a run is shown by the group card, not again as a chat.
      chats: [
        {
          id: 'tab',
          title: 'chat',
          conversationId: 'conv-g2',
          model: null,
          busy: true,
          waiting: false,
          unread: false,
        },
      ],
      now,
    });
    expect(cards.map((c) => c.id).sort()).toEqual(['task:bon:G', 'task:solo']);
    const card = cards.find((c) => c.id === 'task:bon:G')!;
    expect(card.title).toBe('Hacer algo');
    expect(card.model).toBe('m/1 · m/2');
    expect(card.members!.map((x) => x.sourceId)).toEqual(['g1', 'g2']);
    expect(card.state).toBe('working');
    expect(card.usd).toBeCloseTo(0.02, 6);
    // The clock: the run that has worked longest (g2: 1 s + 5 s running).
    expect(card.workedMs + (now - card.startedAt!)).toBe(6000);
    expect(buildBoard(cards).live).toBe(2);
    expect(fromTaskGroup([], now)).toBeNull();
  });
});
