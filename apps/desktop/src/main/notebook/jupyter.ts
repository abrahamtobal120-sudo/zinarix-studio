import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, posix } from 'node:path';
import { childEnv } from '../terminal/env.js';
import { which } from '../debug/backend.js';
import {
  executeRequest,
  kernelMessage,
  parseCompleteReply,
  parseVariables,
  PY_VARIABLES_CODE,
  PY_VARIABLES_EXPR,
  stripAnsi,
  toCodePoints,
  type JsonObject,
  type NbCompletions,
  type NbVariable,
  type JupyterStatus,
  type KernelInfo,
  type KernelMessage,
  type NotebookEvent,
} from '../../shared/notebook.js';
import {
  decodeWsBinary,
  encodeWsBinary,
  OUTPUT_MSGS,
  WidgetStore,
  type WidgetSnapshot,
} from '../../shared/nbWidgets.js';

/**
 * Notebook kernels through a local Jupyter Server: one `python -m jupyter_server` per window,
 * bound to 127.0.0.1 with a random token, rooted at the open folder. Each open notebook gets a
 * Jupyter session (its kernel runs in the notebook's folder) and a WebSocket to the kernel's
 * channels (Jupyter messaging protocol v5, JSON frames). Nothing is faked: without Python +
 * jupyter_server + ipykernel the status says so and no cell runs.
 */

interface Runner {
  cmd: string;
  pre: string[];
  label: string;
}

const PROBE =
  'import sys, jupyter_server, ipykernel; print(jupyter_server.__version__); print(sys.executable)';

function run(cmd: string, args: string[], timeout = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout, windowsHide: true, env: childEnv(process.env) },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
    );
  });
}

/** Interpreters to try, best first: ZINARIX_PYTHON, the project's venv, then PATH. */
export function pythonCandidates(root: string | null): Runner[] {
  const out: Runner[] = [];
  const add = (cmd: string | null | undefined, pre: string[] = []) => {
    if (cmd && !out.some((r) => r.cmd === cmd && r.pre.join() === pre.join()))
      out.push({ cmd, pre, label: [cmd, ...pre].join(' ') });
  };
  add(process.env.ZINARIX_PYTHON);
  if (root)
    for (const v of ['.venv', 'venv', 'env'])
      for (const rel of process.platform === 'win32'
        ? ['Scripts/python.exe']
        : ['bin/python3', 'bin/python']) {
        const p = join(root, v, rel);
        if (existsSync(p)) add(p);
      }
  if (process.env.CONDA_PREFIX)
    add(join(process.env.CONDA_PREFIX, process.platform === 'win32' ? 'python.exe' : 'bin/python'));
  for (const n of ['python3', 'python']) {
    const p = which(n);
    // The Microsoft Store stub opens the Store instead of running.
    if (p && !/WindowsApps/i.test(p)) add(p);
  }
  const py = which('py');
  if (py) add(py, ['-3']);
  return out;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      const port = typeof a === 'object' && a ? a.port : 0;
      s.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class JupyterServer {
  private constructor(
    private readonly proc: ChildProcess,
    readonly port: number,
    readonly token: string,
  ) {}

  get base(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get alive(): boolean {
    return this.proc.exitCode === null && !this.proc.killed;
  }

  static async start(runner: Runner, root: string): Promise<JupyterServer> {
    const port = await freePort();
    const token = randomBytes(24).toString('hex');
    const proc = spawn(
      runner.cmd,
      [
        ...runner.pre,
        '-m',
        'jupyter_server',
        '--no-browser',
        `--ServerApp.ip=127.0.0.1`,
        `--ServerApp.port=${port}`,
        '--ServerApp.port_retries=0',
        `--ServerApp.root_dir=${root}`,
      ],
      {
        cwd: root,
        windowsHide: true,
        // The token goes through the environment (not the command line, visible to others).
        env: {
          // 0C.2: Plotly sends only its figure (drawn by the editor), not 3 MB of inline JS
          // per notebook; a renderer the user picked still wins.
          PLOTLY_RENDERER: 'plotly_mimetype',
          ...childEnv(process.env),
          JUPYTER_TOKEN: token,
          PYTHONUNBUFFERED: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let log = '';
    const keep = (b: Buffer) => {
      log = (log + b.toString('utf8')).slice(-4000);
    };
    proc.stdout?.on('data', keep);
    proc.stderr?.on('data', keep);
    const server = new JupyterServer(proc, port, token);
    const deadline = Date.now() + 60_000;
    let spawnErr: Error | null = null;
    proc.once('error', (e) => (spawnErr = e));
    for (;;) {
      if (spawnErr) throw spawnErr;
      if (proc.exitCode !== null)
        throw new Error(`Jupyter Server se cerró al iniciar:\n${log.trim().slice(-1500)}`);
      try {
        const r = await fetch(`${server.base}/api/status`, {
          headers: { Authorization: `token ${token}` },
          signal: AbortSignal.timeout(2000),
        });
        if (r.ok) return server;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) {
        server.kill();
        throw new Error(`Jupyter Server no respondió en 60 s:\n${log.trim().slice(-1500)}`);
      }
      await sleep(300);
    }
  }

  async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `token ${this.token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await r.text();
    if (!r.ok) {
      let msg = text;
      try {
        msg = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        // plain text error
      }
      throw new Error(`Jupyter: HTTP ${r.status} ${msg.slice(0, 500)}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  kill(): void {
    if (!this.alive) return;
    if (process.platform === 'win32' && this.proc.pid)
      // Kernels are children of the server: take the whole tree down.
      execFile(
        'taskkill',
        ['/pid', String(this.proc.pid), '/T', '/F'],
        { windowsHide: true },
        () => undefined,
      );
    else this.proc.kill('SIGTERM');
  }

  async stop(): Promise<void> {
    if (!this.alive) return;
    try {
      await this.req('POST', '/api/shutdown');
      for (let i = 0; i < 20 && this.alive; i++) await sleep(100);
    } catch {
      // already gone, or old server without /api/shutdown
    }
    this.kill();
  }
}

interface Session {
  path: string;
  sessionId: string;
  kernelId: string;
  /** Client session id of our messages. */
  client: string;
  ws: WebSocket;
  info: KernelInfo;
  /** execute_request msg_id -> cell id. */
  pending: Map<string, string>;
  /** Other shell requests (complete, inspect, variables) waiting for their reply. */
  replies: Map<string, (content: JsonObject) => void>;
  /** 0C.2: the kernel's ipywidgets models and their latest state. */
  widgets: WidgetStore;
  /** comm_msg ids the window sent, until the kernel is idle again after each. */
  commSent: Set<string>;
  /** Cells whose execute_reply or iopub idle came, waiting for the other (see settle). */
  finishing: Map<
    string,
    { reply?: JsonObject; idle?: boolean; timer?: ReturnType<typeof setTimeout> }
  >;
}

export class NotebookKernels {
  private server: Promise<JupyterServer> | null = null;
  private root: string | null = null;
  private sessions = new Map<string, Promise<Session>>();
  private status_: { root: string | null; at: number; value: JupyterStatus } | null = null;
  private runner: Runner | null = null;
  /** The running server, for the synchronous kill on exit. */
  private live: JupyterServer | null = null;

  /** Interpreter picked by the user (null = the first that has Jupyter). */
  private prefer: string | null = null;
  /** Extra listeners of the events (the agent's notebook_run waits on them). */
  private listeners = new Set<(e: NotebookEvent) => void>();
  private readonly emit: (e: NotebookEvent) => void;

  constructor(emit: (e: NotebookEvent) => void) {
    this.emit = (e) => {
      emit(e);
      for (const l of this.listeners) l(e);
    };
  }

  /** Listens to every event; returns the function that stops listening. */
  on(listener: (e: NotebookEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether a notebook has a running kernel session. */
  has(rel: string): boolean {
    return this.sessions.has(rel);
  }

  /** The interpreter in use (or wanted), for the picker. */
  get python(): string | null {
    return this.prefer ?? this.runner?.cmd ?? null;
  }

  /**
   * Interpreters found for this folder and whether each one has jupyter_server + ipykernel
   * (Python of the project venv, conda, PATH…).
   */
  async interpreters(
    root: string | null,
  ): Promise<{ cmd: string; label: string; ok: boolean; version?: string }[]> {
    const cands = pythonCandidates(root);
    if (this.prefer && !cands.some((c) => c.cmd === this.prefer))
      cands.unshift({ cmd: this.prefer, pre: [], label: this.prefer });
    return Promise.all(
      cands.map(async (r) => {
        try {
          const out = (await run(r.cmd, [...r.pre, '-c', PROBE], 15_000)).trim().split(/\r?\n/);
          return {
            cmd: out[1]?.trim() || r.cmd,
            label: r.label,
            ok: true,
            version: out[0]?.trim(),
          };
        } catch {
          return { cmd: r.cmd, label: r.label, ok: false };
        }
      }),
    );
  }

  /** Uses another interpreter: stops the server and every kernel (they start again on demand). */
  async usePython(cmd: string | null): Promise<void> {
    if (cmd === this.prefer) return;
    await this.dispose();
    this.prefer = cmd;
    this.status_ = null;
    this.runner = null;
  }

  /** Finds Python with jupyter_server + ipykernel (cached for a minute; force re-checks). */
  async status(root: string | null, force = false): Promise<JupyterStatus> {
    const c = this.status_;
    if (!force && c && c.root === root && Date.now() - c.at < 60_000) return c.value;
    const tried: string[] = [];
    let value: JupyterStatus | null = null;
    // The interpreter the user picked is the only one tried (a fallback would hide its problem).
    const all = pythonCandidates(root);
    const cands = this.prefer
      ? [
          all.find((c) => c.cmd === this.prefer) ?? {
            cmd: this.prefer,
            pre: [],
            label: this.prefer,
          },
        ]
      : all;
    for (const r of cands) {
      tried.push(r.label);
      try {
        const out = (await run(r.cmd, [...r.pre, '-c', PROBE])).trim().split(/\r?\n/);
        this.runner = { ...r, cmd: out[1]?.trim() || r.cmd, pre: out[1] ? [] : r.pre };
        value = { ok: true, python: this.runner.cmd, version: out[0]?.trim() ?? '' };
        break;
      } catch {
        // this interpreter lacks jupyter_server / ipykernel (or doesn't run)
      }
    }
    value ??= { ok: false, reason: cands.length ? 'no-jupyter' : 'no-python', tried };
    this.status_ = { root, at: Date.now(), value };
    return value;
  }

  private async serverFor(root: string): Promise<JupyterServer> {
    if (this.root !== root) {
      await this.dispose();
      this.root = root;
    }
    const current = this.server ? await this.server.catch(() => null) : null;
    if (current?.alive) return current;
    const st = await this.status(root);
    if (!st.ok || !this.runner)
      throw new Error(
        st.ok
          ? 'Jupyter no disponible'
          : 'Jupyter no está instalado (falta jupyter_server o ipykernel).',
      );
    const p = JupyterServer.start(this.runner, root);
    this.server = p;
    void p.then((s) => (this.live = s)).catch(() => undefined);
    p.catch(() => {
      if (this.server === p) this.server = null;
    });
    return p;
  }

  async kernelspecs(root: string): Promise<{ default: string; specs: KernelInfo[] }> {
    const srv = await this.serverFor(root);
    const r = await srv.req<{
      default: string;
      kernelspecs: Record<
        string,
        { name: string; spec: { display_name: string; language: string } }
      >;
    }>('GET', '/api/kernelspecs');
    return {
      default: r.default,
      specs: Object.values(r.kernelspecs).map((k) => ({
        name: k.name,
        displayName: k.spec.display_name,
        language: k.spec.language,
      })),
    };
  }

  /** Starts (or reuses) the kernel of a notebook. `rel` is the notebook path in the folder. */
  start(root: string, rel: string, kernel: string | null): Promise<KernelInfo> {
    let s = this.sessions.get(rel);
    if (!s) {
      s = this.open(root, rel, kernel);
      this.sessions.set(rel, s);
      s.catch(() => this.sessions.delete(rel));
    }
    return s.then((x) => x.info);
  }

  private async open(root: string, rel: string, kernel: string | null): Promise<Session> {
    this.emit({ kind: 'kernel', path: rel, state: 'starting' });
    try {
      const srv = await this.serverFor(root);
      const specs = await this.kernelspecs(root);
      if (!specs.specs.length)
        throw new Error('Jupyter no tiene ningún kernel instalado (instala ipykernel).');
      const spec =
        specs.specs.find((k) => k.name === kernel) ??
        specs.specs.find((k) => k.name === specs.default) ??
        specs.specs[0]!;
      const sess = await srv.req<{ id: string; kernel: { id: string } }>('POST', '/api/sessions', {
        path: rel,
        name: posix.basename(rel),
        type: 'notebook',
        kernel: { name: spec.name },
      });
      const client = randomUUID();
      const url = `ws://127.0.0.1:${srv.port}/api/kernels/${encodeURIComponent(
        sess.kernel.id,
      )}/channels?session_id=${client}&token=${srv.token}`;
      const ws = new WebSocket(url);
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timeout connecting to the kernel')), 30_000);
        ws.addEventListener('open', () => {
          clearTimeout(t);
          resolve();
        });
        ws.addEventListener('error', () => {
          clearTimeout(t);
          reject(new Error('could not connect to the kernel'));
        });
      });
      const session: Session = {
        path: rel,
        sessionId: sess.id,
        kernelId: sess.kernel.id,
        client,
        ws,
        info: spec,
        pending: new Map(),
        replies: new Map(),
        widgets: new WidgetStore(),
        commSent: new Set(),
        finishing: new Map(),
      };
      // Widget buffers come as binary frames.
      ws.binaryType = 'arraybuffer';
      ws.addEventListener('message', (ev) => this.onMessage(session, ev.data));
      ws.addEventListener('close', () => {
        if (this.sessions.has(rel)) {
          this.failPending(session);
          this.sessions.delete(rel);
          this.emit({ kind: 'kernel', path: rel, state: 'dead', message: 'connection closed' });
        }
      });
      this.emit({ kind: 'kernel', path: rel, state: 'idle' });
      return session;
    } catch (e) {
      this.emit({ kind: 'kernel', path: rel, state: 'dead', message: (e as Error).message });
      throw e;
    }
  }

  /**
   * A cell ends when the kernel both replied on shell and went idle on iopub for it: the
   * reply often comes first (shell and iopub are separate sockets), and outputs still on their
   * way (a print after display() of widgets) would otherwise be lost. A kernel that never
   * sends the idle gets a short grace period after its reply.
   */
  private settle(s: Session, msgId: string, part: { reply?: JsonObject; idle?: boolean }): void {
    const cellId = s.pending.get(msgId);
    if (!cellId) return;
    const f = s.finishing.get(msgId) ?? {};
    if (part.reply) f.reply = part.reply;
    if (part.idle) f.idle = true;
    s.finishing.set(msgId, f);
    const finish = () => {
      const g = s.finishing.get(msgId);
      if (!g?.reply || !s.pending.has(msgId)) return;
      clearTimeout(g.timer);
      s.finishing.delete(msgId);
      s.pending.delete(msgId);
      const status = g.reply.status;
      this.emit({
        kind: 'done',
        path: s.path,
        cellId,
        status: status === 'ok' ? 'ok' : status === 'aborted' ? 'aborted' : 'error',
        executionCount:
          typeof g.reply.execution_count === 'number' ? g.reply.execution_count : null,
      });
    };
    if (f.reply && f.idle) finish();
    else if (f.reply && !f.timer) f.timer = setTimeout(finish, 3000);
  }

  private failPending(s: Session): void {
    for (const done of s.replies.values()) done({ status: 'aborted' });
    s.replies.clear();
    for (const f of s.finishing.values()) clearTimeout(f.timer);
    s.finishing.clear();
    for (const cellId of s.pending.values())
      this.emit({ kind: 'done', path: s.path, cellId, status: 'aborted', executionCount: null });
    s.pending.clear();
  }

  private onMessage(s: Session, data: unknown): void {
    let m: KernelMessage;
    let buffers: Uint8Array[] = [];
    if (typeof data === 'string') {
      try {
        m = JSON.parse(data) as KernelMessage;
      } catch {
        return;
      }
    } else if (data instanceof ArrayBuffer) {
      const d = decodeWsBinary(data);
      if (!d) return;
      m = d.msg;
      buffers = d.buffers;
    } else return;
    if (!m || typeof m !== 'object' || !m.content || typeof m.content !== 'object') return;
    const type = m.header?.msg_type ?? (m as unknown as { msg_type?: string }).msg_type;
    const parent = m.parent_header?.msg_id;
    if (m.channel === 'iopub' && type && this.onWidgetMessage(s, type, m, parent, buffers)) return;
    if (type === 'status' && m.channel === 'iopub') {
      const st = m.content.execution_state;
      if (st === 'idle' && parent && s.pending.has(parent)) this.settle(s, parent, { idle: true });
      // Only the kernel's own state changes (any request) drive the indicator.
      if (st === 'busy' || st === 'idle') this.emit({ kind: 'kernel', path: s.path, state: st });
      else if (st === 'restarting' || st === 'dead') {
        this.failPending(s);
        s.widgets.clear();
        s.commSent.clear();
        this.emit({ kind: 'kernel', path: s.path, state: st });
      }
      return;
    }
    if (m.channel === 'shell' && parent && s.replies.has(parent)) {
      const done = s.replies.get(parent)!;
      s.replies.delete(parent);
      done(m.content as JsonObject);
      return;
    }
    const cellId = parent ? s.pending.get(parent) : undefined;
    if (!cellId || !type) return;
    if (m.channel === 'shell' && type === 'execute_reply') {
      this.settle(s, parent!, { reply: m.content });
      return;
    }
    if (m.channel === 'iopub' && type !== 'execute_input')
      this.emit({
        kind: 'output',
        path: s.path,
        cellId,
        msgType: type,
        content: m.content as JsonObject,
      });
  }

  /**
   * 0C.2: comm messages (widgets), outputs an Output widget captures and the iopub of the
   * window's own comm messages. True when the message was handled here.
   */
  private onWidgetMessage(
    s: Session,
    type: string,
    m: KernelMessage,
    parent: string | undefined,
    buffers: Uint8Array[],
  ): boolean {
    const metadata = (m.metadata ?? {}) as JsonObject;
    if (type === 'comm_open' || type === 'comm_msg' || type === 'comm_close') {
      const id = m.content.comm_id;
      if (typeof id !== 'string') return true;
      if (type === 'comm_open') {
        if (!s.widgets.open(m.content, metadata, buffers)) return true;
      } else if (!s.widgets.has(id)) return true;
      else if (type === 'comm_msg') s.widgets.message(m.content, buffers);
      else s.widgets.close(id);
      this.emit({
        kind: 'comm',
        path: s.path,
        msgType: type,
        content: m.content,
        metadata,
        buffers,
      });
      return true;
    }
    if (OUTPUT_MSGS.has(type)) {
      const out = s.widgets.capturing(parent);
      if (out) {
        const update = s.widgets.capture(out, type, m.content);
        if (update)
          this.emit({
            kind: 'comm',
            path: s.path,
            msgType: 'comm_msg',
            content: update,
            metadata: {},
            buffers: [],
          });
        return true;
      }
    }
    if (parent && s.commSent.has(parent)) {
      if (type === 'status' && m.content.execution_state === 'idle') s.commSent.delete(parent);
      this.emit({
        kind: 'commIopub',
        path: s.path,
        parentId: parent,
        msgType: type,
        content: m.content,
      });
      // Busy / idle of a widget callback still drive the kernel indicator.
      return type !== 'status';
    }
    return false;
  }

  /**
   * 0C.2: a comm_msg of a widget view to the kernel (a slider moved, a button clicked). Only
   * to widgets the kernel opened in this notebook. Returns its msg_id.
   */
  async commSend(
    rel: string,
    commId: string,
    data: JsonObject,
    buffers: Uint8Array[] = [],
  ): Promise<string> {
    const s = await this.session(rel);
    if (s.ws.readyState !== WebSocket.OPEN) throw new Error('El kernel está desconectado.');
    if (!s.widgets.has(commId)) throw new Error('Ese widget ya no existe en el kernel.');
    const msgId = randomUUID();
    const msg = kernelMessage('comm_msg', { comm_id: commId, data }, { msgId, session: s.client });
    s.widgets.message({ comm_id: commId, data }, buffers);
    s.commSent.add(msgId);
    // Forget it if the kernel never answers (died, or an old kernel without status messages).
    setTimeout(() => s.commSent.delete(msgId), 120_000).unref?.();
    if (buffers.length) {
      const { buffers: _drop, ...rest } = msg;
      void _drop;
      s.ws.send(encodeWsBinary(rest, buffers));
    } else s.ws.send(JSON.stringify(msg));
    return msgId;
  }

  /** 0C.2: every widget model of a notebook's kernel, to draw a widget output. */
  async widgetState(rel: string): Promise<WidgetSnapshot[]> {
    const p = this.sessions.get(rel);
    const s = p ? await p.catch(() => null) : null;
    return s ? s.widgets.snapshot() : [];
  }

  private async session(rel: string): Promise<Session> {
    const s = this.sessions.get(rel);
    if (!s) throw new Error('El kernel de este notebook no está iniciado.');
    return s;
  }

  /** Queues a cell on the notebook's kernel; outputs and the end arrive as events. */
  async execute(rel: string, cellId: string, code: string): Promise<void> {
    const s = await this.session(rel);
    if (s.ws.readyState !== WebSocket.OPEN) throw new Error('El kernel está desconectado.');
    const msgId = randomUUID();
    s.pending.set(msgId, cellId);
    s.ws.send(JSON.stringify(executeRequest(code, { msgId, session: s.client })));
  }

  /**
   * A shell request answered by one reply (complete, inspect, a silent execute). Null when the
   * notebook has no kernel or it does not answer in time (busy with a long cell).
   */
  private async ask(
    rel: string,
    type: string,
    content: JsonObject,
    timeout: number,
  ): Promise<JsonObject | null> {
    const p = this.sessions.get(rel);
    if (!p) return null;
    const s = await p.catch(() => null);
    if (!s || s.ws.readyState !== WebSocket.OPEN) return null;
    const msgId = randomUUID();
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        s.replies.delete(msgId);
        resolve(null);
      }, timeout);
      s.replies.set(msgId, (c) => {
        clearTimeout(t);
        resolve(c);
      });
      s.ws.send(JSON.stringify(kernelMessage(type, content, { msgId, session: s.client })));
    });
  }

  /** Completions of the kernel at a cursor (UTF-16 offset) of a cell's code. */
  async complete(rel: string, code: string, cursor: number): Promise<NbCompletions | null> {
    // The first completion of a kernel loads jedi (several seconds); later ones take ms.
    const r = await this.ask(
      rel,
      'complete_request',
      { code, cursor_pos: toCodePoints(code, cursor) },
      12_000,
    );
    return r ? parseCompleteReply(code, r) : null;
  }

  /** What the kernel knows of the name at a cursor (signature and docstring), as plain text. */
  async inspect(rel: string, code: string, cursor: number): Promise<string | null> {
    const r = await this.ask(
      rel,
      'inspect_request',
      { code, cursor_pos: toCodePoints(code, cursor), detail_level: 0 },
      4000,
    );
    if (!r || r.status !== 'ok' || r.found !== true) return null;
    const data = r.data as JsonObject | undefined;
    const text =
      data && typeof data['text/plain'] === 'string' ? stripAnsi(data['text/plain']) : '';
    return text.trim() ? text.trim().slice(0, 6000) : null;
  }

  /** Variables of a Python kernel (silent run: no history, no execution count). */
  async variables(rel: string, timeout = 10_000): Promise<NbVariable[] | null> {
    if ((await this.language(rel)) !== 'python') return null;
    const r = await this.ask(
      rel,
      'execute_request',
      {
        code: PY_VARIABLES_CODE,
        silent: true,
        store_history: false,
        user_expressions: { v: PY_VARIABLES_EXPR },
        allow_stdin: false,
        stop_on_error: false,
      },
      timeout,
    );
    if (!r || r.status !== 'ok') return null;
    const ue = r.user_expressions as JsonObject | undefined;
    return parseVariables(ue?.v);
  }

  /** Language of the notebook's running kernel (null = no kernel). */
  async language(rel: string): Promise<string | null> {
    const p = this.sessions.get(rel);
    const s = p ? await p.catch(() => null) : null;
    return s ? s.info.language.toLowerCase() : null;
  }

  async interrupt(rel: string): Promise<void> {
    const s = await this.session(rel);
    const srv = await this.server!;
    await srv.req('POST', `/api/kernels/${encodeURIComponent(s.kernelId)}/interrupt`);
  }

  async restart(rel: string): Promise<void> {
    const s = await this.session(rel);
    const srv = await this.server!;
    this.failPending(s);
    s.widgets.clear();
    s.commSent.clear();
    this.emit({ kind: 'kernel', path: rel, state: 'restarting' });
    await srv.req('POST', `/api/kernels/${encodeURIComponent(s.kernelId)}/restart`);
    this.emit({ kind: 'kernel', path: rel, state: 'idle' });
  }

  async shutdown(rel: string): Promise<void> {
    const p = this.sessions.get(rel);
    if (!p) return;
    this.sessions.delete(rel);
    const s = await p.catch(() => null);
    if (!s) return;
    this.failPending(s);
    try {
      s.ws.close();
    } catch {
      // closed
    }
    const srv = this.server ? await this.server.catch(() => null) : null;
    await srv
      ?.req('DELETE', `/api/sessions/${encodeURIComponent(s.sessionId)}`)
      .catch(() => undefined);
    this.emit({ kind: 'kernel', path: rel, state: 'dead' });
  }

  /** Stops every kernel and the server (window closed, folder changed, app quitting). */
  async dispose(): Promise<void> {
    const paths = [...this.sessions.keys()];
    for (const p of paths) await this.shutdown(p).catch(() => undefined);
    const srv = this.server ? await this.server.catch(() => null) : null;
    this.server = null;
    this.live = null;
    await srv?.stop();
  }

  /** Synchronous last resort (process exit): kill the server tree. */
  killNow(): void {
    this.live?.kill();
  }
}
