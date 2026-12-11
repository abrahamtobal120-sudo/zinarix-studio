import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { OmniError } from '@omni/shared';
import type { ChatChunk, ChatMessage, ChatRequest, CliProfile } from '@omni/shared';
import { redact } from '@omni/security';
import { catalogModels } from '../models.js';
import type { ConnectionTest, ProviderAdapter, ProviderConfig } from '../types.js';

/**
 * Coding-agent CLIs (Claude Code, Codex, Gemini CLI, Qwen Code, Cursor Agent, Copilot CLI,
 * OpenCode, Amp) driven in their non-interactive mode. They sign in with the user's own
 * account or subscription, run their own tools inside the project folder and stream their
 * answer back; Varen only shows it. Their tool activity is surfaced as reasoning lines,
 * never as tool calls, so Varen's agent never executes anything on their behalf.
 */

/** What the CLI may do: answer only, edit files in the project, or anything (no prompts). */
export type CliMode = 'read' | 'edit' | 'full';

interface Profile {
  /** Output format: one JSON event per line, or plain text. */
  output: 'json' | 'text';
  /** How the prompt reaches the CLI. */
  prompt: 'stdin' | 'arg';
  args(o: { model?: string; mode: CliMode; reasoning?: string }): string[];
  /**
   * Continues an earlier session of this CLI (its id came in the output of that run): the
   * arguments of a normal run turned into a resumed one. CLIs without it start from scratch
   * every turn, with the conversation as history in the prompt.
   */
  resume?(args: string[], id: string): string[];
  install: string;
  login: string;
}

const PROFILES: Record<CliProfile, Profile> = {
  claude: {
    output: 'json',
    prompt: 'stdin',
    args: ({ model, mode }) => [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      mode === 'read' ? 'default' : mode === 'edit' ? 'acceptEdits' : 'bypassPermissions',
      ...(model ? ['--model', model] : []),
    ],
    resume: (args, id) => [...args, '--resume', id],
    install: 'npm install -g @anthropic-ai/claude-code',
    login: 'ejecuta `claude` en una terminal e inicia sesión con /login',
  },
  codex: {
    output: 'json',
    prompt: 'stdin',
    args: ({ model, mode, reasoning }) => [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--sandbox',
      mode === 'read' ? 'read-only' : mode === 'edit' ? 'workspace-write' : 'danger-full-access',
      ...(model ? ['-m', model] : []),
      ...(reasoning ? ['-c', `model_reasoning_effort=${reasoning}`] : []),
      '-',
    ],
    // `codex exec [options] resume <id> -`: the options stay on `exec`, the prompt (stdin)
    // goes after the id.
    resume: (args, id) => [...args.slice(0, -1), 'resume', id, '-'],
    install: 'npm install -g @openai/codex',
    login: 'ejecuta `codex login` en una terminal',
  },
  gemini: {
    output: 'json',
    prompt: 'stdin',
    args: ({ model, mode }) => [
      '--output-format',
      'stream-json',
      '--approval-mode',
      mode === 'read' ? 'default' : mode === 'edit' ? 'auto_edit' : 'yolo',
      ...(model ? ['-m', model] : []),
    ],
    resume: (args, id) => [...args, '--resume', id],
    install: 'npm install -g @google/gemini-cli',
    login: 'ejecuta `gemini` en una terminal e inicia sesión con tu cuenta de Google',
  },
  qwen: {
    output: 'json',
    prompt: 'stdin',
    args: ({ model, mode }) => [
      '--output-format',
      'stream-json',
      '--approval-mode',
      mode === 'read' ? 'default' : mode === 'edit' ? 'auto_edit' : 'yolo',
      ...(model ? ['-m', model] : []),
    ],
    install: 'npm install -g @qwen-code/qwen-code',
    login: 'ejecuta `qwen` en una terminal e inicia sesión',
  },
  cursor: {
    output: 'json',
    // `-p` with no prompt argument reads it from stdin: no command-line length limit, and it
    // also works through the Windows launcher.
    prompt: 'stdin',
    args: ({ model, mode }) => [
      '-p',
      '--output-format',
      'stream-json',
      // Headless runs otherwise stop at the "trust this workspace?" question nobody can answer.
      '--trust',
      ...(mode === 'read' ? ['--mode', 'ask'] : mode === 'full' ? ['--force'] : []),
      ...(model ? ['--model', model] : []),
    ],
    install:
      process.platform === 'win32'
        ? `irm 'https://cursor.com/install?win32=true' | iex (en PowerShell)`
        : 'curl https://cursor.com/install -fsS | bash',
    login: 'ejecuta `cursor-agent login` en una terminal',
  },
  copilot: {
    output: 'text',
    prompt: 'arg',
    args: ({ model, mode }) => [
      ...(mode === 'edit'
        ? ['--allow-tool', 'write']
        : mode === 'full'
          ? ['--allow-all-tools']
          : []),
      ...(model ? ['--model', model] : []),
      '-p',
    ],
    install: 'npm install -g @github/copilot',
    login: 'ejecuta `copilot` en una terminal e inicia sesión con /login',
  },
  opencode: {
    output: 'text',
    prompt: 'stdin',
    args: ({ model }) => ['run', ...(model ? ['-m', model] : [])],
    install: 'npm install -g opencode-ai',
    login: 'ejecuta `opencode auth login` en una terminal',
  },
  amp: {
    output: 'json',
    prompt: 'stdin',
    args: ({ mode }) => [
      '--execute',
      '--stream-json',
      ...(mode === 'full' ? ['--dangerously-allow-all'] : []),
    ],
    install: 'npm install -g @sourcegraph/amp',
    login: 'ejecuta `amp login` en una terminal',
  },
  droid: {
    output: 'text',
    prompt: 'arg',
    // Read-only by default; --auto raises what it may do without asking.
    args: ({ model, mode }) => [
      'exec',
      ...(mode === 'edit' ? ['--auto', 'low'] : mode === 'full' ? ['--auto', 'high'] : []),
      ...(model ? ['-m', model] : []),
    ],
    install:
      process.platform === 'win32'
        ? `irm https://app.factory.ai/cli/windows | iex (en PowerShell)`
        : 'curl -fsSL https://app.factory.ai/cli | sh',
    login: 'ejecuta `droid` en una terminal e inicia sesión (o define FACTORY_API_KEY)',
  },
  kiro: {
    output: 'text',
    prompt: 'arg',
    args: ({ model, mode }) => [
      'chat',
      '--no-interactive',
      ...(mode === 'edit'
        ? ['--trust-tools=fs_read,fs_write']
        : mode === 'full'
          ? ['--trust-all-tools']
          : []),
      ...(model ? ['--model', model] : []),
    ],
    install: 'descárgalo de https://kiro.dev/cli',
    login: 'ejecuta `kiro-cli login` en una terminal (o define KIRO_API_KEY)',
  },
  goose: {
    output: 'text',
    prompt: 'stdin',
    // `-i -` reads the instructions from stdin.
    args: ({ model }) => ['run', '--no-session', ...(model ? ['--model', model] : []), '-i', '-'],
    install: 'descárgalo de https://goose-docs.ai/docs/getting-started/installation',
    login: 'ejecuta `goose configure` en una terminal y elige el proveedor de IA',
  },
  cline: {
    output: 'text',
    prompt: 'arg',
    args: ({ model, mode }) => [
      ...(mode === 'full' ? ['-y'] : []),
      ...(model ? ['--model', model] : []),
    ],
    install: 'npm install -g cline',
    login: 'ejecuta `cline auth` en una terminal',
  },
  generic: {
    output: 'text',
    prompt: 'stdin',
    args: () => [],
    install: 'instala el programa y asegúrate de que está en el PATH',
    login: 'ejecútalo una vez en una terminal e inicia sesión si lo pide',
  },
};

/**
 * CLIs that cannot reach the user's files when run with `noTools` in an empty folder:
 * Claude Code switches every tool off (`--tools ""`); Gemini / Qwen in their default
 * approval mode only read inside the workspace (the empty folder) and nobody can approve
 * their shell or writes headless. The others (Codex's read-only sandbox reads the whole
 * disk, Copilot, Cursor, OpenCode, Amp, generic) can still read files outside it.
 */
const TOOL_FREE: ReadonlySet<CliProfile> = new Set(['claude', 'gemini', 'qwen']);

/** True when this CLI profile answers without access to the user's files under `noTools`. */
export function cliRunsWithoutTools(profile: CliProfile | undefined): boolean {
  return !!profile && TOOL_FREE.has(profile);
}

/** "default" (or nothing) lets the CLI use the model the user picked in it. */
const SAFE_ARG = /^[A-Za-z0-9._:/@[\]=-]+$/;
const MAX_ARG_PROMPT = 100_000;
const MAX_HISTORY = 60_000;

function cli(cfg: ProviderConfig): { profile: CliProfile; spec: Profile; command: string } {
  const c = cfg.entry.cli;
  if (!c)
    throw new OmniError('config', `${cfg.entry.name}: catalog entry has no "cli" section`, {
      provider: cfg.entry.id,
      retryable: false,
    });
  const base = PROFILES[c.profile];
  const extra = c.profile === 'generic' ? (c.args ?? []) : [];
  return {
    profile: c.profile,
    spec: extra.length ? { ...base, args: (o) => [...extra, ...base.args(o)] } : base,
    command: cfg.params?.command || c.command,
  };
}

function contentText(m: ChatMessage): string {
  if (m.role !== 'user') return m.content;
  return typeof m.content === 'string'
    ? m.content
    : m.content
        .map((p) =>
          p.type === 'text'
            ? p.text
            : p.type === 'image'
              ? '[imagen omitida]'
              : '[adjunto omitido]',
        )
        .join('\n');
}

/**
 * One prompt for a stateless CLI run: the last user message, preceded by the earlier turns
 * of the conversation. System prompts are dropped: they describe Varen's own tools, and
 * the CLIs bring their own (plus AGENTS.md / CLAUDE.md from the project).
 */
export function cliPrompt(messages: ChatMessage[]): string {
  const turns = messages.filter(
    (m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim()),
  );
  let last = -1;
  for (let i = turns.length - 1; i >= 0; i--)
    if (turns[i]!.role === 'user') {
      last = i;
      break;
    }
  if (last < 0) return '';
  const current = contentText(turns[last]!);
  let history = turns
    .slice(0, last)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}:\n${contentText(m)}`)
    .join('\n\n');
  if (!history) return current;
  if (history.length > MAX_HISTORY) history = '…' + history.slice(-MAX_HISTORY);
  return `<conversation-history>\n${history}\n</conversation-history>\n\n${current}`;
}

// ---- Resuming CLI sessions ----
//
// Claude Code, Codex and Gemini CLI keep each conversation as a session on disk and can
// continue it (`--resume <id>`). Then a turn sends only the new message, the CLI keeps its
// own tool results and context, and the provider's prompt cache stays warm. Varen sends
// the whole conversation every turn, so the adapter recognizes which session it continues:
// the user turns sent before. Only those: the assistant turns Varen stores may differ from
// what the CLI printed (tool calls taken out), and the agent loop adds its tool protocol to
// the last user turn when sending, which is why the last turn of a session is compared by
// prefix. Anything that does not match (an edited or regenerated turn, another model in
// between, a different folder) starts a new session with the history in the prompt.

/** Session ids are passed as arguments (also through cmd.exe): plain characters only. */
const SESSION_ID = /^[A-Za-z0-9._:-]{1,200}$/;
const MAX_SESSIONS = 200;
/** How much of the last sent turn is kept to recognize it (longer turns start afresh). */
const MAX_SENT = 64_000;

interface CliSession {
  /** Provider, command and folder: a session only continues where it was made. */
  scope: string;
  id: string;
  /** User turns the session holds. */
  turns: number;
  /** Hash of every user turn but its last one. */
  chain: string;
  /** Its last user turn as sent (maybe with the tool protocol after it). */
  sent: string;
  /** Start of its last answer: tells apart two sessions with the same questions. */
  answer: string;
}

/** By session id; Map order is the order of use (the oldest is dropped first). */
const sessions = new Map<string, CliSession>();

/** Forgets every remembered CLI session (tests, or when the user signs out of a CLI). */
export function clearCliSessions(): void {
  sessions.clear();
}

function userTurns(messages: ChatMessage[]): string[] {
  return messages.filter((m) => m.role === 'user').map(contentText);
}

const chainOf = (turns: string[]) =>
  createHash('sha256').update(JSON.stringify(turns)).digest('hex');

/** Letters and digits only: what is left of an answer however it was stored. */
const squash = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 80);

/** The remembered session that holds exactly the turns before the current one, if any. */
function findSession(scope: string, turns: string[], lastAnswer: string): CliSession | undefined {
  if (turns.length < 2) return undefined;
  const prior = turns[turns.length - 2]!;
  const chain = chainOf(turns.slice(0, -2));
  const found = [...sessions.values()].filter(
    (s) =>
      s.scope === scope &&
      s.turns === turns.length - 1 &&
      s.chain === chain &&
      (s.sent === prior || s.sent.startsWith(prior + '\n')),
  );
  if (found.length <= 1) return found[0];
  // Two chats that asked the same: the one whose answer is the one shown, or none.
  const shown = squash(lastAnswer);
  const byAnswer = found.filter((s) => s.answer && shown.startsWith(s.answer));
  return byAnswer.length === 1 ? byAnswer[0] : undefined;
}

function rememberSession(scope: string, id: string, turns: string[], answer: string): void {
  sessions.delete(id);
  sessions.set(id, {
    scope,
    id,
    turns: turns.length,
    chain: chainOf(turns.slice(0, -1)),
    sent: (turns.at(-1) ?? '').slice(0, MAX_SENT),
    answer: squash(answer),
  });
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
}

/**
 * Chat mode only answers; agent mode (Varen sends its tools) lets the CLI act on the
 * open project with the permission level chosen in the provider settings.
 */
export function cliMode(cfg: ProviderConfig, req: ChatRequest): CliMode {
  if (req.noTools || !req.tools?.length || req.readOnly) return 'read';
  // Full access in the chat: anything, even with no folder open (it works from home).
  if (req.access === 'full') return 'full';
  if (!req.cwd) return 'read';
  const m = cfg.params?.mode;
  const base: CliMode = m === 'read' || m === 'full' ? m : 'edit';
  // Auto-approve in the chat: at least editing, whatever the provider mode says.
  return req.access === 'edit' && base === 'read' ? 'edit' : base;
}

const CLI_HINT_FULL =
  'El modo del proveedor no deja hacer esto y nadie puede aprobarlo desde Varen. ' +
  'Para que lo haga sin preguntar, cambia el modo a **full** en Proveedores.';

/** Why the CLI could not act, and what to change: chat mode, no folder, or the provider mode. */
export function cliDeniedHint(cfg: ProviderConfig, req: ChatRequest): string {
  if (!req.tools?.length)
    return (
      'Estás en modo chat, donde el agente solo responde y no puede editar. ' +
      'Activa el interruptor **Agente** junto a la caja de texto y vuelve a pedírselo.'
    );
  if (!req.cwd)
    return (
      'No hay una carpeta abierta: abre la carpeta del proyecto para que el agente pueda editarla, ' +
      'o cambia el modo del chat a **Acceso total** para que guarde donde haga falta.'
    );
  if (req.readOnly)
    return 'Estás en modo **Plan**: el agente solo lee hasta que apruebes el plan. Apruébalo o cambia al modo **Agente**.';
  if (cliMode(cfg, req) === 'read')
    return (
      'El modo del proveedor es **read** (solo lectura). Cámbialo a **edit** para editar ' +
      'archivos, o a **full** para que además ejecute comandos, en Proveedores.'
    );
  return CLI_HINT_FULL;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform !== 'win32') accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the CLI on PATH, plus the usual per-user install folders (a desktop app launched
 * from the menu often has a shorter PATH than the user's shell).
 */
export function findExecutable(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (isAbsolute(command)) return isExecutable(command) ? command : undefined;
  const home = homedir();
  const dirs = [
    ...(env.PATH ?? env.Path ?? '').split(delimiter),
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.amp', 'bin'),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    ...(process.platform === 'win32' && env.APPDATA ? [join(env.APPDATA, 'npm')] : []),
    // Cursor's Windows installer; its PATH change only reaches programs started afterwards.
    ...(process.platform === 'win32' && env.LOCALAPPDATA
      ? [join(env.LOCALAPPDATA, 'cursor-agent')]
      : []),
  ].filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  for (const dir of dirs)
    for (const ext of exts) {
      const file = join(dir, command + ext.toLowerCase());
      if (isExecutable(file)) return file;
    }
  return undefined;
}

function notInstalled(cfg: ProviderConfig, command: string, spec: Profile): OmniError {
  return new OmniError(
    'config',
    `no se encontró \`${command}\` en este equipo. Instálalo con: ${spec.install} ` +
      '(o indica la ruta del programa en el campo "command")',
    { provider: cfg.entry.id, retryable: false },
  );
}

/** Environment for the CLI: the user's own (its login may live there), minus Varen's secrets. */
function cliEnv(thinkingTokens?: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  for (const k of Object.keys(env)) if (/^OMNI_/i.test(k)) delete env[k];
  if (thinkingTokens) env.MAX_THINKING_TOKENS = String(thinkingTokens);
  return env;
}

/** Claude Code's thinking budget (MAX_THINKING_TOKENS) for each reasoning level. */
const CLAUDE_THINKING: Record<string, number> = { low: 4000, medium: 16000, high: 31999 };

const VERSION_DIR = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-(\d{2})-(\d{2})-(\d{2}))?-[a-f0-9]+$/;

/**
 * Cursor's Windows launcher (cursor-agent.cmd → cursor-agent.ps1) only runs a bundled
 * `node.exe index.js`, next to it or in the newest `versions\<version>\`. Running that
 * directly skips cmd.exe and PowerShell, so stopping the run really stops the agent.
 */
export function bundledNode(root: string): { file: string; args: string[] } | undefined {
  const dirs = [root];
  try {
    const versions = readdirSync(join(root, 'versions'), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({ name: e.name, m: VERSION_DIR.exec(e.name) }))
      .filter((v): v is { name: string; m: RegExpExecArray } => !!v.m)
      .map((v) => ({ name: v.name, key: v.m.slice(1, 7).map((n) => Number(n ?? 0)) }))
      .sort((a, b) => {
        for (let i = 0; i < a.key.length; i++)
          if (a.key[i] !== b.key[i]) return b.key[i]! - a.key[i]!;
        return 0;
      });
    for (const v of versions) dirs.push(join(root, 'versions', v.name));
  } catch {
    // No versions folder: only a node.exe beside the launcher can work.
  }
  for (const dir of dirs) {
    const node = join(dir, 'node.exe');
    const entry = join(dir, 'index.js');
    if (isFile(node) && isFile(entry)) return { file: node, args: [entry] };
  }
  return undefined;
}

/** npm installs CLIs on Windows as .cmd shims, which only run through cmd.exe. */
function launch(file: string, args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(extname(file))) {
    const bundled = bundledNode(dirname(file));
    if (bundled) return { file: bundled.file, args: [...bundled.args, ...args], verbatim: false };
    // Every argument is checked against SAFE_ARG first, so nothing here is interpreted by cmd.
    const line = [file, ...args].map((a) => `"${a}"`).join(' ');
    return {
      file: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', `"${line}"`],
      verbatim: true,
    };
  }
  return { file, args, verbatim: false };
}

function classify(cfg: ProviderConfig, spec: Profile, message: string): OmniError {
  const msg = redact(message.trim().slice(0, 2000)) || 'el programa terminó con error';
  const opts = { provider: cfg.entry.id, retryable: false };
  if (
    /log ?in|sign ?in|auth|unauthori[sz]ed|api key|credential|oauth|not logged|expired/i.test(msg)
  )
    return new OmniError('auth', `${msg} — ${spec.login}`, { ...opts, status: 401 });
  if (/rate.?limit|quota|usage limit|too many requests|\b429\b/i.test(msg))
    return new OmniError('rate_limit', msg, { ...opts, status: 429 });
  return new OmniError('server', msg, opts);
}

function summarize(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const o = input as Record<string, unknown>;
  for (const k of ['file_path', 'path', 'command', 'pattern', 'query', 'url', 'description']) {
    const v = o[k];
    if (typeof v === 'string' && v) return v.length > 120 ? v.slice(0, 117) + '…' : v;
    if (Array.isArray(v) && v.length) return v.join(' ').slice(0, 120);
  }
  return '';
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Turns the CLIs' line-delimited JSON into chat chunks. Their event shapes do not overlap,
 * so one parser understands all of them: Claude Code / Amp / Cursor ("system", "assistant",
 * "stream_event", "result"), Gemini / Qwen ("init", "message", "tool_use", "result" with
 * "stats") and Codex ("thread.*", "turn.*", "item.*", or the older "msg" envelope).
 */
export class CliStreamParser {
  private partial = false;
  private hasText = false;
  private endsWithNewline = true;
  private toolSince = false;
  private plain: string[] = [];
  private usage?: Extract<ChatChunk, { type: 'usage' }>;
  /** Tools the CLI wanted but was not allowed to use (nobody can approve them here). */
  private denied: string[] = [];
  /** Fatal error reported by the CLI itself (failed turn, error result). */
  error?: string;
  /** Last non-fatal error event: shown if the process then fails without saying why. */
  lastWarning?: string;
  /** Session (thread) id the CLI reported: lets the next turn resume it. */
  sessionId?: string;

  constructor(
    private readonly output: 'json' | 'text' = 'json',
    /** What the user can change so the blocked tools are allowed next time. */
    private readonly deniedHint = CLI_HINT_FULL,
  ) {}

  private text(s: unknown): ChatChunk[] {
    if (typeof s !== 'string' || !s) return [];
    const out: ChatChunk[] = [];
    if (this.toolSince && this.hasText && !this.endsWithNewline)
      out.push({ type: 'text', delta: '\n\n' });
    this.toolSince = false;
    this.hasText = true;
    this.endsWithNewline = s.endsWith('\n');
    out.push({ type: 'text', delta: s });
    return out;
  }

  private tool(name: unknown, detail = ''): ChatChunk[] {
    this.toolSince = true;
    const label = typeof name === 'string' && name ? name : 'herramienta';
    return [{ type: 'reasoning', delta: `▸ ${label}${detail ? ` ${detail}` : ''}\n` }];
  }

  push(line: string): ChatChunk[] {
    if (this.output === 'text') {
      const clean = line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
      return this.text(clean + '\n');
    }
    const trimmed = line.trim();
    if (!trimmed) return [];
    let ev: Json;
    try {
      ev = JSON.parse(trimmed) as Json;
    } catch {
      this.plain.push(line);
      return [];
    }
    if (!ev || typeof ev !== 'object') return [];
    // Claude Code (`system` init and `result`) and Gemini CLI (`init`) name their session;
    // Codex calls it a thread.
    const sid = ev.type === 'thread.started' ? ev.thread_id : ev.session_id;
    if (typeof sid === 'string' && SESSION_ID.test(sid)) this.sessionId = sid;
    if (ev.msg && typeof ev.msg === 'object' && !ev.type) return this.codexLegacy(ev.msg as Json);
    switch (ev.type) {
      // ---- Claude Code / Amp / Cursor ----
      case 'stream_event': {
        const e = ev.event as Json | undefined;
        if (e?.type !== 'content_block_delta') return [];
        this.partial = true;
        if (e.delta?.type === 'text_delta') return this.text(e.delta.text);
        if (e.delta?.type === 'thinking_delta' && e.delta.thinking)
          return [{ type: 'reasoning', delta: String(e.delta.thinking) }];
        return [];
      }
      case 'assistant': {
        const msg = ev.message as Json | undefined;
        // Claude Code reports its own failures (expired login…) as a synthetic message too;
        // the error result that follows carries them.
        if (!msg || msg.model === '<synthetic>') return [];
        const out: ChatChunk[] = [];
        for (const b of Array.isArray(msg.content) ? (msg.content as Json[]) : []) {
          if (b.type === 'text' && !this.partial) out.push(...this.text(b.text));
          else if (b.type === 'thinking' && !this.partial && b.thinking)
            out.push({ type: 'reasoning', delta: String(b.thinking) });
          else if (b.type === 'tool_use') out.push(...this.tool(b.name, summarize(b.input)));
        }
        return out;
      }
      case 'tool_call': {
        // Cursor: { subtype: "started", tool_call: { readToolCall: { args } } }
        if (ev.subtype !== 'started' || !ev.tool_call) return [];
        const [name, body] = Object.entries(ev.tool_call as Json)[0] ?? [];
        return this.tool(
          String(name ?? '').replace(/ToolCall$/, ''),
          summarize((body as Json)?.args),
        );
      }
      case 'result': {
        if (ev.stats || typeof ev.status === 'string') {
          // Gemini / Qwen
          if (ev.status === 'error') this.error = String(ev.error?.message ?? ev.error ?? 'error');
          const s = (ev.stats ?? {}) as Json;
          if (s.input_tokens != null || s.output_tokens != null)
            this.usage = {
              type: 'usage',
              inputTokens: Number(s.input_tokens ?? 0),
              outputTokens: Number(s.output_tokens ?? 0),
              ...(s.cached ? { cachedTokens: Number(s.cached) } : {}),
            };
          return [];
        }
        if (ev.is_error || (typeof ev.subtype === 'string' && ev.subtype.startsWith('error')))
          this.error = String(
            ev.result || (Array.isArray(ev.errors) ? ev.errors.join('; ') : '') || ev.subtype,
          );
        else if (!this.hasText && typeof ev.result === 'string') return this.text(ev.result);
        for (const d of Array.isArray(ev.permission_denials)
          ? (ev.permission_denials as Json[])
          : []) {
          const detail = summarize(d.tool_input);
          this.denied.push(
            `${String(d.tool_name ?? 'herramienta')}${detail ? ` (${detail})` : ''}`,
          );
        }
        const u = ev.usage as Json | undefined;
        if (u) {
          const cached = Number(u.cache_read_input_tokens ?? 0);
          const written = Number(u.cache_creation_input_tokens ?? 0);
          this.usage = {
            type: 'usage',
            inputTokens: Number(u.input_tokens ?? 0) + cached + written,
            outputTokens: Number(u.output_tokens ?? 0),
            ...(cached ? { cachedTokens: cached } : {}),
            ...(written ? { cacheWriteTokens: written } : {}),
          };
        }
        return [];
      }
      // ---- Gemini CLI / Qwen Code ----
      case 'message':
        return ev.role === 'assistant' ? this.text(ev.content) : [];
      case 'tool_use':
        return this.tool(ev.tool_name ?? ev.name, summarize(ev.parameters ?? ev.input));
      case 'error':
        // Gemini warnings and Codex reconnects both arrive here and are not fatal by themselves.
        this.lastWarning = String(ev.message ?? ev.error ?? '');
        return this.lastWarning ? [{ type: 'reasoning', delta: `⚠ ${this.lastWarning}\n` }] : [];
      // ---- Codex (`codex exec --json`) ----
      case 'item.started': {
        const it = ev.item as Json | undefined;
        if (it?.type === 'command_execution') return this.tool('$', String(it.command ?? ''));
        return [];
      }
      case 'item.completed': {
        const it = (ev.item ?? {}) as Json;
        switch (it.type) {
          case 'agent_message':
            return this.text(it.text);
          case 'reasoning':
            return it.text ? [{ type: 'reasoning', delta: `${String(it.text)}\n` }] : [];
          case 'file_change':
            return this.tool(
              'editar',
              (Array.isArray(it.changes) ? (it.changes as Json[]) : [])
                .map((c) => c.path)
                .join(', '),
            );
          case 'mcp_tool_call':
            return this.tool(`${it.server ?? 'mcp'}.${it.tool ?? ''}`);
          case 'web_search':
            return this.tool('buscar', String(it.query ?? ''));
          case 'error':
            this.lastWarning = String(it.message ?? '');
            return [{ type: 'reasoning', delta: `⚠ ${this.lastWarning}\n` }];
          default:
            return [];
        }
      }
      case 'turn.completed': {
        const u = (ev.usage ?? {}) as Json;
        this.usage = {
          type: 'usage',
          inputTokens: Number(u.input_tokens ?? 0),
          outputTokens: Number(u.output_tokens ?? 0),
          ...(u.cached_input_tokens ? { cachedTokens: Number(u.cached_input_tokens) } : {}),
        };
        return [];
      }
      case 'turn.failed':
        this.error = String(ev.error?.message ?? 'turn failed');
        return [];
      default:
        return [];
    }
  }

  private codexLegacy(m: Json): ChatChunk[] {
    switch (m.type) {
      case 'agent_message':
        return this.text(m.message);
      case 'agent_reasoning':
        return m.text ? [{ type: 'reasoning', delta: `${String(m.text)}\n` }] : [];
      case 'exec_command_begin':
        return this.tool(
          '$',
          Array.isArray(m.command) ? m.command.join(' ') : String(m.command ?? ''),
        );
      case 'error':
        this.error = String(m.message ?? 'error');
        return [];
      default:
        return [];
    }
  }

  /** Chunks left once the process has exited successfully (plain-text fallback, usage, done). */
  finish(): ChatChunk[] {
    const out: ChatChunk[] = [];
    if (!this.hasText && this.plain.length) out.push(...this.text(this.plain.join('\n')));
    if (this.denied.length) {
      const list = [...new Set(this.denied)].map((d) => `- ${d}`).join('\n');
      out.push({
        type: 'text',
        delta: `${this.hasText ? '\n\n' : ''}⚠ No se permitió usar:\n${list}\n\n${this.deniedHint}\n`,
      });
    }
    if (this.usage) out.push(this.usage);
    out.push({ type: 'done', stopReason: 'stop' });
    return out;
  }
}

async function* run(
  cfg: ProviderConfig,
  req: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<ChatChunk> {
  const { spec, command } = cli(cfg);
  // noTools runs live in a throwaway folder: nothing to come back to.
  const scope =
    spec.resume && !req.noTools
      ? JSON.stringify([cfg.entry.id, command, req.cwd ?? ''])
      : undefined;
  const turns = userTurns(req.messages);
  let answer = '';
  const remember = (id: string) => {
    if (scope) rememberSession(scope, id, turns, answer);
  };
  const shown = req.messages.findLast((m) => m.role === 'assistant' && !!m.content.trim());
  const lastAnswer = shown ? contentText(shown) : '';
  const session = scope ? findSession(scope, turns, lastAnswer) : undefined;
  if (session) {
    let wrote = false;
    try {
      for await (const ch of runOnce(cfg, req, signal, turns.at(-1)!, session.id, remember)) {
        if (ch.type === 'text') {
          wrote = true;
          answer += ch.delta;
        }
        yield ch;
      }
      return;
    } catch (e) {
      // The session is gone (cleaned up, made by another version…): once more from scratch,
      // with the history. Not when the answer had started, or for a cause a new run shares.
      const code = e instanceof OmniError ? e.code : '';
      if (wrote || signal.aborted || ['auth', 'rate_limit', 'aborted', 'config'].includes(code))
        throw e;
      sessions.delete(session.id);
      cfg.logger?.debug('cli-agent resume failed, starting a new session', {
        provider: cfg.entry.id,
      });
      answer = '';
    }
  }
  for await (const ch of runOnce(cfg, req, signal, cliPrompt(req.messages), undefined, remember)) {
    if (ch.type === 'text') answer += ch.delta;
    yield ch;
  }
}

/** One CLI process: `prompt` goes in, chat chunks come out; `resume` continues a session. */
async function* runOnce(
  cfg: ProviderConfig,
  req: ChatRequest,
  signal: AbortSignal,
  prompt: string,
  resume: string | undefined,
  onSession: (id: string) => void,
): AsyncGenerator<ChatChunk> {
  const { profile, spec, command } = cli(cfg);
  const file = findExecutable(command);
  if (!file) throw notInstalled(cfg, command, spec);
  const model = req.model && req.model !== 'default' ? req.model : undefined;
  if (model && !SAFE_ARG.test(model))
    throw new OmniError('bad_request', `invalid model name "${model}"`, {
      provider: cfg.entry.id,
      retryable: false,
    });
  if (!prompt.trim())
    throw new OmniError('bad_request', 'empty prompt', {
      provider: cfg.entry.id,
      retryable: false,
    });
  const mode = cliMode(cfg, req);
  let args = spec.args({ model, mode, reasoning: req.reasoning });
  if (resume && spec.resume) args = spec.resume(args, resume);
  // Answer only: Claude Code gets no tools at all (`""` = none).
  if (req.noTools && profile === 'claude') args.push('--tools', '');
  let target = launch(file, args);
  if (spec.prompt === 'arg') {
    if (target.verbatim)
      throw new OmniError(
        'unsupported',
        `${cfg.entry.name} no se puede usar desde Varen en Windows (recibe el mensaje como argumento)`,
        { provider: cfg.entry.id, retryable: false },
      );
    if (prompt.length > MAX_ARG_PROMPT)
      throw new OmniError('bad_request', 'mensaje demasiado largo para este CLI', {
        provider: cfg.entry.id,
        retryable: false,
      });
    target = { ...target, args: [...target.args, prompt] };
  }
  cfg.logger?.debug('cli-agent run', {
    provider: cfg.entry.id,
    mode,
    model: model ?? 'default',
    resumed: !!resume,
  });

  // noTools: a new empty folder, so nothing the CLI reads by default (the project, the home
  // folder, AGENTS.md / CLAUDE.md) is the user's. Removed when the run ends.
  const scratch = req.noTools ? mkdtempSync(join(tmpdir(), 'zinarix-cli-')) : undefined;
  const child = spawn(target.file, target.args, {
    cwd: scratch ?? req.cwd ?? homedir(),
    env: cliEnv(profile === 'claude' && req.reasoning ? CLAUDE_THINKING[req.reasoning] : undefined),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: target.verbatim,
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d: string) => {
    stderr = (stderr + d).slice(-4000);
  });
  const exited = new Promise<{ code: number | null; error?: Error }>((resolve) => {
    child.once('error', (error) => resolve({ code: null, error }));
    child.once('close', (code) => resolve({ code }));
  });
  const kill = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    // Windows: kill() only ends cmd.exe / node; the CLI's own children keep running and keep
    // stdout open, so the answer never stops. taskkill /T takes the whole tree.
    if (process.platform === 'win32' && child.pid) {
      try {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        }).on('error', () => child.kill());
      } catch {
        child.kill();
      }
      return;
    }
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  };
  const onAbort = () => {
    kill();
    // Stop reading now: a grandchild may still hold the pipe, and the loop below only checks
    // the signal when a line arrives.
    lines.close();
    child.stdout.destroy();
    child.stderr.destroy();
  };
  child.stdin.on('error', () => undefined);
  child.stdin.end(spec.prompt === 'stdin' ? prompt : '');

  const parser = new CliStreamParser(spec.output, cliDeniedHint(cfg, req));
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    for await (const line of lines) {
      if (signal.aborted) break;
      yield* parser.push(line);
    }
    if (signal.aborted) throw new OmniError('aborted', 'cancelled', { provider: cfg.entry.id });
    const res = await exited;
    if (signal.aborted) throw new OmniError('aborted', 'cancelled', { provider: cfg.entry.id });
    if (res.error) {
      if ((res.error as NodeJS.ErrnoException).code === 'ENOENT')
        throw notInstalled(cfg, command, spec);
      throw classify(cfg, spec, res.error.message);
    }
    if (parser.error) throw classify(cfg, spec, parser.error);
    if (res.code !== 0)
      throw classify(
        cfg,
        spec,
        stderr.trim() || parser.lastWarning || `${command} terminó con código ${res.code}`,
      );
    // Before the last chunks: a caller may stop reading at "done".
    if (parser.sessionId) onSession(parser.sessionId);
    yield* parser.finish();
  } finally {
    signal.removeEventListener('abort', onAbort);
    lines.close();
    kill();
    if (scratch) {
      // The CLI may still hold the folder for a moment after it is killed (Windows).
      void exited.then(() =>
        rm(scratch, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined),
      );
    }
  }
}

/** Runs `<cli> --version`: proves the program is installed and starts. */
function version(file: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const t = launch(file, ['--version']);
    const child = spawn(t.file, t.args, {
      env: cliEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: t.verbatim,
      timeout: 15_000,
    });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    child.once('error', (e) => resolve({ ok: false, out: e.message }));
    child.once('close', (code) => resolve({ ok: code === 0, out: out.trim().slice(0, 300) }));
  });
}

export const cliAgent: ProviderAdapter = {
  id: 'cli-agent',

  async listModels(cfg) {
    const { spec, command } = cli(cfg);
    if (!findExecutable(command)) throw notInstalled(cfg, command, spec);
    return catalogModels(cfg.entry);
  },

  chat(cfg, req, signal) {
    return run(cfg, req, signal);
  },

  async testConnection(cfg): Promise<ConnectionTest> {
    const { spec, command } = cli(cfg);
    const file = findExecutable(command);
    if (!file)
      return { ok: false, code: 'config', error: notInstalled(cfg, command, spec).message };
    const v = await version(file);
    return v.ok
      ? { ok: true, models: cfg.entry.fallbackModels.length }
      : { ok: false, code: 'config', error: redact(v.out || `${command} --version falló`) };
  },
};
