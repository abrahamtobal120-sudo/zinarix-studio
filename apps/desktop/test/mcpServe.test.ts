/**
 * 4.2a: Zinarix as an MCP server. An MCP client of the official SDK
 * (@modelcontextprotocol/sdk) starts the real `omni mcp` (apps/cli/dist) on stdio; the app's
 * side is the real bridge (McpBridgeServer), the real Agent (callExternal: same checks and
 * approval cards as its own agent) and the real Agents board, where the test answers the
 * approvals like the user would.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { bridgeFile, readBridgeInfo, type OmniCore } from '@omni/core';
import { Agent, TOOLS, isReadOnlyTool, type AgentScope } from '../src/main/agent.js';
import { AgentsBoardHub } from '../src/main/agentsBoard.js';
import {
  ExternalRunner,
  McpBridgeServer,
  exposedNames,
  exposedTools,
  type BridgeConnection,
} from '../src/main/mcpServe.js';
import { Workspace } from '../src/main/workspace.js';
import { CadService } from '../src/main/cad/cad.js';

const CLI = resolve(__dirname, '../../cli/dist/index.js');

let root: string;
let home: string;
let project: string;
let agent: Agent;
let board: AgentsBoardHub;
let runner: ExternalRunner<AgentScope>;
let bridge: McpBridgeServer;
let client: Client;
let changes = 0;
const connections: BridgeConnection[][] = [];

function fakeCore(dir: string): OmniCore {
  return {
    paths: { home: dir },
    resolveModel: () => ({ provider: 'p', model: 'm' }),
    provider: () => undefined,
    models: { find: () => undefined, list: async () => ({ models: [] }) },
    connectedProviders: async () => [],
    providerConfig: async () => ({}),
  } as unknown as OmniCore;
}

const tools = () => exposedTools(TOOLS, (n) => agent.offers(n), isReadOnlyTool);

async function until<T>(f: () => T | undefined | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** The approval the board shows for the bridge (what the user sees in "Agentes"). */
const pending = () =>
  board.cards().flatMap((c) => c.approvals.map((a) => ({ card: c, approval: a })))[0];

const text = (r: unknown) =>
  ((r as { content: { type: string; text?: string }[] }).content ?? [])
    .map((c) => c.text ?? '')
    .join('\n');

beforeAll(async () => {
  // The real path: macOS's /var is a link to /private/var, and the client reports the real cwd.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'zs-mcp-serve-')));
  home = join(root, 'omni');
  project = join(root, 'proyecto');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  const ws = new Workspace(project);
  writeFileSync(join(project, 'pieza.scad'), 'cube(10);\n');
  agent = new Agent(fakeCore(join(root, 'core')), () => ws);
  agent.cad = new CadService(join(root, 'openscad.json'), null);
  board = new AgentsBoardHub({
    throttleMs: 0,
    controls: {
      chats: {
        abort: (rid) => runner.abort(rid),
        decide: (rid, call, d) => void runner.decide(rid, call, d),
      },
    },
  });
  runner = new ExternalRunner({
    agent,
    board,
    tools,
    place: (cwd) => ({ windowId: 1, folder: cwd, scope: { workspace: () => ws } }),
  });
  bridge = new McpBridgeServer({
    home,
    version: 'test',
    handlers: {
      tools: () => tools(),
      call: (conn, name, args, signal) => runner.call(conn, name, args, signal),
      onConnections: (list) => connections.push(list),
      onClose: (conn) => runner.closed(conn),
    },
  });
  client = new Client({ name: 'claude-code', version: '9.9.9' });
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    changes++;
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [CLI, 'mcp'],
      cwd: project,
      env: { ...process.env, OMNI_HOME: home, ZINARIX_MCP_RETRY_MS: '100' } as Record<
        string,
        string
      >,
      stderr: 'pipe',
    }),
  );
}, 30000);

afterAll(async () => {
  await client?.close().catch(() => {});
  await bridge?.stop().catch(() => {});
  board?.dispose();
  rmSync(root, { recursive: true, force: true });
});

describe('4.2a white list', () => {
  it('exposes browser, video, CAD, Godot, Blender, Docker, search and mail, and nothing else', () => {
    const names = exposedNames(TOOLS);
    for (const n of [
      'browser_open',
      'video_state',
      'cad_render',
      'godot_run',
      'blender_model',
      'docker_ps',
      'semantic_search',
      'docs_search',
      'web_fetch',
      'mail_list',
      'mail_send',
    ])
      expect(names.has(n), n).toBe(true);
    for (const n of [
      'run_command',
      'write_file',
      'edit_file',
      'apply_patch',
      'computer_click',
      'blender_script',
      'delegate_to_ai',
      'set_env_var',
      'supabase_query',
    ])
      expect(names.has(n), n).toBe(false);
    const list = tools();
    const docker = list.find((t) => t.name === 'docker_ps')!;
    const run = list.find((t) => t.name === 'docker_run')!;
    expect(docker.inputSchema.type).toBe('object');
    expect(run.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(list.find((t) => t.name === 'mail_list')!.annotations).toMatchObject({
      readOnlyHint: true,
    });
  });
});

describe('4.2a omni mcp with an MCP client of the SDK', () => {
  it('without the app it offers only zinarix_status, which says how to turn it on', async () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'zinarix-studio' });
    expect(client.getServerCapabilities()?.tools).toMatchObject({ listChanged: true });
    const r = await client.listTools();
    expect(r.tools.map((t) => t.name)).toEqual(['zinarix_status']);
    const s = await client.callTool({ name: 'zinarix_status', arguments: {} });
    expect(s.isError).toBe(true);
    expect(text(s)).toMatch(/Exponer Zinarix por MCP/);
    const d = await client.callTool({ name: 'docker_ps', arguments: {} });
    expect(d.isError).toBe(true);
  });

  it('when the app starts listening the list changes and has the white list', async () => {
    const before = changes;
    await bridge.start();
    const info = readBridgeInfo(home)!;
    expect(info.token).toMatch(/^[0-9a-f]{64}$/);
    if (process.platform === 'win32') expect(info.path).toMatch(/^\\\\\.\\pipe\\zinarix-mcp-/);
    await until(() => changes > before);
    const r = await client.listTools();
    const names = r.tools.map((t) => t.name);
    expect(names).toContain('cad_info');
    expect(names).toContain('docker_run');
    expect(names).toContain('browser_open');
    expect(names).not.toContain('run_command');
    expect(names).not.toContain('zinarix_status');
    // The connection carries the MCP client's own name and the folder it works in.
    const conn = await until(() => bridge.connections()[0]);
    expect(conn.client).toEqual({ name: 'claude-code', version: '9.9.9' });
    expect(resolve(conn.cwd).toLowerCase()).toBe(resolve(project).toLowerCase());
  });

  it('a read-only tool runs without asking and shows on the board as a card of its own', async () => {
    const r = await client.callTool({ name: 'cad_info', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/<untrusted source="tool:cad_info">/);
    expect(text(r)).toMatch(/caja/);
    expect(text(r)).toMatch(/pieza\.scad/);
    const card = board.cards().find((c) => c.title === 'Claude Code (MCP)');
    expect(card).toBeDefined();
    expect(card!.state).toBe('done');
    expect(card!.folder).toBe(project);
    expect(card!.approvals).toEqual([]);
    // An agent of another program: no chat of it to open on the board.
    expect(card!.conversationId).toBeUndefined();
  });

  it('an action that changes something waits for the user on the board; denied, it does not run', async () => {
    const call = client.callTool({
      name: 'docker_run',
      arguments: { image: 'alpine:3', name: 'zs-mcp-test', command: ['true'] },
    });
    const p = await until(pending);
    expect(p.approval.name).toBe('docker_run');
    expect(p.card.state).toBe('waiting');
    expect(board.pending()).toBe(1);
    board.approve(p.card.id, p.approval.id, 'deny');
    const r = await call;
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/denied/);
    expect(board.pending()).toBe(0);
  });

  it('reading mail asks too; "Siempre" covers the rest of the connection', async () => {
    const first = client.callTool({ name: 'mail_accounts', arguments: {} });
    const p = await until(pending);
    expect(p.approval.name).toBe('mail_accounts');
    expect(p.approval.noAlways).toBeFalsy();
    board.approve(p.card.id, p.approval.id, 'always');
    await first;
    // Approved: the second read does not ask (no mail is set up here, so it says so).
    const second = await client.callTool({ name: 'mail_folders', arguments: {} });
    expect(text(second)).not.toMatch(/denied/);
    expect(board.pending()).toBe(0);
  });

  it('mail_send asks every time and offers no "Siempre"', async () => {
    const call = client.callTool({
      name: 'mail_send',
      arguments: { to: 'a@b.c', subject: 'Hola', text: 'Prueba' },
    });
    const p = await until(pending);
    expect(p.approval.name).toBe('mail_send');
    expect(p.approval.noAlways).toBe(true);
    expect(() => board.approve(p.card.id, p.approval.id, 'always')).toThrow(/Siempre/);
    board.approve(p.card.id, p.approval.id, 'deny');
    expect((await call).isError).toBe(true);
  });

  it('a tool outside the white list is refused, even by name', async () => {
    const r = await client.callTool({ name: 'run_command', arguments: { command: 'whoami' } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/does not offer/);
  });

  it('a call the client cancels drops its pending approval', async () => {
    const ctrl = new AbortController();
    const call = client
      .callTool({ name: 'docker_pull', arguments: { image: 'alpine:3' } }, undefined, {
        signal: ctrl.signal,
      })
      .catch((e: unknown) => e);
    await until(pending);
    ctrl.abort();
    await call;
    await until(() => board.pending() === 0);
  });

  it('"Detener" on the board stops a call that waits for approval', async () => {
    const call = client.callTool({ name: 'docker_pull', arguments: { image: 'alpine:3' } });
    const p = await until(pending);
    board.stop(p.card.id);
    const r = await call;
    expect(r.isError).toBe(true);
    await until(() => board.pending() === 0);
  });

  it('a wrong token is refused and the connection closed', async () => {
    const info = readBridgeInfo(home)!;
    const answer = await new Promise<string>((done) => {
      const s = connect(info.path);
      let buf = '';
      s.on('data', (d) => (buf += d.toString()));
      s.on('close', () => done(buf));
      s.on('connect', () =>
        s.write(
          JSON.stringify({ id: 1, method: 'hello', params: { token: 'x'.repeat(64) } }) + '\n',
        ),
      );
    });
    expect(JSON.parse(answer.trim())).toEqual({ id: 1, error: { message: 'refused' } });
    // Nothing that skips the hello gets through either.
    const skip = await new Promise<string>((done) => {
      const s = connect(info.path);
      let buf = '';
      s.on('data', (d) => (buf += d.toString()));
      s.on('close', () => done(buf));
      s.on('connect', () => s.write(JSON.stringify({ id: 7, method: 'tools/list' }) + '\n'));
    });
    expect(skip).toMatch(/refused/);
    expect(bridge.connections()).toHaveLength(1);
  });

  it('when the app stops, the file goes, the list changes and only zinarix_status is left', async () => {
    const before = changes;
    await bridge.stop();
    expect(existsSync(bridgeFile(home))).toBe(false);
    await until(() => changes > before);
    const r = await client.listTools();
    expect(r.tools.map((t) => t.name)).toEqual(['zinarix_status']);
    const s = await client.callTool({ name: 'zinarix_status', arguments: {} });
    expect(text(s)).toMatch(/Exponer Zinarix por MCP/);
    // And it comes back by itself when the app listens again.
    const again = changes;
    await bridge.start();
    await until(() => changes > again);
    expect((await client.listTools()).tools.length).toBeGreaterThan(20);
    expect(JSON.parse(readFileSync(bridgeFile(home), 'utf8')).pid).toBe(process.pid);
  });
});
