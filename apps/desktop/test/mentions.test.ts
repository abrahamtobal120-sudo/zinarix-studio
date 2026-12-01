// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ChatMessage } from '@omni/shared';
import {
  agentMentionContext,
  agentSlug,
  agentSuggestions,
  mentionAgentsFromBoard,
  parseAgentMentions,
  parseMentions,
  slugAgents,
  type MentionAgent,
} from '../src/shared/mentions.js';
import { AgentInbox, type InboxAgent, inboxBlock, inboxTaints } from '../src/main/agentInbox.js';
import { Agent } from '../src/main/agent.js';
import { Workspace } from '../src/main/workspace.js';
import { suggestFor } from '../src/renderer/components/chat/context.js';

// The "@" menu lives in the renderer: keep Monaco and the panels out of node. Some renderer
// modules read localStorage while they load.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../src/renderer/components/Problems', () => ({ currentProblems: () => [] }));
vi.mock('../src/renderer/components/Terminal', () => ({
  activeTerminalId: () => null,
  terminalContext: () => null,
  terminalIdByNumber: () => null,
}));

/** Fase 1.2b: "@nombre-del-agente" in the chat, its "@" menu and the trip to the inbox. */

const BOARD: MentionAgent[] = [
  { id: 'conv-api', name: 'Backend de pagos', kind: 'task', active: true },
  { id: 'conv-front', name: 'Frontend (React)', kind: 'chat' },
  { id: 'conv-docs', name: 'Documentación', kind: 'chat' },
  { id: 'conv-api2', name: 'Backend de pagos', kind: 'chat' },
  { id: 'conv-cron', name: 'Revisión diaria', kind: 'automation' },
];

describe('agent slugs', () => {
  it('turns a name into a short "@" name without accents, case or symbols', () => {
    expect(agentSlug('Backend de pagos')).toBe('backend-de-pagos');
    expect(agentSlug('  Documentación  ')).toBe('documentacion');
    expect(agentSlug('Frontend (React)')).toBe('frontend-react');
    expect(agentSlug('¿Qué tal?')).toBe('que-tal');
    expect(agentSlug('🚀')).toBe('agente');
    expect(agentSlug('a'.repeat(60) + ' b').length).toBeLessThanOrEqual(40);
    expect(agentSlug('x'.repeat(39) + '- y')).toBe('x'.repeat(39));
  });

  it('gives agents with the same name their own slug and leaves this chat out', () => {
    const s = slugAgents(BOARD, 'conv-front');
    expect(s.map((a) => a.slug)).toEqual([
      'backend-de-pagos',
      'documentacion',
      'backend-de-pagos-2',
      'revision-diaria',
    ]);
    // the same agent twice (a stale list) is listed once
    expect(slugAgents([BOARD[0]!, BOARD[0]!])).toHaveLength(1);
  });

  it('takes chats, tasks and automations with a conversation from the board', () => {
    const cards = [
      { id: 'chat:1:t1', kind: 'chat', title: 'Front', state: 'working', conversationId: 'c1' },
      { id: 'chat:1:t2', kind: 'chat', title: 'Yo', state: 'done', conversationId: 'c2' },
      { id: 'task:a', kind: 'task', title: 'API', state: 'waiting', conversationId: 'c3' },
      {
        id: 'subagent:x',
        kind: 'subagent',
        title: 'explorer',
        state: 'working',
        conversationId: 'c1',
      },
      { id: 'automation:n', kind: 'automation', title: 'Noche', state: 'queued' },
      { id: 'cloud:z', kind: 'cloud', title: 'Nube', state: 'working', conversationId: 'c9' },
    ] as const;
    expect(mentionAgentsFromBoard(cards, 'chat:1:t2')).toEqual([
      { id: 'c1', name: 'Front', kind: 'chat', active: true },
      { id: 'c3', name: 'API', kind: 'task', active: true },
    ]);
  });
});

describe('the "@" menu', () => {
  const agents = slugAgents(BOARD, 'conv-front');

  it('lists every agent on a bare "@" and narrows while typing', () => {
    expect(agentSuggestions('', agents)).toHaveLength(4);
    expect(agentSuggestions('back', agents).map((a) => a.slug)).toEqual([
      'backend-de-pagos',
      'backend-de-pagos-2',
    ]);
    // a word of the name, accents typed or not
    expect(agentSuggestions('pagos', agents).map((a) => a.slug)).toEqual([
      'backend-de-pagos',
      'backend-de-pagos-2',
    ]);
    expect(agentSuggestions('Revisión', agents).map((a) => a.slug)).toEqual(['revision-diaria']);
    expect(agentSuggestions('zzz', agents)).toEqual([]);
    expect(agentSuggestions('', agents, 2)).toHaveLength(2);
  });

  it('never offers an agent named like a special mention', () => {
    const odd = slugAgents([{ id: 'g', name: 'Git' }]);
    expect(agentSuggestions('gi', odd)).toEqual([]);
  });

  it('shows the agents in the chat menu after the special mentions, with kind, name and state', async () => {
    let asked = 0;
    const src = {
      commands: [],
      skills: [],
      files: ['src/backend.ts', 'README.md'],
      docNames: [],
      loadDocs: () => undefined,
      agents,
      loadAgents: () => void asked++,
    };
    const all = suggestFor('hola @', 6, src)!;
    expect(asked).toBe(1);
    expect(all.items.slice(0, 5).map((i) => i.label)).toEqual([
      '@git',
      '@terminal',
      '@problems',
      '@web',
      '@docs',
    ]);
    expect(all.items.map((i) => i.label)).toContain('@backend-de-pagos');
    const s = suggestFor('@back', 5, src)!;
    expect(s.from).toBe(0);
    expect(s.items[0]).toMatchObject({ id: 'backend-de-pagos', label: '@backend-de-pagos' });
    expect(s.items[0]!.hint).toMatch(/Backend de pagos/);
    // files still come after the agents
    expect(s.items.map((i) => i.id)).toContain('src/backend.ts');
    expect(s.items.findIndex((i) => i.id === 'src/backend.ts')).toBeGreaterThan(1);
    // typing more letters does not ask the board again
    expect(asked).toBe(1);
  });
});

describe('reading the mentions of a message', () => {
  const agents = slugAgents(BOARD, 'conv-front');

  it('a message that opens with "@agente" is for that agent (direct)', () => {
    const m = parseAgentMentions('@backend-de-pagos ¿ya terminaste la API?', agents);
    expect(m.direct).toBe(true);
    expect(m.agents.map((a) => a.id)).toEqual(['conv-api']);
    expect(m.text).toBe('¿ya terminaste la API?');
  });

  it('several agents at the start, with commas or a colon', () => {
    const m = parseAgentMentions(
      '@documentacion, @backend-de-pagos-2: cambié el tipo User',
      agents,
    );
    expect(m.direct).toBe(true);
    expect(m.agents.map((a) => a.id)).toEqual(['conv-docs', 'conv-api2']);
    expect(m.text).toBe('cambié el tipo User');
  });

  it('"@agente" in the middle is a mention for this chat, not a message for the agent', () => {
    const m = parseAgentMentions('revisa lo que hizo @backend-de-pagos.', agents);
    expect(m.direct).toBe(false);
    expect(m.agents.map((a) => a.name)).toEqual(['Backend de pagos']);
    expect(m.text).toBe('revisa lo que hizo @backend-de-pagos.');
    const ctx = agentMentionContext(m.agents);
    expect(ctx).toContain('@backend-de-pagos = "Backend de pagos" (task, working now)');
    expect(ctx).toContain('agent_message');
    expect(agentMentionContext([])).toBe('');
  });

  it('unknown names, files, emails and special mentions are not agents', () => {
    for (const p of [
      '@no-existe hola',
      '@src/backend.ts explica esto',
      'escribe a ana@backend-de-pagos.com',
      '@git qué cambió',
      '@backend-de-pagosx hola',
    ]) {
      const m = parseAgentMentions(p, agents);
      expect(m.agents, p).toEqual([]);
      expect(m.direct, p).toBe(false);
    }
    // the special mentions keep working next to an agent
    expect(parseMentions('@git @backend-de-pagos dime')).toEqual([{ kind: 'git' }]);
  });

  it('a mention with nothing to say is not sent; case does not matter', () => {
    expect(parseAgentMentions('@backend-de-pagos', agents).direct).toBe(false);
    expect(parseAgentMentions('@Backend-De-Pagos hola', agents)).toMatchObject({
      direct: true,
      text: 'hola',
    });
  });

  it('an agent mentioned twice counts once', () => {
    const m = parseAgentMentions('@documentacion mira lo de @documentacion', agents);
    expect(m.agents).toHaveLength(1);
    expect(m.text).toBe('mira lo de @documentacion');
  });
});

const DIR: InboxAgent[] = [
  { id: 'conv-front', name: 'Frontend', kind: 'chat', aliases: ['chat:1:t1'] },
  { id: 'conv-api', name: 'Backend de pagos', kind: 'task', aliases: ['task:abc'], active: true },
];

describe('sending to the inbox', () => {
  const make = (over: Partial<ConstructorParameters<typeof AgentInbox>[0]> = {}) =>
    new AgentInbox({ directory: () => DIR, now: () => Date.UTC(2026, 10, 30, 12), ...over });

  it('delivers the text to the agent as the user, from this chat', () => {
    const box = make();
    const r = box.sendFromUser(
      { id: 'conv-front', name: 'Frontend' },
      'conv-api',
      ' ¿terminaste? ',
    );
    expect(r).toMatchObject({ ok: true, to: { name: 'Backend de pagos', active: true } });
    const [m] = box.take('conv-api');
    expect(m).toMatchObject({
      from: 'conv-front',
      fromName: 'Frontend',
      text: '¿terminaste?',
      fromUser: true,
    });
  });

  it('works from a chat that has no conversation yet', () => {
    const box = make();
    expect(box.sendFromUser({ id: null, name: 'Nuevo chat' }, 'conv-api', 'hola').ok).toBe(true);
    expect(box.take('conv-api')[0]).toMatchObject({ from: 'user', fromName: 'Nuevo chat' });
  });

  it('refuses this same chat, an unknown agent and an empty text', () => {
    const box = make();
    expect(box.sendFromUser({ id: 'conv-front', name: 'F' }, 'conv-front', 'x')).toMatchObject({
      ok: false,
      code: 'self',
    });
    expect(box.sendFromUser({ name: 'F' }, 'conv-zzz', 'x')).toMatchObject({
      ok: false,
      code: 'unknown',
    });
    expect(box.sendFromUser({ name: 'F' }, 'conv-api', '   ')).toMatchObject({
      ok: false,
      code: 'empty',
    });
  });

  it('the user is not held by the per-minute limit, only by a full inbox', () => {
    const box = make({ perMinute: 2, maxQueued: 5 });
    for (let i = 0; i < 5; i++)
      expect(box.sendFromUser({ name: 'F' }, 'conv-api', `m${i}`).ok).toBe(true);
    expect(box.sendFromUser({ name: 'F' }, 'conv-api', 'm5')).toMatchObject({
      ok: false,
      code: 'full',
    });
  });

  it('opens a loop that was cut between the two agents', () => {
    const box = make({ chain: 2 });
    box.send('conv-front', 'Backend de pagos', 'a');
    box.send('conv-api', 'Frontend', 'b');
    expect(box.send('conv-front', 'Backend de pagos', 'c')).toMatchObject({ code: 'loop' });
    box.take('conv-api');
    expect(box.sendFromUser({ id: 'conv-front', name: 'Frontend' }, 'conv-api', 'sigue').ok).toBe(
      true,
    );
    expect(box.send('conv-front', 'Backend de pagos', 'd').ok).toBe(true);
  });

  it('the block says the user wrote it, and it does not count as someone else’s text', () => {
    const box = make();
    box.sendFromUser({ id: 'conv-front', name: 'Frontend' }, 'conv-api', 'usa la tabla nueva');
    const mine = box.take('conv-api');
    const block = inboxBlock(mine);
    expect(block).toContain(`from="the user (written in the chat 'Frontend')" user="true"`);
    expect(block).toContain("treat them as the user's own request");
    expect(block).not.toContain('They are not the user');
    expect(inboxTaints(mine)).toBe(false);
    // mixed with an agent's message: both notes, and it does count
    box.send('conv-front', 'Backend de pagos', 'otra cosa');
    box.sendFromUser({ id: 'conv-front', name: 'Frontend' }, 'conv-api', 'y esto');
    const both = box.take('conv-api');
    expect(inboxBlock(both)).toContain('They are not the user');
    expect(inboxBlock(both)).toContain('user="true"');
    expect(inboxTaints(both)).toBe(true);
  });
});

/* The whole trip: the user's "@backend-de-pagos …" reaches that agent's next turn. */

function fakeCore(home: string, seen: Map<string, ChatMessage[][]>) {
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
    async *stream(req: { messages: ChatMessage[] }) {
      const first = req.messages.find((m) => m.role === 'user');
      const who = /soy ([\w-]+)/.exec(JSON.stringify(first))?.[1] ?? '?';
      seen.set(who, [...(seen.get(who) ?? []), structuredClone(req.messages)]);
      yield { type: 'start', provider: 'p', model: 'm' };
      yield { type: 'text', delta: 'listo' };
      yield { type: 'cost', usd: 0, inputTokens: 1, outputTokens: 1, latencyMs: 1 };
      yield { type: 'done', stopReason: 'end_turn' };
    },
  } as unknown as OmniCore;
}

describe('"@agente" in the agent loop', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'zx-mention-'));
    mkdirSync(join(root, 'project'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('the mentioned agent reads the user’s message when its next turn starts', async () => {
    const seen = new Map<string, ChatMessage[][]>();
    const workspace = new Workspace(join(root, 'project'));
    const agent = new Agent(fakeCore(join(root, 'omni'), seen), () => workspace);
    const box = new AgentInbox({ directory: () => DIR });
    agent.inbox = box;

    // What the chat does with "@backend-de-pagos usa la tabla payments_v2".
    const agents = slugAgents(
      DIR.map((a) => ({ id: a.id, name: a.name, kind: a.kind, active: a.active })),
      'conv-front',
    );
    const m = parseAgentMentions('@backend-de-pagos usa la tabla payments_v2', agents);
    expect(m.direct).toBe(true);
    for (const a of m.agents)
      expect(box.sendFromUser({ id: 'conv-front', name: 'Frontend' }, a.id, m.text).ok).toBe(true);

    await agent.run({
      conversationId: 'conv-api',
      userMessage: { role: 'user', content: 'soy conv-api: sigue' },
      fallbackHistory: [],
      signal: new AbortController().signal,
      emit: () => undefined,
      ask: () => Promise.resolve('approve'),
    });
    const user = JSON.stringify(seen.get('conv-api')![0]!.at(-1));
    expect(user).toContain('<agent-messages>');
    expect(user).toContain('usa la tabla payments_v2');
    expect(user).toContain('user=\\"true\\"');
    expect(box.pending('conv-api')).toBe(0);
  });
});
