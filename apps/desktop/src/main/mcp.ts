/**
 * MCP (Model Context Protocol) client: Zinarix's own agent can use the tools of MCP servers
 * the user configures (Slack, Figma, databases…), like Cursor or Claude Desktop.
 *
 * Config (same shape as Cursor / Claude Desktop):
 *   { "mcpServers": { "name": { "command": "npx", "args": [...], "env": {...} }
 *                     "other": { "url": "https://…/mcp", "headers": { "Authorization": "Bearer …" } } } }
 * - global:  <userData>/mcp.json (edited from Settings)
 * - project: <root>/.zinarix/mcp.json or <root>/.cursor/mcp.json — only used once the user
 *   trusts that exact file (a project file can make the app run commands), and again after
 *   every change to it.
 *
 * Transports: stdio (newline-delimited JSON-RPC) and Streamable HTTP (POST, JSON or SSE
 * answers, Mcp-Session-Id). Every tool call goes through the agent's approval cards.
 *
 * HTTP servers that answer 401 use OAuth 2.1 with PKCE (mcpOAuth.ts): the server waits in
 * the "auth" state until the user signs in from Settings → MCP; tokens are renewed alone.
 * An "Authorization" header in the config, or "oauth": false, turns that off.
 *
 * Fase 4.1b: resources (resources/list, read, subscribe → "@mcp:<server>:<uri>" in the chat
 * and a read_resource tool for the agent), prompts (prompts/list, get → "/<server>:<prompt>"
 * commands) and roots (the window's folders, with roots/list_changed when they change).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ToolDefinition } from '@omni/shared';
import { registerSecret } from '@omni/security';
import { childEnv } from './terminal/env.js';
import type { McpAsks } from './mcpAsk.js';
import type { McpSamplingStatus } from '../shared/mcpAsk.js';
import { NO_CWD_EXE_SEARCH } from './bin.js';
import {
  McpAuthRequired,
  type McpAuthStatus,
  type McpOAuth,
  type McpOAuthOptions,
} from './mcpOAuth.js';
import {
  promptText,
  resourceText,
  safeName,
  type McpPromptArg,
  type McpPromptView,
  type McpResourceView,
} from '../shared/mcpContext.js';
import {
  ALL_TOOLS,
  MCP_APP_MAX_HTML,
  MCP_APP_MIME,
  MCP_APPS_EXTENSION,
  appCspHeader,
  appCspOf,
  isPermission,
  permissionOf,
  toolUiUri,
  toolVisibility,
  withPermission,
  type McpAppData,
  type McpAppView,
  type McpToolPermission,
} from '../shared/mcpApps.js';

export const MCP_PROTOCOL = '2025-06-18';
const FALLBACK_PROTOCOLS = ['2025-03-26', '2024-11-05'];
const CONNECT_TIMEOUT = 20_000;
const CALL_TIMEOUT = 120_000;
const MAX_RESULT = 60_000;
export const MCP_PREFIX = 'mcp__';

// ---------------------------------------------------------------- config

export interface McpStdioConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  disabled?: boolean;
}
export interface McpHttpConfig {
  url: string;
  headers?: Record<string, string>;
  /** OAuth for this server: options (client id…) or false to never sign in. */
  oauth?: McpOAuthOptions | false;
  disabled?: boolean;
}
export type McpServerConfig = McpStdioConfig | McpHttpConfig;

export interface ParsedConfig {
  servers: Record<string, McpServerConfig>;
  errors: string[];
}

const strMap = (v: unknown): Record<string, string> | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x;
  return out;
};

/** Reads a Cursor / Claude style config. Bad entries are reported, the rest still load. */
export function parseMcpConfig(text: string): ParsedConfig {
  const errors: string[] = [];
  const servers: Record<string, McpServerConfig> = {};
  if (!text.trim()) return { servers, errors };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { servers, errors: [`JSON inválido: ${e instanceof Error ? e.message : String(e)}`] };
  }
  const root = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  const list = (root.mcpServers ?? root.servers) as unknown;
  if (!list || typeof list !== 'object' || Array.isArray(list)) {
    errors.push('Falta el objeto "mcpServers".');
    return { servers, errors };
  }
  for (const [name, raw] of Object.entries(list as Record<string, unknown>)) {
    if (!/^[\w.-]{1,40}$/.test(name)) {
      errors.push(
        `"${name}": el nombre solo puede tener letras, números, ".", "_" y "-" (máx. 40).`,
      );
      continue;
    }
    if (!raw || typeof raw !== 'object') {
      errors.push(`"${name}": debe ser un objeto.`);
      continue;
    }
    const r = raw as Record<string, unknown>;
    const disabled = r.disabled === true ? { disabled: true } : {};
    if (typeof r.url === 'string') {
      let u: URL;
      try {
        u = new URL(r.url);
      } catch {
        errors.push(`"${name}": url inválida.`);
        continue;
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        errors.push(`"${name}": la url debe ser http(s).`);
        continue;
      }
      const headers = strMap(r.headers);
      const oauth = parseOAuthOptions(r.oauth);
      if (typeof oauth === 'string') {
        errors.push(`"${name}": ${oauth}`);
        continue;
      }
      servers[name] = {
        url: u.toString(),
        ...(headers ? { headers } : {}),
        ...(oauth !== undefined ? { oauth } : {}),
        ...disabled,
      };
    } else if (typeof r.command === 'string' && r.command.trim()) {
      const args = Array.isArray(r.args)
        ? r.args.filter((a): a is string => typeof a === 'string')
        : [];
      const env = strMap(r.env);
      servers[name] = {
        command: r.command,
        args,
        ...(env ? { env } : {}),
        ...(typeof r.cwd === 'string' ? { cwd: r.cwd } : {}),
        ...disabled,
      };
    } else errors.push(`"${name}": necesita "command" (stdio) o "url" (HTTP).`);
  }
  return { servers, errors };
}

/** `"oauth"` of a server: undefined (automatic), false, options, or an error message. */
function parseOAuthOptions(v: unknown): McpOAuthOptions | false | undefined | string {
  if (v === undefined || v === true) return undefined;
  if (v === false) return false;
  if (!v || typeof v !== 'object' || Array.isArray(v))
    return '"oauth" debe ser false o un objeto { "clientId", "clientSecret", "scope", "callbackPort" }.';
  const o = v as Record<string, unknown>;
  const out: McpOAuthOptions = {};
  for (const k of ['clientId', 'clientSecret', 'scope'] as const) {
    const x = o[k];
    if (x === undefined) continue;
    if (typeof x !== 'string' || !x) return `"oauth.${k}" debe ser texto.`;
    out[k] = x;
  }
  if (o.callbackPort !== undefined) {
    const port = o.callbackPort;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535)
      return '"oauth.callbackPort" debe ser un puerto entre 1024 y 65535.';
    out.callbackPort = port;
  }
  return out;
}

/** Does the config already bring its own Authorization header? */
export function hasAuthHeader(cfg: McpHttpConfig): boolean {
  return Object.keys(cfg.headers ?? {}).some((k) => k.toLowerCase() === 'authorization');
}

/** Whether OAuth applies to a server (HTTP, no header of its own, not turned off). */
export function usesOAuth(cfg: McpServerConfig): cfg is McpHttpConfig {
  return 'url' in cfg && cfg.oauth !== false && !hasAuthHeader(cfg);
}

const SECRETISH = /key|token|secret|password|passwd|pwd|credential|auth|cookie|pat$/i;

/** Values of env vars / headers that look like credentials: masked wherever they appear. */
export function secretValues(cfg: McpServerConfig): string[] {
  const extra = 'url' in cfg && cfg.oauth && cfg.oauth.clientSecret ? [cfg.oauth.clientSecret] : [];
  const map = 'url' in cfg ? cfg.headers : cfg.env;
  const out: string[] = [...extra];
  for (const [k, v] of Object.entries(map ?? {})) {
    if (!SECRETISH.test(k) || v.length < 8) continue;
    out.push(v);
    const bearer = /^bearer\s+(.+)$/i.exec(v);
    if (bearer?.[1] && bearer[1].length >= 8) out.push(bearer[1]);
  }
  return out;
}

// ---------------------------------------------------------------- names

/** Provider limits: ^[a-zA-Z0-9_-]{1,64}$ */
export function sanitizeName(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

/**
 * The agent-visible name of a tool, `mcp__<server>__<tool>`, at most 64 characters and
 * unique among `taken` (a short hash keeps long or clashing names apart).
 */
export function toolName(server: string, tool: string, taken: Set<string>): string {
  let name = `${MCP_PREFIX}${sanitizeName(server)}__${sanitizeName(tool)}`;
  if (name.length > 64 || taken.has(name)) {
    const h = createHash('sha256').update(`${server}\0${tool}`).digest('hex').slice(0, 6);
    name = `${name.slice(0, 57)}_${h}`;
  }
  taken.add(name);
  return name;
}

// ---------------------------------------------------------------- JSON-RPC framing

export interface RpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** Splits a byte stream into newline-delimited JSON messages (stdio transport). */
export class LineDecoder {
  private buf = '';
  push(chunk: string): RpcMessage[] {
    this.buf += chunk;
    const out: RpcMessage[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      try {
        const v = JSON.parse(line) as unknown;
        for (const m of Array.isArray(v) ? v : [v])
          if (m && typeof m === 'object') out.push(m as RpcMessage);
      } catch {
        // not JSON (a server writing logs to stdout): ignored
      }
    }
    if (this.buf.length > 64 * 1024 * 1024) this.buf = '';
    return out;
  }
}

/** Parses Server-Sent Events text into the JSON-RPC messages of its `data:` fields. */
export class SseDecoder {
  private buf = '';
  push(chunk: string): RpcMessage[] {
    this.buf += chunk.replace(/\r\n?/g, '\n');
    const out: RpcMessage[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n\n')) >= 0) {
      const block = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        const v = JSON.parse(data) as unknown;
        for (const m of Array.isArray(v) ? v : [v])
          if (m && typeof m === 'object') out.push(m as RpcMessage);
      } catch {
        // ignored
      }
    }
    return out;
  }
  flush(): RpcMessage[] {
    return this.buf.trim() ? this.push('\n\n') : [];
  }
}

// ---------------------------------------------------------------- results

interface ContentItem {
  type: string;
  text?: string;
  mimeType?: string;
  resource?: { uri?: string; text?: string; mimeType?: string };
  uri?: string;
  name?: string;
}

/** An MCP tools/call result as text for the model. */
export function resultText(result: unknown): { text: string; isError: boolean } {
  const r = (result ?? {}) as {
    content?: ContentItem[];
    structuredContent?: unknown;
    isError?: boolean;
  };
  const parts: string[] = [];
  for (const c of r.content ?? []) {
    if (c.type === 'text' && typeof c.text === 'string') parts.push(c.text);
    else if (c.type === 'image') parts.push(`[image ${c.mimeType ?? ''}]`.replace(' ]', ']'));
    else if (c.type === 'audio') parts.push(`[audio ${c.mimeType ?? ''}]`.replace(' ]', ']'));
    else if (c.type === 'resource' && c.resource)
      parts.push(
        c.resource.text !== undefined
          ? `[resource ${c.resource.uri ?? ''}]\n${c.resource.text}`
          : `[resource ${c.resource.uri ?? ''} ${c.resource.mimeType ?? ''}]`,
      );
    else if (c.type === 'resource_link')
      parts.push(`[resource link ${c.name ?? ''} ${c.uri ?? ''}]`);
  }
  if (!parts.length && r.structuredContent !== undefined)
    parts.push(JSON.stringify(r.structuredContent, null, 2));
  let text = parts.join('\n\n') || '(empty result)';
  if (text.length > MAX_RESULT)
    text = `${text.slice(0, MAX_RESULT)}\n… [${text.length - MAX_RESULT} characters truncated]`;
  return { text, isError: r.isError === true };
}

// ---------------------------------------------------------------- transports

interface Transport {
  send(msg: RpcMessage): Promise<void>;
  close(): void;
  onMessage?: (m: RpcMessage) => void;
  onClose?: (reason: string) => void;
}

class StdioTransport implements Transport {
  onMessage?: (m: RpcMessage) => void;
  onClose?: (reason: string) => void;
  private proc: ChildProcess;
  private stderr = '';

  constructor(cfg: McpStdioConfig, cwd: string | undefined) {
    const env = {
      ...childEnv(process.env),
      ...(cfg.env ?? {}),
      // A .cmd shim calls `node`/`python` by bare name: never one from the working folder.
      ...(process.platform === 'win32' ? NO_CWD_EXE_SEARCH : {}),
    };
    // On Windows, npx / uvx / node scripts are .cmd files: they need a shell to start. A
    // real .exe (node.exe, python.exe…) runs directly, with its arguments passed as-is.
    const shell = process.platform === 'win32' && !/\.(exe|com)$/i.test(cfg.command);
    const q = (a: string) => (/[\s"&|<>^%]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
    const args = shell ? (cfg.args ?? []).map(q) : (cfg.args ?? []);
    this.proc = spawn(shell ? q(cfg.command) : cfg.command, args, {
      cwd: cfg.cwd ?? cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell,
      windowsHide: true,
    });
    const dec = new LineDecoder();
    this.proc.stdout!.setEncoding('utf8');
    this.proc.stdout!.on('data', (d: string) => {
      for (const m of dec.push(d)) this.onMessage?.(m);
    });
    this.proc.stderr!.setEncoding('utf8');
    this.proc.stderr!.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-4000);
    });
    this.proc.on('error', (e) => this.onClose?.(e.message));
    this.proc.on('exit', (code, sig) =>
      this.onClose?.(
        `el proceso terminó (${sig ?? code})${this.stderr.trim() ? `: ${this.stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`,
      ),
    );
  }

  send(msg: RpcMessage): Promise<void> {
    return new Promise((ok, fail) => {
      if (!this.proc.stdin?.writable) return fail(new Error('el servidor no está en marcha'));
      this.proc.stdin.write(`${JSON.stringify(msg)}\n`, (e) => (e ? fail(e) : ok()));
    });
  }

  close(): void {
    try {
      this.proc.stdin?.end();
    } catch {
      // already closed
    }
    const p = this.proc;
    setTimeout(() => {
      if (p.exitCode === null) p.kill();
    }, 1500).unref();
  }
}

/** OAuth hooks of one HTTP server (absent when the config brings its own header). */
interface HttpAuth {
  token(): Promise<string | null>;
  /** After a 401: true when a renewed token is worth one more try. */
  unauthorized(wwwAuthenticate: string | null): Promise<boolean>;
}

class HttpTransport implements Transport {
  onMessage?: (m: RpcMessage) => void;
  onClose?: (reason: string) => void;
  private session?: string;
  protocol = MCP_PROTOCOL;
  private readonly aborts = new Set<AbortController>();

  constructor(
    private readonly cfg: McpHttpConfig,
    private readonly auth?: HttpAuth,
  ) {}

  private async authHeader(): Promise<Record<string, string>> {
    const token = this.auth ? await this.auth.token().catch(() => null) : null;
    return token ? { authorization: `Bearer ${token}` } : {};
  }

  async send(msg: RpcMessage): Promise<void> {
    const ctrl = new AbortController();
    this.aborts.add(ctrl);
    try {
      let res: Response;
      for (let attempt = 0; ; attempt++) {
        res = await fetch(this.cfg.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(this.session ? { 'mcp-session-id': this.session } : {}),
            ...(msg.method !== 'initialize' ? { 'mcp-protocol-version': this.protocol } : {}),
            ...(await this.authHeader()),
            ...(this.cfg.headers ?? {}),
          },
          body: JSON.stringify(msg),
          signal: ctrl.signal,
        });
        if (!this.auth || (res.status !== 401 && res.status !== 403)) break;
        const www = res.headers.get('www-authenticate');
        // 403 only means "sign in again" when it asks for more scopes (step-up).
        const scopeProblem = res.status === 403 && /insufficient_scope/i.test(www ?? '');
        if (res.status === 403 && !scopeProblem) break;
        await res.body?.cancel().catch(() => undefined);
        const renewed = await this.auth.unauthorized(www);
        if (renewed && attempt === 0 && !scopeProblem) continue;
        throw new McpAuthRequired(
          scopeProblem
            ? 'El servidor pide más permisos: inicia sesión otra vez.'
            : 'Necesita iniciar sesión.',
          www,
        );
      }
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.session = sid;
      if (res.status === 202 || res.status === 204) return;
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).slice(0, 300);
        const hint =
          res.status === 401 || res.status === 403
            ? ' (falta autorización: añade "headers": {"Authorization": "Bearer …"})'
            : '';
        throw new Error(`HTTP ${res.status}${hint}${body ? `: ${body}` : ''}`);
      }
      const type = res.headers.get('content-type') ?? '';
      if (type.includes('text/event-stream') && res.body) {
        const dec = new SseDecoder();
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const m of dec.push(value)) this.onMessage?.(m);
        }
        for (const m of dec.flush()) this.onMessage?.(m);
        return;
      }
      const text = await res.text();
      if (!text.trim()) return;
      const v = JSON.parse(text) as unknown;
      for (const m of Array.isArray(v) ? v : [v]) this.onMessage?.(m as RpcMessage);
    } finally {
      this.aborts.delete(ctrl);
    }
  }

  close(): void {
    for (const c of this.aborts) c.abort();
    const session = this.session;
    if (session)
      void this.authHeader()
        .then((auth) =>
          fetch(this.cfg.url, {
            method: 'DELETE',
            headers: { 'mcp-session-id': session, ...auth, ...(this.cfg.headers ?? {}) },
          }),
        )
        .catch(() => undefined);
  }
}

// ---------------------------------------------------------------- connection

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
  /** 4.1d: `ui.resourceUri` (its MCP App) and `ui.visibility` (model / app). */
  _meta?: Record<string, unknown>;
}

/** A resource as resources/list sends it. */
interface McpResourceInfo {
  uri: string;
  name?: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
}

/** A prompt as prompts/list sends it. */
interface McpPromptInfo {
  name: string;
  title?: string;
  description?: string;
  arguments?: McpPromptArg[];
}

/** What a connection asks its manager (roots, subscriptions, "updated" notices). */
interface ConnectionHost {
  /** roots/list: the folders of the window the servers work for. */
  roots(): { uri: string; name: string }[];
  /** URIs the chats watch on this server (subscribed again after a reconnection). */
  subscriptions(): string[];
  /** notifications/resources/updated */
  updated(uri: string): void;
  /** 4.1c: elicitation/create (absent = not offered to the server). */
  elicit?(params: unknown, signal: AbortSignal): Promise<unknown>;
  /** 4.1c: sampling/createMessage (absent = not offered to the server). */
  sample?(params: unknown, signal: AbortSignal): Promise<unknown>;
}

/** Roots for roots/list: the folders as file:// URIs (none without a folder). */
export function rootsOf(
  folders: readonly { path: string; name?: string }[],
): { uri: string; name: string }[] {
  const seen = new Set<string>();
  const out: { uri: string; name: string }[] = [];
  for (const f of folders) {
    const uri = pathToFileURL(f.path).href;
    if (seen.has(uri)) continue;
    seen.add(uri);
    out.push({ uri, name: f.name || basename(f.path) || f.path });
  }
  return out;
}

/** "auth": a remote server waiting for the user to sign in (OAuth). */
export type McpState = 'off' | 'connecting' | 'connected' | 'error' | 'untrusted' | 'auth';

class McpConnection {
  state: McpState = 'connecting';
  error?: string;
  tools: McpToolInfo[] = [];
  resources: McpResourceInfo[] = [];
  prompts: McpPromptInfo[] = [];
  /** What the server said it offers in initialize. */
  caps: {
    resources?: { subscribe?: boolean; listChanged?: boolean };
    prompts?: { listChanged?: boolean };
  } = {};
  /** URIs subscribed on this connection (resources/subscribe sent). */
  private readonly subscribed = new Set<string>();
  serverName?: string;
  private transport?: Transport;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { ok: (v: unknown) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  /** 4.1c: the server's requests in progress (elicitation, sampling), by their id. */
  private readonly inbound = new Map<string, AbortController>();
  /** 4.1c: questions open to the user: our own calls to the server do not time out meanwhile. */
  private asking = 0;
  ready: Promise<void>;

  constructor(
    readonly name: string,
    readonly cfg: McpServerConfig,
    private readonly cwd: string | undefined,
    private readonly changed: () => void,
    private readonly oauth?: McpOAuth,
    private readonly host?: ConnectionHost,
  ) {
    this.ready = this.start();
  }

  private httpAuth(cfg: McpHttpConfig): HttpAuth | undefined {
    const o = this.oauth;
    if (!o || !usesOAuth(cfg)) return undefined;
    return {
      token: () => o.accessToken(cfg.url),
      unauthorized: (www) => o.unauthorized(cfg.url, www),
    };
  }

  /** Waiting for the user to sign in (nothing to fix in the config). */
  private needAuth(e: McpAuthRequired): void {
    this.state = 'auth';
    this.error = e.message;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.fail(e);
    }
    this.pending.clear();
    this.changed();
  }

  private async start(): Promise<void> {
    try {
      const t: Transport =
        'url' in this.cfg
          ? new HttpTransport(this.cfg, this.httpAuth(this.cfg))
          : new StdioTransport(this.cfg, this.cwd);
      this.transport = t;
      t.onMessage = (m) => this.onMessage(m);
      t.onClose = (reason) => {
        if (this.state === 'off') return;
        this.fail(reason);
      };
      const init = (await this.request(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL,
          // 4.1b: the window's folders; the server is told when they change.
          // 4.1c: forms (elicitation) and AI answers (sampling), both asked to the user.
          capabilities: {
            roots: { listChanged: true },
            ...(this.host?.elicit ? { elicitation: {} } : {}),
            ...(this.host?.sample ? { sampling: {} } : {}),
            // 4.1d: MCP Apps, drawn in a sandboxed frame of the chat.
            extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME] } },
          },
          clientInfo: { name: 'zinarix-studio', version: '1.0' },
        },
        CONNECT_TIMEOUT,
      )) as {
        protocolVersion?: string;
        serverInfo?: { name?: string };
        capabilities?: McpConnection['caps'];
      };
      const v = init.protocolVersion;
      if (v && v !== MCP_PROTOCOL && !FALLBACK_PROTOCOLS.includes(v)) {
        // An unknown (newer) version: keep going, most of the protocol is the same.
      }
      if (t instanceof HttpTransport && v) t.protocol = v;
      this.serverName = init.serverInfo?.name;
      const caps =
        init.capabilities && typeof init.capabilities === 'object' ? init.capabilities : {};
      this.caps = {
        ...(caps.resources && typeof caps.resources === 'object'
          ? { resources: caps.resources }
          : {}),
        ...(caps.prompts && typeof caps.prompts === 'object' ? { prompts: caps.prompts } : {}),
      };
      await this.notify('notifications/initialized');
      // A server without tools (only resources or prompts) is fine too.
      if ((caps as { tools?: unknown }).tools !== undefined) await this.refreshTools();
      else
        await this.refreshTools().catch((e: unknown) => {
          if (e instanceof McpAuthRequired) throw e;
        });
      // Resources and prompts are extras: a server that fails to list them still connects.
      await Promise.all([
        this.refreshResources().catch(() => undefined),
        this.refreshPrompts().catch(() => undefined),
      ]);
      for (const uri of this.host?.subscriptions() ?? [])
        void this.subscribe(uri).catch(() => undefined);
      this.state = 'connected';
      this.error = undefined;
    } catch (e) {
      if (e instanceof McpAuthRequired) this.needAuth(e);
      else this.fail(e instanceof Error ? e.message : String(e));
    } finally {
      this.changed();
    }
  }

  private fail(reason: string): void {
    this.state = 'error';
    this.error = reason.slice(0, 500);
    for (const c of this.inbound.values()) c.abort();
    this.inbound.clear();
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.fail(new Error(reason));
    }
    this.pending.clear();
    this.changed();
  }

  /** Every page of an MCP "…/list" method (at most 20 pages). */
  private async listAll<T>(method: string, key: string, ok: (x: T) => boolean): Promise<T[]> {
    const all: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = (await this.request(method, cursor ? { cursor } : {}, CONNECT_TIMEOUT)) as Record<
        string,
        unknown
      >;
      const items = r[key];
      if (Array.isArray(items)) all.push(...(items as T[]).filter((x) => x && ok(x)));
      cursor = typeof r.nextCursor === 'string' && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor) break;
    }
    return all;
  }

  async refreshTools(): Promise<void> {
    this.tools = await this.listAll<McpToolInfo>(
      'tools/list',
      'tools',
      (t) => typeof t.name === 'string',
    );
  }

  /** 4.1b: resources/list (only when the server offers resources). */
  async refreshResources(): Promise<void> {
    if (!this.caps.resources) return;
    this.resources = (
      await this.listAll<McpResourceInfo>(
        'resources/list',
        'resources',
        (r) => typeof r.uri === 'string' && r.uri.length <= 2000 && !/\s/.test(r.uri),
      )
    ).slice(0, 1000);
  }

  /** 4.1b: prompts/list (only when the server offers prompts). */
  async refreshPrompts(): Promise<void> {
    if (!this.caps.prompts) return;
    this.prompts = (
      await this.listAll<McpPromptInfo>(
        'prompts/list',
        'prompts',
        (p) => typeof p.name === 'string',
      )
    )
      .slice(0, 200)
      .map((p) => ({
        ...p,
        arguments: (Array.isArray(p.arguments) ? p.arguments : []).filter(
          (a) => a && typeof a.name === 'string',
        ),
      }));
  }

  /** resources/subscribe, once per URI (only when the server offers it). */
  async subscribe(uri: string): Promise<boolean> {
    if (!this.caps.resources?.subscribe) return false;
    if (this.subscribed.has(uri)) return true;
    this.subscribed.add(uri);
    try {
      await this.request('resources/subscribe', { uri }, CONNECT_TIMEOUT);
      return true;
    } catch (e) {
      this.subscribed.delete(uri);
      throw e;
    }
  }

  async unsubscribe(uri: string): Promise<void> {
    if (!this.subscribed.delete(uri) || this.state !== 'connected') return;
    await this.request('resources/unsubscribe', { uri }, CONNECT_TIMEOUT).catch(() => undefined);
  }

  /** The window's folders changed: the server asks for roots/list again. */
  rootsChanged(): void {
    if (this.state === 'connected') void this.notify('notifications/roots/list_changed');
  }

  private onMessage(m: RpcMessage): void {
    if (m.method && (m.id === undefined || m.id === null)) {
      const again = (p: Promise<void>) => void p.then(() => this.changed()).catch(() => undefined);
      if (m.method === 'notifications/tools/list_changed') again(this.refreshTools());
      else if (m.method === 'notifications/resources/list_changed') again(this.refreshResources());
      else if (m.method === 'notifications/prompts/list_changed') again(this.refreshPrompts());
      else if (m.method === 'notifications/resources/updated') {
        const uri = (m.params as { uri?: unknown } | undefined)?.uri;
        if (typeof uri === 'string' && this.subscribed.has(uri)) this.host?.updated(uri);
      } else if (m.method === 'notifications/cancelled') {
        // 4.1c: the server gave up on a question it asked (the dialog closes).
        const rid = (m.params as { requestId?: unknown } | undefined)?.requestId;
        if (typeof rid === 'string' || typeof rid === 'number')
          this.inbound.get(String(rid))?.abort();
      }
      return;
    }
    if (m.method && m.id !== undefined) {
      // Requests from the server: roots (4.1b), elicitation and sampling (4.1c).
      const host = this.host;
      if (m.method === 'ping') void this.reply(m.id!, {});
      else if (m.method === 'roots/list')
        void this.reply(m.id!, { roots: this.host?.roots() ?? [] });
      else if (m.method === 'elicitation/create' && host?.elicit)
        this.answer(m.id!, (signal) => host.elicit!(m.params, signal));
      else if (m.method === 'sampling/createMessage' && host?.sample)
        this.answer(m.id!, (signal) => host.sample!(m.params, signal));
      else
        void this.transport
          ?.send({
            jsonrpc: '2.0',
            id: m.id,
            error: { code: -32601, message: 'Method not supported' },
          })
          .catch(() => undefined);
      return;
    }
    if (typeof m.id !== 'number') return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.fail(new Error(`${m.error.message} (${m.error.code})`));
    else p.ok(m.result);
  }

  /**
   * 4.1c: answers a request of the server that waits for the user; it can be cancelled by
   * the server (notifications/cancelled) or by closing the connection.
   */
  private answer(id: number | string, run: (signal: AbortSignal) => Promise<unknown>): void {
    const key = String(id);
    if (this.inbound.has(key)) return;
    const ctrl = new AbortController();
    this.inbound.set(key, ctrl);
    this.asking++;
    void run(ctrl.signal)
      .then(
        (result) => {
          if (!ctrl.signal.aborted) return this.reply(id, result);
        },
        (e: unknown) => {
          if (ctrl.signal.aborted) return;
          const code =
            e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'number'
              ? (e as { code: number }).code
              : -32603;
          return this.transport
            ?.send({
              jsonrpc: '2.0',
              id,
              error: { code, message: (e instanceof Error ? e.message : String(e)).slice(0, 500) },
            })
            .catch(() => undefined);
        },
      )
      .finally(() => {
        this.inbound.delete(key);
        this.asking--;
      });
  }

  private reply(id: number | string, result: unknown): Promise<void> {
    return (
      this.transport?.send({ jsonrpc: '2.0', id, result }).catch(() => undefined) ??
      Promise.resolve()
    );
  }

  request(
    method: string,
    params: unknown,
    timeout = CALL_TIMEOUT,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const t = this.transport;
    if (!t) return Promise.reject(new Error('no conectado'));
    const id = this.nextId++;
    return new Promise((ok, fail) => {
      const expire = () => {
        const p = this.pending.get(id);
        if (!p) return;
        // 4.1c: a tool waiting for the user's answer to a form or a sampling permission.
        if (this.asking > 0) {
          p.timer = setTimeout(expire, timeout);
          return;
        }
        this.pending.delete(id);
        void this.notify('notifications/cancelled', { requestId: id, reason: 'timeout' });
        fail(new Error(`${method}: sin respuesta en ${Math.round(timeout / 1000)} s`));
      };
      const timer = setTimeout(expire, timeout);
      this.pending.set(id, { ok, fail, timer });
      signal?.addEventListener(
        'abort',
        () => {
          const p = this.pending.get(id);
          if (!p) return;
          this.pending.delete(id);
          clearTimeout(p.timer);
          void this.notify('notifications/cancelled', { requestId: id, reason: 'cancelled' });
          fail(new Error('Cancelled by the user.'));
        },
        { once: true },
      );
      t.send({ jsonrpc: '2.0', id, method, params }).catch((e: unknown) => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        clearTimeout(p.timer);
        fail(e instanceof Error ? e : new Error(String(e)));
        // Signed out from the server's side while connected: back to "sign in".
        if (e instanceof McpAuthRequired && this.state === 'connected') this.needAuth(e);
      });
    });
  }

  notify(method: string, params?: unknown): Promise<void> {
    return (
      this.transport
        ?.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })
        .catch(() => undefined) ?? Promise.resolve()
    );
  }

  close(): void {
    this.state = 'off';
    this.subscribed.clear();
    for (const c of this.inbound.values()) c.abort();
    this.inbound.clear();
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.fail(new Error('servidor detenido'));
    }
    this.pending.clear();
    this.transport?.close();
    this.transport = undefined;
  }
}

// ---------------------------------------------------------------- manager

export interface McpServerStatus {
  /** `global:<name>`, `project:<name>` or `plugin:<plugin>/<name>` */
  id: string;
  name: string;
  scope: McpScope;
  /** 4.3a: the plugin it comes from (scope "plugin"). */
  plugin?: string;
  kind: 'stdio' | 'http';
  /** Command line or URL (secrets are not in it). */
  target: string;
  state: McpState;
  error?: string;
  /**
   * 4.1d: `permission` (allow / ask / block), `app` (it has an MCP App) and `appOnly` (only its
   * view may call it: never offered to the agent).
   */
  tools: {
    name: string;
    description?: string;
    permission: McpToolPermission;
    app?: boolean;
    appOnly?: boolean;
  }[];
  /** 4.1d: the server's default permission (its own tools may say otherwise). */
  permission: McpToolPermission;
  disabled: boolean;
  /** OAuth of an HTTP server (absent when it does not use it). */
  auth?: McpAuthStatus;
  /** 4.1b: how many resources and prompts it offers (absent when it offers none). */
  resources?: number;
  prompts?: number;
  /** 4.1c: its sampling: allowed always, spent today and the daily budget. */
  sampling?: McpSamplingStatus;
}

export interface McpProjectInfo {
  root: string;
  file: string | null;
  trusted: boolean;
  errors: string[];
}

export interface McpToolBinding {
  connection: McpConnection;
  /** 4.1d: the connection's id and the key of its permissions (a project's: per project). */
  id: string;
  key: string;
  server: string;
  scope: McpScope;
  tool: McpToolInfo;
  /** 4.1b: a tool Zinarix adds for the server (read its resources), not one of the server's. */
  builtin?: 'read_resource';
}

/** 4.1b: the agent tool that reads a server's resources (one per server that has them). */
const READ_RESOURCE: McpToolInfo = {
  name: 'read_resource',
  annotations: { readOnlyHint: true, title: 'Read a resource' },
};

const PROJECT_FILES = ['.zinarix/mcp.json', '.cursor/mcp.json'];

/** 4.3a: "plugin" = a server of an installed plugin (trusted like the global config). */
export type McpScope = 'global' | 'project' | 'plugin';

/** 4.3a: the servers of the installed plugins that are on. */
export interface McpPluginSource {
  mcpServers(): { plugin: string; dir: string; servers: Record<string, unknown> }[];
}

interface WantedServer {
  name: string;
  cfg: McpServerConfig;
  scope: McpScope;
  cwd?: string;
  plugin?: string;
}

/** 4.1d: one MCP App shown in a chat. */
interface McpAppEntry {
  connection: McpConnection;
  key: string;
  server: string;
  tool: string;
  html: string;
  csp: string;
  data: McpAppData;
}

export class McpManager {
  private readonly conns = new Map<string, McpConnection>();
  /** Exposed tool name → binding, rebuilt by tools(). */
  private bindings = new Map<string, McpToolBinding>();
  private trust: Record<string, string> = {};
  private listeners = new Set<() => void>();
  private projectRoot?: string;
  /** 4.3a: the installed plugins (their MCP servers start like the global ones). */
  plugins?: McpPluginSource;
  /** Sign-in for remote servers (set by main before the first sync; tests pass their own). */
  oauth?: McpOAuth;
  /**
   * 4.1b: the folders of the window whose folder is `root` (multi-root); the roots the
   * servers get. Without it (tests, CLI) the root alone.
   */
  rootFolders?: (root: string) => { path: string; name?: string }[];
  /** 4.1b: resource URIs the chats watch, per connection id (uri → how many chats). */
  private readonly subs = new Map<string, Map<string, number>>();
  private readonly updatedListeners = new Set<(server: string, uri: string) => void>();
  /** 4.1c: forms and AI answers the servers ask for (absent: not offered to them). */
  asks?: McpAsks;
  /** 4.1d: allow / ask / block per tool, per server (key of askKey) → tool (or "*") → choice. */
  private perms: Record<string, Record<string, McpToolPermission>> = {};
  /** 4.1d: the MCP Apps shown in the chats (token → the view and the call it shows). */
  private readonly apps = new Map<string, McpAppEntry>();

  constructor(private readonly dir: string) {
    try {
      const raw = JSON.parse(
        readFileSync(join(dir, 'mcp-tool-permissions.json'), 'utf8'),
      ) as unknown;
      if (raw && typeof raw === 'object')
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (!v || typeof v !== 'object') continue;
          const m: Record<string, McpToolPermission> = {};
          for (const [t, x] of Object.entries(v as Record<string, unknown>))
            if (isPermission(x)) m[t] = x;
          this.perms[k] = m;
        }
    } catch {
      this.perms = {};
    }
    try {
      this.trust = JSON.parse(readFileSync(join(dir, 'mcp-trust.json'), 'utf8')) as Record<
        string,
        string
      >;
    } catch {
      this.trust = {};
    }
  }

  get globalFile(): string {
    return join(this.dir, 'mcp.json');
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit = () => {
    for (const fn of this.listeners) fn();
  };

  /** 4.1b: a watched resource changed (notifications/resources/updated). */
  onResourceUpdated(fn: (server: string, uri: string) => void): () => void {
    this.updatedListeners.add(fn);
    return () => this.updatedListeners.delete(fn);
  }

  /** 4.1b: the roots of the current project (its window's folders), as file:// URIs. */
  roots(): { uri: string; name: string }[] {
    const root = this.projectRoot;
    if (!root) return [];
    let folders: { path: string; name?: string }[] = [];
    try {
      folders = this.rootFolders?.(root) ?? [];
    } catch {
      folders = [];
    }
    return rootsOf(folders.length ? folders : [{ path: root }]);
  }

  /** 4.1b: the window's folders changed (added / removed): the servers ask again. */
  rootsChanged(root?: string): void {
    if (root !== undefined && root !== this.projectRoot) return;
    for (const c of this.conns.values()) c.rootsChanged();
  }

  /** 4.1c: the key of a server's sampling permission and budget (a project's: per project). */
  private askKey(id: string, root: string | undefined): string {
    return id.startsWith('project:') && root ? `${id}@${root}` : id;
  }

  private connectionHost(id: string, name: string, root?: string): ConnectionHost {
    const asks = this.asks;
    const from = { key: this.askKey(id, root), server: name };
    return {
      roots: () => this.roots(),
      subscriptions: () => [...(this.subs.get(id)?.keys() ?? [])],
      updated: (uri) => {
        for (const fn of this.updatedListeners) fn(safeName(name), uri);
      },
      ...(asks
        ? {
            elicit: (params: unknown, signal: AbortSignal) => asks.elicit(from, params, signal),
            sample: (params: unknown, signal: AbortSignal) =>
              asks.sample(from, params, signal).finally(() => this.emit()),
          }
        : {}),
    };
  }

  /** 4.1c: Settings → MCP: the server asks again before each sampling. */
  revokeSampling(id: string): void {
    this.asks?.revoke(this.askKey(id, this.projectRoot));
    this.emit();
  }

  readGlobal(): string {
    try {
      return readFileSync(this.globalFile, 'utf8');
    } catch {
      return '{\n  "mcpServers": {}\n}\n';
    }
  }

  /** Saves the global config (only when it parses) and reconnects what changed. */
  saveGlobal(text: string): { errors: string[] } {
    const p = parseMcpConfig(text);
    if (p.errors.length && !Object.keys(p.servers).length && text.trim())
      return { errors: p.errors };
    writeFileSync(this.globalFile, text, 'utf8');
    this.sync();
    return { errors: p.errors };
  }

  private projectFile(root: string): string | null {
    for (const f of PROJECT_FILES) {
      const p = join(root, f);
      if (existsSync(p)) return p;
    }
    return null;
  }

  private projectText(root: string): { file: string | null; text: string } {
    const file = this.projectFile(root);
    if (!file) return { file: null, text: '' };
    try {
      return { file, text: readFileSync(file, 'utf8') };
    } catch {
      return { file, text: '' };
    }
  }

  private hash(text: string): string {
    return createHash('sha256').update(text).digest('hex');
  }

  project(root: string | undefined): McpProjectInfo | null {
    if (!root) return null;
    const { file, text } = this.projectText(root);
    if (!file) return { root, file: null, trusted: false, errors: [] };
    return {
      root,
      file,
      trusted: this.trust[root] === this.hash(text),
      errors: parseMcpConfig(text).errors,
    };
  }

  /** Trusts (or stops trusting) the current content of the project's MCP file. */
  trustProject(root: string, on: boolean): void {
    const { file, text } = this.projectText(root);
    if (on && file) this.trust[root] = this.hash(text);
    else delete this.trust[root];
    writeFileSync(join(this.dir, 'mcp-trust.json'), JSON.stringify(this.trust, null, 2), 'utf8');
    this.sync(root);
  }

  /** Turns a server of the global config on or off (writes "disabled" in mcp.json). */
  setEnabled(name: string, on: boolean): void {
    let json: { mcpServers?: Record<string, Record<string, unknown>> };
    try {
      json = JSON.parse(this.readGlobal()) as typeof json;
    } catch {
      return;
    }
    const s = json.mcpServers?.[name];
    if (!s) return;
    if (on) delete s.disabled;
    else s.disabled = true;
    writeFileSync(this.globalFile, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
    this.sync();
  }

  restart(id: string): void {
    const c = this.conns.get(id);
    if (!c) return this.sync();
    c.close();
    this.conns.delete(id);
    this.sync();
  }

  /** What should run: the global servers, plus the project's when its file is trusted. */
  private wanted(root: string | undefined): Map<string, WantedServer> {
    const out = new Map<string, WantedServer>();
    for (const [name, cfg] of Object.entries(parseMcpConfig(this.readGlobal()).servers))
      out.set(`global:${name}`, { name, cfg, scope: 'global', cwd: root });
    if (root) {
      const { file, text } = this.projectText(root);
      if (file && this.trust[root] === this.hash(text))
        for (const [name, cfg] of Object.entries(parseMcpConfig(text).servers))
          out.set(`project:${name}`, { name, cfg, scope: 'project', cwd: root });
    }
    // 4.3a: the plugins' servers run from the plugin's folder (relative paths work).
    for (const p of this.plugins?.mcpServers() ?? [])
      for (const [name, cfg] of Object.entries(
        parseMcpConfig(JSON.stringify({ mcpServers: p.servers })).servers,
      ))
        out.set(`plugin:${p.plugin}/${name}`, {
          name,
          cfg,
          scope: 'plugin',
          cwd: p.dir,
          plugin: p.plugin,
        });
    return out;
  }

  /**
   * Starts / stops connections to match the config. One project at a time: the most recent
   * one asked for (the open folder of the window the agent works in).
   */
  sync(root: string | undefined = this.projectRoot, quiet = false): void {
    const changedRoot = root !== this.projectRoot;
    this.projectRoot = root;
    const want = this.wanted(root);
    let changed = changedRoot;
    for (const [id, c] of this.conns) {
      const w = want.get(id);
      if (!w || w.cfg.disabled || JSON.stringify(w.cfg) !== JSON.stringify(c.cfg)) {
        c.close();
        this.conns.delete(id);
        changed = true;
      }
    }
    for (const [id, w] of want) {
      if (w.cfg.disabled || this.conns.has(id)) continue;
      for (const s of secretValues(w.cfg)) registerSecret(s);
      this.conns.set(
        id,
        new McpConnection(
          w.name,
          w.cfg,
          w.cwd,
          this.emit,
          this.oauth,
          this.connectionHost(id, w.name, w.cwd),
        ),
      );
      changed = true;
    }
    // 4.1b: another project now: the servers that kept running get its folders.
    if (changedRoot) for (const c of this.conns.values()) c.rootsChanged();
    if (changed || !quiet) this.emit();
  }

  /**
   * 4.3c: tokens the tools of a connected server add to every message (name, description and
   * schema, ~4 characters per token). null while it is not connected.
   */
  toolTokens(id: string): number | null {
    const c = this.conns.get(id);
    if (!c || c.state !== 'connected') return null;
    let chars = 0;
    for (const t of c.tools)
      if (toolVisibility(t).model)
        chars += JSON.stringify({
          name: t.name,
          description: t.description ?? '',
          parameters: t.inputSchema ?? {},
        }).length;
    return Math.ceil(chars / 4);
  }

  status(root: string | undefined = this.projectRoot): McpServerStatus[] {
    const out: McpServerStatus[] = [];
    for (const [id, w] of this.wanted(root)) {
      const c = this.conns.get(id);
      out.push({
        id,
        name: w.name,
        scope: w.scope,
        ...(w.plugin ? { plugin: w.plugin } : {}),
        kind: 'url' in w.cfg ? 'http' : 'stdio',
        target: 'url' in w.cfg ? w.cfg.url : [w.cfg.command, ...(w.cfg.args ?? [])].join(' '),
        state: w.cfg.disabled ? 'off' : (c?.state ?? 'connecting'),
        ...(c?.error ? { error: c.error } : {}),
        tools: (c?.tools ?? []).map((t) => {
          const v = toolVisibility(t);
          return {
            name: t.name,
            description: t.description?.slice(0, 200),
            permission: permissionOf(this.perms[this.askKey(id, root)], t.name),
            ...(toolUiUri(t) ? { app: true } : {}),
            ...(v.model ? {} : { appOnly: true }),
          };
        }),
        permission: permissionOf(this.perms[this.askKey(id, root)], ALL_TOOLS),
        disabled: Boolean(w.cfg.disabled),
        ...(this.oauth && usesOAuth(w.cfg) ? { auth: this.oauth.status(w.cfg.url) } : {}),
        ...(c?.state === 'connected' && c.resources.length
          ? { resources: c.resources.length }
          : {}),
        ...(c?.state === 'connected' && c.prompts.length ? { prompts: c.prompts.length } : {}),
        ...(this.asks ? { sampling: this.asks.status(this.askKey(id, root)) } : {}),
      });
    }
    return out;
  }

  /**
   * Signs in to a remote server (opens the browser) and reconnects it. A project's server
   * only once its file is trusted (wanted() leaves it out otherwise).
   */
  async login(id: string, signal?: AbortSignal): Promise<void> {
    const w = this.wanted(this.projectRoot).get(id);
    if (!w) throw new Error('Ese servidor MCP ya no está en la configuración.');
    if (!this.oauth || !usesOAuth(w.cfg))
      throw new Error('Ese servidor no usa inicio de sesión (OAuth).');
    await this.oauth.login(w.cfg.url, w.cfg.oauth || {}, signal);
    this.restart(id);
  }

  /** Signs out of a remote server and reconnects it (it will ask to sign in again). */
  async logout(id: string): Promise<void> {
    const w = this.wanted(this.projectRoot).get(id);
    if (!w || !this.oauth || !usesOAuth(w.cfg)) return;
    await this.oauth.logout(w.cfg.url);
    this.restart(id);
  }

  /**
   * Tool definitions for an agent run in `root` (waits a little for servers still starting).
   */
  async tools(root: string | undefined): Promise<ToolDefinition[]> {
    // Always re-checked: the project's file may have changed (and lost its trust) since the
    // last run, and a server started from the old content must not keep serving tools.
    const conns = await this.connected(root);
    if (!conns.length) return [];
    const taken = new Set<string>();
    const bindings = new Map<string, McpToolBinding>();
    const defs: ToolDefinition[] = [];
    for (const [id, c] of conns) {
      if (c.state !== 'connected') continue;
      const scope: McpScope = id.startsWith('project:')
        ? 'project'
        : id.startsWith('plugin:')
          ? 'plugin'
          : 'global';
      const key = this.askKey(id, root);
      for (const tool of c.tools) {
        // 4.1d: a tool only its view may call, or one the user blocked, is never offered.
        if (!toolVisibility(tool).model || permissionOf(this.perms[key], tool.name) === 'block')
          continue;
        const name = toolName(c.name, tool.name, taken);
        bindings.set(name, { connection: c, id, key, server: c.name, scope, tool });
        const schema =
          tool.inputSchema && typeof tool.inputSchema === 'object'
            ? tool.inputSchema
            : { type: 'object', properties: {} };
        defs.push({
          name,
          description: `[MCP ${c.name}] ${(tool.description ?? tool.annotations?.title ?? tool.name).slice(0, 1000)}`,
          parameters: { type: 'object', ...schema },
        });
        if (defs.length >= 200) break;
      }
      // 4.1b: the server's resources, readable by the agent (the list goes in the description).
      if (
        c.resources.length &&
        defs.length < 200 &&
        permissionOf(this.perms[key], READ_RESOURCE.name) !== 'block'
      ) {
        const name = toolName(c.name, READ_RESOURCE.name, taken);
        bindings.set(name, {
          connection: c,
          id,
          key,
          server: c.name,
          scope,
          tool: READ_RESOURCE,
          builtin: 'read_resource',
        });
        const listed = c.resources
          .slice(0, 25)
          .map(
            (r) =>
              `- ${r.uri}${r.title || r.name ? ` — ${(r.title || r.name)!.slice(0, 80)}` : ''}`,
          )
          .join('\n');
        defs.push({
          name,
          description:
            `[MCP ${c.name}] Read a resource of the MCP server "${c.name}" by its URI; without "uri" it lists them all. ` +
            `Resources (${c.resources.length}):\n${listed}${c.resources.length > 25 ? '\n…' : ''}`,
          parameters: {
            type: 'object',
            properties: { uri: { type: 'string', description: 'URI of the resource to read.' } },
          },
        });
      }
    }
    this.bindings = bindings;
    return defs;
  }

  binding(name: string): McpToolBinding | undefined {
    return this.bindings.get(name);
  }

  async call(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ text: string; isError: boolean; raw?: unknown }> {
    const b = this.bindings.get(name);
    if (!b) throw new Error(`Unknown MCP tool ${name}.`);
    if (this.permission(b) === 'block')
      throw new Error(`The user blocked the MCP tool "${b.tool.name}" of "${b.server}".`);
    if (b.connection.state !== 'connected')
      throw new Error(
        `The MCP server "${b.server}" is not connected${b.connection.error ? `: ${b.connection.error}` : ''}.`,
      );
    if (b.builtin === 'read_resource') {
      const uri = typeof args.uri === 'string' ? args.uri.trim() : '';
      if (!uri)
        return {
          text:
            b.connection.resources
              .map(
                (r) =>
                  `${r.uri}\t${r.title || r.name || ''}${r.mimeType ? `\t${r.mimeType}` : ''}${r.description ? `\t${r.description.slice(0, 200)}` : ''}`,
              )
              .join('\n') || '(no resources)',
          isError: false,
        };
      const r = await b.connection.request('resources/read', { uri }, CALL_TIMEOUT, signal);
      return { text: resourceText(r, MAX_RESULT), isError: false };
    }
    const r = await b.connection.request(
      'tools/call',
      { name: b.tool.name, arguments: args },
      CALL_TIMEOUT,
      signal,
    );
    return { ...resultText(r), raw: r };
  }

  // ---------------------------------------------------------------- 4.1d: permissions

  /** A bound tool's permission (read now: Settings may have changed it during the run). */
  permission(b: McpToolBinding): McpToolPermission {
    return permissionOf(this.perms[b.key], b.tool.name);
  }

  /** Settings → MCP: allow / ask / block one tool of a server, or all of them (ALL_TOOLS). */
  setToolPermission(
    id: string,
    tool: string,
    perm: McpToolPermission,
    root: string | undefined = this.projectRoot,
  ): void {
    if (!this.wanted(root).has(id))
      throw new Error('Ese servidor MCP ya no está en la configuración.');
    const key = this.askKey(id, root);
    const next = withPermission(this.perms[key], tool, perm);
    if (Object.keys(next).length) this.perms[key] = next;
    else delete this.perms[key];
    writeFileSync(
      join(this.dir, 'mcp-tool-permissions.json'),
      JSON.stringify(this.perms, null, 2),
      'utf8',
    );
    this.emit();
  }

  // ---------------------------------------------------------------- 4.1d: MCP Apps

  /**
   * The view of a tool the agent just called, when the tool has one: its HTML is read now
   * (resources/read on the same server) and kept under a new token with the call's input and
   * result. Null when the tool has no view or the server does not give a valid one.
   */
  async appFor(
    name: string,
    args: Record<string, unknown>,
    result: unknown,
    signal?: AbortSignal,
  ): Promise<McpAppView | null> {
    const b = this.bindings.get(name);
    const uri = b && !b.builtin ? toolUiUri(b.tool) : null;
    if (!b || !uri) return null;
    const page = await this.appPageOf(b.connection, uri, signal).catch(() => null);
    if (!page) return null;
    const token = randomUUID();
    this.apps.set(token, {
      connection: b.connection,
      key: b.key,
      server: b.server,
      tool: b.tool.name,
      html: page.html,
      csp: page.csp,
      data: { input: args, result },
    });
    // The oldest views are forgotten (their frames show "no longer available").
    while (this.apps.size > 100) this.apps.delete(this.apps.keys().next().value!);
    return {
      token,
      server: safeName(b.server),
      tool: b.tool.name,
      title: b.tool.annotations?.title || b.tool.name,
      ...(page.prefersBorder !== undefined ? { prefersBorder: page.prefersBorder } : {}),
      connect: page.connect,
    };
  }

  /** resources/read of a view: text/html (the mcp-app profile), at most 2 MB. */
  private async appPageOf(
    c: McpConnection,
    uri: string,
    signal?: AbortSignal,
  ): Promise<{ html: string; csp: string; connect: string[]; prefersBorder?: boolean } | null> {
    const r = (await c.request('resources/read', { uri }, CALL_TIMEOUT, signal)) as {
      contents?: {
        uri?: string;
        mimeType?: string;
        text?: string;
        blob?: string;
        _meta?: unknown;
      }[];
    };
    const contents = Array.isArray(r?.contents) ? r.contents : [];
    const item = contents.find((x) => x && (x.uri === uri || contents.length === 1));
    if (!item || !/^text\/html\b/i.test(String(item.mimeType ?? ''))) return null;
    const html =
      typeof item.text === 'string'
        ? item.text
        : typeof item.blob === 'string'
          ? Buffer.from(item.blob, 'base64').toString('utf8')
          : '';
    if (!html || html.length > MCP_APP_MAX_HTML) return null;
    // The content's _meta wins; resources/list may carry it too.
    const listed = c.resources.find((x) => x.uri === uri) as { _meta?: unknown } | undefined;
    const meta = item._meta ?? listed?._meta;
    const csp = appCspOf(meta);
    const border = (meta as { ui?: { prefersBorder?: unknown } } | undefined)?.ui?.prefersBorder;
    return {
      html,
      csp: appCspHeader(csp),
      connect: csp.connectDomains ?? [],
      ...(typeof border === 'boolean' ? { prefersBorder: border } : {}),
    };
  }

  /** zmcp://app/<token>: the view's HTML and the CSP it is served with. */
  appPage(token: string): { html: string; csp: string } | null {
    const a = this.apps.get(token);
    return a ? { html: a.html, csp: a.csp } : null;
  }

  /** What the frame shows: the call's arguments and result (null: the view was forgotten). */
  appData(token: string): McpAppData | null {
    return this.apps.get(token)?.data ?? null;
  }

  private app(token: string): McpAppEntry {
    const a = this.apps.get(token);
    if (!a) throw new Error('Esta interfaz MCP ya no está disponible.');
    if (a.connection.state !== 'connected')
      throw new Error(`El servidor MCP "${a.server}" no está conectado.`);
    return a;
  }

  /**
   * tools/call from a view: only tools its server marks for the app (visibility "app"), never
   * a blocked one; "ask" needs `confirmed` (the window asked the user). Returns the raw
   * CallToolResult, or { needsConfirm } so the window asks first.
   */
  async appCall(
    token: string,
    tool: string,
    args: Record<string, unknown>,
    confirmed: boolean,
    signal?: AbortSignal,
  ): Promise<{ needsConfirm: true } | { result: unknown }> {
    const a = this.app(token);
    const info = a.connection.tools.find((t) => t.name === tool);
    if (!info) throw new Error(`El servidor "${a.server}" no tiene la herramienta "${tool}".`);
    if (!toolVisibility(info).app)
      throw new Error(`La herramienta "${tool}" no se puede llamar desde la interfaz.`);
    const perm = permissionOf(this.perms[a.key], tool);
    if (perm === 'block') throw new Error(`Bloqueaste la herramienta "${tool}" de "${a.server}".`);
    if (perm === 'ask' && !confirmed) return { needsConfirm: true };
    const result = await a.connection.request(
      'tools/call',
      { name: tool, arguments: args },
      CALL_TIMEOUT,
      signal,
    );
    return { result };
  }

  /** resources/read from a view: the same server only. */
  async appRead(token: string, uri: string, signal?: AbortSignal): Promise<unknown> {
    return this.app(token).connection.request('resources/read', { uri }, CALL_TIMEOUT, signal);
  }

  /** The running connections of `root` (waits a little for servers still starting). */
  private async connected(root: string | undefined): Promise<[string, McpConnection][]> {
    // Always re-checked: the project's file may have changed (and lost its trust) since the
    // last run, and a server started from the old content must not keep serving.
    this.sync(root, true);
    const conns = [...this.conns.entries()];
    if (!conns.length) return [];
    await Promise.race([
      Promise.allSettled(conns.map(([, c]) => c.ready)),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
    return conns.filter(([, c]) => c.state === 'connected');
  }

  /**
   * The connection of a server by its safe name ("@mcp:<server>:…"). The project's server
   * wins over a global one with the same name (it is the more specific).
   */
  private bySafeName(server: string): [string, McpConnection] {
    let found: [string, McpConnection] | undefined;
    for (const [id, c] of this.conns)
      if (safeName(c.name) === server && (!found || id.startsWith('project:'))) found = [id, c];
    if (!found) throw new Error(`No hay un servidor MCP llamado "${server}".`);
    if (found[1].state !== 'connected')
      throw new Error(
        `El servidor MCP "${found[1].name}" no está conectado${found[1].error ? `: ${found[1].error}` : ''}.`,
      );
    return found;
  }

  /** 4.1b: the resources of every connected server of `root` ("@mcp:" in the chat). */
  async resources(root: string | undefined): Promise<McpResourceView[]> {
    const out: McpResourceView[] = [];
    for (const [, c] of await this.connected(root))
      for (const r of c.resources)
        out.push({
          server: safeName(c.name),
          uri: r.uri,
          name: typeof r.name === 'string' && r.name ? r.name : r.uri,
          ...(typeof r.title === 'string' && r.title ? { title: r.title } : {}),
          ...(typeof r.description === 'string' && r.description
            ? { description: r.description.slice(0, 300) }
            : {}),
          ...(typeof r.mimeType === 'string' ? { mimeType: r.mimeType } : {}),
          ...(typeof r.size === 'number' ? { size: r.size } : {}),
          subscribable: c.caps.resources?.subscribe === true,
        });
    return out;
  }

  /**
   * 4.1b: reads a resource for the chat ("@mcp:<server>:<uri>"); `watch` subscribes to it,
   * so its "updated" notices reach the chat (onResourceUpdated) until unwatch().
   */
  async readResource(
    server: string,
    uri: string,
    watch = false,
    signal?: AbortSignal,
  ): Promise<{ text: string; name: string; watched: boolean }> {
    const [id, c] = this.bySafeName(server);
    const r = await c.request('resources/read', { uri }, CALL_TIMEOUT, signal);
    const info = c.resources.find((x) => x.uri === uri);
    let watched = false;
    if (watch && c.caps.resources?.subscribe) {
      const m = this.subs.get(id) ?? new Map<string, number>();
      this.subs.set(id, m);
      m.set(uri, (m.get(uri) ?? 0) + 1);
      watched = await c.subscribe(uri).catch(() => false);
      if (!watched) this.dropSub(id, uri);
    }
    return { text: resourceText(r), name: info?.title || info?.name || uri, watched };
  }

  private dropSub(id: string, uri: string): boolean {
    const m = this.subs.get(id);
    const n = (m?.get(uri) ?? 0) - 1;
    if (!m || n < 0) return false;
    if (n > 0) {
      m.set(uri, n);
      return false;
    }
    m.delete(uri);
    if (!m.size) this.subs.delete(id);
    return true;
  }

  /** 4.1b: a chat stops watching a resource (unsubscribed when no chat watches it). */
  async unwatchResource(server: string, uri: string): Promise<void> {
    for (const [id, c] of this.conns)
      if (safeName(c.name) === server && this.dropSub(id, uri)) await c.unsubscribe(uri);
  }

  /** 4.1b: the prompts of every connected server of `root` ("/<server>:<prompt>"). */
  async prompts(root: string | undefined): Promise<McpPromptView[]> {
    const out: McpPromptView[] = [];
    const seen = new Set<string>();
    // project servers first: they win a clash of names (as in bySafeName)
    const conns = (await this.connected(root)).sort(
      ([a], [b]) => Number(b.startsWith('project:')) - Number(a.startsWith('project:')),
    );
    for (const [, c] of conns)
      for (const p of c.prompts) {
        const server = safeName(c.name);
        const command = safeName(p.name);
        const key = `${server}:${command}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          server,
          name: p.name,
          command,
          ...(typeof p.title === 'string' && p.title ? { title: p.title } : {}),
          ...(typeof p.description === 'string' && p.description
            ? { description: p.description.slice(0, 500) }
            : {}),
          arguments: (p.arguments ?? []).map((a) => ({
            name: a.name,
            ...(typeof a.description === 'string'
              ? { description: a.description.slice(0, 200) }
              : {}),
            ...(a.required === true ? { required: true } : {}),
          })),
        });
      }
    return out;
  }

  /**
   * 4.1b: runs a prompt ("/<server>:<command> …") and returns the message it makes. The
   * command is matched without case, like the chat's other "/" commands.
   */
  async getPrompt(
    server: string,
    command: string,
    args: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ text: string; description?: string }> {
    const [, c] = this.bySafeName(server);
    const p =
      c.prompts.find((x) => safeName(x.name) === command) ??
      c.prompts.find((x) => safeName(x.name).toLowerCase() === command.toLowerCase());
    if (!p) throw new Error(`El servidor MCP "${c.name}" no tiene el prompt "${command}".`);
    const r = (await c.request(
      'prompts/get',
      { name: p.name, arguments: args },
      CALL_TIMEOUT,
      signal,
    )) as { description?: unknown };
    const text = promptText(r);
    if (!text.trim()) throw new Error(`El prompt "${p.name}" llegó vacío.`);
    return { text, ...(typeof r?.description === 'string' ? { description: r.description } : {}) };
  }

  shutdown(): void {
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
  }
}
