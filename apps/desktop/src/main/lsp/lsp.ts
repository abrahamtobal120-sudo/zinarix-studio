import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { LspCandidate, LspStatus } from '../../shared/lsp.js';
import { lspLanguageFor, lspLanguageId, lspMethodAllowed, splitCommand } from '../../shared/lsp.js';
import { childEnv } from '../terminal/env.js';
import {
  MessageReader,
  encodeMessage,
  fileUri,
  findExecutable,
  toClientUris,
  toServerUris,
  uriToRel,
} from './lspProtocol.js';
import { NO_CWD_EXE_SEARCH } from '../bin.js';
import { formatDiagnostics, languageOfPath } from './lspCheck.js';

const REQUEST_TIMEOUT = 20_000;
const INIT_TIMEOUT = 60_000;
const MAX_RESTARTS = 4;
/** How long an edit waits for the server's verdict on the file. */
const CHECK_TIMEOUT = 2_500;
const CHECK_SETTLE = 350;

/** What the manager tells the window it works for. */
export type LspEventSink = {
  diagnostics(path: string, diagnostics: unknown[]): void;
  status(status: LspStatus): void;
  /** workspace/applyEdit from a server: the renderer applies it; resolves to "applied". */
  applyEdit(edit: unknown): Promise<boolean>;
};

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ['utf-16'] },
  workspace: {
    applyEdit: true,
    workspaceEdit: { documentChanges: true, resourceOperations: ['create', 'rename', 'delete'] },
    configuration: true,
    workspaceFolders: true,
    didChangeConfiguration: { dynamicRegistration: false },
    symbol: { dynamicRegistration: false },
    executeCommand: { dynamicRegistration: false },
  },
  textDocument: {
    synchronization: { didSave: true, willSave: false, dynamicRegistration: false },
    completion: {
      completionItem: {
        snippetSupport: true,
        documentationFormat: ['markdown', 'plaintext'],
        deprecatedSupport: true,
        insertReplaceSupport: true,
        labelDetailsSupport: true,
        resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
      },
      contextSupport: true,
    },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: ['markdown', 'plaintext'],
        parameterInformation: { labelOffsetSupport: true },
        activeParameterSupport: true,
      },
      contextSupport: true,
    },
    definition: { linkSupport: true },
    declaration: { linkSupport: true },
    typeDefinition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
    documentHighlight: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    formatting: {},
    rangeFormatting: {},
    rename: { prepareSupport: true },
    codeAction: {
      codeActionLiteralSupport: {
        codeActionKind: {
          valueSet: [
            '',
            'quickfix',
            'refactor',
            'refactor.extract',
            'refactor.inline',
            'refactor.rewrite',
            'source',
            'source.organizeImports',
          ],
        },
      },
      resolveSupport: { properties: ['edit'] },
      dataSupport: true,
      isPreferredSupport: true,
    },
    publishDiagnostics: { relatedInformation: true, versionSupport: false },
  },
  window: { workDoneProgress: true, showMessage: {} },
};

/**
 * How to reach a language server: a program spoken to over stdio, or (Godot's GDScript server,
 * inside a headless editor) a TCP port on this PC, joined directly from here.
 */
export type LspLaunch = { exe: string; args: string[]; l10nPath?: string } | { tcp: number };

/** One language server (JSON-RPC over a process's stdio or a local TCP socket). */
class LspClient {
  private proc?: ChildProcess;
  private sock?: Socket;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private reader = new MessageReader();
  capabilities: Record<string, unknown> = {};
  ready: Promise<void>;
  private stopping = false;
  onExit?: (code: number | null, stderr: string) => void;

  constructor(
    private readonly launch: LspLaunch,
    private readonly root: string,
    private readonly sink: LspEventSink,
    private readonly languageId: string,
  ) {
    this.ready = this.start();
  }

  private onData = (d: Buffer): void => {
    let msgs: unknown[];
    try {
      msgs = this.reader.push(d);
    } catch {
      return;
    }
    for (const m of msgs) this.dispatch(m as Record<string, unknown>);
  };

  private exited(code: number | null, stderr: string): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('language server exited'));
    }
    this.pending.clear();
    if (!this.stopping) this.onExit?.(code, stderr);
  }

  private startSocket(port: number): void {
    const sock = connect(port, '127.0.0.1');
    this.sock = sock;
    let error = '';
    sock.on('data', this.onData);
    sock.on('error', (e) => (error = e.message));
    sock.on('close', () => this.exited(null, error));
  }

  private startProcess(exe: string, args: string[]): void {
    const win = process.platform === 'win32';
    // npm shims (.cmd/.bat) need a shell on Windows; quote the path (it may have spaces).
    const shell = win && /\.(cmd|bat)$/i.test(exe);
    const q = (s: string) => (/[\s"&|<>^%]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const proc = spawn(shell ? q(exe) : exe, shell ? args.map(q) : args, {
      cwd: this.root,
      // The shim calls `node` by bare name: cmd.exe must not pick one from the project.
      env: shell ? { ...childEnv(process.env), ...NO_CWD_EXE_SEARCH } : childEnv(process.env),
      shell,
      windowsHide: true,
    });
    this.proc = proc;
    let stderr = '';
    proc.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-4000);
    });
    proc.stdout?.on('data', this.onData);
    proc.on('error', (e) => {
      stderr += `\n${e.message}`;
    });
    proc.on('close', (code) => this.exited(code, stderr));
  }

  private async start(): Promise<void> {
    if ('tcp' in this.launch) this.startSocket(this.launch.tcp);
    else this.startProcess(this.launch.exe, this.launch.args);
    const result = (await this.request(
      'initialize',
      {
        processId: process.pid,
        clientInfo: { name: 'Varen Studio' },
        rootUri: fileUri(this.root),
        rootPath: this.root,
        workspaceFolders: [{ uri: fileUri(this.root), name: this.root.split(/[\\/]/).pop() }],
        capabilities: CLIENT_CAPABILITIES,
        initializationOptions: 'l10nPath' in this.launch ? { l10nPath: this.launch.l10nPath } : {},
      },
      INIT_TIMEOUT,
    )) as { capabilities?: Record<string, unknown> } | null;
    this.capabilities = result?.capabilities ?? {};
    this.notify('initialized', {});
  }

  private write(msg: unknown): void {
    const out = this.sock ?? this.proc?.stdin;
    if (!out || out.destroyed) return;
    out.write(encodeMessage(msg));
  }

  /** The server is still there (the process runs / the socket is open). */
  private get alive(): boolean {
    if (this.sock) return !this.sock.destroyed;
    return !!this.proc && this.proc.exitCode === null && this.proc.signalCode === null;
  }

  request(method: string, params: unknown, timeout = REQUEST_TIMEOUT): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.write({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } });
        reject(new Error(`${method}: timeout`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  private respond(id: unknown, result: unknown, error?: { code: number; message: string }): void {
    this.write(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result });
  }

  private dispatch(m: Record<string, unknown>): void {
    // Response to one of our requests.
    if ('id' in m && !('method' in m)) {
      const p = this.pending.get(m.id as number);
      if (!p) return;
      this.pending.delete(m.id as number);
      clearTimeout(p.timer);
      const err = m.error as { message?: string } | undefined;
      if (err) p.reject(new Error(err.message ?? 'LSP error'));
      else p.resolve(m.result ?? null);
      return;
    }
    const method = String(m.method ?? '');
    const params = m.params as Record<string, unknown> | undefined;
    // Request from the server.
    if ('id' in m) {
      void this.serverRequest(method, params).then(
        (r) => this.respond(m.id, r),
        (e: unknown) =>
          this.respond(m.id, null, {
            code: -32603,
            message: e instanceof Error ? e.message : String(e),
          }),
      );
      return;
    }
    // Notification.
    if (method === 'textDocument/publishDiagnostics' && params) {
      const rel = uriToRel(String(params.uri ?? ''), this.root);
      if (rel !== null)
        this.sink.diagnostics(
          rel,
          toClientUris((params.diagnostics as unknown[]) ?? [], this.root),
        );
    }
  }

  private async serverRequest(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'workspace/configuration': {
        const items = (params as { items?: unknown[] } | undefined)?.items ?? [];
        return items.map(() => null);
      }
      case 'workspace/workspaceFolders':
        return [{ uri: fileUri(this.root), name: this.root.split(/[\\/]/).pop() }];
      case 'window/workDoneProgress/create':
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/showMessageRequest':
      case 'workspace/semanticTokens/refresh':
      case 'workspace/inlayHint/refresh':
      case 'workspace/codeLens/refresh':
      case 'workspace/diagnostic/refresh':
        return null;
      case 'workspace/applyEdit': {
        const edit = (params as { edit?: unknown } | undefined)?.edit;
        const applied = await this.sink.applyEdit(toClientUris(edit, this.root));
        return { applied };
      }
      default:
        throw new Error(`unsupported: ${method}`);
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (!this.alive) return;
    try {
      await Promise.race([
        this.request('shutdown', null, 2000).then(() => this.notify('exit', null)),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch {
      // already gone or not answering
    }
    if (!this.alive) return;
    const proc = this.proc;
    if (this.sock) this.sock.destroy();
    else if (proc) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          proc.off('close', finish);
          resolve();
        };
        const timer = setTimeout(finish, 2000);
        proc.once('close', finish);
        proc.kill();
      });
    }
  }

  get languageIdForDocs(): string {
    return this.languageId;
  }
}

interface ServerSlot {
  client?: LspClient;
  startingClient?: LspClient;
  status: LspStatus;
  restarts: number;
  /** Documents of this language that are open (path → language id). */
  docs: Set<string>;
  starting?: Promise<LspClient | undefined>;
}

interface DocState {
  language: string;
  version: number;
  text: string;
}

export interface LspHostOptions {
  enabled: () => boolean;
  /** Per-language command override ("pyright-langserver --stdio"), from Settings. */
  commands: () => Record<string, string>;
  /** Folder for servers that need a data dir (jdtls). */
  dataDir?: string;
  extensionServer?: (language: string) => Promise<string | undefined>;
  /**
   * Servers Varen starts itself (candidates whose command starts with "@", e.g. "@godot":
   * Godot's GDScript server runs inside a headless editor and speaks TCP). Returns the
   * process to spawn or the port to join, or a message when it can't (shown as "missing").
   */
  special?: (command: string, root: string) => Promise<LspLaunch | { missing: string }>;
}

/**
 * Language servers of one window: one per language, rooted at the window's open folder,
 * started when the first document of that language opens.
 */
export class LspHost {
  private root: string | undefined;
  private readonly slots = new Map<string, ServerSlot>();
  private readonly docs = new Map<string, DocState>();

  /** Who waits for the next diagnostics of a file (the agent, after an edit). */
  private readonly waiters = new Map<string, Set<(diagnostics: unknown[]) => void>>();
  /** What the servers see: the window's sink, plus the waiters above. */
  private readonly clientSink: LspEventSink;

  constructor(
    private readonly sink: LspEventSink,
    private readonly opts: LspHostOptions,
  ) {
    this.clientSink = {
      ...sink,
      diagnostics: (path, diagnostics) => {
        this.published.set(path, diagnostics);
        for (const w of this.waiters.get(path) ?? []) w(diagnostics);
        sink.diagnostics(path, diagnostics);
      },
    };
  }

  /**
   * A4: the problems a file has with this text, for the agent right after it edits it.
   * Only asks a server that is already running (the user has a file of that language open):
   * starting one can take a minute, and an edit must not wait for that. null = not known.
   */
  async check(path: string, text: string, timeout = CHECK_TIMEOUT): Promise<string | null> {
    const last = await this.collect(path, text, timeout, false);
    return last ? formatDiagnostics(path, last) : null;
  }

  /**
   * 0A.4 (get_diagnostics): the raw diagnostics of a file with this text, starting its server
   * when needed (the agent asked for them). null = no server for it, or no answer in time.
   */
  async diagnosticsFor(path: string, text: string, timeout = 15_000): Promise<unknown[] | null> {
    return this.collect(path, text, timeout, true);
  }

  /** Last diagnostics each server published, by path (a file whose text did not change). */
  private readonly published = new Map<string, unknown[]>();

  private async collect(
    path: string,
    text: string,
    timeout: number,
    start: boolean,
  ): Promise<unknown[] | null> {
    if (!this.root || !this.opts.enabled()) return null;
    const tracked = this.docs.get(path);
    const language = tracked?.language ?? languageOfPath(path);
    if (!language) return null;
    const client = start ? await this.ensure(language) : this.slots.get(language)?.client;
    if (!client) return null;
    let last: unknown[] | undefined;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let done!: () => void;
    const finished = new Promise<void>((r) => (done = r));
    // Servers often publish twice (syntax first, then types): the last one within a short
    // pause after the first is the answer.
    const waiter = (d: unknown[]): void => {
      last = d;
      clearTimeout(settle);
      settle = setTimeout(done, CHECK_SETTLE);
    };
    const set = this.waiters.get(path) ?? new Set();
    set.add(waiter);
    this.waiters.set(path, set);
    const limit = setTimeout(done, timeout);
    const mine: DocState = { language, version: 1, text };
    try {
      if (tracked) {
        // Same text as the server has: it will not publish again, so there is nothing to wait for.
        if (tracked.text === text) return start ? (this.published.get(path) ?? null) : null;
        this.change(path, text);
        this.save(path);
      } else {
        this.docs.set(path, mine);
        this.didOpen(client, path);
      }
      await finished;
    } finally {
      clearTimeout(limit);
      clearTimeout(settle);
      set.delete(waiter);
      if (!set.size) this.waiters.delete(path);
      // Unless the editor opened the file meanwhile: then the document is its own now.
      if (!tracked && this.docs.get(path) === mine) {
        this.docs.delete(path);
        client.notify('textDocument/didClose', { textDocument: { uri: this.uri(path) } });
      }
    }
    return last ?? null;
  }

  /**
   * 0A.4: a request of the agent's code tools (definition, references, rename) on a file of
   * the project with its text on disk. Starts the language's server when needed and opens the
   * file for the request when the editor does not have it open. URIs stay file:// both ways.
   * undefined = no server for this file.
   */
  async query(
    path: string,
    text: string,
    method: string,
    params: (uri: string) => unknown,
  ): Promise<unknown> {
    if (!lspMethodAllowed(method)) throw new Error(`método LSP no permitido: ${method}`);
    if (!this.root || !this.opts.enabled()) return undefined;
    const tracked = this.docs.get(path);
    const language = tracked?.language ?? languageOfPath(path);
    if (!language) return undefined;
    const client = await this.ensure(language);
    if (!client) return undefined;
    const mine: DocState = { language, version: 1, text };
    if (!tracked) {
      this.docs.set(path, mine);
      this.didOpen(client, path);
    }
    try {
      return await client.request(method, params(this.uri(path)));
    } finally {
      if (!tracked && this.docs.get(path) === mine) {
        this.docs.delete(path);
        client.notify('textDocument/didClose', { textDocument: { uri: this.uri(path) } });
      }
    }
  }

  /** Follows the window's folder: a different root stops every server. */
  setRoot(root: string | undefined): void {
    if (root === this.root) return;
    void this.dispose();
    this.root = root;
  }

  /** Server for a Monaco language: user override first, then the built-in candidates. */
  private async resolve(
    language: string,
  ): Promise<
    | { exe: string; args: string[]; name: string; label: string; l10nPath?: string }
    | { special: string; name: string; label: string; install: string }
    | { missing: string; label: string }
    | null
  > {
    const custom = this.opts.commands()[language]?.trim();
    const entry = lspLanguageFor(language);
    const label = entry?.label ?? language;
    if (custom) {
      const [cmd, ...args] = splitCommand(custom);
      const exe = cmd ? findExecutable(cmd) : null;
      if (!exe) return { missing: `no se encontró "${cmd ?? custom}" (comando de Ajustes)`, label };
      return { exe, args, name: cmd!.split(/[\\/]/).pop()!, label };
    }
    const script = await this.opts.extensionServer?.(language);
    if (script) {
      if (language === 'rust')
        return { exe: script, args: [], name: 'rust-analyzer (Open VSX)', label };
      const node = findExecutable(process.platform === 'win32' ? 'node.exe' : 'node');
      if (node)
        return {
          exe: node,
          args: [script, '--stdio'],
          name: 'yaml-ls (Open VSX)',
          label,
          l10nPath: join(dirname(script), 'l10n'),
        };
    }
    if (!entry) return null;
    for (const c of entry.candidates) {
      if (c.command.startsWith('@')) {
        if (this.opts.special)
          return { special: c.command, name: c.name, label, install: c.install };
        continue;
      }
      const exe = findExecutable(c.command);
      if (exe) return { exe, args: this.args(c), name: c.name, label };
    }
    const install = entry.candidates.map((c) => c.install).join('  ·  o  ·  ');
    return { missing: script ? `Node.js (redhat.vscode-yaml) · ${install}` : install, label };
  }

  private args(c: LspCandidate): string[] {
    const data = join(
      this.opts.dataDir ?? tmpdir(),
      'lsp-data',
      createHash('sha256')
        .update(this.root ?? '')
        .digest('hex')
        .slice(0, 12),
    );
    return c.args.map((a) => {
      if (!a.includes('${dataDir}')) return a;
      mkdirSync(data, { recursive: true });
      return a.replace('${dataDir}', data);
    });
  }

  private slot(language: string): ServerSlot {
    let s = this.slots.get(language);
    if (!s) {
      s = {
        status: { language, label: lspLanguageFor(language)?.label ?? language, state: 'off' },
        restarts: 0,
        docs: new Set(),
      };
      this.slots.set(language, s);
    }
    return s;
  }

  private setStatus(s: ServerSlot, status: Partial<LspStatus>): void {
    s.status = { ...s.status, ...status };
    this.sink.status(s.status);
  }

  private async ensure(language: string): Promise<LspClient | undefined> {
    if (this.paused.has(language)) return undefined;
    const s = this.slot(language);
    if (s.client) return s.client;
    if (s.starting) return s.starting;
    if (!this.root || !this.opts.enabled()) {
      this.setStatus(s, { state: 'off' });
      return undefined;
    }
    const root = this.root;
    s.starting = (async () => {
      const current = () => this.root === root && this.slots.get(language) === s;
      const r = await this.resolve(language);
      if (!r || !current()) return undefined;
      if ('missing' in r) {
        this.setStatus(s, {
          state: 'missing',
          label: r.label,
          detail: r.missing,
          server: undefined,
        });
        return undefined;
      }
      this.setStatus(s, { state: 'starting', label: r.label, server: r.name, detail: undefined });
      let spec: LspLaunch;
      if ('special' in r) {
        const got = await this.opts.special!(r.special, root).catch((e: Error) => ({
          missing: e.message,
        }));
        if (!current()) return undefined;
        if ('missing' in got) {
          this.setStatus(s, {
            state: 'missing',
            detail: got.missing || r.install,
            server: undefined,
          });
          return undefined;
        }
        spec = got;
      } else spec = r;
      if (!current()) return undefined;
      const client = new LspClient(spec, root, this.clientSink, lspLanguageId(language));
      s.startingClient = client;
      client.onExit = (code, stderr) => this.crashed(language, client, code, stderr);
      try {
        await client.ready;
      } catch (e) {
        void client.stop();
        if (current())
          this.setStatus(s, {
            state: 'error',
            detail: e instanceof Error ? e.message : String(e),
          });
        return undefined;
      }
      if (!current()) {
        void client.stop();
        return undefined;
      }
      s.client = client;
      const caps = client.capabilities as {
        completionProvider?: { triggerCharacters?: string[] };
        signatureHelpProvider?: { triggerCharacters?: string[] };
      };
      this.setStatus(s, {
        state: 'ready',
        triggerCharacters: caps.completionProvider?.triggerCharacters,
        signatureTriggers: caps.signatureHelpProvider?.triggerCharacters,
      });
      // Documents opened while it started (or before a restart).
      for (const path of s.docs) this.didOpen(client, path);
      return client;
    })().finally(() => {
      s.startingClient = undefined;
      s.starting = undefined;
    });
    return s.starting;
  }

  private crashed(language: string, client: LspClient, code: number | null, stderr: string): void {
    const s = this.slots.get(language);
    if (!s || (s.client && s.client !== client)) return;
    s.client = undefined;
    if (s.restarts >= MAX_RESTARTS) {
      this.setStatus(s, {
        state: 'error',
        detail: `se cerró (código ${code ?? '?'}): ${stderr.trim().split('\n').slice(-3).join(' ')}`,
      });
      return;
    }
    const delay = 1000 * 2 ** s.restarts;
    s.restarts++;
    this.setStatus(s, { state: 'starting', detail: `reiniciando (${s.restarts})…` });
    setTimeout(() => {
      if (this.slots.get(language) === s && s.docs.size) void this.ensure(language);
    }, delay);
  }

  private didOpen(client: LspClient, path: string): void {
    const d = this.docs.get(path);
    if (!d || !this.root) return;
    client.notify('textDocument/didOpen', {
      textDocument: {
        uri: fileUri(join(this.root, ...path.split('/'))),
        languageId: client.languageIdForDocs,
        version: d.version,
        text: d.text,
      },
    });
  }

  private uri(path: string): string {
    return fileUri(join(this.root!, ...path.split('/')));
  }

  async open(path: string, language: string, text: string): Promise<LspStatus | null> {
    if (!this.root) return null;
    // 0B.5: files of an added folder ("@name/…") are not under this root: the servers run
    // for the window's first folder only.
    if (/^@[^/]+\//.test(path) && !existsSync(join(this.root, ...path.split('/')))) return null;
    if (!this.opts.commands()[language]?.trim() && !lspLanguageFor(language)) return null;
    const prev = this.docs.get(path);
    if (prev && prev.language !== language) this.close(path);
    this.docs.set(path, { language, version: 1, text });
    const s = this.slot(language);
    s.docs.add(path);
    if (s.client) this.didOpen(s.client, path);
    else void this.ensure(language);
    return s.status;
  }

  change(path: string, text: string): void {
    const d = this.docs.get(path);
    if (!d || d.text === text) return;
    const client = this.slots.get(d.language)?.client;
    const sync = client?.capabilities.textDocumentSync;
    const kind = typeof sync === 'object' && sync && 'change' in sync ? sync.change : sync;
    const oldLines = kind === 2 ? d.text.split(/\r\n|\r|\n/) : [];
    d.version++;
    d.text = text;
    client?.notify('textDocument/didChange', {
      textDocument: { uri: this.uri(path), version: d.version },
      contentChanges: oldLines.length
        ? [
            {
              text,
              range: {
                start: { line: 0, character: 0 },
                end: {
                  line: oldLines.length - 1,
                  character: oldLines.at(-1)!.length,
                },
              },
            },
          ]
        : [{ text }],
    });
  }

  save(path: string): void {
    const d = this.docs.get(path);
    if (!d) return;
    this.slots.get(d.language)?.client?.notify('textDocument/didSave', {
      textDocument: { uri: this.uri(path) },
      text: d.text,
    });
  }

  close(path: string): void {
    const d = this.docs.get(path);
    if (!d) return;
    this.docs.delete(path);
    const s = this.slots.get(d.language);
    s?.docs.delete(path);
    s?.client?.notify('textDocument/didClose', { textDocument: { uri: this.uri(path) } });
  }

  async request(path: string, method: string, params: unknown): Promise<unknown> {
    if (!lspMethodAllowed(method)) throw new Error(`método LSP no permitido: ${method}`);
    if (!this.root) return null;
    const d = this.docs.get(path);
    if (!d) return null;
    const client = await this.ensure(d.language);
    if (!client) return null;
    const result = await client.request(method, toServerUris(params, this.root));
    return toClientUris(result, this.root);
  }

  /** Capabilities of the server of a document (to know what to offer). */
  status(language: string): LspStatus | null {
    return this.slots.get(language)?.status ?? null;
  }

  statuses(): LspStatus[] {
    return [...this.slots.values()].map((s) => s.status);
  }

  private readonly paused = new Map<string, number>();

  async pauseLanguage(language: string): Promise<void> {
    this.paused.set(language, (this.paused.get(language) ?? 0) + 1);
    const slot = this.slots.get(language);
    if (!slot) return;
    this.slots.delete(language);
    for (const path of slot.docs) {
      this.published.delete(path);
      this.sink.diagnostics(path, []);
    }
    await (slot.client ?? slot.startingClient)?.stop();
  }

  async resumeLanguage(language: string): Promise<void> {
    const count = this.paused.get(language) ?? 0;
    if (count > 1) {
      this.paused.set(language, count - 1);
      return;
    }
    this.paused.delete(language);
    const docs = [...this.docs].filter(([, doc]) => doc.language === language);
    if (!docs.length) return;
    const replacement = this.slot(language);
    for (const [path] of docs) replacement.docs.add(path);
    await this.ensure(language);
  }

  /** Stops every server and starts again with the current settings. */
  async restart(): Promise<void> {
    const open = [...this.docs.entries()];
    await this.dispose();
    for (const [path, d] of open) await this.open(path, d.language, d.text);
  }

  async dispose(): Promise<void> {
    const clients = [...this.slots.values()].flatMap((s) => s.client ?? s.startingClient ?? []);
    this.slots.clear();
    this.docs.clear();
    this.published.clear();
    await Promise.all(clients.map((c) => c.stop()));
  }
}
