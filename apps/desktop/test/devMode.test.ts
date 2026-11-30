import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { registerSecret } from '@omni/security';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFS,
  DEV_BUNDLE_SECTIONS,
  type AboutInfo,
  type AppEvent,
  type Prefs,
  type ThemeId,
} from '../src/shared/api.js';
import {
  DEFAULT_THEME,
  DEV_MODE_OFF,
  DevTools,
  SLOW_IPC_MS,
  UI_RESET_KEYS,
  assertDevMode,
  buildBundle,
  bundleFileName,
  scrubText,
  uiResetPatch,
  type DevToolsDeps,
} from '../src/main/devTools.js';
import { initLog, logDir, onLogLine } from '../src/main/log.js';
import {
  SIMULATED_PREFIX,
  SimulatedError,
  crashHits,
  isSimulated,
  simulatedScope,
} from '../src/shared/devSimulate.js';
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
    // F7.4.7: what main lends for the tools view (no-ops here).
    dataDir: () => tmpdir(),
    openFolder: async () => '',
    openDevTools: () => undefined,
    clearCache: async () => undefined,
    reload: () => undefined,
    resetUi: () => undefined,
    // F7.4.8: a simulated main-process failure must not reach the test runner.
    later: () => undefined,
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
  ['openDataFolder', (d) => d.openDataFolder(w)],
  ['reset', (d) => d.reset(w, 'cache')],
  ['simulate', (d) => d.simulate(w, 'main-error')],
  [
    'exportBundle',
    (d) => d.exportBundle(w, { sections: ['about'], keybindings: false, preview: true }),
  ],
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
    // F7.4.9: no sections previewed is the header alone; saved, it is refused.
    const empty = await dev.exportBundle(w, { sections: [], keybindings: true, preview: true });
    expect(JSON.parse(empty.text!)).toMatchObject({ format: 'zinarix-diagnostic', sections: [] });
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

describe('tools: DevTools and resets (F7.4.7)', () => {
  /** A main process of the test: saved preferences and theme, and what each dep was asked. */
  function withDeps(on: { value: boolean }, extra: Partial<DevToolsDeps<FakeWin>> = {}) {
    const log: string[] = [];
    const store: { prefs: Prefs; theme: ThemeId } = {
      prefs: {
        ...DEFAULT_PREFS,
        devMode: true,
        // Interface keys changed by the user…
        reduceMotion: 'on',
        fontScale: 150,
        colorVision: 'deutan',
        followSystemContrast: false,
        focusRing: 'thick',
        largeTargets: true,
        singleKeyShortcuts: false,
        announce: 'full',
        captionsDefault: true,
        showVersionInStatusBar: true,
        flags: { perfOverlay: true },
        uiZoom: 150,
        windowEffects: false,
        // …and things a reset must never touch.
        keybindings: { 'chat.new': 'Ctrl+Alt+M' },
        helperModel: 'ollama/llama3',
        fontSize: 18,
      },
      theme: 'hc-light',
    };
    const dev = new DevTools<FakeWin>({
      devMode: () => on.value,
      prefs: () => store.prefs,
      about: () => {
        throw new Error('not needed');
      },
      send: () => undefined,
      dataDir: () => 'C:/data/zinarix',
      openFolder: async (path) => (log.push(`open ${path}`), ''),
      openDevTools: (win) => void log.push(`devtools ${win.id}`),
      clearCache: async (win) => void log.push(`cache ${win.id}`),
      reload: (win) => void log.push(`reload ${win.id}`),
      resetUi: (patch, theme) => {
        log.push('resetUi');
        store.prefs = { ...store.prefs, ...patch };
        store.theme = theme;
      },
      ...extra,
    });
    return { dev, log, store };
  }

  it('the interface reset is a closed list: table 0.7 (but devMode), uiZoom and windowEffects', () => {
    const patch = uiResetPatch();
    expect(Object.keys(patch).sort()).toEqual([...UI_RESET_KEYS].sort());
    for (const k of UI_RESET_KEYS) expect(patch[k]).toEqual(DEFAULT_PREFS[k]);
    for (const k of ['devMode', 'keybindings', 'helperModel', 'fontSize', 'lspCommands'])
      expect(k in patch).toBe(false);
    // A copy: changing it does not change the defaults.
    (patch.flags as Record<string, boolean>).x = true;
    expect(DEFAULT_PREFS.flags).toEqual({});
  });

  it('reset("prefs") puts the interface back and leaves shortcuts, models and the mode alone', async () => {
    const { dev, store } = withDeps({ value: true });
    const before = structuredClone(store.prefs);
    await dev.reset(w, 'prefs');
    for (const k of UI_RESET_KEYS) expect(store.prefs[k]).toEqual(DEFAULT_PREFS[k]);
    expect(store.theme).toBe(DEFAULT_THEME);
    expect(store.prefs.devMode).toBe(true);
    // Every key outside the list is exactly as it was.
    for (const k of Object.keys(before) as (keyof Prefs)[])
      if (!(UI_RESET_KEYS as readonly string[]).includes(k))
        expect(store.prefs[k]).toEqual(before[k]);
  });

  it('cache, layout, DevTools and the data folder go to their own dep, for the calling window', async () => {
    const { dev, log } = withDeps({ value: true });
    await dev.reset({ id: 7 }, 'cache');
    await dev.reset({ id: 7 }, 'layout');
    await dev.openDevTools({ id: 7 });
    await dev.openDataFolder(w);
    expect(log).toEqual(['cache 7', 'reload 7', 'devtools 7', 'open C:/data/zinarix']);
  });

  it('with the mode off nothing is reset, opened or cleared', async () => {
    const on = { value: false };
    const { dev, log, store } = withDeps(on);
    const before = structuredClone(store);
    for (const kind of ['cache', 'layout', 'prefs'] as const)
      await expect(dev.reset(w, kind)).rejects.toThrow(DEV_MODE_OFF);
    await expect(dev.openDevTools(w)).rejects.toThrow(DEV_MODE_OFF);
    await expect(dev.openDataFolder(w)).rejects.toThrow(DEV_MODE_OFF);
    expect(log).toEqual([]);
    expect(store).toEqual(before);
  });

  it('a failure reaches the panel (no silent success)', async () => {
    const { dev } = withDeps(
      { value: true },
      {
        clearCache: async () => {
          throw new Error('busy');
        },
        openFolder: async () => 'no such folder',
      },
    );
    await expect(dev.reset(w, 'cache')).rejects.toThrow('busy');
    await expect(dev.openDataFolder(w)).rejects.toThrow('no such folder');
    // Without the deps (tests, a build without them) it says so instead of doing nothing.
    const bare = new DevTools<FakeWin>({
      devMode: () => true,
      prefs: () => DEFAULT_PREFS,
      about: () => {
        throw new Error('not needed');
      },
      send: () => undefined,
    });
    await expect(bare.openDevTools(w)).rejects.toThrow();
    await expect(bare.reset(w, 'prefs')).rejects.toThrow();
    await expect(bare.reset(w, 'unknown' as never)).rejects.toThrow();
  });
});

describe('simulated errors (F7.4.8)', () => {
  function simulator(on = { value: true }) {
    const queued: (() => void)[] = [];
    const slept: number[] = [];
    const dev = new DevTools<FakeWin>({
      devMode: () => on.value,
      prefs: (): Prefs => ({ ...DEFAULT_PREFS, devMode: on.value }),
      about: () => {
        throw new Error('not needed');
      },
      send: () => undefined,
      later: (fn) => void queued.push(fn),
      sleep: async (ms) => void slept.push(ms),
    });
    return { dev, queued, slept };
  }

  it('marks simulated errors, also wrapped as a cause or across IPC', () => {
    const err = new SimulatedError('x');
    expect(err.name).toBe('SimulatedError');
    expect(err.message).toBe(`${SIMULATED_PREFIX} x`);
    expect(isSimulated(err)).toBe(true);
    // A lazy chunk's ChunkLoadError keeps it as `cause`.
    expect(isSimulated(new Error('wrap', { cause: err }))).toBe(true);
    // Through ipcRenderer.invoke only the message survives.
    expect(isSimulated(new Error(`Error invoking remote method: ${err.message}`))).toBe(true);
    for (const v of [new Error('real'), 'text', null, undefined, { name: 'SimulatedError' }])
      expect(isSimulated(v)).toBe(false);
    expect(simulatedScope('renderer:window', err)).toBe('renderer:window:simulated');
    expect(simulatedScope('renderer:window', new Error('real'))).toBe('renderer:window');
  });

  it('aims a crash at a scope or at the scopes under it', () => {
    expect(crashHits('sidebar', 'sidebar')).toBe(true);
    expect(crashHits('sidebar', 'sidebar:git')).toBe(true);
    expect(crashHits('editor', 'editor:dev-tools')).toBe(true);
    expect(crashHits('chat', 'chats')).toBe(false);
    expect(crashHits('sidebar:git', 'sidebar')).toBe(false);
    expect(crashHits('app', 'activitybar')).toBe(false);
  });

  it('main-error throws a SimulatedError after the call answers', async () => {
    const { dev, queued } = simulator();
    await expect(dev.simulate(w, 'main-error')).resolves.toBeUndefined();
    expect(queued).toHaveLength(1);
    let thrown: unknown;
    try {
      queued[0]!();
    } catch (e) {
      thrown = e;
    }
    expect(isSimulated(thrown)).toBe(true);
    expect(simulatedScope('main:uncaughtException', thrown)).toBe(
      'main:uncaughtException:simulated',
    );
  });

  it('main-rejection leaves a rejected promise nobody listens to', async () => {
    const { dev, queued } = simulator();
    await dev.simulate(w, 'main-rejection');
    const seen: unknown[] = [];
    const onRejection = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      queued[0]!();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(seen).toHaveLength(1);
    expect(isSimulated(seen[0])).toBe(true);
  });

  it('slow-ipc answers after 5 s', async () => {
    const { dev, slept } = simulator();
    await dev.simulate(w, 'slow-ipc');
    expect(slept).toEqual([SLOW_IPC_MS]);
    expect(SLOW_IPC_MS).toBe(5000);
  });

  it('ipc-error fails the call and logs it as main:ipc:simulated', async () => {
    const lines: string[] = [];
    const stop = onLogLine((l) => void lines.push(l));
    try {
      const { dev } = simulator();
      await expect(dev.simulate(w, 'ipc-error')).rejects.toSatisfy(isSimulated);
    } finally {
      stop();
    }
    expect(lines.some((l) => l.includes('[main:ipc:simulated]'))).toBe(true);
  });

  it('nothing happens with the mode off', async () => {
    const { dev, queued, slept } = simulator({ value: false });
    for (const kind of ['main-error', 'main-rejection', 'slow-ipc', 'ipc-error'] as const)
      await expect(dev.simulate(w, kind)).rejects.toThrow(DEV_MODE_OFF);
    expect(queued).toEqual([]);
    expect(slept).toEqual([]);
  });
});

describe('diagnostic bundle (F7.4.9)', () => {
  // A second fake secret with no known shape: only the registered value can hide it.
  const PLAIN_SECRET = 'zs-plain-' + 'q7Wm2Lp9Xv4Rt8Ny';
  const ROOT =
    process.platform === 'win32' ? 'C:\\Users\\someone\\code\\my-app' : '/home/someone/code/my-app';
  const HOME = homedir();
  const on = { value: true };
  beforeAll(() => {
    tools(on); // the requests gate
    registerSecret(PLAIN_SECRET);
  });
  beforeEach(() => {
    on.value = true;
    clearRequests();
  });

  /** DevTools with a fake key planted in the preferences. */
  function bundler(opts: { save?: string | null; mode?: { value: boolean } } = {}) {
    const saved: string[] = [];
    const prefs = {
      ...DEFAULT_PREFS,
      devMode: true,
      // A key pasted where no key belongs, one under a secret-like name and one in an env.
      fontFamily: `Consolas ${FAKE_KEY}`,
      providerToken: FAKE_KEY,
      acpAgents: [{ id: 'x', command: 'agent', env: { HARMLESS_NAME: PLAIN_SECRET } }],
      keybindings: { 'chat.send': 'ctrl+enter' },
      flags: { perfOverlay: true },
      // A path inside the project and the owner's address.
      lastFile: `${ROOT}${sep}src${sep}secret-plan.ts`,
      gitEmail: 'someone@example.com',
    } as unknown as Prefs;
    const dev = new DevTools<FakeWin>({
      devMode: () => (opts.mode ?? on).value,
      prefs: () => prefs,
      about: () => ({ name: 'Zinarix Studio', version: '0.0.0-test' }) as unknown as AboutInfo,
      send: () => undefined,
      displays: () => [{ scale: 1.5 }, { scale: 1 }],
      workspaceRoots: () => [ROOT],
      saveBundle: async (_w, name) => {
        saved.push(name);
        return opts.save === undefined ? null : opts.save;
      },
    });
    return { dev, saved };
  }

  /** Plants the fake keys in the log (raw, as an old line would be) and in a request. */
  function plant() {
    const dir = logDir()!;
    const line = (level: string, msg: string) =>
      JSON.stringify({ ts: new Date().toISOString(), level, msg }) + '\n';
    appendFileSync(
      join(dir, 'main.log'),
      line('error', `[test] auth failed with ${FAKE_KEY} and ${PLAIN_SECRET}`) +
        line('info', `[test] opened ${ROOT}${sep}src${sep}a.ts for someone@example.com`),
    );
    record({ provider: 'openai', model: `gpt-x ${PLAIN_SECRET}`, status: 200, durationMs: 9 });
  }

  const all = { sections: [...DEV_BUNDLE_SECTIONS], keybindings: true };

  it('is valid JSON with the 9 sections, in order', async () => {
    const { dev } = bundler();
    const r = await dev.exportBundle(w, { ...all, preview: true, layout: { a: 1 }, perf: {} });
    expect(r.path).toBeNull();
    const json = JSON.parse(r.text!) as Record<string, unknown>;
    expect(r.bytes).toBe(Buffer.byteLength(r.text!, 'utf8'));
    expect(DEV_BUNDLE_SECTIONS).toHaveLength(9);
    expect(json.sections).toEqual([...DEV_BUNDLE_SECTIONS]);
    for (const s of DEV_BUNDLE_SECTIONS) expect(json).toHaveProperty(s);
    expect(json.format).toBe('zinarix-diagnostic');
    expect(json.system).toMatchObject({ screens: 2, scales: [1.5, 1] });
    expect((json.system as { cores: number }).cores).toBeGreaterThan(0);
    expect(json.flags).toEqual({ perfOverlay: true });
    expect(Array.isArray(json.log)).toBe(true);
  });

  it('a fake key planted in preferences, log and requests is nowhere in it', async () => {
    plant();
    const { dev } = bundler();
    const r = await dev.exportBundle(w, {
      ...all,
      preview: true,
      layout: { note: FAKE_KEY },
      perf: { [`k ${PLAIN_SECRET}`]: 1 },
    });
    const text = r.text!;
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain(PLAIN_SECRET);
    // The planted lines are there, hidden: the log section is not just empty.
    expect(text).toContain('auth failed with [REDACTADO]');
    const json = JSON.parse(text) as { errors: { msg: string }[]; requests: unknown[] };
    expect(json.errors.some((e) => e.msg.includes('auth failed'))).toBe(true);
    expect(json.requests).toHaveLength(1);
    expect(text).toContain('"HARMLESS_NAME": "•••"');
  });

  it('requests keep their numbers (the closed list of F7.4.5, not masked by name)', async () => {
    record({ provider: 'ollama', model: 'm', status: 200, inputTokens: 12, outputTokens: 34 });
    const { dev } = bundler();
    const json = JSON.parse(
      (await dev.exportBundle(w, { sections: ['requests'], keybindings: false, preview: true }))
        .text!,
    ) as { requests: Record<string, unknown>[] };
    expect(json.requests[0]).toMatchObject({
      provider: 'ollama',
      inputTokens: 12,
      outputTokens: 34,
    });
  });

  it('keeps only the folder name of project paths, hides home and e-mail addresses', async () => {
    plant();
    const { dev } = bundler();
    const text = (await dev.exportBundle(w, { ...all, preview: true })).text!;
    expect(text).not.toContain('secret-plan');
    expect(text).not.toContain('code' + (process.platform === 'win32' ? '\\\\' : '/') + 'my-app');
    expect(text).toContain('<my-app>/…');
    expect(text).not.toContain('someone@example.com');
    expect(text).toContain('•••@•••');
    expect(text.toLowerCase()).not.toContain(JSON.stringify(HOME).slice(1, -1).toLowerCase());
  });

  it('scrubText: a folder alone, a path inside, any separator and case', () => {
    expect(scrubText(`at ${ROOT}`, [ROOT], '')).toBe('at <my-app>');
    expect(scrubText(`${ROOT}/src/x.ts:3:1 boom`, [ROOT], '')).toBe('<my-app>/… boom');
    expect(scrubText(`${ROOT.toUpperCase().replace(/\\/g, '/')}/a`, [ROOT], '')).toBe('<my-app>/…');
    expect(scrubText('mail me: a.b+c@mail.example.org', [], '')).toBe('mail me: •••@•••');
    expect(scrubText('@omni/security and react@18.2.0', [], '')).toBe(
      '@omni/security and react@18.2.0',
    );
  });

  it('leaves out keybindings when "incluir atajos" is off, and unchosen sections', async () => {
    const { dev } = bundler();
    const withKeys = JSON.parse(
      (await dev.exportBundle(w, { sections: ['prefs'], keybindings: true, preview: true })).text!,
    ) as Record<string, Record<string, unknown>>;
    expect(withKeys.prefs!.keybindings).toEqual({ 'chat.send': 'ctrl+enter' });
    const json = JSON.parse(
      (await dev.exportBundle(w, { sections: ['prefs'], keybindings: false, preview: true })).text!,
    ) as Record<string, Record<string, unknown>>;
    expect(json.prefs).not.toHaveProperty('keybindings');
    expect(json.prefs).not.toHaveProperty('flags');
    expect(json.sections).toEqual(['prefs']);
    for (const s of DEV_BUNDLE_SECTIONS.filter((x) => x !== 'prefs'))
      expect(json).not.toHaveProperty(s);
  });

  it('saves one zinarix-diagnostico-<fecha>.json where the user chose', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'zs-bundle-')), 'out.json');
    const { dev, saved } = bundler({ save: file });
    const r = await dev.exportBundle(w, all);
    expect(saved).toEqual([bundleFileName()]);
    expect(saved[0]).toMatch(/^zinarix-diagnostico-\d{4}-\d{2}-\d{2}\.json$/);
    expect(r.path).toBe(file);
    const text = readFileSync(file, 'utf8');
    expect(r.bytes).toBe(Buffer.byteLength(text, 'utf8'));
    expect((JSON.parse(text) as { sections: string[] }).sections).toHaveLength(9);
    expect(text).not.toContain(FAKE_KEY);
  });

  it('cancelling writes nothing; no sections or the mode off refuse', async () => {
    const { dev } = bundler({ save: null });
    expect(await dev.exportBundle(w, all)).toEqual({ path: null, bytes: 0 });
    await expect(dev.exportBundle(w, { sections: [], keybindings: true })).rejects.toThrow();
    const off = bundler({ save: 'never.json', mode: { value: false } });
    await expect(off.dev.exportBundle(w, { ...all, preview: true })).rejects.toThrow(DEV_MODE_OFF);
    expect(off.saved).toEqual([]);
  });

  it('buildBundle: a section that cannot be read says so and the rest still goes', () => {
    const text = buildBundle({
      sections: ['about', 'system'],
      keybindings: false,
      about: () => {
        throw new Error('no about');
      },
      prefs: () => DEFAULT_PREFS,
      requests: () => [],
      errors: () => [],
      log: () => [],
      system: () => ({ screens: 1, scales: [1], totalMemory: 1, cores: 1 }),
      roots: [],
      home: '',
    });
    const json = JSON.parse(text) as Record<string, unknown>;
    expect(json.about).toEqual({ error: 'no about' });
    expect(json.system).toEqual({ screens: 1, scales: [1], totalMemory: 1, cores: 1 });
  });
});
