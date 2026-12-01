// Fase 4.1c: MCP elicitation (a form for the user) and sampling (an AI answer with permission
// and a daily budget), against a real stdio MCP test server (fixtures/mcp-ask-server.mjs) that
// asks in the middle of tools/call.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { McpManager } from '../src/main/mcp.js';
import { McpAsks, toCoreMessages, type McpAskDeps } from '../src/main/mcpAsk.js';
import {
  initialValues,
  parseElicitSchema,
  parseSampling,
  pickSamplingModel,
  samplingStopReason,
  samplingView,
  validateElicit,
  type ElicitField,
  type McpAskView,
  type SamplingRequest,
} from '../src/shared/mcpAsk.js';

const server = fileURLToPath(new URL('./fixtures/mcp-ask-server.mjs', import.meta.url));

async function until<T>(fn: () => T, ok: (v: T) => boolean, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
}

const FORM = {
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Nombre', minLength: 2, maxLength: 5 },
    email: { type: 'string', format: 'email' },
    age: { type: 'integer', minimum: 18, maximum: 120 },
    ratio: { type: 'number' },
    color: {
      type: 'string',
      oneOf: [
        { const: 'r', title: 'Rojo' },
        { const: 'g', title: 'Verde' },
      ],
      default: 'g',
    },
    size: { type: 'string', enum: ['s', 'm'], enumNames: ['Chico', 'Mediano'] },
    tags: {
      type: 'array',
      items: { anyOf: [{ const: 'a' }, { const: 'b', title: 'Be' }] },
      maxItems: 1,
    },
    news: { type: 'boolean', default: true },
    password: { type: 'string' },
    site: { type: 'string', format: 'uri' },
    day: { type: 'string', format: 'date' },
    when: { type: 'string', format: 'date-time' },
  },
  required: ['name', 'email', 'age'],
};

describe('4.1c elicitation: the form', () => {
  it('reads every allowed kind of field', () => {
    const r = parseElicitSchema(FORM);
    expect('fields' in r).toBe(true);
    const fields = (r as { fields: ElicitField[] }).fields;
    const by = Object.fromEntries(fields.map((f) => [f.key, f]));
    expect(fields.map((f) => `${f.key}:${f.kind}`)).toEqual([
      'name:string',
      'email:string',
      'age:integer',
      'ratio:number',
      'color:enum',
      'size:enum',
      'tags:multi',
      'news:boolean',
      'password:string',
      'site:string',
      'day:string',
      'when:string',
    ]);
    expect(by.name).toMatchObject({ title: 'Nombre', required: true, minLength: 2, maxLength: 5 });
    expect(by.ratio).toMatchObject({ title: 'ratio', required: false });
    expect(by.color).toMatchObject({
      default: 'g',
      options: [
        { value: 'r', label: 'Rojo' },
        { value: 'g', label: 'Verde' },
      ],
    });
    expect(by.size).toMatchObject({
      options: [
        { value: 's', label: 'Chico' },
        { value: 'm', label: 'Mediano' },
      ],
    });
    expect(by.tags).toMatchObject({
      options: [
        { value: 'a', label: 'a' },
        { value: 'b', label: 'Be' },
      ],
      maxItems: 1,
    });
    expect(by.password!.sensitive).toBe(true);
    expect(by.name!.sensitive).toBeUndefined();
    expect(initialValues(fields)).toMatchObject({
      name: '',
      age: '',
      color: 'g',
      news: true,
      tags: [],
    });
  });

  it('refuses what the spec does not allow', () => {
    const bad = (properties: unknown) =>
      'error' in parseElicitSchema({ type: 'object', properties });
    expect(bad({ a: { type: 'object' } })).toBe(true);
    expect(bad({ a: { type: 'string', format: 'phone' } })).toBe(true);
    expect(bad({ a: { type: 'array', items: { type: 'string' } } })).toBe(true);
    expect(bad(undefined)).toBe(true);
    expect('error' in parseElicitSchema({ type: 'array' })).toBe(true);
    expect('error' in parseElicitSchema(null)).toBe(true);
  });

  it('checks the values and builds the content', () => {
    const fields = (parseElicitSchema(FORM) as { fields: ElicitField[] }).fields;
    const empty = validateElicit(fields, initialValues(fields));
    expect(empty.errors).toEqual({
      name: { code: 'required' },
      email: { code: 'required' },
      age: { code: 'required' },
    });
    const wrong = validateElicit(fields, {
      ...initialValues(fields),
      name: 'x',
      email: 'no-es-correo',
      age: '17',
      ratio: 'abc',
      tags: ['a', 'b'],
      site: 'not a url',
      day: '2026-13-45',
      when: 'ayer',
      size: 'xl',
    });
    expect(wrong.errors).toEqual({
      name: { code: 'minLength', limit: 2 },
      email: { code: 'email' },
      age: { code: 'min', limit: 18 },
      ratio: { code: 'number' },
      tags: { code: 'maxItems', limit: 1 },
      site: { code: 'uri' },
      day: { code: 'date' },
      when: { code: 'dateTime' },
      size: { code: 'choice' },
    });
    // an optional list with minItems may be left empty; once used, its limits apply
    const few = [
      {
        key: 'l',
        title: 'l',
        required: false,
        kind: 'multi',
        minItems: 2,
        options: [
          { value: 'a', label: 'a' },
          { value: 'b', label: 'b' },
        ],
      },
    ] as ElicitField[];
    expect(validateElicit(few, { l: [] })).toEqual({ content: {}, errors: {} });
    expect(validateElicit(few, { l: ['a'] }).errors).toEqual({ l: { code: 'minItems', limit: 2 } });
    expect(validateElicit(fields, { name: 'Ana', email: 'a@b.co', age: '30.5' }).errors).toEqual({
      age: { code: 'integer' },
    });
    const ok = validateElicit(fields, {
      ...initialValues(fields),
      name: 'Ana',
      email: ' ana@x.mx ',
      age: '30',
      ratio: '0,5',
      tags: ['b'],
      site: 'https://zinarix.dev',
      day: '2026-11-30',
      when: '2026-11-30T10:15:00-06:00',
    });
    expect(ok.errors).toEqual({});
    expect(ok.content).toEqual({
      name: 'Ana',
      email: 'ana@x.mx',
      age: 30,
      ratio: 0.5,
      color: 'g',
      tags: ['b'],
      news: true,
      site: 'https://zinarix.dev',
      day: '2026-11-30',
      when: '2026-11-30T10:15:00-06:00',
    });
  });
});

describe('4.1c sampling: the pure parts', () => {
  const params = {
    systemPrompt: 'Breve.',
    messages: [
      { role: 'user', content: { type: 'text', text: 'Mira' } },
      {
        role: 'user',
        content: [
          { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          { type: 'audio', data: 'x', mimeType: 'audio/wav' },
        ],
      },
      { role: 'assistant', content: { type: 'text', text: 'Ok' } },
    ],
    modelPreferences: {
      hints: [{ name: 'sonnet' }, { name: 'x' }],
      costPriority: 2,
      speedPriority: 0.4,
    },
    maxTokens: 300,
    temperature: 0.2,
    stopSequences: ['FIN', 3],
  };

  it('reads the request and shows it', () => {
    const r = parseSampling(params) as SamplingRequest;
    expect(r).toMatchObject({
      system: 'Breve.',
      maxTokens: 300,
      temperature: 0.2,
      stop: ['FIN'],
      hints: ['sonnet', 'x'],
      speedPriority: 0.4,
    });
    expect(r.costPriority).toBeUndefined();
    expect(samplingView(r)).toEqual([
      { role: 'user', text: 'Mira', images: 0, audio: 0 },
      { role: 'user', text: '', images: 1, audio: 1 },
      { role: 'assistant', text: 'Ok', images: 0, audio: 0 },
    ]);
    expect(toCoreMessages(r)).toEqual([
      { role: 'system', content: 'Breve.' },
      { role: 'user', content: 'Mira' },
      {
        role: 'user',
        content: [
          { type: 'image', mediaType: 'image/png', data: 'AAAA' },
          { type: 'text', text: '[1 audio clip(s) not included]' },
        ],
      },
      { role: 'assistant', content: 'Ok' },
    ]);
    expect('error' in (parseSampling({ messages: [] }) as object)).toBe(true);
    expect('error' in (parseSampling({ ...params, maxTokens: undefined }) as object)).toBe(true);
    expect(
      'error' in
        (parseSampling({
          ...params,
          messages: [{ role: 'system', content: { type: 'text', text: 'x' } }],
        }) as object),
    ).toBe(true);
    expect(
      'error' in
        (parseSampling({
          ...params,
          messages: [{ role: 'user', content: { type: 'tool_use' } }],
        }) as object),
    ).toBe(true);
  });

  it('picks the model', () => {
    const c = [
      { ref: 'anthropic/claude-sonnet-x', inputPrice: 3 },
      { ref: 'openai/gpt-mini', inputPrice: 0.15 },
      { ref: 'ollama/llama3.2:3b', local: true },
      { ref: 'claude-code/sonnet', cli: true },
      { ref: 'openai/text-embedding-3', inputPrice: 0.01 },
    ];
    expect(pickSamplingModel({ hints: ['sonnet'] }, c)).toBe('anthropic/claude-sonnet-x');
    expect(pickSamplingModel({ hints: ['nada'] }, c)).toBe('ollama/llama3.2:3b');
    expect(
      pickSamplingModel(
        { hints: [] },
        c.filter((x) => !x.local),
      ),
    ).toBe('openai/gpt-mini');
    expect(pickSamplingModel({ hints: ['sonnet'] }, c, { preferred: 'openai/gpt-mini' })).toBe(
      'openai/gpt-mini',
    );
    expect(pickSamplingModel({ hints: ['sonnet'] }, c, { localOnly: true })).toBe(
      'ollama/llama3.2:3b',
    );
    expect(pickSamplingModel({ hints: [] }, [{ ref: 'claude-code/x', cli: true }])).toBe('');
    expect(samplingStopReason('length')).toBe('maxTokens');
    expect(samplingStopReason('stop')).toBe('endTurn');
  });
});

// ---------------------------------------------------------------- with the real server

type Call = Parameters<McpAskDeps['complete']>[0];

function setup(
  opts: {
    candidates?: { ref: string; local?: boolean; inputPrice?: number }[];
    budget?: number;
    usd?: number;
    localOnly?: boolean;
    dir?: string;
  } = {},
) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'zx-mcpask-'));
  const calls: Call[] = [];
  const deps: McpAskDeps = {
    candidates: async () =>
      opts.candidates ?? [
        { ref: 'ollama/tiny-1b', local: true },
        { ref: 'openai/gpt-mini', inputPrice: 0.15 },
      ],
    complete: async (req) => {
      calls.push(req);
      return {
        text: `Respuesta de ${req.model}. FIN y más`,
        model: req.model,
        usd: req.model.startsWith('ollama/') ? 0 : (opts.usd ?? 0.001),
        stop: 'stop',
      };
    },
    localOnly: () => opts.localOnly ?? false,
    settings: () => ({ model: '', budget: opts.budget ?? 0.25, maxTokens: 2000 }),
  };
  const asks = new McpAsks(dir, deps);
  const seen: McpAskView[] = [];
  const done: string[] = [];
  const notices: string[] = [];
  asks.onAsk((v) => seen.push(v));
  asks.onDone((id, how) => done.push(`${id}:${how}`));
  asks.onNotice((s, r) => notices.push(`${s}:${r}`));
  const m = new McpManager(dir);
  m.asks = asks;
  m.saveGlobal(
    JSON.stringify({ mcpServers: { pedidos: { command: process.execPath, args: [server] } } }),
  );
  const run = async (tool: string) => {
    await m.tools(undefined);
    const r = await m.call(`mcp__pedidos__${tool}`, {});
    return JSON.parse(r.text) as Record<string, unknown>;
  };
  const next = async (): Promise<McpAskView> => {
    await until(
      () => asks.pending().length,
      (x) => x > 0,
    );
    const v = asks.pending()[0];
    if (!v) throw new Error('nothing asked');
    return v;
  };
  return { dir, m, asks, seen, done, notices, calls, run, next };
}

describe('4.1c McpManager with a stdio server that asks for forms and AI answers', () => {
  it('declares both capabilities and answers forms: accept, invalid, decline, cancel, bad schema', async () => {
    const t = setup();
    try {
      expect(await t.run('caps')).toEqual({
        roots: { listChanged: true },
        elicitation: {},
        sampling: {},
        // 4.1d: MCP Apps are declared too.
        extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
      });
      // --- accept with valid values (numbers as numbers)
      const p1 = t.run('ask_user');
      const v1 = await t.next();
      expect(v1).toMatchObject({
        kind: 'elicit',
        server: 'pedidos',
        message: 'Datos para el pedido',
      });
      if (v1.kind !== 'elicit') throw new Error('not a form');
      expect(v1.fields.map((f) => f.key)).toEqual([
        'name',
        'email',
        'age',
        'color',
        'size',
        'toppings',
        'news',
        'apiKey',
      ]);
      expect(v1.fields.find((f) => f.key === 'apiKey')?.sensitive).toBe(true);
      expect(
        t.asks.respond(v1.id, {
          kind: 'elicit',
          action: 'accept',
          content: {
            ...initialValues(v1.fields),
            name: 'Ana',
            email: 'ana@x.mx',
            age: '30',
            toppings: ['queso'],
          },
        }),
      ).toBe(true);
      // the first answer wins: another window answering later gets false
      expect(t.asks.respond(v1.id, { kind: 'elicit', action: 'decline' })).toBe(false);
      expect(await p1).toEqual({
        action: 'accept',
        content: {
          name: 'Ana',
          email: 'ana@x.mx',
          age: 30,
          color: 'g',
          toppings: ['queso'],
          news: true,
        },
      });
      expect(t.done).toContain(`${v1.id}:answered`);
      // --- values main does not accept (the renderer is not trusted): cancel
      const p2 = t.run('ask_user');
      const v2 = await t.next();
      t.asks.respond(v2.id, {
        kind: 'elicit',
        action: 'accept',
        content: { name: 'Ana', email: 'x', age: 5 },
      });
      expect(await p2).toEqual({ action: 'cancel' });
      // --- decline
      const p3 = t.run('ask_user');
      const v3 = await t.next();
      t.asks.respond(v3.id, { kind: 'elicit', action: 'decline' });
      expect(await p3).toEqual({ action: 'decline' });
      // --- a schema the spec does not allow: an error to the server, no dialog
      const n = t.seen.length;
      const bad = await t.run('ask_bad');
      expect(bad.error).toMatchObject({ code: -32602 });
      expect(t.seen.length).toBe(n);
      // --- the server cancels its own question: the dialog closes in every window
      const p4 = t.run('ask_cancel');
      const v4 = await t.next();
      expect(await p4).toBe('gave up');
      expect(t.done).toContain(`${v4.id}:cancelled`);
      expect(t.asks.pending()).toEqual([]);
    } finally {
      t.m.shutdown();
    }
  }, 20_000);

  it('samples with permission: once with another model, reject, always, revoke, budget', async () => {
    const t = setup({ budget: 0.0025, usd: 0.001 });
    try {
      // --- once: the server's hint ("tiny") picks the model; the user picks another one
      const p1 = t.run('ask_ai');
      const v1 = await t.next();
      if (v1.kind !== 'sampling') throw new Error('not sampling');
      expect(v1).toMatchObject({
        server: 'pedidos',
        system: 'Eres breve.',
        model: 'ollama/tiny-1b',
        maxTokens: 2000,
        hints: ['tiny'],
        spent: 0,
        budget: 0.0025,
        localOnly: false,
      });
      expect(v1.messages.map((x) => `${x.role}:${x.text}`)).toEqual([
        'user:Hola',
        'assistant:¿Qué necesitas?',
        'user:Resume: el cielo es azul.',
      ]);
      expect(v1.models.map((x) => x.ref)).toEqual(['ollama/tiny-1b', 'openai/gpt-mini']);
      t.asks.respond(v1.id, { kind: 'sampling', allow: 'once', model: 'openai/gpt-mini' });
      expect(await p1).toEqual({
        role: 'assistant',
        content: { type: 'text', text: 'Respuesta de openai/gpt-mini. ' },
        model: 'openai/gpt-mini',
        stopReason: 'stopSequence',
      });
      expect(t.calls[0]).toMatchObject({ model: 'openai/gpt-mini', maxTokens: 2000 });
      expect(t.calls[0]!.messages[0]).toEqual({ role: 'system', content: 'Eres breve.' });
      expect(t.calls[0]!.messages).toHaveLength(4);
      // --- reject
      const p2 = t.run('ask_ai');
      t.asks.respond((await t.next()).id, { kind: 'sampling', allow: 'no' });
      expect((await p2).error).toEqual({ code: -1, message: 'User rejected sampling request' });
      expect(t.calls).toHaveLength(1);
      // --- always (cloud model): the next one does not ask
      const p3 = t.run('ask_ai');
      t.asks.respond((await t.next()).id, {
        kind: 'sampling',
        allow: 'always',
        model: 'openai/gpt-mini',
      });
      await p3;
      const asked = t.seen.length;
      expect((await t.run('ask_ai')).model).toBe('ollama/tiny-1b'); // no dialog: the default pick
      expect(t.seen.length).toBe(asked);
      const st = t.m.status().find((s) => s.name === 'pedidos')!.sampling!;
      expect(st.always).toBe(true);
      expect(st.spent).toBeCloseTo(0.002, 6);
      // saved: another McpAsks on the same folder remembers it
      const saved = JSON.parse(readFileSync(join(t.dir, 'mcp-sampling.json'), 'utf8'));
      expect(saved.always).toEqual(['global:pedidos']);
      // --- revoke: it asks again
      t.m.revokeSampling('global:pedidos');
      expect(t.m.status()[0]!.sampling!.always).toBe(false);
      const p5 = t.run('ask_ai');
      const v5 = await t.next();
      t.asks.respond(v5.id, { kind: 'sampling', allow: 'once', model: 'openai/gpt-mini' });
      await p5;
      // --- budget used up (0.003 ≥ 0.0025): a local model still answers, cloud ones are not offered
      const p6 = t.run('ask_ai');
      const v6 = await t.next();
      if (v6.kind !== 'sampling') throw new Error('not sampling');
      expect(v6.models.map((x) => x.ref)).toEqual(['ollama/tiny-1b']);
      t.asks.respond(v6.id, { kind: 'sampling', allow: 'once', model: 'openai/gpt-mini' });
      expect((await p6).model).toBe('ollama/tiny-1b'); // a cloud pick over budget is not used…
    } finally {
      t.m.shutdown();
    }
  }, 20_000);

  it('over budget without a local model, no model at all, and 100 % local mode', async () => {
    const cloud = [{ ref: 'openai/gpt-mini', inputPrice: 0.15 }];
    const t = setup({ candidates: cloud, budget: 0.001, usd: 0.002 });
    try {
      const p1 = t.run('ask_ai');
      t.asks.respond((await t.next()).id, { kind: 'sampling', allow: 'once' });
      expect((await p1).model).toBe('openai/gpt-mini');
      // spent 0.002 ≥ 0.001: refused without asking, and the user is told
      const n = t.seen.length;
      expect((await t.run('ask_ai')).error).toEqual({
        code: -1,
        message: 'The sampling budget for today is used up',
      });
      expect(t.seen.length).toBe(n);
      expect(t.notices).toEqual(['pedidos:budget']);
    } finally {
      t.m.shutdown();
    }
    const none = setup({ candidates: [] });
    try {
      expect((await none.run('ask_ai')).error).toMatchObject({ code: -1 });
      expect(none.notices).toEqual(['pedidos:none']);
    } finally {
      none.m.shutdown();
    }
    const local = setup({ localOnly: true });
    try {
      const p = local.run('ask_ai');
      const v = await local.next();
      if (v.kind !== 'sampling') throw new Error('not sampling');
      expect(v.localOnly).toBe(true);
      expect(v.models.map((x) => x.ref)).toEqual(['ollama/tiny-1b']);
      // a cloud model sent by a (tampered) window is not used in 100 % local mode
      local.asks.respond(v.id, { kind: 'sampling', allow: 'once', model: 'openai/gpt-mini' });
      expect((await p).model).toBe('ollama/tiny-1b');
      expect(local.calls.map((c) => c.model)).toEqual(['ollama/tiny-1b']);
    } finally {
      local.m.shutdown();
    }
  }, 20_000);

  it('a call does not time out while the user answers (and does once nobody is asked)', async () => {
    const t = setup();
    try {
      await t.m.tools(undefined);
      const conn = t.m.binding('mcp__pedidos__ask_user')!.connection;
      // 300 ms for the whole call, but the user takes 1 s to fill the form
      const p = conn.request('tools/call', { name: 'ask_user', arguments: {} }, 300);
      const v = await t.next();
      await new Promise((r) => setTimeout(r, 1000));
      t.asks.respond(v.id, { kind: 'elicit', action: 'decline' });
      const r = (await p) as { content: { text: string }[] };
      expect(JSON.parse(r.content[0]!.text)).toEqual({ action: 'decline' });
      // with nothing asked, the same short limit still applies
      const slow = conn.request('tools/call', { name: 'ask_cancel', arguments: {} }, 100);
      // ask_cancel asks first (held), cancels it at 300 ms and then waits until 800 ms with
      // nothing asked: then the 100 ms limit applies again
      await expect(slow).rejects.toThrow(/sin respuesta/);
    } finally {
      t.m.shutdown();
    }
  }, 20_000);

  it('a server without asks support is not offered elicitation or sampling', async () => {
    const m = new McpManager(mkdtempSync(join(tmpdir(), 'zx-mcpask-')));
    m.saveGlobal(
      JSON.stringify({ mcpServers: { pedidos: { command: process.execPath, args: [server] } } }),
    );
    try {
      await m.tools(undefined);
      const caps = JSON.parse((await m.call('mcp__pedidos__caps', {})).text);
      expect(caps).toEqual({
        roots: { listChanged: true },
        extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
      });
      const r = JSON.parse((await m.call('mcp__pedidos__ask_ai', {})).text);
      expect(r.error).toMatchObject({ code: -32601 });
    } finally {
      m.shutdown();
    }
  }, 20_000);
});
