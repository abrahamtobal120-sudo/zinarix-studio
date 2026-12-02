/**
 * 0A.2: the built-in embedding model, seen from main. It runs in embedWorker (its own Node
 * process, started on first use at low priority and closed after a minute idle), so the
 * search by meaning works without Ollama, without a key and without the internet.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { taskEnv } from '../../shared/sandbox.js';
import type { EmbedResponse } from './embedWorker.js';
import type { ForkUtility } from '../worker/run.js';
import { EMBED_MODEL_FILE, EMBED_VOCAB_FILE } from './wordpiece.js';

/** How Zinarix names the built-in model (it is not a provider/model of the catalog). */
export const BUILTIN_EMBED_REF = 'zinarix/all-MiniLM-L6-v2';
const IDLE_MS = 60_000;
/** One request waits at most this long (a batch of 64 chunks takes a few seconds). */
const REQUEST_MS = 120_000;

/** What Knowledge needs of a local embedder (the tests give a fake one). */
export interface LocalEmbedder {
  readonly ref: string;
  available(): boolean;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  dispose?(): void;
}

/** The worker's answer back to rows (a small Buffer may sit inside Node's shared pool). */
export function unpackRows(base64: string, dim: number): number[][] {
  const b = Buffer.from(base64, 'base64');
  const all = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const rows: number[][] = [];
  for (let i = 0; i + dim <= all.length; i += dim) rows.push(Array.from(all.subarray(i, i + dim)));
  return rows;
}

/** True when `dir` has the worker, the model and its vocabulary. */
export function hasBuiltinModel(dir: string): boolean {
  return ['embedWorker.mjs', EMBED_MODEL_FILE, EMBED_VOCAB_FILE].every((f) =>
    existsSync(join(dir, f)),
  );
}

/** The running worker, whichever way it was started. */
interface EmbedProc {
  send(req: { id: number; texts: string[] }): void;
  kill(): void;
}

export class ProcessEmbedder implements LocalEmbedder {
  readonly ref = BUILTIN_EMBED_REF;
  private proc?: EmbedProc;
  private next = 1;
  private readonly waiting = new Map<
    number,
    { done: (v: number[][]) => void; fail: (e: Error) => void }
  >();
  private idle?: NodeJS.Timeout;

  constructor(
    /** Folder with embedWorker.mjs, the model and ORT's WebAssembly files. */
    private readonly dir: string,
    /** Node program for the tests' child process (unused with `fork`). */
    private readonly exe = process.execPath,
    private readonly env: Record<string, string> = {},
    /**
     * Electron's utilityProcess.fork: how the app runs the worker (its RunAsNode fuse is off,
     * so its own binary cannot be started as Node). Without it, a Node child process.
     */
    private readonly fork?: ForkUtility,
  ) {}

  available(): boolean {
    return hasBuiltinModel(this.dir);
  }

  private answer(res: EmbedResponse): void {
    const w = this.waiting.get(res?.id);
    if (!w) return;
    this.waiting.delete(res.id);
    if (res.error || !res.vectors || !res.dim) return w.fail(new Error(res.error ?? 'no vectors'));
    w.done(unpackRows(res.vectors, res.dim));
  }

  private closed(proc: EmbedProc, code: number | null, err: string): void {
    if (this.proc === proc) this.proc = undefined;
    const e = new Error(
      `El modelo de embeddings se cerró (código ${code}): ${err.trim().slice(-300)}`,
    );
    for (const w of this.waiting.values()) w.fail(e);
    this.waiting.clear();
  }

  /** Indexing is background work: the editor and the AI keep the CPU first. */
  private static lowPriority(pid: number | undefined): void {
    try {
      if (pid) setPriority(pid, 10);
    } catch {
      /* not allowed here: normal priority */
    }
  }

  private start(): EmbedProc {
    if (this.proc) return this.proc;
    const script = join(this.dir, 'embedWorker.mjs');
    let err = '';
    if (this.fork) {
      const env = { ...taskEnv(process.env), ...this.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = this.fork(script, [], {
        serviceName: 'Zinarix embeddings',
        stdio: ['ignore', 'ignore', 'pipe'],
        env,
      });
      const proc: EmbedProc = {
        send: (req) => child.postMessage(req),
        kill: () => void child.kill(),
      };
      ProcessEmbedder.lowPriority((child as { pid?: number }).pid);
      child.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
      child.on('message', (m) => this.answer(m as EmbedResponse));
      child.on('exit', (code) => this.closed(proc, code, err));
      this.proc = proc;
      return proc;
    }
    const p = spawn(this.exe, [script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...taskEnv(process.env), ...this.env },
    });
    const proc: EmbedProc = {
      send: (req) => void p.stdin.write(`${JSON.stringify(req)}\n`),
      kill: () => void p.kill(),
    };
    ProcessEmbedder.lowPriority(p.pid);
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.stdin.on('error', () => {});
    createInterface({ input: p.stdout }).on('line', (line) => {
      try {
        this.answer(JSON.parse(line) as EmbedResponse);
      } catch {
        /* not an answer */
      }
    });
    p.on('close', (code) => this.closed(proc, code, err));
    p.on('error', () => {});
    this.proc = proc;
    return proc;
  }

  embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!texts.length) return Promise.resolve([]);
    clearTimeout(this.idle);
    const p = this.start();
    const id = this.next++;
    return new Promise<number[][]>((done, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        fail(new Error('El modelo de embeddings tardó demasiado.'));
        this.dispose(); // a stuck worker is started again on the next call
      }, REQUEST_MS);
      const onAbort = () => {
        this.waiting.delete(id);
        fail(new Error('Cancelado.'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const end = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (!this.waiting.size) this.idle = setTimeout(() => this.dispose(), IDLE_MS);
      };
      this.waiting.set(id, {
        done: (v) => (end(), done(v)),
        fail: (e) => (end(), fail(e)),
      });
      p.send({ id, texts });
    });
  }

  dispose(): void {
    clearTimeout(this.idle);
    const p = this.proc;
    this.proc = undefined;
    p?.kill();
  }
}
