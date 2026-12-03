/**
 * 4.4a: the ACP client (main/acp.ts) against a fake ACP agent that speaks the real protocol
 * over stdio (test/fixtures/acp/fake-agent.mjs), with the real Agents board hub: sessions,
 * streamed text, plan and modes, permissions answered from the board (mapped to the agent's
 * options) and from the session view, files read and written only inside the project (with
 * the diff, the list of changes and "Deshacer"), terminals, cancel, log in, and the pure part
 * (shared/acp.ts).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsBoardHub } from '../src/main/agentsBoard';
import { AcpClient, AcpPeer, insideRoots } from '../src/main/acp';
import {
  ACP_AGENTS,
  applyUpdate,
  boardTool,
  emptySession,
  mergeAgents,
  pickOption,
  sessionOfRequest,
  type AcpAgentDef,
  type AcpSessionView,
} from '../src/shared/acp';

const FAKE = join(__dirname, 'fixtures', 'acp', 'fake-agent.mjs');

let dir: string;
let client: AcpClient;
let hub: AgentsBoardHub;
let views: Map<string, AcpSessionView>;
let writes: string[];

function setup(env?: Record<string, string>) {
  views = new Map();
  writes = [];
  const box: { c?: AcpClient } = {};
  hub = new AgentsBoardHub({
    throttleMs: 0,
    controls: {
      chats: {
        abort: (rid) => box.c!.abort(rid),
        decide: (rid, call, d) => void box.c!.decide(rid, call, d),
      },
    },
  });
  const agent: AcpAgentDef = {
    id: 'fake',
    name: 'Agente falso',
    command: 'node',
    args: [FAKE],
    ...(env ? { env } : {}),
  };
  client = new AcpClient({
    agents: () => [agent, ...mergeAgents([])],
    board: hub,
    onSession: (v) => views.set(v.id, v),
    onWrite: (w) => writes.push(w.path),
    which: (c) => (c === 'node' ? process.execPath : undefined),
    throttleMs: 0,
    version: 'test',
  });
  box.c = client;
}

async function until<T>(f: () => T | undefined | false, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const view = (id: string) => views.get(id)!;
const agentText = (id: string) =>
  view(id)
    .items.filter((i) => i.kind === 'agent')
    .map((i) => (i as { text: string }).text)
    .join('|');
const card = (id: string) => hub.cards().find((c) => c.acp === id);
/** The session's card once an approval waits on it. */
const waitingCard = (id: string) => {
  const c = card(id);
  return c?.approvals.length ? c : undefined;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zs-acp-'));
  writeFileSync(join(dir, 'README.md'), 'uno\ndos\ntres\ncuatro\n');
  writeFileSync(join(dir, 'a.txt'), 'hola\n');
  mkdirSync(join(dir, '.git'));
});

afterEach(async () => {
  client?.dispose();
  hub?.dispose();
  // Windows: the agent's process ends a moment later and holds its folder until then.
  rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 100 });
});

describe('ACP client with a fake agent', () => {
  it('starts a session, streams text, plan, modes and commands, and shows a card on the board', async () => {
    setup();
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'hola' });
    await until(
      () =>
        view(id)?.state === 'idle' && agentText(id).includes('falso') && view(id).commands.length,
    );
    const v = view(id);
    expect(agentText(id)).toBe('Hola, soy el agente falso.');
    expect(v.items[0]).toEqual({ kind: 'user', text: 'hola' });
    expect(v.items.some((i) => i.kind === 'thought')).toBe(true);
    expect(v.items.find((i) => i.kind === 'plan')).toMatchObject({
      entries: [{ content: 'Saludar', status: 'completed' }, { content: 'Esperar' }],
    });
    expect(v.title).toBe('Saludo de prueba');
    expect(v.agentInfo).toEqual({ name: 'Agente ACP falso', version: '1.0.0' });
    expect(v.images).toBe(true);
    expect(v.modes?.current).toBe('ask');
    expect(v.commands).toEqual([{ name: 'revisar', description: 'Revisa el código' }]);
    expect(v.stopReason).toBe('end_turn');
    // The board: one card for the session, finished without files → done.
    const c = await until(() => card(id));
    expect(c).toMatchObject({
      kind: 'chat',
      state: 'done',
      model: 'acp/Agente falso',
      folder: dir,
    });
    expect(c.title).toContain('Agente falso');

    await client.setMode(id, 'code');
    await until(() => view(id).modes?.current === 'code');
    await expect(client.setMode(id, 'nope')).rejects.toThrow(/no existe/);

    // A second message is the same card.
    await client.prompt(id, 'algo más');
    await until(() => agentText(id).includes('Eco: algo más') && view(id).state === 'idle');
    expect(hub.cards().filter((x) => x.acp === id)).toHaveLength(1);
  });

  it('asks permission on the board with the diff, writes inside the project and can undo', async () => {
    setup();
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'edita a.txt' });
    // The approval waits on the board card and in the session view.
    const c = await until(() => {
      const x = card(id);
      return x?.state === 'waiting' && x.approvals.length ? x : undefined;
    });
    expect(c.approvals[0]).toMatchObject({ id: 'edit-1', name: 'edit_file' });
    expect(c.approvals[0]!.detail).toContain('a.txt');
    expect(c.approvals[0]!.noAlways).toBeUndefined(); // the agent offers "allow always"
    const p = view(id).permissions[0]!;
    expect(p.diffs[0]).toEqual({
      path: join(dir, 'a.txt'),
      oldText: 'hola\n',
      newText: 'hola\nlínea nueva del agente\n',
    });
    expect(p.options.map((o) => o.kind)).toEqual(['allow_once', 'allow_always', 'reject_once']);
    expect(view(id).state).toBe('waiting');
    // Nothing written yet.
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hola\n');

    // "Siempre" on the board → the agent's allow_always option.
    hub.approve(c.id, 'edit-1', 'always');
    await until(() => view(id).state === 'idle');
    expect(agentText(id)).toBe('Listo (yes-all).');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hola\nlínea nueva del agente\n');
    expect(writes).toEqual([join(dir, 'a.txt')]);
    expect(view(id).changes).toEqual([
      expect.objectContaining({ path: join(dir, 'a.txt'), added: 1, removed: 0, created: false }),
    ]);
    const tool = view(id).items.find((i) => i.kind === 'tool');
    expect(tool).toMatchObject({ id: 'edit-1', status: 'completed', toolKind: 'edit' });
    // Changed files → "Para revisar", like a chat of Zinarix's own agent.
    expect(card(id)).toMatchObject({ state: 'review', files: 1, approvals: [] });

    // A new file, then "Deshacer" removes it; the edited one goes back.
    // prompt() resolves when the turn ends: here the turn waits for the approval below.
    const turn2 = client.prompt(id, 'edita nuevo/b.txt');
    const c2 = await until(() => waitingCard(id));
    hub.approve(c2.id, 'edit-1', 'approve');
    await turn2;
    expect(existsSync(join(dir, 'nuevo', 'b.txt'))).toBe(true);
    expect(agentText(id)).toContain('Listo (yes).');
    expect(view(id).changes.find((x) => x.path.endsWith('b.txt'))?.created).toBe(true);
    await client.revert(id, join(dir, 'nuevo', 'b.txt'));
    expect(existsSync(join(dir, 'nuevo', 'b.txt'))).toBe(false);
    await client.revert(id, join(dir, 'a.txt'));
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hola\n');
    expect(view(id).changes.every((x) => x.reverted)).toBe(true);
    await expect(client.revert(id, join(dir, 'a.txt'))).rejects.toThrow(/no tiene cambios/);
  });

  it('a rejected permission does not write, and undo refuses when the file changed later', async () => {
    setup();
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'edita a.txt' });
    const c = await until(() => waitingCard(id));
    hub.approve(c.id, 'edit-1', 'deny');
    await until(() => view(id).state === 'idle');
    expect(agentText(id)).toBe('No lo cambié.');
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('hola\n');
    expect(card(id)).toMatchObject({ state: 'done', files: 0 });

    // The exact option from the session view.
    const turn2 = client.prompt(id, 'edita a.txt');
    await until(() => view(id).permissions.length);
    client.answer(id, 'edit-1', 'yes');
    await turn2;
    expect(agentText(id)).toContain('Listo (yes)');
    writeFileSync(join(dir, 'a.txt'), 'el usuario lo cambió\n');
    await expect(client.revert(id, join(dir, 'a.txt'))).rejects.toThrow(/cambió después/);
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('el usuario lo cambió\n');
  });

  it('runs a command in a terminal and reports its cost', async () => {
    setup();
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'corre' });
    const c = await until(() => waitingCard(id));
    expect(c.approvals[0]).toMatchObject({ name: 'run_command', noAlways: true });
    expect(c.approvals[0]!.detail).toContain("console.log('hola desde la terminal')");
    // No "always" option from this agent: the board refuses it.
    expect(() => hub.approve(c.id, 'run-1', 'always')).toThrow();
    hub.approve(c.id, 'run-1', 'approve');
    await until(() => view(id).state === 'idle');
    expect(agentText(id)).toBe('Salida: hola desde la terminal (código 3)');
    const term = Object.values(view(id).terminals)[0]!;
    expect(term).toMatchObject({ running: false, exitCode: 3 });
    expect(term.output).toContain('hola desde la terminal');
    expect(view(id).usage).toEqual({
      used: 1200,
      size: 200000,
      cost: { amount: 0.02, currency: 'USD' },
    });
    expect(card(id)?.usd).toBeCloseTo(0.02);
  });

  it('never reads outside the project nor writes into .git', async () => {
    setup();
    writeFileSync(join(tmpdir(), 'zs-acp-outside.txt'), 'secreto');
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'fuera' });
    await until(() => view(id)?.state === 'idle' && agentText(id));
    expect(agentText(id)).toMatch(/^rechazado: .*solo deja leer dentro de la carpeta/);
    expect(agentText(id)).toMatch(/rechazado: .*\.git/);
    expect(existsSync(join(dir, '.git', 'config'))).toBe(false);
    // Lines 2–3 with line / limit.
    await client.prompt(id, 'lee');
    await until(() => agentText(id).includes('[dos\ntres]'));
  });

  it('"Detener" on the board cancels the turn and answers the waiting permission "cancelled"', async () => {
    setup();
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'espera' });
    const c = await until(() => waitingCard(id));
    expect(c.approvals[0]).toMatchObject({ name: 'delete_file', risk: 'medium' });
    hub.stop(c.id);
    await until(() => view(id).state === 'idle');
    expect(agentText(id)).toBe('permiso: cancelled');
    expect(view(id).stopReason).toBe('cancelled');
    expect(view(id).permissions).toEqual([]);
    expect(card(id)).toMatchObject({ state: 'done', note: 'cancelled', approvals: [] });
    // The session is still usable.
    await client.prompt(id, 'otra');
    await until(() => agentText(id).includes('Eco: otra'));
  });

  it('logs in when the agent asks for it, and queues the first message', async () => {
    setup({ FAKE_ACP_AUTH: '1' });
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1, prompt: 'hola' });
    await until(() => view(id)?.state === 'auth');
    expect(view(id).authMethods).toEqual([
      { id: 'fake-login', name: 'Iniciar sesión de prueba', description: 'Siempre funciona' },
    ]);
    expect(view(id).error).toMatch(/iniciar sesión/);
    await client.authenticate(id, 'fake-login');
    await until(() => agentText(id).includes('falso') && view(id).state === 'idle');
  });

  it('reports an agent that is not installed and one that crashes', async () => {
    setup();
    const id = client.start({ agentId: 'junie', cwd: dir, windowId: 1 });
    await until(() => view(id)?.state === 'failed');
    expect(view(id).error).toMatch(/No se encontró `junie`.*junie-cli/);

    const id2 = client.start({ agentId: 'fake', cwd: dir, windowId: 1 });
    await until(() => view(id2)?.state === 'idle');
    // Kill the agent: the session fails with the reason, the board card too.
    const turn = client.prompt(id2, 'espera');
    await until(() => view(id2).permissions.length);
    client.close(id2);
    await turn;
    expect(view(id2).state).toBe('closed');
    expect(() => client.start({ agentId: 'nadie', cwd: dir, windowId: 1 })).toThrow(/No conozco/);
    expect(() => client.start({ agentId: 'fake', cwd: join(dir, 'no'), windowId: 1 })).toThrow(
      /carpeta/,
    );
  });

  it('says what the agent needs when session/new fails with a plain error (4.4b: goose)', async () => {
    setup({ FAKE_ACP_SESSION_ERROR: '1' });
    const id = client.start({ agentId: 'fake', cwd: dir, windowId: 1 });
    await until(() => view(id)?.state === 'failed');
    expect(view(id).error).toBe(
      'Agente falso no abrió la sesión (Internal error). Lo que pide: Iniciar sesión de prueba: Siempre funciona',
    );
  });
});

describe('ACP pure parts', () => {
  it('knows the five agents and merges the user’s', () => {
    expect(ACP_AGENTS.map((a) => a.id)).toEqual([
      'claude-code',
      'codex',
      'gemini',
      'junie',
      'opencode',
    ]);
    const list = mergeAgents([
      { id: 'gemini', command: 'C:/bin/gemini.exe', args: ['--acp'] },
      {
        id: 'mi-agente',
        name: 'Mío',
        command: 'mi-agente',
        args: ['acp'],
        env: { X: '1', 'bad key': 'y' },
      },
      { id: 'Bad Id!', command: 'x' },
      { id: 'sin-comando' },
    ]);
    expect(list.find((a) => a.id === 'gemini')).toMatchObject({
      name: 'Gemini CLI',
      command: 'C:/bin/gemini.exe',
      custom: true,
    });
    expect(list.find((a) => a.id === 'mi-agente')).toEqual({
      id: 'mi-agente',
      name: 'Mío',
      command: 'mi-agente',
      args: ['acp'],
      env: { X: '1' },
      custom: true,
    });
    expect(list).toHaveLength(6);
  });

  it('maps board answers to the agent’s options', () => {
    const all = [
      { optionId: 'a', name: 'A', kind: 'allow_once' as const },
      { optionId: 'b', name: 'B', kind: 'allow_always' as const },
      { optionId: 'c', name: 'C', kind: 'reject_always' as const },
    ];
    expect(pickOption(all, 'approve')?.optionId).toBe('a');
    expect(pickOption(all, 'always')?.optionId).toBe('b');
    expect(pickOption(all, 'deny')?.optionId).toBe('c');
    expect(pickOption([all[1]!], 'approve')?.optionId).toBe('b');
    expect(pickOption([all[0]!], 'always')).toBeUndefined();
    expect(sessionOfRequest('acp:acp3:7')).toBe('acp3');
    expect(sessionOfRequest('mcpx:1:2')).toBeUndefined();
    expect(
      boardTool({ title: 'x', toolKind: 'execute', command: 'npm test', locations: [], diffs: [] }),
    ).toEqual({
      name: 'run_command',
      args: { command: 'npm test' },
    });
    expect(
      boardTool({ title: 'Edit', toolKind: 'edit', locations: ['/p/a.ts:3'], diffs: [] }).args,
    ).toEqual({ path: '/p/a.ts' });
  });

  it('folds updates and ignores unknown ones', () => {
    let s = emptySession({
      id: 'x',
      agent: { id: 'a', name: 'A' },
      cwd: '/p',
      windowId: 1,
      now: 0,
    });
    s = applyUpdate(
      s,
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'a' } },
      1,
    );
    s = applyUpdate(
      s,
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'b' } },
      2,
    );
    s = applyUpdate(
      s,
      { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Leer', kind: 'read' },
      3,
    );
    s = applyUpdate(
      s,
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'ok' } }],
      },
      4,
    );
    const same = applyUpdate(s, { sessionUpdate: 'something_new', x: 1 }, 5);
    expect(same).toBe(s);
    expect(s.items).toEqual([
      { kind: 'agent', text: 'ab' },
      expect.objectContaining({
        kind: 'tool',
        id: 't',
        title: 'Leer',
        status: 'completed',
        text: 'ok',
      }),
    ]);
  });

  it('the JSON-RPC peer survives log lines and split messages', async () => {
    const out: string[] = [];
    const peer = new AcpPeer((l) => out.push(l), {
      request: async (m) => ({ echo: m }),
      notification: () => undefined,
    });
    const p = peer.request('ping', {});
    const sent = JSON.parse(out[0]!) as { id: number };
    peer.feed('not json\n{"jsonrpc":"2.0","id":');
    peer.feed(`${sent.id},"result":{"ok":true}}\n`);
    await expect(p).resolves.toEqual({ ok: true });
    peer.feed('{"jsonrpc":"2.0","id":"x","method":"fs/hi","params":{}}\n');
    await until(() => out.length > 1);
    expect(JSON.parse(out[1]!)).toEqual({ jsonrpc: '2.0', id: 'x', result: { echo: 'fs/hi' } });
    const q = peer.request('later', {});
    peer.close(new Error('gone'));
    await expect(q).rejects.toThrow('gone');
    expect(insideRoots(join(dir, 'a'), [dir])).toBe(true);
    expect(insideRoots(`${dir}-otro/a`, [dir])).toBe(false);
    expect(insideRoots('relativo/a', [dir])).toBe(false);
  });
});
