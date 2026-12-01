/**
 * 0A.4: TypeScript's own server (tsserver) for the agent's code tools on TS/JS files:
 * go to definition, find references, rename and diagnostics. Monaco answers those for the
 * editor inside the window; the agent works in the main process on files on disk, so it gets
 * a tsserver of its own per project folder.
 *
 * Always the TypeScript that comes with the app (resources/typescript), never the one in the
 * project's node_modules: running that would run the repository's code without asking. Its
 * plugins are only looked up next to the bundled copy, and automatic type downloads are off.
 *
 * Protocol: requests are one JSON per line on stdin; answers come on stdout with a
 * Content-Length header (the same framing as LSP).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { MessageReader } from './lspProtocol.js';

/** File extensions tsserver understands. */
export const TS_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

/** 1-based line and column (UTF-16 units, the same as tsserver's "offset"). */
export interface Pos {
  line: number;
  col: number;
}

/** A place in a file (absolute path). */
export interface CodeLoc {
  file: string;
  start: Pos;
  end: Pos;
  /** Reference results: whether this is the declaration / a write. */
  definition?: boolean;
  write?: boolean;
  /** The source line, when the server gives it. */
  lineText?: string;
}

/** A diagnostic in the LSP shape (what formatDiagnostics reads). */
export interface LspDiagnostic {
  severity: number;
  message: string;
  code?: number | string;
  source: string;
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
}

/** One text replacement of a rename. */
export interface RenameEdit {
  start: Pos;
  end: Pos;
  newText: string;
}

export type RenameResult =
  { ok: true; files: { file: string; edits: RenameEdit[] }[] } | { ok: false; error: string };

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface TsResponse {
  type: 'response';
  request_seq: number;
  success: boolean;
  message?: string;
  body?: unknown;
}

const REQUEST_TIMEOUT = 60_000;
/** Closed after this long without a request (a project's server can take hundreds of MB). */
const IDLE_MS = 5 * 60_000;

export interface TsServerOptions {
  /** tsserver.js of the bundled TypeScript. */
  tsserverPath: string;
  /** Program that runs it as Node (process.execPath: Electron with ELECTRON_RUN_AS_NODE). */
  node?: string;
  idleMs?: number;
}

/** One tsserver process for one project folder. */
export class TsServer {
  private proc?: ChildProcess;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private reader = new MessageReader();
  private idle?: ReturnType<typeof setTimeout>;
  private starting?: Promise<void>;
  private stderr = '';
  /** Requests run one after another: each opens its files and closes them after. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly root: string,
    private readonly opts: TsServerOptions,
  ) {}

  private start(): Promise<void> {
    if (this.proc) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const proc = spawn(
        this.opts.node ?? process.execPath,
        [
          this.opts.tsserverPath,
          '--disableAutomaticTypingAcquisition',
          '--suppressDiagnosticEvents',
          '--locale',
          'en',
        ],
        {
          cwd: this.root,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        },
      );
      this.proc = proc;
      this.reader = new MessageReader();
      this.stderr = '';
      proc.stdout!.on('data', (chunk: Buffer) => {
        let msgs: unknown[] = [];
        try {
          msgs = this.reader.push(chunk);
        } catch {
          // A message too large: dropped, its request times out.
        }
        for (const m of msgs) this.onMessage(m as TsResponse);
      });
      proc.stderr!.on('data', (c: Buffer) => {
        this.stderr = (this.stderr + c.toString('utf8')).slice(-4000);
      });
      proc.on('error', (e) => this.gone(proc, e.message));
      proc.on('exit', (code) => this.gone(proc, `tsserver exited (code ${code ?? '?'})`));
      await this.send('configure', {
        preferences: {
          providePrefixAndSuffixTextForRename: true,
          allowRenameOfImportPath: false,
          includeCompletionsForModuleExports: false,
        },
      });
    })().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private gone(proc: ChildProcess, why: string): void {
    // An old process that ends after a new one started (idle close, then a request).
    if (this.proc !== proc && this.proc !== undefined) return;
    this.proc = undefined;
    const detail = this.stderr.trim().split('\n').slice(-3).join(' ');
    for (const [seq, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(detail ? `${why}: ${detail}` : why));
      this.pending.delete(seq);
    }
  }

  private onMessage(m: TsResponse): void {
    if (m?.type !== 'response') return; // events (diagnostics are suppressed, project loading…)
    const p = this.pending.get(m.request_seq);
    if (!p) return;
    this.pending.delete(m.request_seq);
    clearTimeout(p.timer);
    if (m.success) p.resolve(m.body);
    else p.reject(new Error(m.message || 'tsserver: request failed'));
  }

  private send(command: string, args: unknown): Promise<unknown> {
    const proc = this.proc;
    if (!proc?.stdin?.writable) return Promise.reject(new Error('tsserver is not running'));
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error(`tsserver: ${command} took too long`));
      }, REQUEST_TIMEOUT);
      this.pending.set(seq, { resolve, reject, timer });
      proc.stdin!.write(
        JSON.stringify({ seq, type: 'request', command, arguments: args }) + '\n',
        'utf8',
      );
    });
  }

  /**
   * Runs `fn` with these files open with their text on disk now, and closes them after:
   * closed, tsserver reads them from disk again, so the next request sees later changes.
   */
  private with<T>(files: string[], fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      clearTimeout(this.idle);
      await this.start();
      const open = await Promise.all(
        [...new Set(files)].map(async (file) => ({
          file,
          fileContent: await readFile(file, 'utf8'),
          projectRootPath: this.root,
        })),
      );
      await this.send('updateOpen', { openFiles: open });
      try {
        return await fn();
      } finally {
        await this.send('updateOpen', { closedFiles: open.map((o) => o.file) }).catch(() => {});
        this.idle = setTimeout(() => void this.dispose(), this.opts.idleMs ?? IDLE_MS);
        this.idle.unref?.();
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async definition(file: string, at: Pos): Promise<CodeLoc[]> {
    return this.with([file], async () => {
      const body = (await this.send('definition', { file, line: at.line, offset: at.col })) as
        { file: string; start: Pos2; end: Pos2 }[] | undefined;
      return (body ?? []).map((d) => ({ file: d.file, start: pos(d.start), end: pos(d.end) }));
    });
  }

  async references(file: string, at: Pos): Promise<{ symbol: string; refs: CodeLoc[] }> {
    return this.with([file], async () => {
      const body = (await this.send('references', { file, line: at.line, offset: at.col })) as
        | {
            symbolName?: string;
            refs?: {
              file: string;
              start: Pos2;
              end: Pos2;
              lineText?: string;
              isDefinition?: boolean;
              isWriteAccess?: boolean;
            }[];
          }
        | undefined;
      return {
        symbol: body?.symbolName ?? '',
        refs: (body?.refs ?? []).map((r) => ({
          file: r.file,
          start: pos(r.start),
          end: pos(r.end),
          definition: r.isDefinition,
          write: r.isWriteAccess,
          lineText: r.lineText,
        })),
      };
    });
  }

  async rename(file: string, at: Pos, newName: string): Promise<RenameResult> {
    return this.with([file], async () => {
      const body = (await this.send('rename', {
        file,
        line: at.line,
        offset: at.col,
        findInStrings: false,
        findInComments: false,
      })) as
        | {
            info?: { canRename?: boolean; localizedErrorMessage?: string };
            locs?: {
              file: string;
              locs: { start: Pos2; end: Pos2; prefixText?: string; suffixText?: string }[];
            }[];
          }
        | undefined;
      if (!body?.info?.canRename)
        return {
          ok: false as const,
          error: body?.info?.localizedErrorMessage || 'This symbol cannot be renamed.',
        };
      return {
        ok: true as const,
        files: (body.locs ?? []).map((g) => ({
          file: g.file,
          edits: g.locs.map((l) => ({
            start: pos(l.start),
            end: pos(l.end),
            // `{ user }` becomes `{ user: account }`, not `{ account }`.
            newText: `${l.prefixText ?? ''}${newName}${l.suffixText ?? ''}`,
          })),
        })),
      };
    });
  }

  /** Syntax and type errors (and warnings) of each file; suggestions are left out. */
  async diagnostics(files: string[]): Promise<Map<string, LspDiagnostic[]>> {
    return this.with(files, async () => {
      const out = new Map<string, LspDiagnostic[]>();
      for (const file of files) {
        const all: TsDiag[] = [];
        for (const command of ['syntacticDiagnosticsSync', 'semanticDiagnosticsSync'])
          all.push(...(((await this.send(command, { file })) as TsDiag[] | undefined) ?? []));
        out.set(file, all.map(toLsp));
      }
      return out;
    });
  }

  async dispose(): Promise<void> {
    clearTimeout(this.idle);
    const proc = this.proc;
    this.proc = undefined;
    if (!proc) return;
    try {
      proc.stdin?.write(
        JSON.stringify({ seq: ++this.seq, type: 'request', command: 'exit' }) + '\n',
      );
    } catch {
      // already closed
    }
    const exited = new Promise<void>((r) => proc.once('exit', () => r()));
    const timer = setTimeout(() => proc.kill(), 2000);
    await Promise.race([exited, new Promise((r) => setTimeout(r, 2500))]);
    clearTimeout(timer);
  }
}

interface Pos2 {
  line: number;
  offset: number;
}

interface TsDiag {
  start: Pos2;
  end: Pos2;
  text: string;
  code?: number;
  category?: string;
}

const pos = (p: Pos2): Pos => ({ line: p.line, col: p.offset });

function toLsp(d: TsDiag): LspDiagnostic {
  const severity = d.category === 'warning' ? 2 : d.category === 'error' || !d.category ? 1 : 3;
  return {
    severity,
    message: d.text,
    code: d.code,
    source: 'ts',
    range: {
      start: { line: d.start.line - 1, character: d.start.offset - 1 },
      end: { line: d.end.line - 1, character: d.end.offset - 1 },
    },
  };
}

/** The tsservers of the open folders (one per project root), closed when idle. */
export class TsServerPool {
  private readonly servers = new Map<string, TsServer>();

  constructor(private readonly opts: () => TsServerOptions | null) {}

  /** null = no bundled TypeScript found. */
  get(root: string): TsServer | null {
    let s = this.servers.get(root);
    if (s) return s;
    const o = this.opts();
    if (!o) return null;
    // A few folders at most (chats with a folder of their own, tasks in worktrees).
    if (this.servers.size >= 4) {
      const [oldRoot, old] = this.servers.entries().next().value as [string, TsServer];
      this.servers.delete(oldRoot);
      void old.dispose();
    }
    s = new TsServer(root, o);
    this.servers.set(root, s);
    return s;
  }

  async dispose(): Promise<void> {
    const all = [...this.servers.values()];
    this.servers.clear();
    await Promise.all(all.map((s) => s.dispose()));
  }
}
