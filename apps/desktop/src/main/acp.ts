/**
 * 4.4a: the ACP client (Agent Client Protocol). Runs external coding agents — Claude Code,
 * Codex, Gemini CLI, Junie, OpenCode or one the user adds — inside Zinarix:
 *
 * - One process per session, started in the project folder; JSON-RPC 2.0 over its stdio,
 *   one message per line (`AcpPeer`).
 * - `initialize` → `session/new` (or `authenticate` first when the agent asks to log in) →
 *   `session/prompt` per message, `session/cancel` to stop, `session/set_mode`.
 * - What the agent asks of the editor:
 *   - `session/request_permission`: an approval on the Agents board (Aprobar / Siempre /
 *     Rechazar, mapped to the agent's own options) and in the session view (every option).
 *   - `fs/read_text_file` and `fs/write_text_file`: only inside the session's folders; each
 *     write is recorded (before / after) so the view lists the changes and can undo them.
 *   - `terminal/*`: commands run here, output kept up to the agent's byte limit.
 * - Every turn is a card on the board (main/agentsBoard.ts): the tool calls, the approvals,
 *   the files changed and the end, like a chat of Zinarix's own agent.
 *
 * No Electron here: main.ts gives the host (board, roots, where to send the view); the test
 * runs it against a fake ACP agent.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  ACP_AUTH_REQUIRED,
  ACP_LIMITS,
  ACP_PROTOCOL_VERSION,
  acpRequestId,
  applyUpdate,
  boardTool,
  countLines,
  emptySession,
  permissionPreview,
  pickOption,
  readAuthMethods,
  readModes,
  readPermission,
  sessionOfRequest,
  type AcpAgentDef,
  type AcpPermissionView,
  type AcpSessionView,
  type AcpToolItem,
  type BoardChoice,
} from '../shared/acp.js';

// ---------------------------------------------------------------------------------------
// JSON-RPC over lines
// ---------------------------------------------------------------------------------------

export class AcpRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

interface PeerHandlers {
  request(method: string, params: unknown): Promise<unknown>;
  notification(method: string, params: unknown): void;
}

/** JSON-RPC 2.0, both ways, one JSON message per line. */
export class AcpPeer {
  private seq = 0;
  private buf = '';
  private readonly waiting = new Map<
    number | string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private closed: Error | undefined;

  constructor(
    private readonly write: (line: string) => void,
    private readonly handlers: PeerHandlers,
    private readonly log?: (s: string) => void,
  ) {}

  /** Bytes from the agent's stdout. */
  feed(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (line) this.line(line);
    }
    // A runaway line without an end: drop it rather than grow forever.
    if (this.buf.length > 64 * 1024 * 1024) this.buf = '';
  }

  request<T = unknown>(method: string, params: unknown): Promise<T> {
    if (this.closed) return Promise.reject(this.closed);
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.closed) this.send({ jsonrpc: '2.0', method, params });
  }

  /** The agent went away: everything that waits fails. */
  close(err: Error): void {
    if (this.closed) return;
    this.closed = err;
    for (const w of this.waiting.values()) w.reject(err);
    this.waiting.clear();
  }

  private send(msg: Json): void {
    try {
      this.write(JSON.stringify(msg) + '\n');
    } catch (e) {
      this.close(e instanceof Error ? e : new Error(String(e)));
    }
  }

  private line(line: string): void {
    let msg: Json;
    try {
      msg = JSON.parse(line) as Json;
    } catch {
      // Some agents print logs to stdout: not protocol, ignored.
      this.log?.(line.slice(0, 500));
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const id = msg.id as number | string | undefined;
    if (typeof msg.method === 'string') {
      if (id === undefined || id === null) {
        try {
          this.handlers.notification(msg.method, msg.params);
        } catch (e) {
          this.log?.(`notification ${msg.method}: ${String(e)}`);
        }
        return;
      }
      this.handlers.request(msg.method, msg.params).then(
        (result) => this.send({ jsonrpc: '2.0', id, result: result ?? null }),
        (e: unknown) =>
          this.send({
            jsonrpc: '2.0',
            id,
            error:
              e instanceof AcpRpcError
                ? { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) }
                : { code: -32603, message: e instanceof Error ? e.message : String(e) },
          }),
      );
      return;
    }
    if (id === undefined || id === null) return;
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    if (msg.error && typeof msg.error === 'object') {
      const err = msg.error as Json;
      w.reject(
        new AcpRpcError(
          typeof err.code === 'number' ? err.code : -32603,
          typeof err.message === 'string' ? err.message : 'error',
          err.data,
        ),
      );
    } else w.resolve(msg.result);
  }
}

// ---------------------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------------------

/** What the client needs of the Agents board (AgentsBoardHub, or a fake in tests). */
export interface AcpBoard {
  chatStarted(r: {
    windowId: number;
    requestId: string;
    tab?: string;
    title?: string;
    prompt?: string;
    folder?: string;
    mode?: string;
    acp?: string;
  }): string;
  chatEvent(requestId: string, ev: { type: string; [k: string]: unknown }): void;
  chatFinished(requestId: string): void;
}

export interface AcpHost {
  /** The agents that can be started (known + the user's). */
  agents(): AcpAgentDef[];
  board?: AcpBoard;
  /** The session changed (throttled): main sends it to the windows. */
  onSession(view: AcpSessionView): void;
  /** The folders the agent may read and write (the session's cwd is always one). */
  roots?(windowId: number, cwd: string): string[];
  /** A file was written or restored (main refreshes the editor and the explorer). */
  onWrite?(w: { windowId: number; path: string }): void;
  /** Finds a program on PATH (findExecutable); undefined = not installed. */
  which(command: string): string | undefined;
  /** An approval waits (a system notification). */
  notify?(text: string): void;
  version?: string;
  /** 0 = send right away (tests). Default 60 ms. */
  throttleMs?: number;
  now?: () => number;
}

interface Pending {
  view: AcpPermissionView;
  resolve: (outcome: Json) => void;
}

interface Terminal {
  child: ChildProcess;
  command: string;
  output: string;
  truncated: boolean;
  limit: number;
  exit?: { exitCode: number | null; signal: string | null };
  exited: Promise<{ exitCode: number | null; signal: string | null }>;
}

interface Change {
  path: string;
  before: string | null;
  after: string;
  at: number;
  reverted?: boolean;
}

interface Session {
  view: AcpSessionView;
  agent: AcpAgentDef;
  child?: ChildProcess;
  peer?: AcpPeer;
  /** The agent's own id of the session. */
  agentSession?: string;
  ready?: Promise<void>;
  turn: number;
  requestId?: string;
  pending: Map<string, Pending>;
  terminals: Map<string, Terminal>;
  /** Tool calls the board already got (tool_call) and finished (tool_result). */
  boardSeen: Set<string>;
  boardDone: Set<string>;
  changes: Change[];
  stderr: string;
  timer?: ReturnType<typeof setTimeout>;
  cancelled?: boolean;
  /** Messages sent while it was still starting. */
  queued: string[];
}

/** Arguments of a program run through cmd.exe must not mean anything to cmd. */
const SAFE_ARG = /^[\w@./:=+,~\\-]*$/;

/** How to start a program without a shell (a .cmd goes through cmd.exe, checked). */
export function launchSpec(
  file: string,
  args: string[],
): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(extname(file))) {
    if (!args.every((a) => SAFE_ARG.test(a)))
      throw new Error('Un argumento del agente tiene caracteres que cmd.exe interpretaría.');
    const line = [file, ...args].map((a) => `"${a}"`).join(' ');
    return {
      file: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', `"${line}"`],
      verbatim: true,
    };
  }
  return { file, args, verbatim: false };
}

/**
 * The shell a command line runs in, as packages/core's shellCommand (run_command): PowerShell
 * on Windows passing the program's exit code on, $SHELL or /bin/sh elsewhere.
 */
function shellLine(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32')
    return {
      file: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `${command}
$zxOk = $?; if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $zxOk) { exit 1 }`,
      ],
    };
  return { file: process.env.SHELL || '/bin/sh', args: ['-c', command] };
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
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
}

/** The user's environment for the agent (its own login lives there), minus Zinarix's own. */
function agentEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) if (/^(OMNI_|ZINARIX_|ELECTRON_)/i.test(k)) delete env[k];
  return { ...env, ...extra };
}

const norm = (p: string) => {
  const r = resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/** A path inside one of the roots (the root itself counts). */
export function insideRoots(path: string, roots: readonly string[]): boolean {
  if (!isAbsolute(path)) return false;
  const p = norm(path);
  return roots.some((r) => {
    const root = norm(r);
    return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
  });
}

const MAX_READ = 10 * 1024 * 1024;

// ---------------------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------------------

export class AcpClient {
  private readonly sessions = new Map<string, Session>();
  private seq = 0;
  private readonly now: () => number;

  constructor(private readonly host: AcpHost) {
    this.now = host.now ?? Date.now;
  }

  /** Every session (the window lists them). */
  list(): AcpSessionView[] {
    return [...this.sessions.values()].map((s) => s.view);
  }

  get(id: string): AcpSessionView | undefined {
    return this.sessions.get(id)?.view;
  }

  /**
   * Starts an agent in a folder. Returns the session id at once; starting, logging in and
   * the first message continue in the background (the view tells how it goes).
   */
  start(o: { agentId: string; cwd: string; windowId: number; prompt?: string }): string {
    const agent = this.host.agents().find((a) => a.id === o.agentId);
    if (!agent) throw new Error(`No conozco el agente «${o.agentId}».`);
    if (!o.cwd || !isAbsolute(o.cwd) || !existsSync(o.cwd))
      throw new Error('Abre una carpeta antes de iniciar un agente externo.');
    const id = `acp${++this.seq}`;
    const s: Session = {
      view: emptySession({
        id,
        agent,
        cwd: resolve(o.cwd),
        windowId: o.windowId,
        title: o.prompt,
        now: this.now(),
      }),
      agent,
      turn: 0,
      pending: new Map(),
      terminals: new Map(),
      boardSeen: new Set(),
      boardDone: new Set(),
      changes: [],
      stderr: '',
      queued: o.prompt?.trim() ? [o.prompt.trim()] : [],
    };
    this.sessions.set(id, s);
    s.ready = this.boot(s);
    s.ready.then(
      () => this.drain(s),
      () => undefined,
    );
    this.emit(s);
    return id;
  }

  /** Sends a message. Rejects while the agent is still working on the last one. */
  async prompt(id: string, text: string): Promise<void> {
    const s = this.need(id);
    const t = text.trim();
    if (!t) return;
    if (s.view.state === 'starting' || s.view.state === 'auth') {
      s.queued.push(t);
      return;
    }
    if (s.view.state === 'working' || s.view.state === 'waiting')
      throw new Error('El agente todavía está trabajando: espera o detenlo.');
    if (s.view.state === 'closed' || s.view.state === 'failed')
      throw new Error('Esta sesión ya terminó: inicia otra.');
    await this.turn(s, t);
  }

  /** Logs in with one of the agent's methods, then opens the session. */
  async authenticate(id: string, methodId: string): Promise<void> {
    const s = this.need(id);
    if (!s.peer || s.view.state !== 'auth')
      throw new Error('Este agente no está pidiendo iniciar sesión.');
    this.set(s, { state: 'starting', error: undefined });
    try {
      await s.peer.request('authenticate', { methodId });
      await this.newSession(s);
      this.drain(s);
    } catch (e) {
      this.fail(s, e, true);
    }
  }

  async setMode(id: string, modeId: string): Promise<void> {
    const s = this.need(id);
    if (!s.peer || !s.agentSession) throw new Error('La sesión todavía no está lista.');
    if (!s.view.modes?.available.some((m) => m.id === modeId))
      throw new Error('Ese modo no existe.');
    await s.peer.request('session/set_mode', { sessionId: s.agentSession, modeId });
    this.set(s, { modes: { ...s.view.modes, current: modeId } });
  }

  /** "Detener": session/cancel, and every permission still waiting is answered "cancelled". */
  cancel(id: string): void {
    const s = this.need(id);
    if (!s.peer || !s.agentSession || !s.requestId) return;
    s.cancelled = true;
    s.peer.notify('session/cancel', { sessionId: s.agentSession });
    for (const [callId, p] of s.pending) {
      s.pending.delete(callId);
      p.resolve({ outcome: 'cancelled' });
    }
    this.set(s, { permissions: [] });
  }

  /** The board's "Detener" on an ACP card. */
  abort(requestId: string): void {
    const id = sessionOfRequest(requestId);
    if (id && this.sessions.has(id)) this.cancel(id);
  }

  /** The board's Aprobar / Siempre / Rechazar. False when nothing waits for it. */
  decide(requestId: string, toolCallId: string, choice: BoardChoice): boolean {
    const id = sessionOfRequest(requestId);
    const s = id ? this.sessions.get(id) : undefined;
    const p = s?.pending.get(toolCallId);
    if (!s || !p) return false;
    const opt = pickOption(p.view.options, choice);
    if (!opt) {
      if (choice !== 'deny') throw new Error('El agente no ofrece esa respuesta.');
      // No reject option: cancelling the request is the only "no".
      this.settle(s, toolCallId, { outcome: 'cancelled' });
      return true;
    }
    this.settle(s, toolCallId, { outcome: 'selected', optionId: opt.optionId });
    return true;
  }

  /** An exact option of the agent, from the session view. */
  answer(id: string, toolCallId: string, optionId: string): void {
    const s = this.need(id);
    const p = s.pending.get(toolCallId);
    if (!p) throw new Error('Esa pregunta ya no está pendiente.');
    if (!p.view.options.some((o) => o.optionId === optionId))
      throw new Error('Esa opción no existe.');
    this.settle(s, toolCallId, { outcome: 'selected', optionId });
  }

  /**
   * "Deshacer" a file the agent changed: back to how it was before the agent's first change
   * in this session — only if nobody touched it since the agent's last change.
   */
  async revert(id: string, path: string): Promise<void> {
    const s = this.need(id);
    const mine = s.changes.filter((c) => c.path === path && !c.reverted);
    if (!mine.length) throw new Error('Ese archivo no tiene cambios del agente para deshacer.');
    const first = mine[0]!;
    const last = mine[mine.length - 1]!;
    const now = existsSync(path) ? await readFile(path, 'utf8') : null;
    if (now !== last.after)
      throw new Error(
        'El archivo cambió después del agente: deshazlo a mano para no perder lo nuevo.',
      );
    if (first.before === null) await unlink(path);
    else await writeFile(path, first.before, 'utf8');
    for (const c of mine) c.reverted = true;
    this.host.onWrite?.({ windowId: s.view.windowId, path });
    this.syncChanges(s);
  }

  /** Ends the session and its process. */
  close(id: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    if (s.requestId) this.cancel(id);
    this.shutdown(s, 'closed');
    this.sessions.delete(id);
    this.host.onSession({ ...s.view, state: 'closed' });
  }

  /** A window closed: its sessions end. */
  closeWindow(windowId: number): void {
    for (const s of [...this.sessions.values()])
      if (s.view.windowId === windowId) this.close(s.view.id);
  }

  dispose(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  // ---------------- Starting ----------------

  private async boot(s: Session): Promise<void> {
    const a = s.agent;
    const file = this.host.which(a.command);
    if (!file) {
      this.fail(
        s,
        new Error(`No se encontró \`${a.command}\` en esta PC.${a.install ? ` ${a.install}` : ''}`),
      );
      throw new Error('not found');
    }
    try {
      const t = launchSpec(file, a.args);
      const child = spawn(t.file, t.args, {
        cwd: s.view.cwd,
        env: agentEnv(a.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: t.verbatim,
      });
      s.child = child;
      const peer = new AcpPeer((line) => child.stdin!.write(line), {
        request: (m, p) => this.onRequest(s, m, p),
        notification: (m, p) => this.onNotification(s, m, p),
      });
      s.peer = peer;
      child.stdout!.setEncoding('utf8');
      child.stdout!.on('data', (d: string) => peer.feed(d));
      child.stderr!.setEncoding('utf8');
      child.stderr!.on('data', (d: string) => {
        s.stderr = (s.stderr + d).slice(-4000);
      });
      child.stdin!.on('error', () => undefined);
      child.once('error', (e) => this.exited(s, e.message));
      child.once('close', (code) => this.exited(s, `terminó (código ${code ?? '?'})`));

      const init = (await peer.request('initialize', {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
        clientInfo: {
          name: 'zinarix-studio',
          title: 'Zinarix Studio',
          version: this.host.version ?? '0',
        },
      })) as Json;
      if (init?.protocolVersion !== ACP_PROTOCOL_VERSION)
        throw new Error(
          `${a.name} habla ACP versión ${String(init?.protocolVersion)} y Zinarix la ${ACP_PROTOCOL_VERSION}.`,
        );
      const caps = (init.agentCapabilities ?? {}) as Json;
      const prompt = (caps.promptCapabilities ?? {}) as Json;
      const info = init.agentInfo as Json | undefined;
      this.set(s, {
        authMethods: readAuthMethods(init.authMethods),
        images: prompt.image === true,
        ...(info && typeof info.name === 'string'
          ? {
              agentInfo: {
                name: typeof info.title === 'string' ? info.title : info.name,
                ...(typeof info.version === 'string' ? { version: info.version } : {}),
              },
            }
          : {}),
      });
      await this.newSession(s);
    } catch (e) {
      this.fail(s, e, true);
      throw e;
    }
  }

  private async newSession(s: Session): Promise<void> {
    try {
      const r = (await s.peer!.request('session/new', {
        cwd: s.view.cwd,
        mcpServers: [],
      })) as Json;
      if (typeof r?.sessionId !== 'string') throw new Error('El agente no devolvió una sesión.');
      s.agentSession = r.sessionId;
      this.set(s, { state: 'idle', modes: readModes(r.modes), error: undefined });
    } catch (e) {
      if (e instanceof AcpRpcError && e.code === ACP_AUTH_REQUIRED) {
        this.set(s, {
          state: 'auth',
          error: s.view.authMethods.length
            ? `${s.agent.name} pide iniciar sesión.`
            : `${s.agent.name} pide iniciar sesión. ${s.agent.install ?? ''}`.trim(),
        });
        return;
      }
      // Some agents (goose without a provider) fail with a plain "Internal error" instead of
      // "auth required": what they announced at initialize says what is missing.
      if (s.view.authMethods.length) {
        const msg = e instanceof Error ? e.message : String(e);
        const need = s.view.authMethods
          .map((m) => (m.description ? `${m.name}: ${m.description}` : m.name))
          .join(' · ');
        throw new Error(`${s.agent.name} no abrió la sesión (${msg}). Lo que pide: ${need}`);
      }
      throw e;
    }
  }

  private drain(s: Session): void {
    if (s.view.state !== 'idle' || !s.queued.length) return;
    const text = s.queued.shift()!;
    void this.turn(s, text).finally(() => this.drain(s));
  }

  // ---------------- A turn ----------------

  private async turn(s: Session, text: string): Promise<void> {
    const peer = s.peer!;
    const requestId = acpRequestId(s.view.id, ++s.turn);
    s.requestId = requestId;
    s.cancelled = false;
    s.view = { ...s.view, items: [...s.view.items, { kind: 'user', text }] };
    this.set(s, { state: 'working', stopReason: undefined, error: undefined });
    const board = this.host.board;
    board?.chatStarted({
      windowId: s.view.windowId,
      requestId,
      tab: `acp-${s.view.id}`,
      title: `${s.agent.name}: ${s.view.title}`,
      prompt: text,
      folder: s.view.cwd,
      mode: 'agent',
      acp: s.view.id,
    });
    board?.chatEvent(requestId, { type: 'start', provider: 'acp', model: s.agent.name });
    try {
      const r = (await peer.request('session/prompt', {
        sessionId: s.agentSession,
        prompt: [{ type: 'text', text }],
      })) as Json;
      const stop = typeof r?.stopReason === 'string' ? r.stopReason : 'end_turn';
      const cancelled = stop === 'cancelled' || s.cancelled;
      if (stop === 'refusal') this.notice(s, `${s.agent.name} se negó a continuar.`, 'warn');
      if (stop === 'max_tokens' || stop === 'max_turn_requests')
        this.notice(s, `${s.agent.name} se detuvo: llegó a su límite (${stop}).`, 'warn');
      board?.chatEvent(requestId, { type: 'done', stopReason: cancelled ? 'aborted' : 'end' });
      if (!this.ended(s))
        this.set(s, { state: 'idle', stopReason: cancelled ? 'cancelled' : stop, permissions: [] });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      board?.chatEvent(requestId, {
        type: 'error',
        code: s.cancelled ? 'aborted' : 'unknown',
        message,
      });
      if (!this.ended(s)) {
        this.notice(s, message, 'error');
        this.set(s, { state: 'idle', permissions: [] });
      }
    } finally {
      for (const [callId, p] of s.pending) {
        s.pending.delete(callId);
        p.resolve({ outcome: 'cancelled' });
      }
      board?.chatFinished(requestId);
      if (s.requestId === requestId) s.requestId = undefined;
    }
  }

  // ---------------- What the agent sends ----------------

  private onNotification(s: Session, method: string, params: unknown): void {
    if (method !== 'session/update') return;
    const p = params as Json;
    // One process per session: an update may come in the same chunk as session/new's answer,
    // before its id is known.
    if (!p || (s.agentSession && p.sessionId !== s.agentSession)) return;
    const u = p.update as Json;
    const before = s.view;
    s.view = applyUpdate(s.view, u, this.now());
    if (u && (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update'))
      this.toolToBoard(s, String(u.toolCallId ?? ''));
    if (u?.sessionUpdate === 'usage_update' && s.requestId) {
      const prev = before.usage?.cost?.currency === 'USD' ? before.usage.cost.amount : 0;
      const cost = s.view.usage?.cost;
      if (cost?.currency === 'USD' && cost.amount > prev)
        this.host.board?.chatEvent(s.requestId, {
          type: 'cost',
          usd: cost.amount - prev,
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: 0,
        });
    }
    this.emit(s);
  }

  /** A tool call's news on the board: started, finished, and the files its diffs change. */
  private toolToBoard(s: Session, id: string): void {
    const rid = s.requestId;
    const board = this.host.board;
    if (!rid || !board || !id) return;
    const t = s.view.items.find((x): x is AcpToolItem => x.kind === 'tool' && x.id === id);
    if (!t) return;
    if (!s.boardSeen.has(id)) {
      s.boardSeen.add(id);
      const { name, args } = boardTool(t);
      board.chatEvent(rid, { type: 'tool_call', id, name, args });
    }
    if ((t.status === 'completed' || t.status === 'failed') && !s.boardDone.has(id)) {
      s.boardDone.add(id);
      board.chatEvent(rid, {
        type: 'tool_result',
        id,
        ok: t.status === 'completed',
        summary: t.title,
      });
      // Edits the agent made by itself (not through fs/write_text_file) still count.
      if (t.status === 'completed')
        for (const d of t.diffs) board.chatEvent(rid, { type: 'file_changed', path: d.path });
    }
  }

  private async onRequest(s: Session, method: string, params: unknown): Promise<unknown> {
    const p = (params ?? {}) as Json;
    if (p.sessionId !== undefined && p.sessionId !== s.agentSession)
      throw new AcpRpcError(-32602, 'Sesión desconocida.');
    switch (method) {
      case 'session/request_permission':
        return { outcome: await this.permission(s, p) };
      case 'fs/read_text_file':
        return this.readText(s, p);
      case 'fs/write_text_file':
        return this.writeText(s, p);
      case 'terminal/create':
        return this.termCreate(s, p);
      case 'terminal/output':
        return this.termOutput(s, p);
      case 'terminal/wait_for_exit': {
        const t = this.term(s, p);
        return await t.exited;
      }
      case 'terminal/kill':
        killTree(this.term(s, p).child);
        return null;
      case 'terminal/release': {
        const t = this.term(s, p);
        killTree(t.child);
        s.terminals.delete(String(p.terminalId));
        return null;
      }
      default:
        throw new AcpRpcError(-32601, `Zinarix no implementa ${method}.`);
    }
  }

  private permission(s: Session, p: Json): Promise<Json> {
    const tc = (p.toolCall ?? {}) as Json;
    const known = s.view.items.find(
      (x): x is AcpToolItem => x.kind === 'tool' && x.id === tc.toolCallId,
    );
    const view = readPermission(p, known);
    if (!view) return Promise.resolve({ outcome: 'cancelled' });
    // The call is shown (and updated) with what the question says of it.
    if (!known || Array.isArray(tc.content))
      s.view = applyUpdate(s.view, { ...tc, sessionUpdate: 'tool_call_update' }, this.now());
    if (s.cancelled || !s.requestId) return Promise.resolve({ outcome: 'cancelled' });
    // A second question for the same call replaces the first.
    s.pending.get(view.toolCallId)?.resolve({ outcome: 'cancelled' });
    return new Promise<Json>((resolve) => {
      s.pending.set(view.toolCallId, { view, resolve });
      this.set(s, {
        state: 'waiting',
        permissions: [...s.view.permissions.filter((x) => x.toolCallId !== view.toolCallId), view],
      });
      const rid = s.requestId!;
      const board = this.host.board;
      if (board) {
        if (!s.boardSeen.has(view.toolCallId)) {
          s.boardSeen.add(view.toolCallId);
          const { name, args } = boardTool(view);
          board.chatEvent(rid, { type: 'tool_call', id: view.toolCallId, name, args });
        }
        const { name, args } = boardTool(view);
        board.chatEvent(rid, {
          type: 'tool_approval',
          id: view.toolCallId,
          name,
          args,
          preview: permissionPreview(view),
        });
      }
      this.host.notify?.(`${s.agent.name} pide permiso: ${view.title}`);
    });
  }

  private settle(s: Session, toolCallId: string, outcome: Json): void {
    const p = s.pending.get(toolCallId);
    if (!p) return;
    s.pending.delete(toolCallId);
    p.resolve(outcome);
    const permissions = s.view.permissions.filter((x) => x.toolCallId !== toolCallId);
    this.set(s, {
      permissions,
      ...(s.view.state === 'waiting' && !permissions.length ? { state: 'working' as const } : {}),
    });
    // The card leaves "Esperando permiso" now (the tool's own update confirms it later).
    if (s.requestId)
      this.host.board?.chatEvent(s.requestId, {
        type: 'tool_result',
        id: toolCallId,
        ok: outcome.outcome === 'selected',
        summary: '',
      });
  }

  // ---------------- Files ----------------

  private roots(s: Session): string[] {
    const extra = this.host.roots?.(s.view.windowId, s.view.cwd) ?? [];
    return [s.view.cwd, ...extra];
  }

  private checkPath(s: Session, p: Json, write: boolean): string {
    const path = typeof p.path === 'string' ? p.path : '';
    if (!path || !isAbsolute(path)) throw new AcpRpcError(-32602, 'La ruta debe ser absoluta.');
    const abs = resolve(path);
    if (!insideRoots(abs, this.roots(s)))
      throw new AcpRpcError(
        -32602,
        `Zinarix solo deja ${write ? 'escribir' : 'leer'} dentro de la carpeta del proyecto (${s.view.cwd}).`,
      );
    if (write) {
      const rel = relative(s.view.cwd, abs).split(sep);
      if (rel.includes('.git'))
        throw new AcpRpcError(-32602, 'Zinarix no deja escribir dentro de .git.');
    }
    return abs;
  }

  private async readText(s: Session, p: Json): Promise<Json> {
    const path = this.checkPath(s, p, false);
    let text: string;
    try {
      const buf = await readFile(path);
      if (buf.length > MAX_READ)
        throw new AcpRpcError(-32602, 'El archivo es demasiado grande (más de 10 MB).');
      text = buf.toString('utf8');
    } catch (e) {
      if (e instanceof AcpRpcError) throw e;
      // ACP's "resource not found".
      throw new AcpRpcError(-32002, `No se pudo leer ${path}: ${(e as Error).message}`);
    }
    const line = typeof p.line === 'number' && p.line > 0 ? p.line : undefined;
    const limit = typeof p.limit === 'number' && p.limit >= 0 ? p.limit : undefined;
    if (line === undefined && limit === undefined) return { content: text };
    const lines = text.split('\n');
    const from = (line ?? 1) - 1;
    const to = limit === undefined ? lines.length : from + limit;
    return { content: lines.slice(from, to).join('\n') };
  }

  private async writeText(s: Session, p: Json): Promise<null> {
    const path = this.checkPath(s, p, true);
    if (typeof p.content !== 'string') throw new AcpRpcError(-32602, 'Falta el contenido.');
    const before = existsSync(path) ? await readFile(path, 'utf8') : null;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, p.content, 'utf8');
    s.changes.push({ path, before, after: p.content, at: this.now() });
    this.syncChanges(s);
    if (s.requestId) this.host.board?.chatEvent(s.requestId, { type: 'file_changed', path });
    this.host.onWrite?.({ windowId: s.view.windowId, path });
    return null;
  }

  private syncChanges(s: Session): void {
    // One row per file: from before its first change to after its last one.
    const rows = new Map<string, { first: Change; last: Change; reverted: boolean }>();
    for (const c of s.changes) {
      const r = rows.get(c.path);
      if (!r || (r.reverted && !c.reverted))
        rows.set(c.path, { first: c, last: c, reverted: !!c.reverted });
      else r.last = c;
    }
    this.set(s, {
      changes: [...rows.values()].map(({ first, last, reverted }) => ({
        path: first.path,
        ...countLines(first.before, last.after),
        created: first.before === null,
        at: last.at,
        ...(reverted ? { reverted: true } : {}),
      })),
    });
  }

  // ---------------- Terminals ----------------

  private term(s: Session, p: Json): Terminal {
    const t = s.terminals.get(String(p.terminalId));
    if (!t) throw new AcpRpcError(-32602, 'Terminal desconocida.');
    return t;
  }

  private termCreate(s: Session, p: Json): Json {
    const command = typeof p.command === 'string' ? p.command.trim() : '';
    if (!command) throw new AcpRpcError(-32602, 'Falta el comando.');
    const args = Array.isArray(p.args)
      ? p.args.filter((a): a is string => typeof a === 'string')
      : [];
    const cwd = typeof p.cwd === 'string' && p.cwd ? resolve(p.cwd) : s.view.cwd;
    if (!insideRoots(cwd, this.roots(s)))
      throw new AcpRpcError(
        -32602,
        'Zinarix solo corre comandos dentro de la carpeta del proyecto.',
      );
    const env: Record<string, string> = {};
    if (Array.isArray(p.env))
      for (const e of p.env)
        if (e && typeof e === 'object' && typeof (e as Json).name === 'string')
          env[(e as Json).name as string] = String((e as Json).value ?? '');
    const limit =
      typeof p.outputByteLimit === 'number' && p.outputByteLimit > 0
        ? Math.min(p.outputByteLimit, 16 * 1024 * 1024)
        : 1024 * 1024;
    let child: ChildProcess;
    const opts = {
      cwd,
      env: agentEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    };
    if (!args.length) {
      // A whole command line: the same shell run_command uses.
      const sh = shellLine(command);
      child = spawn(sh.file, sh.args, opts);
    } else {
      const file = this.host.which(command) ?? command;
      const t = launchSpec(file, args);
      child = spawn(t.file, t.args, { ...opts, windowsVerbatimArguments: t.verbatim });
    }
    const id = `t${s.terminals.size + 1}-${Math.random().toString(36).slice(2, 7)}`;
    const shown = [command, ...args].join(' ');
    let resolveExit!: (v: { exitCode: number | null; signal: string | null }) => void;
    const term: Terminal = {
      child,
      command: shown,
      output: '',
      truncated: false,
      limit,
      exited: new Promise((r) => (resolveExit = r)),
    };
    const add = (d: Buffer) => {
      term.output += d.toString('utf8');
      if (Buffer.byteLength(term.output) > limit) {
        // Truncated from the beginning, at a character boundary.
        let cut = term.output.slice(term.output.length - limit);
        while (Buffer.byteLength(cut) > limit) cut = cut.slice(1);
        term.output = cut;
        term.truncated = true;
      }
      this.termView(s, id, term);
    };
    child.stdout?.on('data', add);
    child.stderr?.on('data', add);
    const done = (exitCode: number | null, signal: string | null) => {
      if (term.exit) return;
      term.exit = { exitCode, signal };
      resolveExit(term.exit);
      this.termView(s, id, term);
    };
    child.once('error', (e) => {
      term.output += `\n${e.message}\n`;
      done(null, null);
    });
    child.once('close', (code, signal) => done(code, signal));
    s.terminals.set(id, term);
    this.termView(s, id, term);
    return { terminalId: id };
  }

  private termOutput(s: Session, p: Json): Json {
    const t = this.term(s, p);
    return {
      output: t.output,
      truncated: t.truncated,
      ...(t.exit ? { exitStatus: t.exit } : {}),
    };
  }

  private termView(s: Session, id: string, t: Terminal): void {
    const out = t.output;
    this.set(s, {
      terminals: {
        ...s.view.terminals,
        [id]: {
          command: t.command,
          output: out.length > ACP_LIMITS.terminalView ? out.slice(-ACP_LIMITS.terminalView) : out,
          running: !t.exit,
          ...(t.exit ? { exitCode: t.exit.exitCode, signal: t.exit.signal } : {}),
        },
      },
    });
  }

  // ---------------- State ----------------

  private notice(s: Session, text: string, tone: 'info' | 'warn' | 'error'): void {
    s.view = {
      ...s.view,
      items: [...s.view.items, { kind: 'notice', text: text.slice(0, 2000), tone }],
    };
    this.emit(s);
  }

  private exited(s: Session, why: string): void {
    s.peer?.close(new Error(`${s.agent.name} ${why}.`));
    for (const t of s.terminals.values()) killTree(t.child);
    if (s.view.state === 'closed' || s.view.state === 'failed') return;
    const tail = s.stderr.trim().split('\n').slice(-6).join('\n');
    this.set(s, {
      state: 'failed',
      error: `${s.agent.name} ${why}.${tail ? `\n${tail}` : ''}`,
      permissions: [],
    });
  }

  private fail(s: Session, e: unknown, kill = false): void {
    const msg = e instanceof Error ? e.message : String(e);
    const tail = s.stderr.trim().split('\n').slice(-6).join('\n');
    if (kill) this.shutdown(s, 'failed');
    this.set(s, {
      state: 'failed',
      error: tail && !msg.includes(tail) ? `${msg}\n${tail}` : msg,
      permissions: [],
    });
  }

  private shutdown(s: Session, state: 'closed' | 'failed'): void {
    s.view = { ...s.view, state };
    for (const t of s.terminals.values()) killTree(t.child);
    s.terminals.clear();
    s.peer?.close(new Error('La sesión terminó.'));
    if (s.child) {
      try {
        s.child.stdin?.end();
      } catch {
        // Already closed.
      }
      killTree(s.child);
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = undefined;
  }

  /** Closed by the user, or the agent went away: nothing brings it back. */
  private ended(s: Session): boolean {
    return s.view.state === 'closed' || s.view.state === 'failed';
  }

  private need(id: string): Session {
    const s = this.sessions.get(id);
    if (!s) throw new Error('Esa sesión de agente ya no existe.');
    return s;
  }

  private set(s: Session, patch: Partial<AcpSessionView>): void {
    s.view = { ...s.view, ...patch, updatedAt: this.now() };
    this.emit(s);
  }

  private emit(s: Session): void {
    // A closed session already sent its last view.
    if (this.sessions.get(s.view.id) !== s) return;
    const ms = this.host.throttleMs ?? 60;
    if (ms <= 0) {
      this.host.onSession(s.view);
      return;
    }
    if (s.timer) return;
    s.timer = setTimeout(() => {
      s.timer = undefined;
      if (this.sessions.get(s.view.id) === s) this.host.onSession(s.view);
    }, ms);
    s.timer.unref?.();
  }
}
