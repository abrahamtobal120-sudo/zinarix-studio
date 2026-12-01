/**
 * 4.4a: Agent Client Protocol (ACP, https://agentclientprotocol.com) — the pure part, shared
 * by main (main/acp.ts runs the agents) and the window (the session view of the Agents board).
 *
 * ACP is JSON-RPC 2.0 over the agent's stdio, one message per line. Zinarix is the client:
 * it starts the agent (Claude Code, Codex, Gemini CLI, Junie, OpenCode or one the user adds),
 * opens a session in the project folder, sends prompts, and answers what the agent asks of the
 * editor: permissions (`session/request_permission`), reading and writing files
 * (`fs/*`) and running commands (`terminal/*`). What the agent reports
 * (`session/update`: text, reasoning, tool calls with their diffs, plan, modes, usage) is
 * folded here into one `AcpSessionView`.
 *
 * Nothing here touches the disk or processes.
 */

/** The ACP version Zinarix speaks (stable v1). */
export const ACP_PROTOCOL_VERSION = 1;

/** JSON-RPC error the agent returns when it needs the user to log in first. */
export const ACP_AUTH_REQUIRED = -32000;

// ---------------------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------------------

export interface AcpAgentDef {
  /** Lowercase id: "claude-code", "gemini"… */
  id: string;
  name: string;
  /** Program to start (found on PATH) and its arguments. */
  command: string;
  args: string[];
  /** Extra environment variables (not secrets: those stay in the user's own login). */
  env?: Record<string, string>;
  /** How to install it / log in (shown when it is not found or asks to log in). */
  install?: string;
  homepage?: string;
  /** Added by the user in settings (not one of the known ones). */
  custom?: boolean;
  /** 4.4b: installed from the store (its version). */
  store?: string;
}

/**
 * The agents Zinarix knows. Claude Code and Codex speak ACP through their official adapters
 * (npx, pinned versions); Gemini CLI, Junie and OpenCode speak it themselves.
 */
export const ACP_AGENTS: readonly AcpAgentDef[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    command: 'npx',
    args: ['-y', '@agentclientprotocol/claude-agent-acp@0.113.0'],
    install:
      'Necesita Node.js y haber iniciado sesión en Claude Code (`claude`) o la variable ANTHROPIC_API_KEY.',
    homepage: 'https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp',
  },
  {
    id: 'codex',
    name: 'Codex',
    command: 'npx',
    args: ['-y', '@agentclientprotocol/codex-acp@2.12.1'],
    install: 'Necesita Node.js y haber iniciado sesión en Codex (`codex login`) u OPENAI_API_KEY.',
    homepage: 'https://www.npmjs.com/package/@agentclientprotocol/codex-acp',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    command: 'gemini',
    args: ['--acp'],
    install: 'npm install -g @google/gemini-cli y luego `gemini` para iniciar sesión.',
    homepage: 'https://github.com/google-gemini/gemini-cli',
  },
  {
    id: 'junie',
    name: 'Junie',
    command: 'junie',
    args: ['--acp=true'],
    install: 'npm install -g @jetbrains/junie-cli y luego `junie` para iniciar sesión.',
    homepage: 'https://junie.jetbrains.com/docs/junie-cli-acp.html',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    command: 'opencode',
    args: ['acp'],
    install: 'npm install -g opencode-ai y luego `opencode auth login`.',
    homepage: 'https://opencode.ai/docs/acp',
  },
];

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A custom agent from settings, checked; null when it is not usable. */
export function cleanAgentDef(x: unknown): AcpAgentDef | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim().toLowerCase() : '';
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  const command = typeof o.command === 'string' ? o.command.trim() : '';
  if (!ID_RE.test(id) || !command || command.length > 400) return null;
  const args = Array.isArray(o.args)
    ? o.args.filter((a): a is string => typeof a === 'string').slice(0, 40)
    : [];
  const env: Record<string, string> = {};
  if (o.env && typeof o.env === 'object')
    for (const [k, v] of Object.entries(o.env as Record<string, unknown>))
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string') env[k] = v;
  return {
    id,
    name: (name || id).slice(0, 60),
    command,
    args,
    ...(Object.keys(env).length ? { env } : {}),
    custom: true,
  };
}

/**
 * The known agents, then the ones installed from the store (4.4b), then the user's from
 * settings: each one with a known id replaces how that one is started.
 */
export function mergeAgents(
  custom: unknown,
  installed: readonly (AcpAgentDef & { store: string })[] = [],
): AcpAgentDef[] {
  const out: AcpAgentDef[] = ACP_AGENTS.map((a) => ({ ...a, args: [...a.args] }));
  for (const a of installed) {
    if (!ID_RE.test(a.id)) continue;
    const i = out.findIndex((x) => x.id === a.id);
    const def: AcpAgentDef = {
      ...(i >= 0 ? out[i]! : {}),
      id: a.id,
      name: a.name,
      command: a.command,
      args: [...a.args],
      ...(a.env ? { env: a.env } : {}),
      ...(a.homepage ? { homepage: a.homepage } : {}),
      store: a.store,
    };
    // Installed by Zinarix: nothing left to install.
    delete def.install;
    if (i >= 0) out[i] = def;
    else out.push(def);
  }
  const list = Array.isArray(custom) ? custom : [];
  for (const raw of list) {
    const a = cleanAgentDef(raw);
    if (!a) continue;
    const i = out.findIndex((x) => x.id === a.id);
    if (i >= 0) {
      // The user's command wins, also over one installed from the store.
      const { store: _store, ...known } = out[i]!;
      out[i] = {
        ...known,
        command: a.command,
        args: a.args,
        ...(a.env ? { env: a.env } : {}),
        name: a.name && a.name !== a.id ? a.name : known.name,
        custom: true,
      };
    } else out.push(a);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// The session as the window shows it
// ---------------------------------------------------------------------------------------

export type AcpToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other';

export type AcpToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export interface AcpDiff {
  path: string;
  /** null: a new file. */
  oldText: string | null;
  newText: string;
}

export interface AcpToolItem {
  kind: 'tool';
  id: string;
  title: string;
  toolKind: AcpToolKind;
  status: AcpToolStatus;
  /** Text the tool produced (content blocks). */
  text: string;
  diffs: AcpDiff[];
  /** Terminals (terminal/create) whose output belongs to this call. */
  terminals: string[];
  /** Files it touches ("path:line"). */
  locations: string[];
  /** The command, when it runs one (from rawInput or the title). */
  command?: string;
}

export type AcpItem =
  | { kind: 'user'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'thought'; text: string }
  | AcpToolItem
  | {
      kind: 'plan';
      entries: { content: string; status: string; priority?: string }[];
    }
  | { kind: 'notice'; text: string; tone: 'info' | 'warn' | 'error' };

export type AcpPermissionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: AcpPermissionKind;
}

/** A question of the agent waiting for the user. */
export interface AcpPermissionView {
  /** The tool call it is about (what the board's approval answers). */
  toolCallId: string;
  title: string;
  toolKind: AcpToolKind;
  options: AcpPermissionOption[];
  diffs: AcpDiff[];
  command?: string;
  locations: string[];
}

export interface AcpTerminalView {
  command: string;
  /** The end of what it printed. */
  output: string;
  exitCode?: number | null;
  signal?: string | null;
  running: boolean;
}

/** A file the agent changed in this session. */
export interface AcpChangeView {
  path: string;
  added: number;
  removed: number;
  /** A new file (it did not exist). */
  created: boolean;
  at: number;
  /** "Deshacer" was used. */
  reverted?: boolean;
}

export type AcpSessionState =
  | 'starting'
  /** The agent needs the user to log in (authMethods). */
  | 'auth'
  | 'idle'
  | 'working'
  /** Working, and a permission waits for the user. */
  | 'waiting'
  | 'closed'
  | 'failed';

export interface AcpSessionView {
  /** Zinarix's id of the session ("acp1"…). */
  id: string;
  agentId: string;
  agentName: string;
  /** Name and version the agent reported. */
  agentInfo?: { name: string; version?: string };
  cwd: string;
  windowId: number;
  state: AcpSessionState;
  error?: string;
  /** The first prompt (or the title the agent gave the session). */
  title: string;
  items: AcpItem[];
  permissions: AcpPermissionView[];
  terminals: Record<string, AcpTerminalView>;
  changes: AcpChangeView[];
  modes?: { current: string; available: { id: string; name: string; description?: string }[] };
  commands: { name: string; description: string }[];
  authMethods: { id: string; name: string; description?: string }[];
  usage?: { used: number; size: number; cost?: { amount: number; currency: string } };
  /** The agent accepts images in prompts. */
  images: boolean;
  stopReason?: string;
  startedAt: number;
  updatedAt: number;
}

export function emptySession(o: {
  id: string;
  agent: Pick<AcpAgentDef, 'id' | 'name'>;
  cwd: string;
  windowId: number;
  title?: string;
  now: number;
}): AcpSessionView {
  return {
    id: o.id,
    agentId: o.agent.id,
    agentName: o.agent.name,
    cwd: o.cwd,
    windowId: o.windowId,
    state: 'starting',
    title: (o.title ?? '').split('\n')[0]!.trim().slice(0, 120) || o.agent.name,
    items: [],
    permissions: [],
    terminals: {},
    changes: [],
    commands: [],
    authMethods: [],
    images: false,
    startedAt: o.now,
    updatedAt: o.now,
  };
}

/** Limits, so a long session does not grow the window's memory without end. */
export const ACP_LIMITS = {
  items: 600,
  text: 200_000,
  diffText: 400_000,
  terminalView: 20_000,
};

function clip(s: string, max: number): string {
  return s.length > max ? `…${s.slice(s.length - max + 1)}` : s;
}

type Json = Record<string, unknown>;

const isObj = (x: unknown): x is Json => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown): string => (typeof x === 'string' ? x : '');

/** One ACP content block as text (images and audio as a short note). */
export function blockText(b: unknown): string {
  if (!isObj(b)) return '';
  switch (b.type) {
    case 'text':
      return str(b.text);
    case 'image':
      return '[imagen]';
    case 'audio':
      return '[audio]';
    case 'resource_link':
      return `[${str(b.title) || str(b.name) || str(b.uri)}](${str(b.uri)})`;
    case 'resource': {
      const r = isObj(b.resource) ? b.resource : {};
      return typeof r.text === 'string' ? r.text : `[${str(r.uri)}]`;
    }
    default:
      return '';
  }
}

const TOOL_KINDS = new Set<AcpToolKind>([
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
]);
const TOOL_STATUS = new Set<AcpToolStatus>(['pending', 'in_progress', 'completed', 'failed']);

function toolKind(x: unknown): AcpToolKind | undefined {
  return TOOL_KINDS.has(x as AcpToolKind) ? (x as AcpToolKind) : undefined;
}

/** The diffs inside a tool call's content. */
export function contentDiffs(content: unknown): AcpDiff[] {
  if (!Array.isArray(content)) return [];
  const out: AcpDiff[] = [];
  for (const c of content)
    if (
      isObj(c) &&
      c.type === 'diff' &&
      typeof c.path === 'string' &&
      typeof c.newText === 'string'
    )
      out.push({
        path: c.path,
        oldText: typeof c.oldText === 'string' ? clip(c.oldText, ACP_LIMITS.diffText) : null,
        newText: clip(c.newText, ACP_LIMITS.diffText),
      });
  return out;
}

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => isObj(c) && c.type === 'content')
    .map((c) => blockText((c as Json).content))
    .filter(Boolean)
    .join('\n');
}

function contentTerminals(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((c): c is Json => isObj(c) && c.type === 'terminal' && typeof c.terminalId === 'string')
    .map((c) => c.terminalId as string);
}

function locations(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x
    .filter((l): l is Json => isObj(l) && typeof l.path === 'string')
    .map((l) => (typeof l.line === 'number' ? `${l.path as string}:${l.line}` : (l.path as string)))
    .slice(0, 20);
}

/** The command a tool call runs: rawInput.command (string or array), else nothing. */
function commandOf(raw: unknown): string | undefined {
  if (!isObj(raw)) return undefined;
  const c = raw.command ?? raw.cmd;
  if (typeof c === 'string' && c.trim()) return c.trim();
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return (c as string[]).join(' ');
  return undefined;
}

/** A tool call (or its update) merged into the item that shows it. */
export function mergeTool(prev: AcpToolItem | undefined, tc: Json): AcpToolItem {
  const id = str(tc.toolCallId);
  const base: AcpToolItem = prev ?? {
    kind: 'tool',
    id,
    title: '',
    toolKind: 'other',
    status: 'pending',
    text: '',
    diffs: [],
    terminals: [],
    locations: [],
  };
  const next: AcpToolItem = { ...base };
  if (typeof tc.title === 'string' && tc.title) next.title = tc.title.slice(0, 300);
  const k = toolKind(tc.kind);
  if (k) next.toolKind = k;
  if (TOOL_STATUS.has(tc.status as AcpToolStatus)) next.status = tc.status as AcpToolStatus;
  // content replaces the previous content when it comes (null / missing: unchanged).
  if (Array.isArray(tc.content)) {
    next.diffs = contentDiffs(tc.content);
    next.text = clip(contentText(tc.content), ACP_LIMITS.text);
    next.terminals = contentTerminals(tc.content);
  }
  if (Array.isArray(tc.locations)) next.locations = locations(tc.locations);
  const cmd = commandOf(tc.rawInput);
  if (cmd) next.command = cmd.slice(0, 2000);
  else if (!next.command && next.toolKind === 'execute' && next.title) next.command = next.title;
  if (!next.title) next.title = next.command ?? next.locations[0] ?? next.toolKind;
  return next;
}

function appendText(items: AcpItem[], kind: 'user' | 'agent' | 'thought', text: string): AcpItem[] {
  if (!text) return items;
  const last = items[items.length - 1];
  if (last && last.kind === kind)
    return [...items.slice(0, -1), { kind, text: clip(last.text + text, ACP_LIMITS.text) }];
  return [...items, { kind, text: clip(text, ACP_LIMITS.text) }];
}

function capItems(items: AcpItem[]): AcpItem[] {
  return items.length > ACP_LIMITS.items ? items.slice(items.length - ACP_LIMITS.items) : items;
}

/**
 * One `session/update` folded into the session. Unknown updates change nothing (agents may
 * send newer ones).
 */
export function applyUpdate(s: AcpSessionView, u: unknown, now: number): AcpSessionView {
  if (!isObj(u)) return s;
  let items = s.items;
  const next: AcpSessionView = { ...s, updatedAt: now };
  switch (u.sessionUpdate) {
    case 'user_message_chunk':
      // The user's own prompt is already shown; a replayed session (session/load) sends them.
      items = appendText(items, 'user', blockText(u.content));
      break;
    case 'agent_message_chunk':
      items = appendText(items, 'agent', blockText(u.content));
      break;
    case 'agent_thought_chunk':
      items = appendText(items, 'thought', blockText(u.content));
      break;
    case 'tool_call':
    case 'tool_call_update': {
      const id = str(u.toolCallId);
      if (!id) return s;
      const i = items.findIndex((x) => x.kind === 'tool' && x.id === id);
      const merged = mergeTool(i >= 0 ? (items[i] as AcpToolItem) : undefined, u);
      items = i >= 0 ? items.map((x, j) => (j === i ? merged : x)) : [...items, merged];
      break;
    }
    case 'plan': {
      const entries = Array.isArray(u.entries)
        ? u.entries
            .filter((e): e is Json => isObj(e) && typeof e.content === 'string')
            .map((e) => ({
              content: (e.content as string).slice(0, 500),
              status: str(e.status) || 'pending',
              ...(typeof e.priority === 'string' ? { priority: e.priority } : {}),
            }))
            .slice(0, 50)
        : [];
      // The plan is replaced as a whole: the latest one is updated in place.
      const i = items.map((x) => x.kind).lastIndexOf('plan');
      items =
        i >= 0
          ? items.map((x, j) => (j === i ? { kind: 'plan' as const, entries } : x))
          : [...items, { kind: 'plan', entries }];
      break;
    }
    case 'available_commands_update':
      next.commands = Array.isArray(u.availableCommands)
        ? u.availableCommands
            .filter((c): c is Json => isObj(c) && typeof c.name === 'string')
            .map((c) => ({ name: c.name as string, description: str(c.description) }))
            .slice(0, 100)
        : [];
      break;
    case 'current_mode_update':
      if (next.modes && typeof u.currentModeId === 'string')
        next.modes = { ...next.modes, current: u.currentModeId };
      break;
    case 'session_info_update':
      if (typeof u.title === 'string' && u.title.trim()) next.title = u.title.trim().slice(0, 120);
      break;
    case 'usage_update':
      if (typeof u.used === 'number' && typeof u.size === 'number') {
        const cost = isObj(u.cost) && typeof u.cost.amount === 'number' ? u.cost : undefined;
        next.usage = {
          used: u.used,
          size: u.size,
          ...(cost
            ? { cost: { amount: cost.amount as number, currency: str(cost.currency) } }
            : {}),
        };
      }
      break;
    case 'notice': {
      const text = str(u.message) || str(u.text);
      if (text)
        items = [
          ...items,
          {
            kind: 'notice',
            text: text.slice(0, 2000),
            tone: u.severity === 'error' ? 'error' : u.severity === 'warning' ? 'warn' : 'info',
          },
        ];
      break;
    }
    default:
      return s;
  }
  next.items = capItems(items);
  return next;
}

/** The session modes the agent offers (session/new's answer). */
export function readModes(x: unknown): AcpSessionView['modes'] {
  if (!isObj(x) || typeof x.currentModeId !== 'string' || !Array.isArray(x.availableModes))
    return undefined;
  const available = x.availableModes
    .filter((m): m is Json => isObj(m) && typeof m.id === 'string')
    .map((m) => ({
      id: m.id as string,
      name: str(m.name) || (m.id as string),
      ...(typeof m.description === 'string' ? { description: m.description } : {}),
    }));
  return available.length ? { current: x.currentModeId, available } : undefined;
}

export function readAuthMethods(x: unknown): AcpSessionView['authMethods'] {
  if (!Array.isArray(x)) return [];
  return x
    .filter((m): m is Json => isObj(m) && typeof m.id === 'string')
    .map((m) => ({
      id: m.id as string,
      name: str(m.name) || (m.id as string),
      ...(typeof m.description === 'string' ? { description: m.description } : {}),
    }));
}

const PERMISSION_KINDS = new Set<AcpPermissionKind>([
  'allow_once',
  'allow_always',
  'reject_once',
  'reject_always',
]);

/** `session/request_permission`'s params as the window shows them. */
export function readPermission(params: unknown, known?: AcpToolItem): AcpPermissionView | null {
  if (!isObj(params) || !isObj(params.toolCall) || !Array.isArray(params.options)) return null;
  const tool = mergeTool(known, params.toolCall);
  if (!tool.id) return null;
  const options = params.options
    .filter(
      (o): o is Json =>
        isObj(o) &&
        typeof o.optionId === 'string' &&
        PERMISSION_KINDS.has(o.kind as AcpPermissionKind),
    )
    .map((o) => ({
      optionId: o.optionId as string,
      name: str(o.name) || (o.optionId as string),
      kind: o.kind as AcpPermissionKind,
    }));
  if (!options.length) return null;
  return {
    toolCallId: tool.id,
    title: tool.title,
    toolKind: tool.toolKind,
    options,
    diffs: tool.diffs,
    locations: tool.locations,
    ...(tool.command ? { command: tool.command } : {}),
  };
}

export type BoardChoice = 'approve' | 'always' | 'deny';

/**
 * The agent's option for an answer of the board: "Aprobar" = allow once, "Siempre" = allow
 * always, "Rechazar" = reject once. Undefined when the agent gave no such option.
 */
export function pickOption(
  options: readonly AcpPermissionOption[],
  choice: BoardChoice,
): AcpPermissionOption | undefined {
  const order: Record<BoardChoice, AcpPermissionKind[]> = {
    approve: ['allow_once'],
    always: ['allow_always'],
    deny: ['reject_once', 'reject_always'],
  };
  for (const k of order[choice]) {
    const o = options.find((x) => x.kind === k);
    if (o) return o;
  }
  // An agent that only offers "allow always" (or only "allow once") still gets an approve.
  if (choice === 'approve') return options.find((x) => x.kind === 'allow_always');
  return undefined;
}

/**
 * A tool call as the board describes it: the same tool names Zinarix's own agent uses, so
 * the card reads "$ npm test" or "edit_file src/a.ts" and the approval rules
 * (approvalPolicy: git push, deleting… ask every time) apply to it too.
 */
export function boardTool(t: {
  title: string;
  toolKind: AcpToolKind;
  command?: string;
  locations: string[];
  diffs: AcpDiff[];
}): { name: string; args: Record<string, unknown> } {
  const path = t.diffs[0]?.path ?? t.locations[0]?.replace(/:\d+$/, '');
  switch (t.toolKind) {
    case 'execute':
      return { name: 'run_command', args: { command: t.command ?? t.title } };
    case 'edit':
      return { name: 'edit_file', args: { path: path ?? t.title } };
    case 'delete':
      return { name: 'delete_file', args: { path: path ?? t.title } };
    case 'move':
      return { name: 'move_file', args: { path: path ?? t.title } };
    case 'read':
      return { name: 'read_file', args: { path: path ?? t.title } };
    case 'search':
      return { name: 'search', args: { query: t.title } };
    case 'fetch':
      return { name: 'web_fetch', args: { url: t.title } };
    default:
      return { name: t.title.slice(0, 80) || t.toolKind, args: {} };
  }
}

/** What the board's approval card carries (ToolPreview's fields). */
export function permissionPreview(p: AcpPermissionView): {
  path?: string;
  before?: string;
  after?: string;
  command?: string;
  noAlways?: boolean;
  risk?: 'medium' | 'high';
  warning?: string;
} {
  const d = p.diffs[0];
  const always = p.options.some((o) => o.kind === 'allow_always');
  return {
    ...(d ? { path: d.path, before: d.oldText ?? '', after: d.newText } : {}),
    ...(p.command ? { command: p.command } : {}),
    ...(always ? {} : { noAlways: true }),
    ...(p.toolKind === 'delete' ? { risk: 'medium' as const } : {}),
  };
}

/** Lines added / removed between two texts (a quick count for the list of changes). */
export function countLines(
  before: string | null,
  after: string,
): { added: number; removed: number } {
  const a = before === null ? [] : before.split('\n');
  const b = after.split('\n');
  const left = new Map<string, number>();
  for (const l of a) left.set(l, (left.get(l) ?? 0) + 1);
  let added = 0;
  for (const l of b) {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of left.values()) removed += n;
  return { added, removed };
}

/** The session ids board request ids carry: "acp:<session>:<turn>". */
export const ACP_REQUEST = 'acp:';

export function acpRequestId(session: string, turn: number): string {
  return `${ACP_REQUEST}${session}:${turn}`;
}

export function sessionOfRequest(requestId: string): string | undefined {
  if (!requestId.startsWith(ACP_REQUEST)) return undefined;
  const rest = requestId.slice(ACP_REQUEST.length);
  const i = rest.lastIndexOf(':');
  return i > 0 ? rest.slice(0, i) : undefined;
}

/** The list of agents the window shows: each with whether its program was found. */
export interface AcpAgentView extends AcpAgentDef {
  found: boolean;
}
