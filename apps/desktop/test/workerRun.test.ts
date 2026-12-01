/**
 * Fase 3.3 (D3): helper programs run as Electron utility processes (worker/run.ts). A stand-in
 * for `utilityProcess.fork` checks the message flow, cancel, timeout and crash; the built
 * workers (when dist has them) run through the Node fallback the tests use.
 */
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { CadService, builtinViaProcess } from '../src/main/cad/cad.js';
import { bgViaProcess } from '../src/main/media/bgRemove.js';
import { runWorker, type ForkUtility, type UtilityLike } from '../src/main/worker/run.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));

type Behaviour = 'echo' | 'silent' | 'crash';

function fakeFork(behaviour: Behaviour) {
  const calls: { modulePath: string; options: Parameters<ForkUtility>[2] }[] = [];
  let killed = 0;
  const fork: ForkUtility = (modulePath, _args, options) => {
    calls.push({ modulePath, options });
    const stderr = new PassThrough();
    let exited = false;
    const child = Object.assign(new EventEmitter(), {
      stderr,
      postMessage(m: unknown) {
        setTimeout(() => {
          if (exited) return;
          if (behaviour === 'echo') child.emit('message', { echo: m });
          if (behaviour === 'crash') {
            stderr.write('boom: out of memory');
            setTimeout(() => exit(3), 5);
          }
        }, 5);
      },
      kill() {
        killed++;
        setTimeout(() => exit(1), 1);
        return true;
      },
    });
    const exit = (code: number) => {
      if (exited) return;
      exited = true;
      child.emit('exit', code);
    };
    return child as unknown as UtilityLike;
  };
  return { fork, calls, killed: () => killed };
}

describe('worker/run (utility process)', () => {
  it('sends the request as a message and returns the answer; no stdin, env without RunAsNode', async () => {
    const f = fakeFork('echo');
    process.env.ELECTRON_RUN_AS_NODE = '1';
    try {
      const r = await runWorker(
        '/w.mjs',
        { a: 1 },
        {
          serviceName: 'Prueba',
          timeoutMs: 5000,
          fork: f.fork,
        },
      );
      expect(r).toEqual({ ok: true, value: { echo: { a: 1 } } });
    } finally {
      delete process.env.ELECTRON_RUN_AS_NODE;
    }
    expect(f.calls[0]!.modulePath).toBe('/w.mjs');
    expect(f.calls[0]!.options.serviceName).toBe('Prueba');
    expect(f.calls[0]!.options.stdio[0]).toBe('ignore');
    expect(f.calls[0]!.options.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    // The process is not needed once it answered.
    expect(f.killed()).toBe(1);
  });

  it('kills it on timeout', async () => {
    const f = fakeFork('silent');
    const r = await runWorker('/w.mjs', {}, { serviceName: 'x', timeoutMs: 30, fork: f.fork });
    expect(r).toMatchObject({ ok: false, why: 'timeout' });
    expect(f.killed()).toBe(1);
  });

  it('kills it on cancel (also when cancelled before it starts)', async () => {
    const f = fakeFork('silent');
    const ac = new AbortController();
    const p = runWorker(
      '/w.mjs',
      {},
      {
        serviceName: 'x',
        timeoutMs: 5000,
        signal: ac.signal,
        fork: f.fork,
      },
    );
    setTimeout(() => ac.abort(), 10);
    expect(await p).toMatchObject({ ok: false, why: 'aborted' });
    const early = new AbortController();
    early.abort();
    expect(
      await runWorker(
        '/w.mjs',
        {},
        {
          serviceName: 'x',
          timeoutMs: 5000,
          signal: early.signal,
          fork: f.fork,
        },
      ),
    ).toMatchObject({ ok: false, why: 'aborted' });
  });

  it('reports a crash with its code and stderr', async () => {
    const f = fakeFork('crash');
    const r = await runWorker('/w.mjs', {}, { serviceName: 'x', timeoutMs: 5000, fork: f.fork });
    expect(r).toEqual({ ok: false, why: 'crashed', code: 3, stderr: 'boom: out of memory' });
  });

  it('keeps the public messages of the CAD and background-removal runners', async () => {
    const cad = builtinViaProcess('/cad.mjs', fakeFork('crash').fork);
    await expect(
      cad(
        { files: {}, main: 'a.scad', args: [], out: 'a.stl', fonts: [] },
        new AbortController().signal,
        5000,
      ),
    ).rejects.toThrow(/El OpenSCAD incluido falló \(código 3\): boom/);
    const slow = builtinViaProcess('/cad.mjs', fakeFork('silent').fork);
    await expect(
      slow(
        { files: {}, main: 'a.scad', args: [], out: 'a.stl', fonts: [] },
        new AbortController().signal,
        20,
      ),
    ).rejects.toThrow(/tardó más de 0 s/);
    const ac = new AbortController();
    const bg = bgViaProcess('/bg.mjs', fakeFork('silent').fork);
    const p = bg({ model: 'm', side: 1, input: '' }, ac.signal);
    ac.abort();
    await expect(p).rejects.toThrow('Cancelado.');
  });
});

describe('worker/run (Node fallback, the built workers)', () => {
  const cadWorker = join(appRoot, 'dist/openscad/cadWorker.mjs');
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  it.skipIf(!existsSync(cadWorker))(
    'renders with the built-in OpenSCAD in its own process',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'zs-worker-'));
      dirs.push(dir);
      const c = new CadService(join(dir, 'openscad.json'), builtinViaProcess(cadWorker));
      const r = await c.render({ code: 'cube(5);', engine: 'builtin', format: 'stl' });
      expect(r.engine).toBe('builtin');
      // A cube: 12 triangles of 50 bytes after the 84-byte header (binary STL).
      expect(r.data.length).toBe(84 + 12 * 50);
    },
    120_000,
  );
});
