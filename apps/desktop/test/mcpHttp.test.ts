/**
 * 4.2b: Zinarix as an MCP server over local HTTP with a token. Raw requests check the door
 * (401 without the token, 403 for other hosts and origins, sessions); an MCP client of the
 * official SDK (@modelcontextprotocol/sdk, Streamable HTTP) with the token then lists and calls
 * the tools against the real HTTP server, the real Agent and the real Agents board, where the
 * test answers the approvals like the user would. Also the editable white list.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import type { OmniCore } from '@omni/core';
import { Agent, TOOLS, isReadOnlyTool, type AgentScope } from '../src/main/agent.js';
import { AgentsBoardHub } from '../src/main/agentsBoard.js';
import {
  ExternalRunner,
  exposedNames,
  exposedTools,
  serveCandidates,
  type ServeListEdit,
} from '../src/main/mcpServe.js';
import {
  MCP_HTTP_FILE,
  McpHttpServer,
  httpToken,
  loopbackHost,
  loopbackOrigin,
} from '../src/main/mcpHttp.js';
import { Workspace } from '../src/main/workspace.js';
import { CadService } from '../src/main/cad/cad.js';

let root: string;
let home: string;
let project: string;
let agent: Agent;
let board: AgentsBoardHub;
let runner: ExternalRunner<AgentScope>;
let server: McpHttpServer;
let client: Client;
let token: string;
let changes = 0;
let edit: ServeListEdit = { on: [], off: [] };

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

const tools = () => exposedTools(TOOLS, (n) => agent.offers(n), isReadOnlyTool, edit);

async function until<T>(f: () => T | undefined | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const pending = () =>
  board.cards().flatMap((c) => c.approvals.map((a) => ({ card: c, approval: a })))[0];

const text = (r: unknown) =>
  ((r as { content: { type: string; text?: string }[] }).content ?? [])
    .map((c) => c.text ?? '')
    .join('\n');

/** A raw HTTP request (Host and Origin can be anything here, unlike fetch). */
function raw(
  o: { method?: string; headers?: Record<string, string>; body?: unknown; path?: string } = {},
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = request(
      {
        host: '127.0.0.1',
        port: server.port,
        path: o.path ?? '/mcp',
        method: o.method ?? 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...o.headers,
        },
      },
      (res) => {
        let body = '';
        res.on('data', (d) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

const init = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'curl', version: '1' },
  },
};
const list = { jsonrpc: '2.0', id: 2, method: 'tools/list' };

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'zs-mcp-http-'));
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
    place: () => ({ windowId: 1, folder: project, scope: { workspace: () => ws } }),
  });
  server = new McpHttpServer({
    home,
    version: 'test',
    port: 0,
    handlers: {
      tools: () => tools(),
      call: (conn, name, args, signal) => runner.call(conn, name, args, signal),
      onClose: (conn) => runner.closed(conn),
    },
  });
  await server.start();
  token = httpToken(home);
}, 30000);

afterAll(async () => {
  await client?.close().catch(() => {});
  await server?.stop().catch(() => {});
  board?.dispose();
  rmSync(root, { recursive: true, force: true });
});

describe('4.2b pure parts', () => {
  it('only loopback hosts and origins', () => {
    expect(loopbackHost('127.0.0.1:47821')).toBe(true);
    expect(loopbackHost('localhost:1')).toBe(true);
    expect(loopbackHost('[::1]:47821')).toBe(true);
    expect(loopbackHost('evil.example:47821')).toBe(false);
    expect(loopbackHost('127.0.0.1.evil.example')).toBe(false);
    expect(loopbackHost(undefined)).toBe(false);
    expect(loopbackOrigin(undefined)).toBe(true);
    expect(loopbackOrigin('http://localhost:6274')).toBe(true);
    expect(loopbackOrigin('https://evil.example')).toBe(false);
    expect(loopbackOrigin('null')).toBe(false);
  });

  it('the token is kept between runs, only for this user, and renewing changes it', () => {
    const file = join(home, MCP_HTTP_FILE);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(httpToken(home)).toBe(token);
    expect(JSON.parse(readFileSync(file, 'utf8')).token).toBe(token);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
  });

  it('the white list is editable: defaults off, optional groups on, never the dangerous ones', () => {
    const groups = serveCandidates(TOOLS).map((g) => g.group);
    expect(groups.slice(0, 7)).toEqual([
      'browser',
      'video',
      'cad',
      'game',
      'docker',
      'mail',
      'search',
    ]);
    expect(groups).toContain('image');
    expect(groups).toContain('notebook');
    for (const g of ['code', 'computer', 'system', 'cloud', 'security'])
      expect(groups, g).not.toContain(g);
    const all = serveCandidates(TOOLS).flatMap((g) => g.tools.map((t) => t.name));
    for (const n of [
      'run_command',
      'write_file',
      'computer_click',
      'blender_script',
      'supabase_query',
    ])
      expect(all, n).not.toContain(n);
    const base = exposedNames(TOOLS);
    expect(base.has('image_info')).toBe(false);
    const edited = exposedNames(TOOLS, {
      on: ['image_info', 'run_command', 'write_file'],
      off: ['mail_send', 'docker_prune'],
    });
    expect(edited.has('image_info')).toBe(true);
    expect(edited.has('mail_send')).toBe(false);
    expect(edited.has('docker_prune')).toBe(false);
    // "on" cannot reach past the candidates.
    expect(edited.has('run_command')).toBe(false);
    expect(edited.has('write_file')).toBe(false);
    expect(edited.size).toBe(base.size + 1 - 2);
  });
});

describe('4.2b the door: token, host, origin and sessions', () => {
  it('without the token it answers 401 (and lists nothing)', async () => {
    const r = await raw({ body: init });
    expect(r.status).toBe(401);
    expect(r.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(JSON.parse(r.body).error.message).toMatch(/Unauthorized/);
    expect(r.body).not.toMatch(/cad_info/);
    const l = await raw({ body: list });
    expect(l.status).toBe(401);
    const g = await raw({ method: 'GET', headers: { accept: 'text/event-stream' } });
    expect(g.status).toBe(401);
  });

  it('a wrong token (or another scheme) is 401 too', async () => {
    for (const auth of [`Bearer ${'0'.repeat(64)}`, `Bearer ${token}x`, `Basic ${token}`, token]) {
      const r = await raw({ headers: { authorization: auth }, body: init });
      expect(r.status, auth.slice(0, 12)).toBe(401);
    }
  });

  it('another host name or a web page of another origin gets 403, even with the token', async () => {
    const auth = { authorization: `Bearer ${token}` };
    expect((await raw({ headers: { ...auth, host: 'evil.example' }, body: init })).status).toBe(
      403,
    );
    expect(
      (await raw({ headers: { ...auth, origin: 'https://evil.example' }, body: init })).status,
    ).toBe(403);
    expect((await raw({ headers: auth, body: init, path: '/otra' })).status).toBe(404);
  });

  it('with the token: initialize gives a session, and tools/list needs it', async () => {
    const auth = { authorization: `Bearer ${token}` };
    const r = await raw({ headers: auth, body: init });
    expect(r.status).toBe(200);
    const sid = r.headers['mcp-session-id'] as string;
    expect(sid).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(r.body).result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: 'zinarix-studio' },
    });
    expect((await raw({ headers: auth, body: list })).status).toBe(400);
    expect((await raw({ headers: { ...auth, 'mcp-session-id': 'nope' }, body: list })).status).toBe(
      404,
    );
    const h = { ...auth, 'mcp-session-id': sid };
    const n = await raw({
      headers: h,
      body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(n.status).toBe(202);
    const l = await raw({ headers: h, body: list });
    expect(l.status).toBe(200);
    const names = (JSON.parse(l.body).result.tools as { name: string }[]).map((t) => t.name);
    expect(names).toContain('cad_info');
    expect(names).not.toContain('run_command');
    expect(
      (await raw({ method: 'GET', headers: { ...h, accept: 'application/json' } })).status,
    ).toBe(405);
    expect((await raw({ method: 'DELETE', headers: h })).status).toBe(204);
    expect((await raw({ headers: h, body: list })).status).toBe(404);
  });
});

describe('4.2b an MCP client of the SDK over HTTP', () => {
  beforeAll(async () => {
    client = new Client({ name: 'claude-code', version: '9.9.9' });
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      changes++;
    });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }),
    );
  });

  it('lists the white list', async () => {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(client.getServerVersion()).toMatchObject({ name: 'zinarix-studio' });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('cad_info');
    expect(names).toContain('docker_run');
    expect(names).toContain('browser_open');
    expect(names).not.toContain('run_command');
    const conn = await until(() =>
      server.connections().find((c) => c.client.name === 'claude-code'),
    );
    expect(conn).toMatchObject({ transport: 'http', client: { version: '9.9.9' } });
  });

  it('a read-only tool runs without asking and shows on the board', async () => {
    const r = await client.callTool({ name: 'cad_info', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/pieza\.scad/);
    const card = board.cards().find((c) => c.title === 'Claude Code (MCP)');
    expect(card?.state).toBe('done');
  });

  it('an action that changes something waits on the board (SSE keeps the answer open); denied, it does not run', async () => {
    const call = client.callTool({
      name: 'docker_run',
      arguments: { image: 'alpine:3', name: 'zs-mcp-http', command: ['true'] },
    });
    const p = await until(pending);
    expect(p.approval.name).toBe('docker_run');
    board.approve(p.card.id, p.approval.id, 'deny');
    const r = await call;
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/denied/);
    expect(board.pending()).toBe(0);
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

  it('editing the white list changes what the client sees (and tells it)', async () => {
    const before = changes;
    edit = { on: ['image_info'], off: ['docker_run'] };
    server.toolsChanged();
    await until(() => changes > before);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain('image_info');
    expect(names).not.toContain('docker_run');
    const r = await client.callTool({ name: 'docker_run', arguments: { image: 'alpine:3' } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/does not offer/);
    expect(board.pending()).toBe(0);
    edit = { on: [], off: [] };
  });

  it('a new token locks the old one out and ends its sessions', async () => {
    const fresh = server.renewToken();
    expect(fresh).not.toBe(token);
    expect(httpToken(home)).toBe(fresh);
    expect(server.connections()).toHaveLength(0);
    await expect(client.listTools()).rejects.toThrow();
    const r = await raw({ headers: { authorization: `Bearer ${token}` }, body: init });
    expect(r.status).toBe(401);
    const ok = await raw({ headers: { authorization: `Bearer ${fresh}` }, body: init });
    expect(ok.status).toBe(200);
    token = fresh;
  });

  it('stopped, nothing listens', async () => {
    const port = server.port;
    await server.stop();
    expect(server.listening).toBe(false);
    await expect(
      new Promise((resolve, reject) =>
        request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST' }, resolve)
          .on('error', reject)
          .end(),
      ),
    ).rejects.toThrow(/ECONNREFUSED/);
  });
});
