import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type AppEvent, type Prefs } from '../src/shared/api.js';
import { DEV_MODE_OFF, DevTools, assertDevMode } from '../src/main/devTools.js';
import { initLog } from '../src/main/log.js';
import {
  MAX_REQUESTS,
  REQUEST_FIELDS,
  clear as clearRequests,
  hostOf,
  list as listRequests,
  record,
  recordedStream,
} from '../src/main/devRequests.js';
import { OmniError } from '@omni/shared';
import type { OmniCore, OmniEvent } from '@omni/core';

// An empty log of its own, so logTail and openLogFolder have a folder (main.ts starts it).
beforeAll(() => initLog(join(mkdtempSync(join(tmpdir(), 'zs-devmode-')), 'logs')));

/** A window record of the test (main.ts uses its own `Win`). */
interface FakeWin {
  id: number;
}

function tools(on: { value: boolean }) {
  const sent: AppEvent[] = [];
  const dev = new DevTools<FakeWin>({
    devMode: () => on.value,
    prefs: (): Prefs => ({ ...DEFAULT_PREFS, devMode: on.value }),
    about: () => {
      throw new Error('not needed');
    },
    send: (_w, ev) => sent.push(ev),
  });
  return { dev, sent };
}

const w: FakeWin = { id: 1 };

/** Every guarded method of DevTools, called with valid arguments. */
const calls: [string, (d: DevTools<FakeWin>) => Promise<unknown>][] = [
  ['logTail', (d) => d.logTail(w, 10)],
  ['logFollow', (d) => d.logFollow(w, true)],
  ['openLogFolder', (d) => d.openLogFolder(w)],
  ['metrics', (d) => d.metrics(w)],
  ['requests', (d) => d.requests(w)],
  ['requestsClear', (d) => d.requestsClear(w)],
  ['openDevTools', (d) => d.openDevTools(w)],
  ['reset', (d) => d.reset(w, 'cache')],
  ['simulate', (d) => d.simulate(w, 'main-error')],
  ['exportBundle', (d) => d.exportBundle(w, { sections: ['about'], keybindings: false })],
];

describe('developer mode in the main process', () => {
  it('assertDevMode lets only true through', () => {
    expect(() => assertDevMode(true)).not.toThrow();
    for (const v of [false, undefined]) expect(() => assertDevMode(v)).toThrow(DEV_MODE_OFF);
  });

  it('covers every method of DevTools', () => {
    const methods = Object.getOwnPropertyNames(DevTools.prototype).filter(
      (m) => !['constructor', 'guard', 'unfollow', 'forget', 'disabled'].includes(m),
    );
    expect(methods.sort()).toEqual(calls.map(([m]) => m).sort());
  });

  it.each(calls)('%s rejects with the mode off', async (_name, call) => {
    const { dev, sent } = tools({ value: false });
    await expect(call(dev)).rejects.toThrow(DEV_MODE_OFF);
    expect(sent).toEqual([]);
  });

  it.each(calls)('%s answers with the mode on', async (_name, call) => {
    const { dev } = tools({ value: true });
    await call(dev); // would throw if it rejected
  });

  it('reads the mode on every call: turning it off locks again', async () => {
    const on = { value: true };
    const { dev } = tools(on);
    await expect(dev.logTail(w, 5)).resolves.toEqual([]);
    on.value = false;
    await expect(dev.logTail(w, 5)).rejects.toThrow(DEV_MODE_OFF);
  });

  it('forget and disabled work with the mode off', () => {
    const { dev } = tools({ value: false });
    expect(() => dev.forget(w)).not.toThrow();
    expect(() => dev.disabled()).not.toThrow();
  });

  it('empty answers have the right shape', async () => {
    const { dev } = tools({ value: true });
    // metrics is filled in (F7.4.4, devPerf.test.ts): without app metrics, no processes.
    expect((await dev.metrics(w)).processes).toEqual([]);
    expect(await dev.requests(w)).toEqual([]);
    expect(await dev.exportBundle(w, { sections: [], keybindings: true })).toEqual({
      path: null,
      bytes: 0,
    });
  });
});

// A fake key with the shape of an OpenAI project key (never a real one).
const FAKE_KEY = 'sk-proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0';

describe('requests to providers (F7.4.5)', () => {
  const on = { value: true };
  // DevTools sets the gate of the queue: built once with a switch the tests flip.
  beforeAll(() => tools(on));
  beforeEach(() => {
    on.value = true;
    clearRequests();
  });

  it('(a) keeps only the 17 allowed fields, whatever else comes', () => {
    expect(REQUEST_FIELDS).toHaveLength(17);
    record({
      id: 'r1',
      provider: 'openai',
      model: 'gpt-x',
      role: 'chat',
      host: 'api.openai.com',
      status: 200,
      durationMs: 1200,
      ...({
        headers: { authorization: `Bearer ${FAKE_KEY}` },
        apiKey: FAKE_KEY,
        body: { messages: [{ role: 'user', content: 'secret message' }] },
        url: `https://api.openai.com/v1/chat?key=${FAKE_KEY}`,
      } as object),
    });
    const [e] = listRequests();
    expect(Object.keys(e!).sort()).toEqual([...REQUEST_FIELDS].sort());
    const json = JSON.stringify(listRequests());
    expect(json).not.toContain(FAKE_KEY);
    expect(json).not.toContain('secret message');
    expect(json).not.toContain('/v1/chat');
  });

  it('(b) keeps nothing with developer mode off', () => {
    on.value = false;
    record({ provider: 'openai', model: 'gpt-x', status: 200 });
    on.value = true;
    expect(listRequests()).toEqual([]);
  });

  it('(c) errorKind goes through redact and is cut to 200 characters', () => {
    record({ status: 'error', errorKind: `auth failed for ${FAKE_KEY} ` + 'x'.repeat(400) });
    const [e] = listRequests();
    expect(e!.errorKind).not.toContain(FAKE_KEY);
    expect(e!.errorKind).toContain('[REDACTADO]');
    expect(e!.errorKind!.length).toBeLessThanOrEqual(200);
  });

  it('a full URL given as host keeps only its host name', () => {
    expect(hostOf(`https://user:pw@api.example.com:8443/v1?key=${FAKE_KEY}`)).toBe(
      'api.example.com',
    );
    record({ host: `https://api.example.com/v1?key=${FAKE_KEY}` });
    expect(listRequests()[0]!.host).toBe('api.example.com');
  });

  it('keeps the last 200 and forgets them when the mode goes off', () => {
    for (let i = 0; i < MAX_REQUESTS + 5; i++) record({ id: `r${i}` });
    const all = listRequests();
    expect(all).toHaveLength(MAX_REQUESTS);
    expect(all[0]!.id).toBe('r5');
    const { dev } = tools(on);
    dev.disabled();
    expect(listRequests()).toEqual([]);
  });

  it('the dev:requests channels read and clear the queue', async () => {
    const { dev } = tools(on);
    record({ id: 'x1', provider: 'ollama' });
    expect((await dev.requests(w)).map((r) => r.id)).toEqual(['x1']);
    await dev.requestsClear(w);
    expect(await dev.requests(w)).toEqual([]);
  });

  /** A core whose stream yields `events` (then throws `fail` when given). */
  function fakeCore(events: OmniEvent[], fail?: unknown) {
    const core = {
      config: { providers: { ollama: { params: {} } } },
      provider: () => ({ baseUrl: 'http://127.0.0.1:11434/v1', baseUrlParams: [] }),
      async *stream() {
        for (const ev of events) yield ev;
        if (fail) throw fail;
      },
    };
    return core as unknown as OmniCore;
  }
  const drain = async (core: OmniCore, req: object = {}) => {
    const got: OmniEvent[] = [];
    for await (const ev of recordedStream(core)(req as never, new AbortController().signal))
      got.push(ev);
    return got;
  };

  it('records a streamed answer when it ends, events untouched', async () => {
    const events: OmniEvent[] = [
      { type: 'start', provider: 'ollama', model: 'qwen2.5:7b' },
      { type: 'text', delta: 'Ho' },
      { type: 'text', delta: 'la' },
      { type: 'tool_call', id: 't1', name: 'read_file', argsDelta: '{}' },
      { type: 'tool_call', id: 't1', name: 'read_file', argsDelta: '"a"' },
      { type: 'usage', inputTokens: 40, outputTokens: 7, cachedTokens: 10 },
      { type: 'done', stopReason: 'stop' },
      { type: 'cost', usd: null, inputTokens: 40, outputTokens: 7, latencyMs: 30 },
    ];
    expect(await drain(fakeCore(events), { role: 'agent' })).toEqual(events);
    const [e] = listRequests();
    expect(e).toMatchObject({
      provider: 'ollama',
      model: 'qwen2.5:7b',
      role: 'agent',
      host: '127.0.0.1',
      status: 200,
      errorKind: null,
      inputTokens: 40,
      outputTokens: 7,
      cachedTokens: 10,
      costUsd: 0,
      streamed: true,
      toolCalls: 1,
      retries: 0,
    });
    expect(e!.firstTokenMs).not.toBeNull();
  });

  it('records a failure with its status and code, never its message', async () => {
    const fail = new OmniError('auth', `401 from https://x/?key=${FAKE_KEY}`, { status: 401 });
    const core = fakeCore(
      [
        { type: 'start', provider: 'openai', model: 'a' },
        { type: 'notice', kind: 'fallback', message: 'openai/a → openai/b' },
        { type: 'start', provider: 'openai', model: 'b' },
      ],
      fail,
    );
    await expect(drain(core, { role: 'inline' })).rejects.toBe(fail);
    const [e] = listRequests();
    expect(e).toMatchObject({
      status: 401,
      errorKind: 'auth',
      role: 'edit',
      model: 'b',
      retries: 1,
    });
    expect(JSON.stringify(e)).not.toContain(FAKE_KEY);
  });

  it('with developer mode off the stream passes as it is and nothing is kept', async () => {
    on.value = false;
    const events: OmniEvent[] = [{ type: 'text', delta: 'x' }];
    expect(await drain(fakeCore(events))).toEqual(events);
    on.value = true;
    expect(listRequests()).toEqual([]);
  });
});
