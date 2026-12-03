/**
 * 4.2b: Zinarix as an MCP server over local HTTP with a token (MCP "Streamable HTTP").
 *
 * The same tools and approvals as `omni mcp` (4.2a, mcpServe.ts), but for agents that speak
 * MCP over HTTP: `http://127.0.0.1:<port>/mcp` with `Authorization: Bearer <token>`.
 *
 * - Listens only on 127.0.0.1. The Host header must be a loopback name and an Origin header,
 *   when sent, a loopback origin (DNS rebinding); everything else gets 403.
 * - Without the token (or with a wrong one) every request gets 401. The token is 256 random
 *   bits kept in `<omni home>/mcp-http.json` (only for this user) so the agent's config keeps
 *   working after restarts; "Regenerar" in Settings makes a new one and drops the sessions.
 * - `initialize` opens a session (`Mcp-Session-Id`); a session idle for 30 min goes.
 * - POST: JSON-RPC requests (JSON answer, or SSE for tools/call when the client accepts it, with
 *   progress notifications while the user decides), notifications and responses (202).
 * - GET: an SSE stream for `notifications/tools/list_changed`. DELETE: ends the session.
 *
 * Each call runs through BridgeHandlers, like the stdio bridge: ExternalRunner in main.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_SERVE_VERSIONS, sameToken } from '@omni/core';
import { nextConnectionId, type BridgeConnection, type BridgeHandlers } from './mcpServe.js';

/** Default port of the local HTTP server (setting mcpHttpPort). */
export const MCP_HTTP_PORT = 47821;
export const MCP_HTTP_FILE = 'mcp-http.json';
export const MCP_HTTP_PATH = '/mcp';

/** Biggest request body (tool arguments are small; pictures go the other way). */
const MAX_BODY = 4 * 1024 * 1024;
/** A session nobody used for this long is dropped. */
const IDLE_MS = 30 * 60 * 1000;
/** Most sessions at once. */
const MAX_SESSIONS = 32;
/** How often a waiting tools/call says it is still alive (SSE comment / progress). */
const BEAT_MS = 15_000;

export function mcpHttpUrl(port: number): string {
  return `http://127.0.0.1:${port}${MCP_HTTP_PATH}`;
}

/** The token of the HTTP server, made once and kept (only this user can read the file). */
export function httpToken(home: string, renew = false): string {
  const file = join(home, MCP_HTTP_FILE);
  if (!renew && existsSync(file)) {
    try {
      const v = JSON.parse(readFileSync(file, 'utf8')) as { token?: unknown };
      if (typeof v.token === 'string' && /^[0-9a-f]{64}$/.test(v.token)) return v.token;
    } catch {
      /* a broken file is replaced */
    }
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(file, JSON.stringify({ version: 1, token }, null, 2), { mode: 0o600 });
  return token;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** "127.0.0.1:47821" → is it this machine (any port: some clients leave the port out)? */
export function loopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]!;
  return LOOPBACK.has(name.toLowerCase());
}

/** An Origin header is fine when missing (not a browser) or a loopback page. */
export function loopbackOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && loopbackHost(u.host);
  } catch {
    return false;
  }
}

interface Session {
  id: string;
  conn: BridgeConnection;
  protocol: string;
  lastSeen: number;
  /** The GET stream of server notifications. */
  stream?: ServerResponse;
  /** Calls of one session run one after another (the board shows one at a time). */
  queue: Promise<unknown>;
  /** JSON-RPC id of a running call → its abort. */
  running: Map<string, AbortController>;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: unknown };

export class McpHttpServer {
  private server: Server | undefined;
  private readonly sessions = new Map<string, Session>();
  private sweep: ReturnType<typeof setInterval> | undefined;
  private token = '';
  private boundPort = 0;

  constructor(
    private readonly o: {
      home: string;
      version: string;
      /** 0 picks a free port (tests). */
      port: number;
      handlers: BridgeHandlers;
      lang?: 'es' | 'en';
    },
  ) {}

  get listening(): boolean {
    return !!this.server?.listening;
  }

  /** The port it listens on (the real one when 0 was asked). */
  get port(): number {
    return this.boundPort;
  }

  get url(): string {
    return mcpHttpUrl(this.boundPort);
  }

  connections(): BridgeConnection[] {
    return [...this.sessions.values()].map((s) => s.conn);
  }

  async start(): Promise<void> {
    if (this.server) return;
    this.token = httpToken(this.o.home);
    const server = createServer((req, res) => void this.handle(req, res));
    // Tool calls wait for the user: no request timeout (the client cancels when it wants).
    server.requestTimeout = 0;
    server.headersTimeout = 30_000;
    await new Promise<void>((resolve, reject) => {
      const onError = (e: NodeJS.ErrnoException) =>
        reject(
          e.code === 'EADDRINUSE'
            ? new Error(
                this.o.lang === 'en'
                  ? `port ${this.o.port} is in use`
                  : `el puerto ${this.o.port} está ocupado`,
              )
            : e,
        );
      server.once('error', onError);
      server.listen(this.o.port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve();
      });
    });
    const addr = server.address();
    this.boundPort = typeof addr === 'object' && addr ? addr.port : this.o.port;
    this.server = server;
    this.sweep = setInterval(() => this.dropIdle(), 60_000);
    this.sweep.unref?.();
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = undefined;
    for (const s of [...this.sessions.values()]) this.end(s, false);
    this.o.handlers.onConnections?.([]);
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }

  /** A new token: the old one stops working and its sessions end. */
  renewToken(): string {
    this.token = httpToken(this.o.home, true);
    for (const s of [...this.sessions.values()]) this.end(s, false);
    this.o.handlers.onConnections?.(this.connections());
    return this.token;
  }

  /** Tells every session with a stream open that the tool list changed. */
  toolsChanged(): void {
    for (const s of this.sessions.values())
      if (s.stream && !s.stream.writableEnded)
        sse(s.stream, { jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  }

  private dropIdle(): void {
    const now = Date.now();
    let dropped = false;
    for (const s of [...this.sessions.values()])
      if (!s.running.size && !s.stream && now - s.lastSeen > IDLE_MS) {
        this.end(s, false);
        dropped = true;
      }
    if (dropped) this.o.handlers.onConnections?.(this.connections());
  }

  private end(s: Session, tell = true): void {
    if (!this.sessions.delete(s.id)) return;
    for (const c of s.running.values()) c.abort();
    if (s.stream && !s.stream.writableEnded) s.stream.end();
    this.o.handlers.onClose?.(s.conn);
    if (tell) this.o.handlers.onConnections?.(this.connections());
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      // DNS rebinding: a web page cannot pretend to be this machine.
      if (!loopbackHost(req.headers.host) || !loopbackOrigin(req.headers.origin))
        return plain(res, 403, 'Forbidden');
      const path = (req.url ?? '').split('?')[0]!.replace(/\/+$/, '');
      if (path !== MCP_HTTP_PATH) return plain(res, 404, 'Not found');
      const auth = req.headers.authorization ?? '';
      const m = /^Bearer\s+(\S+)$/i.exec(auth);
      if (!m || !this.token || !sameToken(m[1], this.token)) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="zinarix-studio"');
        return rpcError(res, 401, null, -32001, 'Unauthorized: missing or wrong token');
      }
      if (req.method === 'POST') return await this.post(req, res);
      if (req.method === 'GET') return this.get(req, res);
      if (req.method === 'DELETE') {
        const s = this.session(req, res);
        if (!s) return;
        this.end(s);
        res.writeHead(204).end();
        return;
      }
      res.setHeader('Allow', 'GET, POST, DELETE');
      return plain(res, 405, 'Method not allowed');
    } catch (e) {
      if (!res.headersSent)
        rpcError(res, 500, null, -32603, e instanceof Error ? e.message : String(e));
      else res.end();
    }
  }

  /** The session of a request, or an answer saying why there is none. */
  private session(req: IncomingMessage, res: ServerResponse): Session | undefined {
    const id = header(req, 'mcp-session-id');
    if (!id) {
      rpcError(res, 400, null, -32000, 'Bad Request: Mcp-Session-Id header is required');
      return;
    }
    const s = this.sessions.get(id);
    if (!s) {
      rpcError(res, 404, null, -32001, 'Session not found');
      return;
    }
    s.lastSeen = Date.now();
    return s;
  }

  private get(req: IncomingMessage, res: ServerResponse): void {
    if (!(req.headers.accept ?? '').includes('text/event-stream')) {
      res.setHeader('Allow', 'POST, DELETE');
      return plain(res, 405, 'Method not allowed');
    }
    const s = this.session(req, res);
    if (!s) return;
    if (s.stream && !s.stream.writableEnded) s.stream.end();
    openSse(res, s.id);
    s.stream = res;
    const beat = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), BEAT_MS);
    beat.unref?.();
    res.on('close', () => {
      clearInterval(beat);
      if (s.stream === res) s.stream = undefined;
    });
  }

  private async post(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ctype = (req.headers['content-type'] ?? '').toLowerCase();
    if (!ctype.includes('application/json'))
      return rpcError(res, 415, null, -32700, 'Content-Type must be application/json');
    let body: string;
    try {
      body = await readBody(req);
    } catch {
      return rpcError(res, 413, null, -32600, 'Request too large');
    }
    let msg: Rpc;
    try {
      msg = JSON.parse(body) as Rpc;
    } catch {
      return rpcError(res, 400, null, -32700, 'Parse error');
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg))
      return rpcError(res, 400, null, -32600, 'Invalid Request: one JSON-RPC message per POST');
    const method = typeof msg.method === 'string' ? msg.method : '';
    const id = msg.id;
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<
      string,
      unknown
    >;

    if (method === 'initialize') {
      if (id === undefined || id === null)
        return rpcError(res, 400, null, -32600, 'initialize must be a request');
      if (this.sessions.size >= MAX_SESSIONS) {
        this.dropIdle();
        if (this.sessions.size >= MAX_SESSIONS)
          return rpcError(res, 503, id, -32000, 'Too many sessions');
      }
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const info = (params.clientInfo ?? {}) as { name?: unknown; version?: unknown };
      const name =
        typeof info.name === 'string' && info.name.trim()
          ? info.name.trim().slice(0, 80)
          : 'cliente';
      const s: Session = {
        id: randomUUID(),
        protocol: MCP_SERVE_VERSIONS.includes(asked) ? asked : MCP_SERVE_VERSIONS[1]!,
        lastSeen: Date.now(),
        queue: Promise.resolve(),
        running: new Map(),
        conn: {
          id: nextConnectionId(),
          transport: 'http',
          client: {
            name,
            ...(typeof info.version === 'string' ? { version: info.version.slice(0, 40) } : {}),
          },
          // An HTTP client says no folder: the call runs in the active window.
          cwd: '',
          since: Date.now(),
          calls: 0,
        },
      };
      this.sessions.set(s.id, s);
      this.o.handlers.onConnections?.(this.connections());
      res.setHeader('Mcp-Session-Id', s.id);
      return json(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: s.protocol,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'zinarix-studio', title: 'Zinarix Studio', version: this.o.version },
          instructions:
            this.o.lang === 'en'
              ? 'Zinarix Studio tools, run by the app open on this PC. Actions that change something are approved by the user in Zinarix (Agents board); if one is denied, do not retry it.'
              : 'Herramientas de Zinarix Studio, que corren en la app abierta en esta PC. Las acciones que cambian algo las aprueba el usuario en Zinarix (tablero Agentes); si te las rechaza, no insistas.',
        },
      });
    }

    const s = this.session(req, res);
    if (!s) return;

    // Notifications and responses: accepted, nothing to answer.
    if (!method || id === undefined || id === null) {
      if (method === 'notifications/cancelled') {
        const rid = params.requestId;
        if (rid !== undefined) s.running.get(String(rid))?.abort();
      }
      res.writeHead(202).end();
      return;
    }

    switch (method) {
      case 'ping':
        return json(res, 200, { jsonrpc: '2.0', id, result: {} });
      case 'tools/list':
        return json(res, 200, {
          jsonrpc: '2.0',
          id,
          result: { tools: await this.o.handlers.tools(s.conn) },
        });
      case 'resources/list':
        return json(res, 200, { jsonrpc: '2.0', id, result: { resources: [] } });
      case 'prompts/list':
        return json(res, 200, { jsonrpc: '2.0', id, result: { prompts: [] } });
      case 'tools/call':
        return this.call(req, res, s, id, params);
      default:
        return json(res, 200, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
    }
  }

  private async call(
    req: IncomingMessage,
    res: ServerResponse,
    s: Session,
    id: string | number,
    params: Record<string, unknown>,
  ): Promise<void> {
    const name = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    const progressToken = (params._meta as { progressToken?: unknown } | undefined)?.progressToken;
    const ctrl = new AbortController();
    const key = String(id);
    s.running.set(key, ctrl);
    // Answer as SSE when the client takes it: the wait for the user can be long, and the
    // stream says it is alive (and gives progress, which resets the client's timeout).
    const stream = (req.headers.accept ?? '').includes('text/event-stream');
    let beat: ReturnType<typeof setInterval> | undefined;
    let n = 0;
    if (stream) {
      openSse(res);
      beat = setInterval(() => {
        if (res.writableEnded) return;
        if (typeof progressToken === 'string' || typeof progressToken === 'number')
          sse(res, {
            jsonrpc: '2.0',
            method: 'notifications/progress',
            params: {
              progressToken,
              progress: ++n,
              message:
                this.o.lang === 'en'
                  ? 'Running in Zinarix Studio (it may be waiting for the user’s approval)'
                  : 'Corriendo en Zinarix Studio (puede estar esperando la aprobación del usuario)',
            },
          });
        else res.write(': waiting\n\n');
      }, BEAT_MS);
      beat.unref?.();
    }
    // The client hung up before the answer: nobody will read it, so the call stops.
    const gone = () => {
      if (!res.writableEnded) ctrl.abort();
    };
    res.on('close', gone);
    const run = s.queue.then(async () => {
      if (ctrl.signal.aborted) throw new Error('cancelled');
      s.conn.calls++;
      this.o.handlers.onConnections?.(this.connections());
      return this.o.handlers.call(s.conn, name, args, ctrl.signal);
    });
    s.queue = run.catch(() => undefined);
    let out: unknown;
    try {
      out = { jsonrpc: '2.0', id, result: await run };
    } catch (e) {
      out = {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: e instanceof Error ? e.message : String(e) },
      };
    } finally {
      if (beat) clearInterval(beat);
      res.off('close', gone);
      s.running.delete(key);
      s.lastSeen = Date.now();
    }
    if (res.writableEnded || res.destroyed) return;
    if (stream) {
      sse(res, out);
      res.end();
    } else json(res, 200, out);
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function rpcError(
  res: ServerResponse,
  status: number,
  id: string | number | null | undefined,
  code: number,
  message: string,
): void {
  json(res, status, { jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}

function plain(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function openSse(res: ServerResponse, session?: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    ...(session ? { 'Mcp-Session-Id': session } : {}),
  });
  res.flushHeaders();
}

function sse(res: ServerResponse, msg: unknown): void {
  res.write(`event: message\ndata: ${JSON.stringify(msg)}\n\n`);
}
