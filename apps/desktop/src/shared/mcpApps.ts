/**
 * 4.1d: MCP Apps, deferred loading of MCP tools and a permission per MCP tool. The pure part:
 * no Node, no DOM, no Electron, so main, the renderer and the tests share it.
 *
 * - MCP Apps (extension "io.modelcontextprotocol/ui", spec 2026-01-26): a tool names an HTML
 *   resource (`_meta.ui.resourceUri`, "ui://…") that the host draws in a sandboxed iframe. The
 *   view talks to the host with JSON-RPC over postMessage (ui/initialize, tool-input,
 *   tool-result, tools/call…). `_meta.ui.visibility` says who may call the tool: the model,
 *   the view ("app") or both.
 * - Deferred loading: with many MCP tools, the agent gets find_mcp_tools instead of every
 *   definition, and loads the ones it needs (like use_tools does for Zinarix's own groups).
 * - Permission per tool: allow (no card), ask (the approval card, as before) or block (never
 *   offered, never run). A server-wide default lives under the key "*".
 */

export const MCP_APPS_EXTENSION = 'io.modelcontextprotocol/ui';
export const MCP_APP_MIME = 'text/html;profile=mcp-app';
export const MCP_APPS_PROTOCOL = '2026-01-26';
/** Largest HTML of a view (bigger ones are refused). */
export const MCP_APP_MAX_HTML = 2_000_000;

// ---------------------------------------------------------------- permission per tool

export type McpToolPermission = 'allow' | 'ask' | 'block';
export const MCP_TOOL_PERMISSIONS: readonly McpToolPermission[] = ['allow', 'ask', 'block'];
/** The key of a server's default in its permission map. */
export const ALL_TOOLS = '*';

export function isPermission(v: unknown): v is McpToolPermission {
  return v === 'allow' || v === 'ask' || v === 'block';
}

/** A tool's permission: its own, else the server's default, else "ask". */
export function permissionOf(
  perms: Readonly<Record<string, string>> | undefined,
  tool: string,
): McpToolPermission {
  const own = perms?.[tool];
  if (isPermission(own)) return own;
  const all = perms?.[ALL_TOOLS];
  return isPermission(all) ? all : 'ask';
}

/**
 * Sets a tool's permission (or the server's default with ALL_TOOLS) and returns the new map.
 * The default wipes the tools' own choices (the user just chose one for all of them); "ask"
 * for a tool that would get "ask" anyway is not stored.
 */
export function withPermission(
  perms: Readonly<Record<string, string>> | undefined,
  tool: string,
  perm: McpToolPermission,
): Record<string, McpToolPermission> {
  if (tool === ALL_TOOLS) return perm === 'ask' ? {} : { [ALL_TOOLS]: perm };
  const out: Record<string, McpToolPermission> = {};
  for (const [k, v] of Object.entries(perms ?? {})) if (isPermission(v)) out[k] = v;
  delete out[tool];
  if (permissionOf(out, tool) !== perm) out[tool] = perm;
  return out;
}

// ---------------------------------------------------------------- tool UI and visibility

interface WithMeta {
  _meta?: unknown;
}

const obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/** The "ui://…" resource of a tool's view (the deprecated flat key too); null without one. */
export function toolUiUri(tool: WithMeta): string | null {
  const meta = obj(tool._meta);
  const ui = obj(meta?.ui);
  const uri = ui?.resourceUri ?? meta?.['ui/resourceUri'];
  return typeof uri === 'string' && /^ui:\/\/\S{1,2000}$/.test(uri) ? uri : null;
}

/**
 * Who may call a tool: the model (the agent's list) and/or the view. Without `visibility`
 * both; an invalid or empty list is read as both too (the spec's default).
 */
export function toolVisibility(tool: WithMeta): { model: boolean; app: boolean } {
  const v = obj(obj(tool._meta)?.ui)?.visibility;
  if (!Array.isArray(v)) return { model: true, app: true };
  const model = v.includes('model');
  const app = v.includes('app');
  return model || app ? { model, app } : { model: true, app: true };
}

// ---------------------------------------------------------------- CSP of a view

export interface McpAppCsp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
  baseUriDomains?: string[];
}

/**
 * Origins a view declared, as CSP sources: only https / wss origins (a "*." host allowed),
 * nothing that would widen the policy ("*", 'unsafe-…', other schemes, paths with ";").
 */
export function cspSources(v: unknown, max = 20): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    if (typeof raw !== 'string') continue;
    const s = raw.trim().replace(/\/+$/, '');
    if (!/^(https|wss):\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i.test(s)) continue;
    if (!out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** The view's declared CSP (`_meta.ui.csp`), cleaned. */
export function appCspOf(meta: unknown): McpAppCsp {
  const csp = obj(obj(obj(meta)?.ui)?.csp);
  return {
    connectDomains: cspSources(csp?.connectDomains),
    resourceDomains: cspSources(csp?.resourceDomains),
    frameDomains: cspSources(csp?.frameDomains),
    baseUriDomains: cspSources(csp?.baseUriDomains),
  };
}

/**
 * The Content-Security-Policy a view is served with. Without declared domains: inline scripts
 * and styles, data:/blob: pictures and no network at all (the spec's default, minus 'self':
 * our origin holds other views). Declared domains only add what they name.
 */
export function appCspHeader(csp: McpAppCsp = {}): string {
  const r = (csp.resourceDomains ?? []).join(' ');
  const list = (xs: string[] | undefined, none = "'none'") => (xs?.length ? xs.join(' ') : none);
  const parts = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${r}`.trim(),
    `style-src 'unsafe-inline' ${r}`.trim(),
    `img-src data: blob: ${r}`.trim(),
    `media-src data: blob: ${r}`.trim(),
    `font-src data: ${r}`.trim(),
    `connect-src ${list(csp.connectDomains)}`,
    `frame-src ${list(csp.frameDomains)}`,
    `base-uri ${list(csp.baseUriDomains)}`,
    "object-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
  ];
  return parts.join('; ');
}

/** What the window gets to draw a view (the HTML itself comes from zmcp://app/<token>). */
export interface McpAppView {
  /** Opaque id of this view (main keeps the HTML, the call's input and result). */
  token: string;
  /** The server's safe name and the tool's own name. */
  server: string;
  tool: string;
  title: string;
  /** The view asked for a border (absent: the host decides). */
  prefersBorder?: boolean;
  /** Network origins it may reach (shown to the user; empty = none). */
  connect: string[];
}

/** What the frame asks main for when it is ready: the call it shows. */
export interface McpAppData {
  input: Record<string, unknown>;
  result: unknown;
}

// ---------------------------------------------------------------- deferred loading

export const FIND_MCP_TOOLS = 'find_mcp_tools';
/** "auto" defers once there are more MCP tools than this, or their definitions are big. */
export const DEFER_MIN_TOOLS = 25;
export const DEFER_MIN_CHARS = 40_000;

export type McpToolSearchMode = 'auto' | 'on' | 'off';

/** Whether the agent gets find_mcp_tools instead of every MCP definition. */
export function deferMcpTools(mode: McpToolSearchMode, count: number, chars: number): boolean {
  if (count === 0 || mode === 'off') return false;
  return mode === 'on' || count > DEFER_MIN_TOOLS || chars > DEFER_MIN_CHARS;
}

export interface SearchableTool {
  /** The name the agent calls (mcp__server__tool). */
  name: string;
  description?: string;
}

const words = (s: string): string[] =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);

/**
 * The MCP tools that best match a query: "select:a,b" picks names exactly; otherwise each
 * word counts more in the name than in the description, and every word must appear somewhere
 * for the best results (tools that match only some words come after).
 */
export function searchTools<T extends SearchableTool>(
  list: readonly T[],
  query: string,
  limit = 8,
): T[] {
  const q = query.trim();
  if (/^select:/i.test(q)) {
    const want = q
      .slice(7)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    return want
      .map((w) => list.find((t) => t.name === w) ?? list.find((t) => t.name.endsWith(`__${w}`)))
      .filter((t): t is T => !!t)
      .slice(0, limit);
  }
  const qs = words(q);
  if (!qs.length) return [];
  const scored: { t: T; score: number }[] = [];
  for (const t of list) {
    const name = words(t.name.replace(/^mcp__/, '')).join(' ');
    const desc = words(t.description ?? '').join(' ');
    let score = 0;
    let hit = 0;
    for (const w of qs) {
      const inName = name.split(' ').some((x) => x === w) ? 10 : name.includes(w) ? 6 : 0;
      const inDesc = desc.split(' ').some((x) => x === w) ? 2 : desc.includes(w) ? 1 : 0;
      if (inName || inDesc) hit++;
      score += inName + inDesc;
    }
    if (score > 0) scored.push({ t, score: score + (hit === qs.length ? 100 : 0) });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
    .slice(0, limit)
    .map((x) => x.t);
}

/** find_mcp_tools: its definition (the servers and how many tools each has go in it). */
export function findMcpToolsTool(servers: readonly { name: string; tools: number }[]): {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
} {
  return {
    name: FIND_MCP_TOOLS,
    description:
      `Search the tools of the MCP servers the user connected and load the ones that match: they are available from your next step on. ` +
      `Their definitions are not listed until loaded, because there are many. Use words of what you need ("create issue", "send message"), ` +
      `or "select:<name>,<name>" for exact names. Free, no approval. Servers: ${servers
        .map((s) => `${s.name} (${s.tools} tools)`)
        .join(', ')}.`,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What the tool should do, or select:<names>' },
        limit: { type: 'integer', description: 'Most tools to load (default 8, max 20)' },
      },
      required: ['query'],
    },
  };
}

// ---------------------------------------------------------------- the view's messages

export interface RpcIn {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

/** What the frame's host can do for a view (the component wires these to IPC and the chat). */
export interface AppHostDeps {
  /** tools/call of the view (main checks visibility and permission). */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  /** resources/read of the view (same server only). */
  readResource(uri: string): Promise<unknown>;
  /** ui/open-link: http(s) only, after the user agrees. */
  openLink(url: string): Promise<boolean>;
  /** ui/message: the text goes to the message box (the user sends it). */
  message(text: string): void;
  /** ui/notifications/size-changed */
  size(height: number): void;
  /** ui/notifications/initialized: the host may now send the tool's input and result. */
  ready(): void;
  hostContext(): Record<string, unknown>;
}

export class AppRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** The text of ui/message content (text blocks; other kinds are left out). */
export function messageText(params: unknown): string {
  const p = obj(params);
  const content = p?.content;
  const blocks = Array.isArray(content) ? content : content ? [content] : [];
  return blocks
    .map((b) => {
      const o = obj(b);
      return o?.type === 'text' && typeof o.text === 'string' ? o.text : '';
    })
    .filter(Boolean)
    .join('\n')
    .slice(0, 20_000);
}

/**
 * Answers one message of a view. Returns the JSON-RPC result for requests (throws AppRpcError
 * for errors) and undefined for notifications. Nothing outside this list reaches the server.
 */
export async function handleAppMessage(
  m: RpcIn,
  deps: AppHostDeps,
  version = '1.0',
): Promise<unknown> {
  const p = obj(m.params) ?? {};
  switch (m.method) {
    case 'ui/initialize':
      return {
        protocolVersion: MCP_APPS_PROTOCOL,
        hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {} },
        hostInfo: { name: 'zinarix-studio', version },
        hostContext: deps.hostContext(),
      };
    case 'ui/notifications/initialized':
      deps.ready();
      return undefined;
    case 'ui/notifications/size-changed': {
      const h = Number(p.height);
      if (Number.isFinite(h)) deps.size(h);
      return undefined;
    }
    case 'ping':
      return {};
    case 'notifications/message':
      return undefined;
    case 'tools/call': {
      if (typeof p.name !== 'string' || !p.name)
        throw new AppRpcError(-32602, 'tools/call needs "name".');
      return deps.callTool(p.name, obj(p.arguments) ?? {});
    }
    case 'resources/read': {
      if (typeof p.uri !== 'string' || !p.uri)
        throw new AppRpcError(-32602, 'resources/read needs "uri".');
      return deps.readResource(p.uri);
    }
    case 'ui/open-link': {
      const url = typeof p.url === 'string' ? p.url : '';
      if (!/^https?:\/\//i.test(url)) throw new AppRpcError(-32602, 'Only http(s) links open.');
      if (!(await deps.openLink(url))) throw new AppRpcError(-1, 'The user did not open the link.');
      return {};
    }
    case 'ui/message': {
      const text = messageText(m.params);
      if (!text) throw new AppRpcError(-32602, 'ui/message needs text content.');
      deps.message(text);
      return {};
    }
    case 'ui/request-display-mode':
      // Only inline: the view stays in the chat.
      return { mode: 'inline' };
    default:
      if (m.method?.startsWith('ui/notifications/') || m.method?.startsWith('notifications/'))
        return undefined;
      throw new AppRpcError(-32601, `Method not supported: ${m.method ?? '(none)'}`);
  }
}
