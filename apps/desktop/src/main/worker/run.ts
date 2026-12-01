/**
 * Fase 3.3 (D3): helper programs (the built-in OpenSCAD, background removal) run as Electron
 * utility processes, so the app ships with the RunAsNode fuse off: nobody can start the app's
 * own binary as a plain Node interpreter. One request goes in as a message, one answer comes
 * back as a message (worker/serve.ts is the other side); cancel and timeout kill the process.
 *
 * Electron's `utilityProcess.fork` is injected by main.ts (this module never imports electron);
 * without it (the unit tests, plain Node) the same worker runs as a Node child process that
 * reads its request on stdin and writes its answer on stdout.
 */
import { spawn } from 'node:child_process';
import { taskEnv } from '../../shared/sandbox.js';

/** The part of Electron's UtilityProcess this module uses. */
export interface UtilityLike {
  readonly stderr: NodeJS.ReadableStream | null;
  postMessage(message: unknown): void;
  kill(): boolean;
  on(event: 'message', listener: (message: unknown) => void): this;
  on(event: 'exit', listener: (code: number) => void): this;
}

/** `utilityProcess.fork` (or a stand-in with the same shape). */
export type ForkUtility = (
  modulePath: string,
  args: string[],
  options: {
    serviceName: string;
    stdio: Array<'pipe' | 'ignore' | 'inherit'>;
    env: Record<string, string | undefined>;
  },
) => UtilityLike;

export interface WorkerRunOptions {
  /** Name shown in the task manager / app metrics. */
  serviceName: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Utility process launcher; without it, a Node child process. */
  fork?: ForkUtility;
}

export type WorkerOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; why: 'aborted' | 'timeout' | 'crashed'; code: number | null; stderr: string };

/** Runs one request through the worker script and settles with its answer (never rejects). */
export function runWorker<T>(
  script: string,
  request: unknown,
  opts: WorkerRunOptions,
): Promise<WorkerOutcome<T>> {
  return opts.fork ? viaUtility(script, request, opts, opts.fork) : viaNode(script, request, opts);
}

function viaUtility<T>(
  script: string,
  request: unknown,
  opts: WorkerRunOptions,
  fork: ForkUtility,
): Promise<WorkerOutcome<T>> {
  return new Promise((settle) => {
    // No keys or tokens; never a stray RunAsNode switch (the fuse is off anyway).
    const env = taskEnv(process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    let child: UtilityLike;
    try {
      child = fork(script, [], {
        serviceName: opts.serviceName,
        // stdin cannot be piped to a utility process; the request goes in as a message.
        stdio: ['ignore', 'ignore', 'pipe'],
        env,
      });
    } catch (e) {
      settle({ ok: false, why: 'crashed', code: null, stderr: (e as Error).message });
      return;
    }
    let stderr = '';
    let timedOut = false;
    let done = false;
    const finish = (o: WorkerOutcome<T>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', kill);
      settle(o);
    };
    const kill = () => child.kill();
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    opts.signal?.addEventListener('abort', kill, { once: true });
    child.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4000)));
    child.on('message', (m) => {
      // One answer per process: it is not needed anymore.
      kill();
      if (opts.signal?.aborted) return finish(gone('aborted', null, stderr));
      finish({ ok: true, value: m as T });
    });
    child.on('exit', (code) => {
      const why = opts.signal?.aborted ? 'aborted' : timedOut ? 'timeout' : 'crashed';
      finish(gone(why, timedOut ? null : code, stderr));
    });
    if (opts.signal?.aborted) kill();
    else child.postMessage(request);
  });
}

function viaNode<T>(
  script: string,
  request: unknown,
  opts: WorkerRunOptions,
): Promise<WorkerOutcome<T>> {
  return new Promise((settle) => {
    const p = spawn(process.execPath, [script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: taskEnv(process.env),
    });
    const out: Buffer[] = [];
    let stderr = '';
    let timedOut = false;
    const kill = () => p.kill('SIGKILL');
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    opts.signal?.addEventListener('abort', kill, { once: true });
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4000)));
    p.stdin.on('error', () => {});
    let done = false;
    const finish = (o: WorkerOutcome<T>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', kill);
      settle(o);
    };
    p.on('error', (e) => finish(gone('crashed', null, `${stderr}\n${e.message}`)));
    p.on('close', (code) => {
      if (opts.signal?.aborted) return finish(gone('aborted', null, stderr));
      if (timedOut) return finish(gone('timeout', null, stderr));
      try {
        finish({ ok: true, value: JSON.parse(Buffer.concat(out).toString('utf8')) as T });
      } catch {
        finish(gone('crashed', code, stderr));
      }
    });
    p.stdin.end(JSON.stringify(request));
  });
}

function gone<T>(
  why: 'aborted' | 'timeout' | 'crashed',
  code: number | null,
  stderr: string,
): WorkerOutcome<T> {
  return { ok: false, why, code, stderr };
}
