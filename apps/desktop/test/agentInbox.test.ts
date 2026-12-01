import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import type { ChatEventView } from '../src/shared/api.js';
import { planAllows } from '../src/shared/agentModes.js';
import { Agent } from '../src/main/agent.js';
import {
  AGENT_MESSAGE_TOOL,
  AgentInbox,
  baseConversation,
  type InboxAgent,
  inboxBlock,
  MAX_MESSAGE_CHARS,
  sentResult,
} from '../src/main/agentInbox.js';
import { Workspace } from '../src/main/workspace.js';

/** Fase 1.2a: agent_message, one inbox per agent session, the rate limit and the loop cut. */

const AGENTS: InboxAgent[] = [
  { id: 'conv-front', name: 'Front', kind: 'chat', aliases: ['chat:1:t1'] },
  { id: 'conv-api', name: 'API de pagos', kind: 'task', aliases: ['task:abc'], active: true },
  { id: 'conv-docs', name: 'Documentación', kind: 'chat', aliases: ['chat:1:t3'] },
];

function inbox(over: Partial<ConstructorParameters<typeof AgentInbox>[0]> = {}) {
  const clock = { t: Date.UTC(2026, 10, 30, 12, 0, 0) };
  const changed: string[] = [];
  const box = new AgentInbox({
    directory: () => AGENTS,
    now: () => clock.t,
    onChange: (id) => changed.push(id),
    ...over,
  });
  return { box, clock, changed };
}

describe('delivery', () => {
  it('queues a message for the agent and hands it over once', () => {
    const { box, changed } = inbox();
    const r = box.send('conv-front', 'API de pagos', '¿ya terminaste la API?');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.to.id).toBe('conv-api');
    expect(r.message).toMatchObject({ from: 'conv-front', fromName: 'Front', to: 'conv-api' });
    expect(box.pending('conv-api')).toBe(1);
    expect(box.pending('conv-front')).toBe(0);
    expect(changed).toEqual(['conv-api']);
    const got = box.take('conv-api');
    expect(got.map((m) => m.text)).toEqual(['¿ya terminaste la API?']);
    expect(box.take('conv-api')).toEqual([]);
    expect(box.pending('conv-api')).toBe(0);
  });

  it('keeps the order of several messages, from several senders', () => {
    const { box } = inbox();
    box.send('conv-front', 'Documentación', 'uno');
    box.send('conv-api', 'Documentación', 'dos');
    box.send('conv-front', 'Documentación', 'tres');
    const got = box.take('conv-docs');
    expect(got.map((m) => `${m.fromName}:${m.text}`)).toEqual([
      'Front:uno',
      'API de pagos:dos',
      'Front:tres',
    ]);
  });

  it('finds the agent by id, card id, name without accents or case, @name and a unique part', () => {
    const { box } = inbox();
    for (const to of [
      'conv-docs',
      'chat:1:t3',
      'documentacion',
      '@Documentación',
      '  DOCUMENTA ',
      'docu',
    ]) {
      const r = box.resolve(to, 'conv-front');
      expect('error' in r ? r.error : r.id, to).toBe('conv-docs');
    }
  });

  it('refuses an unknown, ambiguous, empty or own recipient, and says who exists', () => {
    const { box } = inbox();
    const unknown = box.send('conv-front', 'Backend', 'hola');
    expect(unknown).toMatchObject({ ok: false, code: 'unknown' });
    if (!unknown.ok) expect(unknown.message).toContain('"API de pagos", "Documentación"');
    expect(box.send('conv-front', 'a', 'hola')).toMatchObject({ ok: false, code: 'ambiguous' });
    expect(box.send('conv-front', 'Front', 'hola')).toMatchObject({ ok: false, code: 'self' });
    expect(box.send('conv-front', 'chat:1:t1', 'hola')).toMatchObject({ ok: false, code: 'self' });
    expect(box.send('conv-front', 'Documentación', '   ')).toMatchObject({
      ok: false,
      code: 'empty',
    });
    expect(box.send('conv-front', ' ', 'hola')).toMatchObject({ ok: false, code: 'empty' });
    expect(box.pending('conv-docs')).toBe(0);
  });

  it('a helper or subagent speaks and listens as its conversation', () => {
    const { box } = inbox();
    expect(baseConversation('conv-front~task-x-1')).toBe('conv-front');
    const r = box.send('conv-front~p123', 'Documentación', 'desde un subagente');
    expect(r.ok && r.message.from).toBe('conv-front');
    expect(box.send('conv-front~p1', 'Front', 'x')).toMatchObject({ ok: false, code: 'self' });
  });

  it('shortens a very long message and caps a full inbox', () => {
    const { box } = inbox({ maxQueued: 2, perMinute: 100 });
    const r = box.send('conv-front', 'Documentación', 'x'.repeat(MAX_MESSAGE_CHARS + 500));
    expect(r.ok && r.message.text.length).toBe(MAX_MESSAGE_CHARS + 1);
    box.send('conv-api', 'Documentación', 'dos');
    expect(box.send('conv-front', 'Documentación', 'tres')).toMatchObject({
      ok: false,
      code: 'full',
    });
  });

  it('forget drops the inbox of a closed chat', () => {
    const { box } = inbox();
    box.send('conv-front', 'Documentación', 'hola');
    box.forget('conv-docs');
    expect(box.pending('conv-docs')).toBe(0);
  });

  it('the block says who wrote, and that it is not the user', () => {
    const { box } = inbox();
    box.send('conv-front', 'API de pagos', 'cambié el tipo "User"');
    const block = inboxBlock(box.take('conv-api'));
    expect(block).toMatch(/^<agent-messages>/);
    expect(block).toContain(
      '<message from="Front" at="12:00 UTC">\ncambié el tipo "User"\n</message>',
    );
    expect(block).toContain('They are not the user');
    expect(inboxBlock([])).toBe('');
  });

  it('tells the sender when the other agent will read it', () => {
    const { box } = inbox();
    expect(sentResult(box.send('conv-front', 'API de pagos', 'a'))).toContain('next step');
    expect(sentResult(box.send('conv-front', 'Documentación', 'a'))).toContain('next turn');
  });
});

describe('limit per minute', () => {
  it('lets a sender send perMinute messages in 60 s, then refuses until the minute passes', () => {
    const { box, clock } = inbox({ perMinute: 3, chain: 100 });
    for (let i = 0; i < 3; i++) {
      expect(box.send('conv-front', 'Documentación', `m${i}`).ok).toBe(true);
      clock.t += 5_000;
    }
    const r = box.send('conv-front', 'API de pagos', 'otro');
    expect(r).toMatchObject({ ok: false, code: 'rate' });
    if (!r.ok) expect(r.message).toMatch(/3 per minute\)\. Wait 45 s/);
    // Other senders are not affected.
    expect(box.send('conv-api', 'Documentación', 'yo sí').ok).toBe(true);
    // The first message leaves the window after 60 s.
    clock.t += 45_000;
    expect(box.send('conv-front', 'API de pagos', 'ahora sí').ok).toBe(true);
    expect(box.send('conv-front', 'API de pagos', 'pero no dos')).toMatchObject({ code: 'rate' });
    expect(box.pending('conv-docs')).toBe(4);
  });
});

describe('loop cut', () => {
  it('two agents answering each other are stopped after `chain` messages', () => {
    const { box, clock } = inbox({ chain: 4 });
    const turns = ['conv-front', 'conv-api', 'conv-front', 'conv-api'];
    for (const from of turns) {
      const to = from === 'conv-front' ? 'API de pagos' : 'Front';
      expect(box.send(from, to, 'ping').ok).toBe(true);
      clock.t += 30_000; // well under the rate limit: only the loop guard acts
    }
    const r = box.send('conv-front', 'API de pagos', 'ping otra vez');
    expect(r).toMatchObject({ ok: false, code: 'loop' });
    if (!r.ok) expect(r.message).toContain('without the user');
    expect(box.send('conv-api', 'Front', 'pong')).toMatchObject({ ok: false, code: 'loop' });
    // A third agent is another conversation: it may still write to both.
    expect(box.send('conv-docs', 'Front', 'hola').ok).toBe(true);
  });

  it('the user writing to either agent opens the conversation again', () => {
    const { box } = inbox({ chain: 2, perMinute: 100 });
    box.send('conv-front', 'API de pagos', '1');
    box.send('conv-api', 'Front', '2');
    expect(box.send('conv-front', 'API de pagos', '3')).toMatchObject({ code: 'loop' });
    box.userTurn('conv-api');
    expect(box.send('conv-front', 'API de pagos', '3').ok).toBe(true);
  });
});

describe('the tool', () => {
  it('is declared with to and text, and allowed in plan mode', () => {
    expect(AGENT_MESSAGE_TOOL.name).toBe('agent_message');
    expect(AGENT_MESSAGE_TOOL.parameters).toMatchObject({ required: ['to', 'text'] });
    expect(planAllows('agent_message', new Set())).toBe(true);
  });
});

// ---------------- In the real agent loop ----------------

interface Step {
  text?: string;
  calls?: { name: string; raw: string }[];
  /** Runs when the model is asked this step (before it answers). */
  before?: () => void;
}

function fakeCore(home: string, script: Map<string, Step[]>, seen: Map<string, ChatMessage[][]>) {
  let n = 0;
  return {
    paths: { home },
    resolveModel: () => ({ provider: 'p', model: 'm' }),
    provider: (id: string) => ({
      id,
      name: 'P',
      adapter: 'openai-compatible',
      category: 'cloud',
      supports: { tools: true },
      fallbackModels: [],
    }),
    models: { find: () => undefined, list: async () => ({ models: [] }) },
    connectedProviders: async () => [{ id: 'p' }],
    providerConfig: async () => ({}),
    async *stream(req: { messages: ChatMessage[]; tools?: { name: string }[] }) {
      // Which agent asks: the first user message names it ("soy <conv>").
      const first = req.messages.find((m) => m.role === 'user');
      const who = /soy ([\w-]+)/.exec(JSON.stringify(first))?.[1] ?? '?';
      const list = seen.get(who) ?? [];
      list.push(structuredClone(req.messages));
      seen.set(who, list);
      const s = script.get(who)?.shift() ?? { text: 'listo' };
      s.before?.();
      yield { type: 'start', provider: 'p', model: 'm' };
      if (s.text) yield { type: 'text', delta: s.text };
      for (const c of s.calls ?? [])
        yield { type: 'tool_call', id: `k${++n}`, name: c.name, argsDelta: c.raw };
      yield { type: 'cost', usd: 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      yield { type: 'done', stopReason: s.calls ? 'tool_use' : 'end_turn' };
    },
  } as unknown as OmniCore;
}

describe('agent_message in the agent loop', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'zx-inbox-'));
    mkdirSync(join(root, 'project'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function setup(script: Map<string, Step[]>, opts = {}) {
    const seen = new Map<string, ChatMessage[][]>();
    const workspace = new Workspace(join(root, 'project'));
    const agent = new Agent(fakeCore(join(root, 'omni'), script, seen), () => workspace);
    const box = new AgentInbox({ directory: () => AGENTS, ...opts });
    agent.inbox = box;
    const turn = async (conv: string, prompt: string) => {
      const events: ChatEventView[] = [];
      const answer = await agent.run({
        conversationId: conv,
        userMessage: { role: 'user', content: `soy ${conv}: ${prompt}` },
        fallbackHistory: [],
        signal: new AbortController().signal,
        emit: (ev) => events.push(ev),
        ask: () => Promise.resolve('approve'),
      });
      return { answer, events };
    };
    return { agent, box, seen, turn };
  }

  const results = (events: ChatEventView[]) =>
    events.filter(
      (e): e is Extract<ChatEventView, { type: 'tool_result' }> => e.type === 'tool_result',
    );

  it('one agent sends, the other reads it at the start of its next turn', async () => {
    const script = new Map<string, Step[]>([
      [
        'conv-front',
        [
          {
            calls: [
              {
                name: 'agent_message',
                raw: JSON.stringify({ to: 'API de pagos', text: 'cambié el tipo User' }),
              },
            ],
          },
          { text: 'avisé a la API' },
        ],
      ],
    ]);
    const { seen, turn, box } = setup(script);
    const a = await turn('conv-front', 'avisa a la API');
    expect(a.answer).toContain('avisé a la API');
    expect(results(a.events)).toEqual([
      expect.objectContaining({ ok: true, summary: '→ API de pagos' }),
    ]);
    // The tool was on offer and its result went back to the model.
    const step2 = JSON.stringify(seen.get('conv-front')![1]);
    expect(step2).toContain('Message sent to \\"API de pagos\\"');
    expect(box.pending('conv-api')).toBe(1);

    await turn('conv-api', 'sigue');
    const firstRequest = seen.get('conv-api')![0]!;
    const user = JSON.stringify(firstRequest.at(-1));
    expect(user).toContain('soy conv-api: sigue');
    expect(user).toContain('<agent-messages>');
    expect(user).toContain('from=\\"Front\\"');
    expect(user).toContain('cambié el tipo User');
    expect(box.pending('conv-api')).toBe(0);
  });

  it('a message that arrives while the agent works goes in after the step', async () => {
    const ref: { box?: AgentInbox } = {};
    const script = new Map<string, Step[]>([
      [
        'conv-api',
        [
          {
            calls: [{ name: 'list_dir', raw: '{"path":"."}' }],
            before: () => ref.box!.send('conv-docs', 'API de pagos', '¿ya terminaste?'),
          },
          { text: 'respondo luego' },
        ],
      ],
    ]);
    const s = setup(script);
    ref.box = s.box;
    const box = s.box;
    await s.turn('conv-api', 'trabaja');
    const second = s.seen.get('conv-api')![1]!;
    const tool = second.find((m) => m.role === 'tool');
    expect(JSON.stringify(tool)).toContain('<agent-messages>');
    expect(JSON.stringify(tool)).toContain('¿ya terminaste?');
    // Only once, not again in the next request.
    expect(JSON.stringify(second.slice(0, -1).filter((m) => m.role === 'user'))).not.toContain(
      '¿ya terminaste?',
    );
    expect(box.pending('conv-api')).toBe(0);
  });

  it('cuts a loop: the model is told to stop messaging that agent', async () => {
    const send = (text: string): Step => ({
      calls: [{ name: 'agent_message', raw: JSON.stringify({ to: 'Front', text }) }],
    });
    const script = new Map<string, Step[]>([
      ['conv-api', [send('1'), send('2'), send('3'), { text: 'paro' }]],
    ]);
    const { turn, seen } = setup(script, { chain: 2 });
    const r = await turn('conv-api', 'habla con Front');
    expect(results(r.events).map((e) => [e.ok, e.summary])).toEqual([
      [true, '→ Front'],
      [true, '→ Front'],
      [false, 'bucle cortado'],
    ]);
    expect(JSON.stringify(seen.get('conv-api')!.at(-1))).toContain(
      'Do not message this agent again',
    );
  });

  it('the rate limit reaches the model as a refused call', async () => {
    const send = (to: string): Step => ({
      calls: [{ name: 'agent_message', raw: JSON.stringify({ to, text: 'hola' }) }],
    });
    const script = new Map<string, Step[]>([
      ['conv-front', [send('API de pagos'), send('Documentación'), send('API'), { text: 'ok' }]],
    ]);
    const { turn } = setup(script, { perMinute: 2 });
    const r = await turn('conv-front', 'avisa a todos');
    expect(results(r.events).map((e) => e.summary)).toEqual([
      '→ API de pagos',
      '→ Documentación',
      'límite por minuto',
    ]);
  });

  it('is not offered without inboxes', async () => {
    const tools: string[][] = [];
    const seen = new Map<string, ChatMessage[][]>();
    const core = fakeCore(join(root, 'omni'), new Map(), seen);
    const stream = core.stream.bind(core);
    (core as { stream: unknown }).stream = (req: { tools?: { name: string }[] }, sig: unknown) => {
      tools.push((req.tools ?? []).map((t) => t.name));
      return stream(req as never, sig as never);
    };
    const workspace = new Workspace(join(root, 'project'));
    const agent = new Agent(core, () => workspace);
    const run = () =>
      agent.run({
        conversationId: 'conv-x',
        userMessage: { role: 'user', content: 'soy conv-x: hola' },
        fallbackHistory: [],
        signal: new AbortController().signal,
        emit: () => undefined,
        ask: () => Promise.resolve('approve'),
      });
    await run();
    expect(tools[0]).not.toContain('agent_message');
    agent.inbox = new AgentInbox({ directory: () => AGENTS });
    await run();
    expect(tools[1]).toContain('agent_message');
  });
});
