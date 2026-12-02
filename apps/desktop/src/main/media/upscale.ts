/**
 * Fase 1B (plan de funciones): "Mejorar resolución ×2 / ×4" on this PC, free and offline.
 * The official Real-ESRGAN weights (.pth, 4.9 MB, BSD-3-Clause) ship with the build next to the
 * background models (or are downloaded once, checked with SHA-256); the first use turns them
 * into an ONNX model (esrgan.ts) kept in the user's data folder. The tiles run in bgWorker.ts,
 * its own process, so a long ×4 never freezes the app and "Cancelar" kills it.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Rgba } from '../../shared/imageEdit.js';
import {
  SR_MODEL,
  upscaleIssue,
  type UpscaleFactor,
  type UpscaleStatus,
} from '../../shared/upscale.js';
import { taskEnv } from '../../shared/sandbox.js';
import { downloadChecked } from './bgRemove.js';
import type { SrRequest, SrResponse } from './bgWorker.js';
import { readPth, srvggToOnnx } from './esrgan.js';
import type { ForkUtility } from '../worker/run.js';

export type SrRunner = (
  req: SrRequest,
  progress: (done: number, total: number) => void,
  signal?: AbortSignal,
) => Promise<SrResponse>;

/** Runs dist/bgremove/bgWorker.mjs as a Node child process (tests, plain Node). */
export function srViaProcess(
  exe: string,
  script: string,
  env: Record<string, string> = {},
): SrRunner {
  return (req, progress, signal) =>
    new Promise((done, fail) => {
      const p = spawn(exe, [script], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...taskEnv(process.env), ...env },
      });
      const out: Buffer[] = [];
      let err = '';
      let line = '';
      const kill = () => p.kill('SIGKILL');
      // ×4 of a big picture is a few minutes on a slow PC; past this something is wrong.
      const timer = setTimeout(kill, 30 * 60_000);
      signal?.addEventListener('abort', kill, { once: true });
      p.stdout.on('data', (d: Buffer) => out.push(d));
      p.stderr.on('data', (d: Buffer) => {
        line += d.toString();
        const parts = line.split('\n');
        line = parts.pop() ?? '';
        for (const l of parts) {
          const m = /^@progress (\d+) (\d+)$/.exec(l.trim());
          if (m) progress(Number(m[1]), Number(m[2]));
          else err = (err + l + '\n').slice(-4000);
        }
      });
      p.stdin.on('error', () => {});
      p.on('error', (e) => (clearTimeout(timer), fail(e)));
      p.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        if (signal?.aborted) return fail(new Error('Cancelado.'));
        try {
          done(JSON.parse(Buffer.concat(out).toString('utf8')) as SrResponse);
        } catch {
          fail(
            new Error(
              code === null
                ? 'Mejorar la resolución tardó demasiado y se detuvo.'
                : `El modelo falló (código ${code}): ${err.trim().slice(-400)}`,
            ),
          );
        }
      });
      p.stdin.end(JSON.stringify(req));
    });
}

/**
 * The app's runner: bgWorker.mjs as an Electron utility process (the RunAsNode fuse is off in the
 * installers, so the app's binary cannot run it as Node). The request goes in as a message, the
 * answer comes back as one; progress still arrives as "@progress" lines on stderr.
 */
export function srViaUtility(script: string, fork: ForkUtility): SrRunner {
  return (req, progress, signal) =>
    new Promise((done, fail) => {
      const env = taskEnv(process.env);
      delete env.ELECTRON_RUN_AS_NODE;
      let child: ReturnType<ForkUtility>;
      try {
        child = fork(script, [], {
          serviceName: 'Zinarix upscale',
          stdio: ['ignore', 'ignore', 'pipe'],
          env,
        });
      } catch (e) {
        return fail(e instanceof Error ? e : new Error(String(e)));
      }
      let err = '';
      let line = '';
      let settled = false;
      const finish = (f: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        f();
      };
      const kill = () => child.kill();
      let timedOut = false;
      const timer = setTimeout(() => ((timedOut = true), kill()), 30 * 60_000);
      signal?.addEventListener('abort', kill, { once: true });
      child.stderr?.on('data', (d: Buffer) => {
        line += d.toString();
        const parts = line.split('\n');
        line = parts.pop() ?? '';
        for (const l of parts) {
          const m = /^@progress (\d+) (\d+)$/.exec(l.trim());
          if (m) progress(Number(m[1]), Number(m[2]));
          else err = (err + l + '\n').slice(-4000);
        }
      });
      child.on('message', (m) => {
        kill();
        finish(() => (signal?.aborted ? fail(new Error('Cancelado.')) : done(m as SrResponse)));
      });
      child.on('exit', (code) =>
        finish(() =>
          fail(
            signal?.aborted
              ? new Error('Cancelado.')
              : new Error(
                  timedOut
                    ? 'Mejorar la resolución tardó demasiado y se detuvo.'
                    : `El modelo falló (código ${code}): ${err.trim().slice(-400)}`,
                ),
          ),
        ),
      );
      if (signal?.aborted) kill();
      else child.postMessage(req);
    });
}

export class UpscaleService {
  private download_: { got: number; ac: AbortController; done: Promise<void> } | null = null;
  private onnx_: Promise<string> | null = null;

  constructor(
    /** Folder where the build puts the .pth (null in tests without it). */
    private readonly bundledDir: string | null,
    /** userData/models: downloaded .pth and the ONNX made from it. */
    private readonly userDir: string,
    private readonly runner: SrRunner | null,
  ) {}

  get available(): boolean {
    return !!this.runner;
  }

  private pthPath(): string | null {
    for (const dir of [this.bundledDir, this.userDir]) {
      if (!dir) continue;
      const p = join(dir, SR_MODEL.pth);
      try {
        if (statSync(p).size === SR_MODEL.bytes) return p;
      } catch {
        /* not there */
      }
    }
    return null;
  }

  private onnxPath(): string | null {
    const p = join(this.userDir, SR_MODEL.onnx);
    try {
      return statSync(p).size > 1_000_000 ? p : null;
    } catch {
      return null;
    }
  }

  status(): UpscaleStatus {
    return {
      available: this.available,
      ready: !!(this.onnxPath() ?? this.pthPath()),
      bytes: SR_MODEL.bytes,
      ...(this.download_ ? { downloading: this.download_.got } : {}),
    };
  }

  /** Downloads the official weights (once; a second call joins the running download). */
  download(onProgress?: (got: number, total: number) => void): Promise<void> {
    if (this.pthPath() || this.onnxPath()) return Promise.resolve();
    if (this.download_) return this.download_.done;
    const ac = new AbortController();
    const entry = { got: 0, ac, done: Promise.resolve() };
    entry.done = downloadChecked(
      SR_MODEL.url,
      join(this.userDir, SR_MODEL.pth),
      SR_MODEL.bytes,
      SR_MODEL.sha256,
      ac.signal,
      (got) => {
        entry.got = got;
        onProgress?.(got, SR_MODEL.bytes);
      },
    ).finally(() => (this.download_ = null));
    this.download_ = entry;
    return entry.done;
  }

  cancelDownload(): void {
    this.download_?.ac.abort();
  }

  /** The ONNX model, made from the .pth the first time (a fraction of a second). */
  onnx(): Promise<string> {
    const have = this.onnxPath();
    if (have) return Promise.resolve(have);
    this.onnx_ ??= (async () => {
      const pth = this.pthPath();
      if (!pth)
        throw new Error(
          `El modelo para mejorar la resolución no está descargado (${(SR_MODEL.bytes / 1e6).toFixed(1)} MB, una sola vez).`,
        );
      const model = srvggToOnnx(readPth(await readFile(pth)));
      await mkdir(this.userDir, { recursive: true });
      const dest = join(this.userDir, SR_MODEL.onnx);
      const part = `${dest}.${process.pid}.part`;
      await writeFile(part, model);
      await rm(dest, { force: true });
      await rename(part, dest);
      return dest;
    })().finally(() => (this.onnx_ = null));
    return this.onnx_;
  }

  /** The picture `k` times bigger. */
  async upscale(
    img: Rgba,
    k: UpscaleFactor,
    progress: (done: number, total: number) => void = () => {},
    signal?: AbortSignal,
  ): Promise<Rgba> {
    if (!this.runner)
      throw new Error('Mejorar la resolución no está disponible en esta instalación.');
    const issue = upscaleIssue(img.width, img.height, k);
    if (issue) throw new Error(issue);
    const model = await this.onnx();
    const dir = join(tmpdir(), `zinarix-sr-${randomUUID()}`);
    await mkdir(dir, { recursive: true });
    try {
      const input = join(dir, 'in.rgba');
      const output = join(dir, 'out.rgba');
      await writeFile(input, img.data);
      const r = await this.runner(
        { kind: 'sr', model, input, output, width: img.width, height: img.height, scale: k },
        progress,
        signal,
      );
      if (r.error || !r.width || !r.height)
        throw new Error(r.error ?? 'El modelo no devolvió nada.');
      const buf = await readFile(output);
      if (buf.length !== r.width * r.height * 4) throw new Error('El resultado vino incompleto.');
      return {
        width: r.width,
        height: r.height,
        data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length),
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
