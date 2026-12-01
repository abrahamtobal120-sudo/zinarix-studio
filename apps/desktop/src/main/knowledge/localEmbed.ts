/**
 * 0A.2: the built-in embedding model, seen from main. It runs in embedWorker (its own Node
 * process, started on first use at low priority and closed after a minute idle), so the
 * search by meaning works without Ollama, without a key and without the internet.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { taskEnv } from '../../shared/sandbox.js';
import type { EmbedResponse } from './embedWorker.js';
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

export class ProcessEmbedder implements LocalEmbedder {
  readonly ref = BUILTIN_EMBED_REF;
  private proc?: ChildProcessWithoutNullStreams;
  private next = 1;
  private readonly waiting = new Map<
    number,
    { done: (v: number[][]) => void; fail: (e: Error) => void }
  >();
  private idle?: NodeJS.Timeout;

  constructor(
    /** Folder with embedWorker.mjs, the model and ORT's WebAssembly files. */
    private readonly dir: string,
    private readonly exe = process.execPath,
    private readonly env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' },
  ) {}

  available(): boolean {
    return hasBuiltinModel(this.dir);
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return this.proc;
    const p = spawn(this.exe, [join(this.dir, 'embedWorker.mjs')], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...taskEnv(process.env), ...this.env },
    });
    try {
      // Indexing is background work: the editor and the AI keep the CPU first.
      if (p.pid) setPriority(p.pid, 10);
    } catch {
      /* not allowed here: normal priority */
    }
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.stdin.on('error', () => {});
    createInterface({ input: p.stdout }).on('line', (line) => {
      let res: EmbedResponse;
      try {
        res = JSON.parse(line) as EmbedResponse;
      } catch {
        return;
      }
      const w = this.waiting.get(res.id);
      if (!w) return;
      this.waiting.delete(res.id);
      if (res.error || !res.vectors || !res.dim)
        return w.fail(new Error(res.error ?? 'no vectors'));
      w.done(unpackRows(res.vectors, res.dim));
    });
    p.on('close', (code) => {
      if (this.proc === p) this.proc = undefined;
      const e = new Error(
        `El modelo de embeddings se cerró (código ${code}): ${err.trim().slice(-300)}`,
      );
      for (const w of this.waiting.values()) w.fail(e);
      this.waiting.clear();
    });
    p.on('error', () => {});
    this.proc = p;
    return p;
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
      p.stdin.write(`${JSON.stringify({ id, texts })}\n`);
    });
  }

  dispose(): void {
    clearTimeout(this.idle);
    const p = this.proc;
    this.proc = undefined;
    p?.kill();
  }
}
