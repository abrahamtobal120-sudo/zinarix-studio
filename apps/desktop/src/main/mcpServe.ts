/**
 * 4.2a: Zinarix as an MCP server. `omni mcp` (packages/core/src/mcpServe.ts) is the MCP
 * server other agents start on stdio; it reaches this app over a local bridge (named pipe /
 * Unix socket + token in `<omni home>/mcp-bridge.json`). This file is the app's side, without
 * Electron so the tests run it for real:
 *
 * - which tools are exposed (a white list: browser, video, CAD, Godot, Blender, Docker,
 *   search, mail) and how they look as MCP tools;
 * - McpBridgeServer: the listening end (token check, one queue of calls per connection,
 *   cancel, list_changed);
 * - ExternalRunner: runs each call with Agent.callExternal in the window of the caller's
 *   folder, shows it on the Agents board as a card of its own and waits there for the user's
 *   approval (Aprobar / Siempre / Rechazar, the rule of approvalPolicy).
 */

import { createServer, type Server, type Socket } from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import {
  lineReader,
  newBridgeInfo,
  removeBridgeInfo,
  sameToken,
  writeBridgeInfo,
  type BridgeInfo,
  type McpServeContent,
  type McpServeResult,
  type McpServeTool,
} from '@omni/core';
import type { ToolDefinition } from '@omni/shared';
import { TOOL_GROUPS } from './toolGroups.js';
import type { ChatEventView, ToolDecision } from '../shared/api.js';
import type { BoardDecision } from './agentsBoard.js';

/** Tool groups other agents get (toolGroups.ts ids). */
export const EXPOSED_GROUPS = ['browser', 'video', 'cad', 'game', 'docker', 'mail'] as const;
/** Single tools on top: searching the project, its docs and the web. */
export const EXPOSED_EXTRA = [
  'semantic_search',
  'docs_list',
  'docs_search',
  'web_search',
  'web_fetch',
] as const;
/**
 * 4.2b: groups the user may add to the white list (off by default). Still never commands,
 * file editing, computer control, system or cloud accounts: those stay with Zinarix's chat.
 */
export const OPTIONAL_GROUPS = [
  'media',
  'image',
  'design',
  'diagram',
  'notebook',
  'hardware',
  'mobile',
  'sketchup',
  'scene3d',
] as const;
/** Never exposed even if a group above gets them one day (code outside any sandbox). */
const NEVER = new Set(['blender_script', 'run_command', 'computer_open']);

/** 4.2b: the user's changes to the white list (pref mcpServeTools). */
export interface ServeListEdit {
  /** Optional tools turned on. */
  on: string[];
  /** Default tools turned off. */
  off: string[];
}

export const NO_EDIT: ServeListEdit = { on: [], off: [] };

/** Every tool that can be exposed, by group, and whether it is on without changes. */
export function serveCandidates(
  all: readonly ToolDefinition[],
): { group: string; tools: { name: string; byDefault: boolean }[] }[] {
  const known = new Set(all.map((t) => t.name));
  const seen = new Set<string>();
  const out: { group: string; tools: { name: string; byDefault: boolean }[] }[] = [];
  const add = (group: string, names: readonly string[], byDefault: boolean) => {
    const tools = names
      .filter((n) => known.has(n) && !NEVER.has(n) && !seen.has(n))
      .map((n) => (seen.add(n), { name: n, byDefault }));
    if (tools.length) out.push({ group, tools });
  };
  const groups = (ids: readonly string[], byDefault: boolean) => {
    for (const id of ids) {
      const g = TOOL_GROUPS.find((x) => x.id === id);
      if (g)
        add(
          id,
          g.tools.map((t) => t.name),
          byDefault,
        );
    }
  };
  groups(EXPOSED_GROUPS, true);
  add('search', EXPOSED_EXTRA, true);
  groups(OPTIONAL_GROUPS, false);
  return out;
}

/** The names of the white list, given every tool the agent knows and the user's changes. */
export function exposedNames(
  all: readonly ToolDefinition[],
  edit: ServeListEdit = NO_EDIT,
): Set<string> {
  const names = new Set<string>();
  const on = new Set(edit.on);
  const off = new Set(edit.off);
  for (const g of serveCandidates(all))
    for (const t of g.tools)
      if ((t.byDefault || on.has(t.name)) && !off.has(t.name)) names.add(t.name);
  return names;
}

/** What another agent sees: only white-listed tools that are on (integrations connected). */
export function exposedTools(
  all: readonly ToolDefinition[],
  offer: (name: string) => boolean,
  readOnly: (name: string) => boolean,
  edit: ServeListEdit = NO_EDIT,
): McpServeTool[] {
  const names = exposedNames(all, edit);
  const seen = new Set<string>();
  const out: McpServeTool[] = [];
  for (const t of all) {
    if (!names.has(t.name) || seen.has(t.name) || !offer(t.name)) continue;
    seen.add(t.name);
    out.push(toMcpTool(t, readOnly(t.name)));
  }
  return out;
}

export function toMcpTool(t: ToolDefinition, readOnly: boolean): McpServeTool {
  const schema = (t.parameters ?? { type: 'object', properties: {} }) as Record<string, unknown>;
  return {
    name: t.name,
    description: t.description,
    inputSchema: schema.type === 'object' ? schema : { type: 'object', properties: {} },
    annotations: readOnly
      ? { readOnlyHint: true, openWorldHint: t.name.startsWith('web_') }
      : { readOnlyHint: false, destructiveHint: true },
  };
}

/** A tool result of the agent as MCP content. */
export function toMcpResult(out: {
  ok: boolean;
  content: string;
  image?: { mediaType: string; data: string };
}): McpServeResult {
  const content: McpServeContent[] = [{ type: 'text', text: out.content }];
  if (out.image)
    content.push({ type: 'image', data: out.image.data, mimeType: out.image.mediaType });
  return out.ok ? { content } : { content, isError: true };
}

// ---------------------------------------------------------------------------------------
// The bridge server
// ---------------------------------------------------------------------------------------

export interface BridgeConnection {
  /** Unique per connection in this run of the app (stdio and HTTP share the count). */
  id: number;
  /** 4.2b: how it came: `omni mcp` (stdio) or the local HTTP server. */
  transport?: 'stdio' | 'http';
  client: { name: string; version?: string };
  /** The folder `omni mcp` started in (where the other agent works). */
  cwd: string;
  since: number;
  calls: number;
}

export interface BridgeHandlers {
  tools(conn: BridgeConnection): Promise<McpServeTool[]> | McpServeTool[];
  call(
    conn: BridgeConnection,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpServeResult>;
  /** The connections changed (Settings shows them). */
  onConnections?: (list: BridgeConnection[]) => void;
  /** A connection closed (its pending approvals are dropped). */
  onClose?: (conn: BridgeConnection) => void;
}

interface Peer {
  sock: Socket;
  conn?: BridgeConnection;
  /** Calls of one connection run one after another (the board shows one at a time). */
  queue: Promise<unknown>;
  running: Map<number, AbortController>;
}

let connectionSeq = 0;
/** A new connection id (the bridge and the HTTP server share them: one session each). */
export function nextConnectionId(): number {
  return ++connectionSeq;
}

/** Most connections at once (each is an agent session of another program). */
const MAX_PEERS = 16;
/** A connection that does not say hello in time is closed. */
const HELLO_MS = 5000;

export class McpBridgeServer {
  private server: Server | undefined;
  private info: BridgeInfo | undefined;
  private readonly peers = new Set<Peer>();

  constructor(
    private readonly o: {
      home: string;
      version: string;
      handlers: BridgeHandlers;
    },
  ) {}

  get listening(): boolean {
    return !!this.server?.listening;
  }

  connections(): BridgeConnection[] {
    return [...this.peers].flatMap((p) => (p.conn ? [p.conn] : []));
  }

  async start(): Promise<void> {
    if (this.server) return;
    const info = newBridgeInfo(this.o.home);
    if (process.platform !== 'win32' && existsSync(info.path)) rmSync(info.path, { force: true });
    const server = createServer((sock) => this.accept(sock));
    server.maxConnections = MAX_PEERS;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(info.path, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
    this.info = info;
    writeBridgeInfo(this.o.home, info);
  }

  async stop(): Promise<void> {
    const server = this.server;
    const info = this.info;
    this.server = undefined;
    this.info = undefined;
    if (info) removeBridgeInfo(this.o.home, info.token);
    for (const p of this.peers) {
      for (const c of p.running.values()) c.abort();
      p.sock.destroy();
    }
    this.peers.clear();
    this.o.handlers.onConnections?.([]);
    if (server) await new Promise<void>((r) => server.close(() => r()));
    if (info && process.platform !== 'win32') rmSync(info.path, { force: true });
  }

  /** Tells every connection that the tool list changed (an integration went on or off). */
  toolsChanged(): void {
    for (const p of this.peers)
      if (p.conn) p.sock.write(JSON.stringify({ method: 'tools/list_changed' }) + '\n');
  }

  private accept(sock: Socket): void {
    const peer: Peer = { sock, queue: Promise.resolve(), running: new Map() };
    this.peers.add(peer);
    const hello = setTimeout(() => {
      if (!peer.conn) sock.destroy();
    }, HELLO_MS);
    const send = (msg: unknown) => {
      if (!sock.destroyed) sock.write(JSON.stringify(msg) + '\n');
    };
    sock.on(
      'data',
      lineReader(
        (m) => void this.onMessage(peer, m, send),
        () => sock.destroy(),
      ),
    );
    sock.on('error', () => sock.destroy());
    sock.on('close', () => {
      clearTimeout(hello);
      this.peers.delete(peer);
      for (const c of peer.running.values()) c.abort();
      if (peer.conn) {
        this.o.handlers.onClose?.(peer.conn);
        this.o.handlers.onConnections?.(this.connections());
      }
    });
  }

  private async onMessage(
    peer: Peer,
    m: Record<string, unknown>,
    send: (msg: unknown) => void,
  ): Promise<void> {
    const id = typeof m.id === 'number' ? m.id : undefined;
    const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<
      string,
      unknown
    >;
    const fail = (message: string) => id !== undefined && send({ id, error: { message } });
    if (!peer.conn) {
      if (m.method !== 'hello' || !this.info || !sameToken(params.token, this.info.token)) {
        fail('refused');
        peer.sock.end();
        return;
      }
      const c = (params.client ?? {}) as { name?: unknown; version?: unknown };
      peer.conn = {
        id: nextConnectionId(),
        transport: 'stdio',
        client: {
          name: String(c.name ?? 'cliente').slice(0, 80) || 'cliente',
          ...(typeof c.version === 'string' ? { version: c.version.slice(0, 40) } : {}),
        },
        cwd: typeof params.cwd === 'string' ? params.cwd.slice(0, 4096) : '',
        since: Date.now(),
        calls: 0,
      };
      send({ id, result: { app: 'Zinarix Studio', version: this.o.version } });
      this.o.handlers.onConnections?.(this.connections());
      return;
    }
    const conn = peer.conn;
    try {
      switch (m.method) {
        case 'tools/list':
          send({ id, result: { tools: await this.o.handlers.tools(conn) } });
          return;
        case 'tools/call': {
          if (id === undefined) return;
          const name = typeof params.name === 'string' ? params.name : '';
          const args =
            params.arguments &&
            typeof params.arguments === 'object' &&
            !Array.isArray(params.arguments)
              ? (params.arguments as Record<string, unknown>)
              : {};
          const ctrl = new AbortController();
          peer.running.set(id, ctrl);
          const run = peer.queue.then(async () => {
            if (ctrl.signal.aborted) throw new Error('cancelled');
            conn.calls++;
            return this.o.handlers.call(conn, name, args, ctrl.signal);
          });
          peer.queue = run.catch(() => undefined);
          try {
            send({ id, result: await run });
          } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
          } finally {
            peer.running.delete(id);
          }
          return;
        }
        case 'cancel': {
          const target = typeof params.id === 'number' ? params.id : -1;
          peer.running.get(target)?.abort();
          return;
        }
        default:
          fail(`unknown method ${String(m.method)}`);
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }
}

// ---------------------------------------------------------------------------------------
// Running calls: the agent, the board and the approvals
// ---------------------------------------------------------------------------------------

/** What ExternalRunner needs of the board (AgentsBoardHub, or a fake in tests). */
export interface RunnerBoard {
  chatStarted(r: {
    windowId: number;
    requestId: string;
    tab?: string;
    title?: string;
    prompt?: string;
    folder?: string;
    conversationId?: string;
    mode?: string;
  }): string;
  chatEvent(requestId: string, ev: { type: string; [k: string]: unknown }): void;
  chatFinished(requestId: string): void;
}

/** The window a call runs in: its id, folder and the scope the agent gets. */
export interface RunnerPlace<S> {
  windowId: number;
  folder?: string;
  scope: S;
}

export interface ExternalAgent<S> {
  callExternal(o: {
    sessionId: string;
    callId: string;
    name: string;
    args: Record<string, unknown>;
    client: string;
    scope?: S;
    signal: AbortSignal;
    emit: (ev: ChatEventView) => void;
    ask: (toolCallId: string) => Promise<ToolDecision>;
  }): Promise<{ ok: boolean; content: string; image?: { mediaType: string; data: string } }>;
  forget?(conversationId: string): void;
}

/** Request ids of the bridge on the board start with this (main routes their decisions). */
export const BRIDGE_REQUEST = 'mcpx:';

/** A friendly name for a client ("claude-code" → "Claude Code"). */
export function clientTitle(name: string): string {
  const known: Record<string, string> = {
    'claude-code': 'Claude Code',
    'claude-ai': 'Claude',
    cursor: 'Cursor',
    'cursor-vscode': 'Cursor',
    codex: 'Codex',
    'codex-mcp-client': 'Codex',
    'gemini-cli-mcp-client': 'Gemini CLI',
    windsurf: 'Windsurf',
    'omni-mcp': 'Agente externo',
  };
  return known[name.toLowerCase()] ?? name;
}

export class ExternalRunner<S> {
  /** `${requestId}:${toolCallId}` → the answer of the user. */
  private readonly decisions = new Map<string, (d: ToolDecision) => void>();
  /** Calls running now, by request id ("Detener" on the board). */
  private readonly running = new Map<string, AbortController>();
  private seq = 0;
  private readonly run = Math.random().toString(36).slice(2, 8);

  constructor(
    private readonly o: {
      agent: ExternalAgent<S>;
      board: RunnerBoard;
      tools: () => McpServeTool[];
      /** The window and folder of a caller (null: no window open). */
      place: (cwd: string) => RunnerPlace<S> | null;
      /** An approval waits (a system notification, a sound…). */
      notify?: (text: string) => void;
    },
  ) {}

  /** How the agent knows this connection (its "Siempre" answers last as long as it). */
  sessionOf(conn: BridgeConnection): string {
    // Also a file name (checkpoints): no ':' (Windows); the run tag keeps an old run's apart.
    return `mcpx-${this.run}-${conn.id}`;
  }

  async call(
    conn: BridgeConnection,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpServeResult> {
    const text = (t: string): McpServeResult => ({
      content: [{ type: 'text', text: t }],
      isError: true,
    });
    if (!this.o.tools().some((t) => t.name === name))
      return text(`Zinarix Studio does not offer the tool "${name}" over MCP.`);
    const place = this.o.place(conn.cwd);
    if (!place) return text('Zinarix Studio has no window open. Ask the user to open it.');
    const who = clientTitle(conn.client.name);
    const requestId = `${BRIDGE_REQUEST}${conn.id}:${++this.seq}`;
    const callId = `m${this.seq}`;
    // The client's cancel and the board's "Detener" both stop it.
    const local = new AbortController();
    const outer = signal;
    const stop = () => local.abort();
    if (outer.aborted) local.abort();
    else outer.addEventListener('abort', stop, { once: true });
    this.running.set(requestId, local);
    signal = local.signal;
    this.o.board.chatStarted({
      windowId: place.windowId,
      requestId,
      tab: `mcp-${conn.id}`,
      title: `${who} (MCP)`,
      prompt: name,
      folder: place.folder,
      // No conversationId: there is no chat of it to open, and agent_message cannot reach it.
      mode: 'agent',
    });
    const emit = (ev: ChatEventView) => {
      this.o.board.chatEvent(requestId, ev as { type: string });
      if (ev.type === 'tool_approval') this.o.notify?.(`${who} quiere usar ${ev.name}`);
    };
    const ask = (toolCallId: string) =>
      new Promise<ToolDecision>((resolve) => {
        if (signal.aborted) return resolve('deny');
        const key = `${requestId}:${toolCallId}`;
        const onAbort = () => {
          this.decisions.delete(key);
          resolve('deny');
        };
        this.decisions.set(key, (d) => {
          signal.removeEventListener('abort', onAbort);
          this.decisions.delete(key);
          resolve(d);
        });
        signal.addEventListener('abort', onAbort, { once: true });
      });
    try {
      const out = await this.o.agent.callExternal({
        sessionId: this.sessionOf(conn),
        callId,
        name,
        args,
        client: who,
        scope: place.scope,
        signal,
        emit,
        ask,
      });
      this.o.board.chatEvent(requestId, { type: 'done', stopReason: 'end' });
      return toMcpResult(out);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.o.board.chatEvent(requestId, { type: 'error', code: 'unknown', message });
      return text(message);
    } finally {
      outer.removeEventListener('abort', stop);
      this.running.delete(requestId);
      this.o.board.chatFinished(requestId);
    }
  }

  /** "Detener" on the board: the call is cancelled (a pending approval is denied). */
  abort(requestId: string): void {
    this.running.get(requestId)?.abort();
  }

  /** The user answered on the board. False when nothing waits for that answer. */
  decide(requestId: string, toolCallId: string, decision: BoardDecision): boolean {
    const f = this.decisions.get(`${requestId}:${toolCallId}`);
    if (!f) return false;
    f(decision === 'approve' ? 'approve' : decision);
    return true;
  }

  /** The connection closed: its session (and its "Siempre" answers) go. */
  closed(conn: BridgeConnection): void {
    this.o.agent.forget?.(this.sessionOf(conn));
  }
}
