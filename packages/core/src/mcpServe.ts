/**
 * 4.2a: Zinarix Studio as an MCP server over stdio (`omni mcp`).
 *
 * Other agents (Claude Code, Cursor, Codex…) start `omni mcp` and speak MCP to it on stdin /
 * stdout. The tools themselves live in the desktop app (browser, Video Studio, CAD, Godot,
 * Blender, Docker, search, mail): `omni mcp` is a thin relay that reaches the running app over
 * a local bridge (a named pipe on Windows, a Unix socket elsewhere) with a random token. The
 * app writes where the bridge is and its token in `<omni home>/mcp-bridge.json` (only for this
 * user) while "Exponer Zinarix por MCP" is on, runs each call with the same approval rules as
 * its own agent and answers. No Electron and no MCP SDK here: both sides are plain Node.
 *
 * Bridge protocol: one JSON object per line.
 *   → {"id":1,"method":"hello","params":{"token","client":{"name","version"},"cwd"}}
 *   ← {"id":1,"result":{"app","version"}}            (or {"id":1,"error":{"message"}})
 *   → {"id":2,"method":"tools/list"}                  ← {"id":2,"result":{"tools":[…]}}
 *   → {"id":3,"method":"tools/call","params":{"name","arguments"}}
 *   ← {"id":3,"result":{"content":[…],"isError"?}}
 *   → {"method":"cancel","params":{"id":3}}
 *   ← {"method":"tools/list_changed"}                 (the app's list changed)
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';

/** The bridge file the app writes and `omni mcp` reads. */
export const BRIDGE_FILE = 'mcp-bridge.json';

export interface BridgeInfo {
  version: 1;
  /** Named pipe (Windows) or Unix socket path. */
  path: string;
  token: string;
  /** Process of the app that listens (a file left by a crash points to a dead one). */
  pid: number;
}

export function bridgeFile(home: string): string {
  return join(home, BRIDGE_FILE);
}

/** A fresh, unguessable place to listen and its token. */
export function newBridgeInfo(home: string, platform = process.platform): BridgeInfo {
  const id = randomBytes(8).toString('hex');
  // A Unix socket path must stay short (~104 bytes): a long home falls back to /tmp.
  const sock = join(home, `mcp-${id}.sock`);
  const path =
    platform === 'win32'
      ? `\\\\.\\pipe\\zinarix-mcp-${id}`
      : sock.length < 100
        ? sock
        : join('/tmp', `zinarix-mcp-${id}.sock`);
  return { version: 1, path, token: randomBytes(32).toString('hex'), pid: process.pid };
}

export function writeBridgeInfo(home: string, info: BridgeInfo): void {
  // 0o600: only this user reads the token (Windows: the profile folder is the user's already).
  writeFileSync(bridgeFile(home), JSON.stringify(info, null, 2), { mode: 0o600 });
}

/** Removes the bridge file, only when it is still the one this process wrote. */
export function removeBridgeInfo(home: string, token: string): void {
  const now = readBridgeInfo(home);
  if (now && now.token === token) rmSync(bridgeFile(home), { force: true });
}

export function readBridgeInfo(home: string): BridgeInfo | null {
  const file = bridgeFile(home);
  if (!existsSync(file)) return null;
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<BridgeInfo>;
    if (v.version !== 1 || typeof v.path !== 'string' || typeof v.token !== 'string') return null;
    return { version: 1, path: v.path, token: v.token, pid: Number(v.pid) || 0 };
  } catch {
    return null;
  }
}

/** Compares two tokens in constant time. */
export function sameToken(a: unknown, b: string): boolean {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Splits a byte stream into lines of JSON (bad lines are reported, not thrown). */
export function lineReader(
  onMessage: (msg: Record<string, unknown>) => void,
  onBad?: (line: string) => void,
  maxLine = 64 * 1024 * 1024,
): (chunk: Buffer | string) => void {
  let buf = '';
  return (chunk) => {
    buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      try {
        const v = JSON.parse(line) as unknown;
        if (v && typeof v === 'object' && !Array.isArray(v))
          onMessage(v as Record<string, unknown>);
        else onBad?.(line);
      } catch {
        onBad?.(line);
      }
    }
    if (buf.length > maxLine) {
      onBad?.(buf.slice(0, 200));
      buf = '';
    }
  };
}

/** An MCP tool as tools/list gives it. */
export interface McpServeTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export type McpServeContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface McpServeResult {
  content: McpServeContent[];
  isError?: boolean;
}

// ---------------------------------------------------------------------------------------
// Client side of the bridge (used by `omni mcp`)
// ---------------------------------------------------------------------------------------

export interface BridgeClientOptions {
  home: string;
  client: { name: string; version?: string };
  cwd: string;
  /** The app's tool list changed, or the bridge closed. */
  onChange?: () => void;
}

/** One connection to the running app. */
export class BridgeClient {
  private sock: Socket | undefined;
  private seq = 0;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private opening: Promise<boolean> | undefined;
  /** Why the last attempt failed (for the status tool and error messages). */
  lastError = '';
  app: { app?: string; version?: string } = {};

  constructor(private readonly o: BridgeClientOptions) {}

  /** Who the MCP client is (its clientInfo), for the next hello. */
  setClient(client: { name: string; version?: string }): void {
    this.o.client = client;
  }

  get connected(): boolean {
    return !!this.sock && !this.sock.destroyed;
  }

  /** Connects (once at a time). False with lastError when the app is not there. */
  ensure(): Promise<boolean> {
    if (this.connected) return Promise.resolve(true);
    this.opening ??= this.open().finally(() => (this.opening = undefined));
    return this.opening;
  }

  private async open(): Promise<boolean> {
    const info = readBridgeInfo(this.o.home);
    if (!info) {
      this.lastError = 'not-enabled';
      return false;
    }
    const sock = await new Promise<Socket | null>((resolve) => {
      const s = connect(info.path);
      const fail = () => {
        s.destroy();
        resolve(null);
      };
      s.once('error', fail);
      s.once('connect', () => {
        s.off('error', fail);
        resolve(s);
      });
    });
    if (!sock) {
      this.lastError = 'not-running';
      return false;
    }
    this.sock = sock;
    sock.on(
      'data',
      lineReader((m) => this.onMessage(m)),
    );
    sock.on('error', () => sock.destroy());
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = undefined;
      for (const p of this.pending.values()) p.reject(new Error('closed'));
      this.pending.clear();
      this.o.onChange?.();
    });
    try {
      this.app = (await this.request('hello', {
        token: info.token,
        client: this.o.client,
        cwd: this.o.cwd,
      })) as { app?: string; version?: string };
      this.lastError = '';
      return true;
    } catch (e) {
      this.lastError = e instanceof Error && e.message !== 'closed' ? e.message : 'refused';
      this.close();
      return false;
    }
  }

  private onMessage(m: Record<string, unknown>): void {
    if (m.method === 'tools/list_changed') {
      this.o.onChange?.();
      return;
    }
    const id = typeof m.id === 'number' ? m.id : -1;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    const err = m.error as { message?: unknown } | undefined;
    if (err) p.reject(new Error(String(err.message ?? 'error')));
    else p.resolve(m.result);
  }

  /** Sends a request; `onId` gets its id (to cancel it). */
  request(method: string, params?: unknown, onId?: (id: number) => void): Promise<unknown> {
    const sock = this.sock;
    if (!sock || sock.destroyed) return Promise.reject(new Error('closed'));
    const id = ++this.seq;
    onId?.(id);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      sock.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }

  cancel(id: number): void {
    if (this.connected)
      this.sock!.write(JSON.stringify({ method: 'cancel', params: { id } }) + '\n');
  }

  close(): void {
    const s = this.sock;
    this.sock = undefined;
    s?.destroy();
    for (const p of this.pending.values()) p.reject(new Error('closed'));
    this.pending.clear();
  }
}

// ---------------------------------------------------------------------------------------
// The MCP server on stdio
// ---------------------------------------------------------------------------------------

/** Protocol versions this server speaks (newest first). */
export const MCP_SERVE_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** The one tool offered while the app cannot be reached: it says what to do. */
export const STATUS_TOOL = 'zinarix_status';

export interface McpStdioOptions {
  home: string;
  version: string;
  cwd: string;
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  /** Diagnostics (stderr). */
  log?: (line: string) => void;
  /** How often to look for the app while it is not reachable (ms). Default 3000. */
  retryMs?: number;
  lang?: 'es' | 'en';
}

const TEXT = {
  es: {
    'not-enabled':
      'Zinarix Studio no está exponiendo sus herramientas. Ábrelo y activa «Exponer Zinarix por MCP» en Ajustes → MCP.',
    'not-running':
      'Zinarix Studio no está abierto. Ábrelo (con «Exponer Zinarix por MCP» activado en Ajustes → MCP) y las herramientas aparecerán solas.',
    refused: 'Zinarix Studio rechazó la conexión. Vuelve a activar «Exponer Zinarix por MCP».',
    status:
      'Herramientas de Zinarix Studio (navegador, video, CAD, Godot, Blender, Docker, búsqueda, correo). Dice si la app está disponible y cómo activarla.',
    ok: 'Conectado a Zinarix Studio.',
  },
  en: {
    'not-enabled':
      'Zinarix Studio is not exposing its tools. Open it and turn on "Exponer Zinarix por MCP" in Settings → MCP.',
    'not-running':
      'Zinarix Studio is not open. Open it (with "Exponer Zinarix por MCP" on in Settings → MCP) and its tools will appear.',
    refused: 'Zinarix Studio refused the connection. Turn "Exponer Zinarix por MCP" on again.',
    status:
      'Zinarix Studio tools (browser, video, CAD, Godot, Blender, Docker, search, mail). Tells whether the app is available and how to turn it on.',
    ok: 'Connected to Zinarix Studio.',
  },
} as const;

/** Why the bridge is not available, for people. */
export function bridgeProblem(code: string, lang: 'es' | 'en' = 'es'): string {
  const t = TEXT[lang] as Record<string, string>;
  return t[code] ?? `${t.refused} (${code})`;
}

/**
 * Runs the MCP server until stdin closes. Resolves then.
 */
export function runMcpStdio(o: McpStdioOptions): Promise<void> {
  const lang = o.lang ?? 'es';
  const log = o.log ?? (() => {});
  let initialized = false;
  let retry: ReturnType<typeof setInterval> | undefined;
  /** MCP request id → bridge request id (to cancel). */
  const inFlight = new Map<string | number, number>();

  const write = (msg: unknown) => o.output.write(JSON.stringify(msg) + '\n');
  const reply = (id: unknown, result: unknown) => write({ jsonrpc: '2.0', id, result });
  const fail = (id: unknown, code: number, message: string) =>
    write({ jsonrpc: '2.0', id, error: { code, message } });

  const changed = () => {
    if (initialized) write({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    watch();
  };
  const bridge = new BridgeClient({
    home: o.home,
    client: { name: 'omni-mcp', version: o.version },
    cwd: o.cwd,
    onChange: changed,
  });

  /** While the app is away, looks for it; when it appears, the list changes. */
  const watch = () => {
    if (bridge.connected || retry || !initialized) return;
    retry = setInterval(() => {
      void bridge.ensure().then((ok) => {
        if (!ok || !retry) return;
        clearInterval(retry);
        retry = undefined;
        changed();
      });
    }, o.retryMs ?? 3000);
    retry.unref?.();
  };

  const statusTool: McpServeTool = {
    name: STATUS_TOOL,
    title: 'Zinarix Studio',
    description: TEXT[lang].status,
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  };

  async function listTools(): Promise<McpServeTool[]> {
    if (!(await bridge.ensure())) return [statusTool];
    try {
      const r = (await bridge.request('tools/list')) as { tools?: McpServeTool[] };
      return Array.isArray(r?.tools) ? r.tools : [];
    } catch {
      return [statusTool];
    }
  }

  async function callTool(id: string | number, p: Record<string, unknown>): Promise<unknown> {
    const name = typeof p.name === 'string' ? p.name : '';
    const args = p.arguments && typeof p.arguments === 'object' ? p.arguments : {};
    const ok = await bridge.ensure();
    if (name === STATUS_TOOL)
      return {
        content: [
          {
            type: 'text',
            text: ok
              ? `${TEXT[lang].ok} ${bridge.app.app ?? ''} ${bridge.app.version ?? ''}`.trim()
              : bridgeProblem(bridge.lastError, lang),
          },
        ],
        isError: !ok,
      };
    if (!ok)
      return {
        content: [{ type: 'text', text: bridgeProblem(bridge.lastError, lang) }],
        isError: true,
      };
    try {
      return await bridge.request('tools/call', { name, arguments: args }, (bid) =>
        inFlight.set(id, bid),
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        content: [
          {
            type: 'text',
            text: msg === 'closed' ? bridgeProblem('not-running', lang) : msg,
          },
        ],
        isError: true,
      };
    } finally {
      inFlight.delete(id);
    }
  }

  async function onMessage(m: Record<string, unknown>): Promise<void> {
    const method = typeof m.method === 'string' ? m.method : '';
    const id = m.id as string | number | undefined;
    const params = (m.params && typeof m.params === 'object' ? m.params : {}) as Record<
      string,
      unknown
    >;
    // A response to something we sent (we send no requests): ignored.
    if (!method) return;
    if (id === undefined || id === null) {
      if (method === 'notifications/initialized') {
        initialized = true;
        void bridge.ensure().then((ok) => {
          if (!ok) watch();
        });
      } else if (method === 'notifications/cancelled') {
        const bid = inFlight.get(params.requestId as string | number);
        if (bid !== undefined) bridge.cancel(bid);
      }
      return;
    }
    try {
      switch (method) {
        case 'initialize': {
          const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
          const info = (params.clientInfo ?? {}) as { name?: unknown; version?: unknown };
          if (typeof info.name === 'string' && info.name.trim())
            bridge.setClient({
              name: info.name.trim().slice(0, 80),
              ...(typeof info.version === 'string' ? { version: info.version.slice(0, 40) } : {}),
            });
          reply(id, {
            protocolVersion: MCP_SERVE_VERSIONS.includes(asked) ? asked : MCP_SERVE_VERSIONS[1],
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'zinarix-studio', title: 'Zinarix Studio', version: o.version },
            instructions:
              lang === 'es'
                ? 'Herramientas de Zinarix Studio, que corren en la app abierta en esta PC. Las acciones que cambian algo las aprueba el usuario en Zinarix (tablero Agentes); si te las rechaza, no insistas.'
                : 'Zinarix Studio tools, run by the app open on this PC. Actions that change something are approved by the user in Zinarix (Agents board); if one is denied, do not retry it.',
          });
          return;
        }
        case 'ping':
          reply(id, {});
          return;
        case 'tools/list': {
          const tools = await listTools();
          reply(id, { tools });
          return;
        }
        case 'tools/call':
          reply(id, await callTool(id, params));
          return;
        case 'resources/list':
          reply(id, { resources: [] });
          return;
        case 'prompts/list':
          reply(id, { prompts: [] });
          return;
        default:
          fail(id, -32601, `Method not found: ${method}`);
      }
    } catch (e) {
      fail(id, -32603, e instanceof Error ? e.message : String(e));
    }
  }

  return new Promise((resolve) => {
    const read = lineReader(
      (m) => void onMessage(m),
      (line) => {
        log(`omni mcp: línea que no es JSON: ${line.slice(0, 120)}`);
        write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      },
    );
    o.input.on('data', read);
    o.input.on('end', () => {
      if (retry) clearInterval(retry);
      retry = undefined;
      bridge.close();
      resolve();
    });
  });
}
