/**
 * Subfase 0C.6: CadQuery (Python) as a second CAD engine next to OpenSCAD. CadQuery is not
 * bundled (Python + OpenCascade weigh ~500 MB): Zinarix uses a Python that has it
 * (ZINARIX_CADQUERY_PYTHON, the one picked in the CAD panel, the project's venv, conda, PATH).
 * A script is real Python, so it only runs after the user said yes (the 3D view asks per file;
 * the agent's cad_render asks like any command). A fixed runner execs the script in its own
 * folder, collects show_object() / `result`, and exports with cadquery.exporters.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import {
  applyCqValues,
  cqLog,
  parseCqParams,
  type CqFormat,
  type CqRunnerResult,
} from '../../shared/cadquery.js';
import type { ScadLog, ScadParam } from '../../shared/cad.js';
import { taskEnv } from '../../shared/sandbox.js';
import { pythonCandidates } from '../notebook/jupyter.js';

export interface CqPython {
  /** Interpreter (plus "-3" for the py launcher). */
  cmd: string;
  pre: string[];
  /** CadQuery version it has. */
  version: string;
}

export interface CqRenderInput {
  file: string;
  /** Source to run instead of the saved text (unsaved editor). */
  code?: string;
  values?: Record<string, unknown>;
  format?: CqFormat;
  /** Project folder: its venv is tried first. */
  root?: string;
  timeoutMs?: number;
}

export interface CqRenderResult {
  data: Buffer;
  format: CqFormat;
  log: ScadLog;
  raw: string;
  engine: 'cadquery';
  ms: number;
  params: ScadParam[];
  version: string;
}

/** Runs the user's script: show_object() like CQ-editor, else `result`, else the last model. */
export const CQ_RUNNER = String.raw`
import sys, os, io, json, traceback, contextlib

def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        req = json.load(f)
    out = {"ok": False, "echo": [], "warnings": []}
    def done():
        with open(req["result"], "w", encoding="utf-8") as f:
            json.dump(out, f)
    try:
        import cadquery as cq
    except Exception as e:
        out["error"] = {"type": "ImportError", "message": "CadQuery is not installed in this Python (" + str(e) + ")"}
        return done()
    out["version"] = getattr(cq, "__version__", "?")
    path = req["file"]
    folder = os.path.dirname(path)
    sys.path.insert(0, folder)
    os.chdir(folder)
    shown = []
    def show_object(obj, name=None, options=None, **kw):
        shown.append(obj)
    def debug(obj, *a, **kw):
        pass
    def log(*a):
        out["echo"].append(" ".join(str(x) for x in a))
    g = {"__name__": "__main__", "__file__": path, "show_object": show_object, "debug": debug, "log": log}
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            exec(compile(req["code"], path, "exec"), g)
    except SyntaxError as e:
        out["error"] = {"type": "SyntaxError", "message": str(e.msg), "line": e.lineno, "file": path}
    except BaseException as e:
        frames = [f for f in traceback.extract_tb(e.__traceback__) if f.filename == path]
        last = frames[-1] if frames else None
        out["error"] = {"type": type(e).__name__, "message": str(e)[:2000],
                        "line": last.lineno if last else None, "file": path if last else None}
    out["echo"] = (out["echo"] + buf.getvalue().splitlines())[-200:]
    if "error" in out:
        return done()
    objs = list(shown)
    if not objs and "result" in g:
        objs = [g["result"]]
    if not objs:
        for v in reversed(list(g.values())):
            if isinstance(v, (cq.Workplane, cq.Shape, cq.Assembly)):
                objs = [v]
                break
    shapes = []
    for o in objs:
        if isinstance(o, cq.Assembly):
            shapes.append(o.toCompound())
        elif isinstance(o, cq.Workplane):
            shapes += [s for s in o.vals() if isinstance(s, cq.Shape)]
        elif isinstance(o, cq.Shape):
            shapes.append(o)
        elif isinstance(o, cq.Sketch):
            out["warnings"].append("A Sketch is 2D: extrude it (Workplane.placeSketch(...).extrude(h)) to see it.")
    solids = [s for s in shapes if s.Volume() > 1e-9 or s.ShapeType() in ("Solid", "Compound", "CompSolid")]
    if not solids:
        out["error"] = {"type": "EmptyModel", "message": "The script made no 3D object: call show_object(model) or assign it to result."}
        return done()
    model = solids[0] if len(solids) == 1 else cq.Compound.makeCompound(solids)
    bb = model.BoundingBox()
    out["bbox"] = [bb.xmin, bb.ymin, bb.zmin, bb.xmax, bb.ymax, bb.zmax]
    out["objects"] = len(solids)
    kinds = {"stl": "STL", "step": "STEP", "3mf": "3MF", "amf": "AMF"}
    cq.exporters.export(model, req["out"], exportType=kinds[req["format"]],
                        tolerance=req.get("tolerance", 0.05), angularTolerance=0.1)
    out["ok"] = True
    done()

main()
`;

function runText(
  cmd: string,
  args: string[],
  ms: number,
  env: Record<string, string>,
): Promise<string> {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { windowsHide: true, env: taskEnv(process.env, env) });
    let t = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), ms);
    p.stdout.on('data', (d: Buffer) => (t += d.toString()));
    p.stderr.on('data', (d: Buffer) => (t += d.toString()));
    p.on('error', (e) => (clearTimeout(timer), rej(e)));
    p.on('close', (c) => (clearTimeout(timer), c === 0 ? res(t) : rej(new Error(t.slice(-400)))));
  });
}

export class CadQueryService {
  private found = new Map<string, CqPython | null>();

  constructor(
    /** JSON file with the Python the user picked. */
    private readonly pickedFile: string,
    private readonly opts: {
      /** First import of OpenCascade can take minutes (it compiles); later ones ~2 s. */
      probeMs?: number;
      /** Extra environment for Python (tests: PYTHONPATH with a stand-in module). */
      env?: Record<string, string>;
      /** Only these interpreters (tests); default: env var, picked, venv, conda, PATH. */
      candidates?: { cmd: string; pre: string[] }[];
    } = {},
  ) {}

  private picked(): string | null {
    try {
      const j = JSON.parse(readFileSync(this.pickedFile, 'utf8')) as { path?: unknown };
      return typeof j.path === 'string' ? j.path : null;
    } catch {
      return null;
    }
  }

  /** The CadQuery version this interpreter has, or null. */
  async probe(cmd: string, pre: string[] = []): Promise<CqPython | null> {
    if (isAbsolute(cmd) && !existsSync(cmd)) return null;
    try {
      const t = await runText(
        cmd,
        [...pre, '-c', 'import cadquery;print("ZXCQ " + cadquery.__version__)'],
        this.opts.probeMs ?? 180_000,
        this.opts.env ?? {},
      );
      const v = /ZXCQ (\S+)/.exec(t);
      return v ? { cmd, pre, version: v[1]! } : null;
    } catch {
      return null;
    }
  }

  /** The first Python with CadQuery: env var, picked, project venv, conda, PATH. */
  async python(root?: string, refresh = false): Promise<CqPython | null> {
    const k = root ?? '';
    if (!refresh && this.found.has(k)) return this.found.get(k)!;
    const list: { cmd: string; pre: string[] }[] = [];
    const add = (cmd: string | null | undefined, pre: string[] = []) => {
      if (cmd && !list.some((x) => x.cmd === cmd && x.pre.join() === pre.join()))
        list.push({ cmd, pre });
    };
    if (this.opts.candidates) for (const c of this.opts.candidates) add(c.cmd, c.pre);
    else {
      add(process.env.ZINARIX_CADQUERY_PYTHON);
      add(this.picked());
      for (const r of pythonCandidates(root ?? null)) add(r.cmd, r.pre);
    }
    let hit: CqPython | null = null;
    for (const c of list) {
      hit = await this.probe(c.cmd, c.pre);
      if (hit) break;
    }
    this.found.set(k, hit);
    return hit;
  }

  /** The user chose this Python in the CAD panel. null = it has no CadQuery. */
  async use(path: string): Promise<CqPython | null> {
    const p = await this.probe(path);
    if (!p) return null;
    await mkdir(dirname(this.pickedFile), { recursive: true });
    await writeFile(this.pickedFile, JSON.stringify({ path }));
    this.found.clear();
    return p;
  }

  async render(
    input: CqRenderInput,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<CqRenderResult> {
    const started = Date.now();
    const format = input.format ?? 'stl';
    const code = input.code ?? (await readFile(input.file, 'utf8'));
    if (code.length > 2_000_000) throw new Error('El script es demasiado grande.');
    const params = parseCqParams(code);
    const py = await this.python(input.root);
    if (!py)
      throw new Error(
        'No encontré un Python con CadQuery. Instálalo con "pip install cadquery" (o en un .venv del proyecto) y elige ese Python en Más → CAD 3D.',
      );
    const work = await mkdtemp(join(tmpdir(), 'zinarix-cq-'));
    const timeoutMs = input.timeoutMs ?? 180_000;
    try {
      const runner = join(work, 'runner.py');
      const req = join(work, 'req.json');
      const result = join(work, 'result.json');
      const out = join(work, `model.${format}`);
      await writeFile(runner, CQ_RUNNER, 'utf8');
      await writeFile(
        req,
        JSON.stringify({
          file: input.file,
          code: applyCqValues(code, input.values ?? {}),
          out,
          format,
          result,
        }),
        'utf8',
      );
      const raw = await new Promise<string>((res, rej) => {
        const p = spawn(py.cmd, [...py.pre, '-X', 'utf8', runner, req], {
          windowsHide: true,
          cwd: dirname(input.file),
          env: taskEnv(process.env, {
            PYTHONIOENCODING: 'utf-8',
            PYTHONDONTWRITEBYTECODE: '1',
            ...this.opts.env,
          }),
        });
        let t = '';
        const kill = () => p.kill('SIGKILL');
        const timer = setTimeout(kill, timeoutMs);
        signal.addEventListener('abort', kill, { once: true });
        p.stdout.on('data', (d: Buffer) => (t = (t + d.toString()).slice(-60_000)));
        p.stderr.on('data', (d: Buffer) => (t = (t + d.toString()).slice(-60_000)));
        p.on('error', (e) => (clearTimeout(timer), rej(e)));
        p.on('close', (c) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', kill);
          if (signal.aborted) rej(new Error('Cancelado.'));
          else if (c === null)
            rej(new Error(`CadQuery tardó más de ${Math.round(timeoutMs / 1000)} s y se detuvo.`));
          else res(t);
        });
      });
      let r: CqRunnerResult;
      try {
        r = JSON.parse(await readFile(result, 'utf8')) as CqRunnerResult;
      } catch {
        throw Object.assign(
          new Error(
            `Python terminó sin respuesta: ${raw.trim().split(/\r?\n/).slice(-3).join(' ')}`,
          ),
          { raw },
        );
      }
      const log = cqLog(r);
      // Output the script printed outside print() (C++ warnings of OpenCascade…).
      for (const l of raw
        .split(/\r?\n/)
        .filter((x) => x.trim())
        .slice(-20))
        log.messages.push({ severity: 'trace', message: l });
      const data = r.ok && existsSync(out) ? await readFile(out) : null;
      if (!data || !data.length) {
        const e = new Error(
          r.error
            ? `${r.error.type}: ${r.error.message}${r.error.line ? ` (línea ${r.error.line})` : ''}`
            : 'CadQuery no generó el modelo.',
        ) as Error & { log?: ScadLog; raw?: string };
        e.log = log;
        e.raw = raw;
        throw e;
      }
      return {
        data,
        format,
        log,
        raw,
        engine: 'cadquery',
        ms: Date.now() - started,
        params,
        version: r.version ?? py.version,
      };
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }
}
