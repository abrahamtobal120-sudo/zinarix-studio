/**
 * Subfase 0C.6: CadQuery (Python) next to OpenSCAD, and Bambu Lab printers on the LAN.
 * - Pure parts: telling a CadQuery script, its parameters, writing values back, the log.
 * - The runner with any Python and a stand-in "cadquery" module (CI has Python, not CadQuery).
 * - Real CadQuery when a Python has it (ZINARIX_CADQUERY_PYTHON or %TEMP%\zs-cadquery-venv).
 * - A simulated Bambu printer: MQTT over TLS (status, print, pause, resume, stop) and implicit
 *   FTPS (upload), with a self-signed certificate whose CN is the serial (made with openssl;
 *   skipped when openssl is missing).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tlsServer, type TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyCqValues,
  cqLog,
  isCadQuery,
  parseCqParams,
  parsePyLiteral,
  pyLiteral,
  setCqLine,
  CQ_TEMPLATE,
} from '../src/shared/cadquery.js';
import { CadQueryService } from '../src/main/cad/cadquery.js';
import { CadService } from '../src/main/cad/cad.js';
import {
  MqttReader,
  bambuPrintCommand,
  bambuStatus,
  isSliced3mf,
  mqttPublish,
  normalizeBambuHost,
  normalizeBambuSerial,
  parsePublish,
  zipNames,
} from '../src/main/cad/bambu.js';
import { PrinterStore, type Secret } from '../src/main/cad/printers.js';
import { cadPreview, runCadTool } from '../src/main/cad/cadTools.js';
import { analyzeMesh, parseStl } from '../src/shared/mesh3d.js';
import { printerAccepts } from '../src/shared/slicer.js';

const dir = mkdtempSync(join(tmpdir(), 'zs-cq-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// ---------------------------------------------------------------- pure parts

describe('CadQuery scripts: detection and parameters', () => {
  it('tells a CadQuery script from any other .py', () => {
    expect(isCadQuery('import cadquery as cq\nr = cq.Workplane().box(1,1,1)')).toBe(true);
    expect(isCadQuery('from cadquery import Workplane\n')).toBe(true);
    expect(isCadQuery('  import cadquery\n')).toBe(true);
    expect(isCadQuery('import numpy as np\n# import cadquery\n')).toBe(false);
    expect(isCadQuery('import cadquery_ocp\n')).toBe(false);
  });

  it('reads literals and writes them back as Python', () => {
    expect(parsePyLiteral('60')).toBe(60);
    expect(parsePyLiteral('-2.5')).toBe(-2.5);
    expect(parsePyLiteral('True')).toBe(true);
    expect(parsePyLiteral("'Hola'")).toBe('Hola');
    expect(parsePyLiteral('"a # b"')).toBe('a # b');
    expect(parsePyLiteral('ancho * 2')).toBeNull();
    expect(pyLiteral(false)).toBe('False');
    expect(pyLiteral('di "hola"')).toBe('"di \\"hola\\""');
    expect(pyLiteral(3)).toBe('3');
  });

  it('parses top-level parameters with hints, groups and descriptions', () => {
    const ps = parseCqParams(CQ_TEMPLATE);
    const by = Object.fromEntries(ps.map((p) => [p.name, p]));
    expect(ps.map((p) => p.name)).toEqual([
      'ancho',
      'fondo',
      'alto',
      'pared',
      'redondeo',
      'con_agujero',
    ]);
    expect(by.ancho).toMatchObject({
      value: 60,
      type: 'number',
      min: 20,
      step: 1,
      max: 200,
      group: 'Medidas',
      description: 'Ancho de la caja (mm)',
      line: 5,
    });
    expect(by.pared).toMatchObject({ min: 1, step: 0.5, max: 6 });
    expect(by.con_agujero).toMatchObject({ type: 'boolean', value: true, group: 'Opciones' });
    // Assignments after the first def, expressions and hidden ones are not parameters.
    const more = parseCqParams(
      [
        'import cadquery as cq',
        'color = "rojo"  # [rojo:Rojo, azul:Azul]',
        'n = 3  # [2, 3, 4]',
        'texto = "Hola"  # 12',
        'doble = n * 2',
        '# [Hidden]',
        'secreto = 5',
        'def pieza():',
        '    return 1',
        'despues = 4',
      ].join('\n'),
    );
    expect(more.map((p) => p.name)).toEqual(['color', 'n', 'texto']);
    expect(more[0]!.options).toEqual([
      { value: 'rojo', label: 'Rojo' },
      { value: 'azul', label: 'Azul' },
    ]);
    expect(more[1]!.options!.map((o) => o.value)).toEqual([2, 3, 4]);
    expect(more[2]!.maxLength).toBe(12);
  });

  it('writes chosen values into the source, keeping comments and line endings', () => {
    const src = 'import cadquery as cq\r\nancho = 60  # [20:1:200]\r\nok = True\r\nr = 1\r\n';
    const out = applyCqValues(src, { ancho: 85, ok: false, nada: 1 });
    expect(out).toBe(
      'import cadquery as cq\r\nancho = 85  # [20:1:200]\r\nok = False\r\nr = 1\r\n',
    );
    // Wrong types are ignored.
    expect(applyCqValues(src, { ancho: 'mucho' })).toBe(src);
    expect(setCqLine('texto = "a#b"  # nombre', 'x')).toBe('texto = "x"  # nombre');
  });

  it('turns the runner answer into the log the 3D view shows', () => {
    const log = cqLog({
      ok: false,
      echo: ['hola'],
      error: { type: 'ValueError', message: 'malo', line: 7, file: 'C:/p/m.py' },
    });
    expect(log.messages[0]).toEqual({
      severity: 'error',
      message: 'ValueError: malo',
      file: 'C:/p/m.py',
      line: 7,
    });
    expect(log.messages[1]).toEqual({ severity: 'echo', message: 'hola' });
    expect(cqLog({ ok: false, error: { type: 'EmptyModel', message: '' } }).dimension).toBe(
      'empty',
    );
  });
});

// ---------------------------------------------------------------- runner, stand-in module

/** Any Python 3 on this machine (CI images have one). */
function findPython(): string | null {
  for (const c of [process.env.ZINARIX_TEST_PYTHON, 'python3', 'python']) {
    if (!c) continue;
    const r = spawnSync(c, ['-c', 'import sys;print(sys.version_info[0])'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '3') return c;
  }
  return null;
}
const PY = findPython();

/** Just enough of the cadquery API for the runner: boxes, vals(), exporters.export. */
const FAKE_CQ = String.raw`
import struct
__version__ = "0.0-fake"
class Shape:
    def __init__(self, size=(1.0, 1.0, 1.0)):
        self.size = tuple(float(v) for v in size)
    def Volume(self):
        return self.size[0] * self.size[1] * self.size[2]
    def ShapeType(self):
        return "Solid"
    def BoundingBox(self):
        class B: pass
        b = B()
        b.xmin = b.ymin = b.zmin = 0.0
        b.xmax, b.ymax, b.zmax = self.size
        return b
class Compound(Shape):
    @staticmethod
    def makeCompound(shapes):
        return Compound(tuple(max(s.size[i] for s in shapes) for i in range(3)))
    def ShapeType(self):
        return "Compound"
class Workplane:
    def __init__(self, *a, **k):
        self._v = []
    def box(self, x, y, z, **k):
        w = Workplane()
        w._v = [Shape((x, y, z))]
        return w
    def vals(self):
        return list(self._v)
class Assembly:
    def toCompound(self):
        return Shape()
class Sketch:
    pass
class exporters:
    @staticmethod
    def export(shape, fname, exportType=None, **k):
        if exportType == "STEP":
            open(fname, "w").write("ISO-10303-21;\nFAKE;\n")
            return
        x, y, z = shape.size
        v = [(0,0,0),(x,0,0),(x,y,0),(0,y,0),(0,0,z),(x,0,z),(x,y,z),(0,y,z)]
        f = [(0,2,1),(0,3,2),(4,5,6),(4,6,7),(0,1,5),(0,5,4),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,0,4),(3,4,7)]
        with open(fname, "wb") as fh:
            fh.write(b"fake".ljust(80, b" ") + struct.pack("<I", len(f)))
            for a, b, c in f:
                fh.write(struct.pack("<3f", 0, 0, 0))
                for i in (a, b, c):
                    fh.write(struct.pack("<3f", *v[i]))
                fh.write(b"\0\0")
`;

describe.skipIf(!PY)('CadQuery runner (Python with a stand-in cadquery module)', () => {
  const fake = join(dir, 'fakecq');
  const proj = join(dir, 'proj');
  let cq: CadQueryService;
  beforeAll(() => {
    mkdirSync(join(fake, 'cadquery'), { recursive: true });
    writeFileSync(join(fake, 'cadquery', '__init__.py'), FAKE_CQ);
    mkdirSync(proj, { recursive: true });
    // A helper module next to the model: the runner puts the model's folder on sys.path.
    writeFileSync(join(proj, 'medidas.py'), 'LADO = 12\n');
    cq = new CadQueryService(join(dir, 'picked.json'), {
      env: { PYTHONPATH: fake },
      candidates: [{ cmd: PY!, pre: [] }],
    });
  });

  it('finds the Python that has it', async () => {
    const p = await cq.python(proj);
    expect(p).toMatchObject({ cmd: PY, version: '0.0-fake' });
    // One without CadQuery is refused.
    const none = new CadQueryService(join(dir, 'x.json'), { candidates: [{ cmd: PY!, pre: [] }] });
    expect(await none.python()).toBeNull();
    await expect(
      none.render({ file: join(proj, 'a.py'), code: 'import cadquery' }),
    ).rejects.toThrow(/pip install cadquery/);
  });

  it('runs show_object() with parameters, imports next to it and print() lines', async () => {
    const file = join(proj, 'caja.py');
    const code = [
      'import cadquery as cq',
      'from medidas import LADO',
      'ancho = 30  # [10:1:100]',
      'print("ancho es", ancho)',
      'log("listo")',
      'show_object(cq.Workplane("XY").box(ancho, LADO, 5))',
    ].join('\n');
    writeFileSync(file, code);
    const r = await cq.render({ file, values: { ancho: 44 }, root: proj });
    expect(r.engine).toBe('cadquery');
    expect(r.version).toBe('0.0-fake');
    const m = analyzeMesh(parseStl(r.data));
    expect(m.bounds.size.map((v) => Math.round(v))).toEqual([44, 12, 5]);
    expect(r.params.map((p) => p.name)).toEqual(['ancho']);
    const echo = r.log.messages.filter((x) => x.severity === 'echo').map((x) => x.message);
    expect(echo).toEqual(expect.arrayContaining(['listo', 'ancho es 44']));
  });

  it('uses `result`, or else the last model, when nothing is shown', async () => {
    const file = join(proj, 'r.py');
    const a = await cq.render({
      file,
      code: 'import cadquery as cq\nresult = cq.Workplane().box(3, 4, 5)\nx = 1',
    });
    expect(analyzeMesh(parseStl(a.data)).bounds.size.map(Math.round)).toEqual([3, 4, 5]);
    const b = await cq.render({
      file,
      code: 'import cadquery as cq\npieza = cq.Workplane().box(7, 7, 7)',
    });
    expect(analyzeMesh(parseStl(b.data)).bounds.size.map(Math.round)).toEqual([7, 7, 7]);
  });

  it('reports errors with the line of the script', async () => {
    const file = join(proj, 'mal.py');
    const syntax = await cq
      .render({ file, code: 'import cadquery as cq\n\nr = cq.Workplane(.box(1)\n' })
      .catch((e: Error & { log?: { messages: { line?: number; message: string }[] } }) => e);
    expect((syntax as Error).message).toMatch(/SyntaxError/);
    expect((syntax as { log: { messages: { line?: number }[] } }).log.messages[0]!.line).toBe(3);
    const runtime = await cq
      .render({ file, code: 'import cadquery as cq\nx = 1\nr = cq.Workplane().cilindro(3)\n' })
      .catch((e: Error) => e);
    expect((runtime as Error).message).toMatch(/AttributeError.*línea 3/);
    const empty = await cq
      .render({ file, code: 'import cadquery as cq\nx = 2\n' })
      .catch((e: Error) => e);
    expect((empty as Error).message).toMatch(/EmptyModel/);
  });

  it('exports STEP, stops on timeout and on cancel', async () => {
    const file = join(proj, 's.py');
    const step = await cq.render({
      file,
      code: 'import cadquery as cq\nresult = cq.Workplane().box(1,2,3)',
      format: 'step',
    });
    expect(step.data.toString('utf8')).toMatch(/^ISO-10303-21;/);
    await expect(
      cq.render({ file, code: 'import cadquery, time\ntime.sleep(30)', timeoutMs: 1500 }),
    ).rejects.toThrow(/tardó más de/);
    const ac = new AbortController();
    const p = cq.render({ file, code: 'import cadquery, time\ntime.sleep(30)' }, ac.signal);
    setTimeout(() => ac.abort(), 300);
    await expect(p).rejects.toThrow(/Cancelado/);
  });

  it('CadService sends a .py to CadQuery and refuses formats it cannot write', async () => {
    const svc = new CadService(join(dir, 'scad.json'), null, cq);
    const file = join(proj, 'svc.py');
    writeFileSync(file, 'import cadquery as cq\nresult = cq.Workplane().box(2,2,2)\n');
    const r = await svc.render({ file, root: proj });
    expect(r.engine).toBe('cadquery');
    await expect(svc.render({ file, format: 'obj' })).rejects.toThrow(/no exporta OBJ/);
  });

  it('agent tools: running a .py asks first; render, export STEP and a new template', async () => {
    const svc = new CadService(join(dir, 'scad2.json'), null, cq);
    writeFileSync(
      join(proj, 'tool.py'),
      'import cadquery as cq\nlado = 9  # [1:20]\nshow_object(cq.Workplane().box(lado, lado, 2))\n',
    );
    const card = cadPreview('cad_render', { path: 'tool.py' }, proj);
    expect(card).toMatchObject({ risk: 'high', allowKey: 'cadquery:tool.py' });
    // An OpenSCAD render still runs without asking.
    expect(cadPreview('cad_render', { path: 'a.scad' }, proj)).toBeNull();
    const sig = new AbortController().signal;
    const r = await runCadTool(
      svc,
      undefined,
      'cad_render',
      { path: 'tool.py', params: { lado: 15 } },
      proj,
      sig,
    );
    expect(r.ok).toBe(true);
    expect(r.content).toMatch(/CadQuery 0\.0-fake/);
    expect(r.content).toMatch(/15(\.0)? × 15(\.0)? × 2/);
    expect(r.image?.mediaType).toBe('image/png');
    expect(cadPreview('cad_export', { path: 'tool.py', format: 'step' }, proj)).toMatchObject({
      risk: 'high',
    });
    expect(cadPreview('cad_export', { path: 'tool.py', format: 'obj' }, proj)).toMatchObject({
      error: expect.stringMatching(/format/),
    });
    const ex = await runCadTool(
      svc,
      undefined,
      'cad_export',
      { path: 'tool.py', format: 'step' },
      proj,
      sig,
    );
    expect(ex.ok).toBe(true);
    expect(readFileSync(join(proj, 'tool.step'), 'utf8')).toMatch(/^ISO-10303-21/);
    const nw = await runCadTool(
      svc,
      undefined,
      'cad_new',
      { template: 'cadquery', path: 'nuevo/caja.py' },
      proj,
      sig,
    );
    expect(nw.ok).toBe(true);
    expect(readFileSync(join(proj, 'nuevo', 'caja.py'), 'utf8')).toBe(CQ_TEMPLATE);
    const info = await runCadTool(svc, undefined, 'cad_info', { path: 'tool.py' }, proj, sig);
    expect(info.content).toMatch(/CadQuery 0\.0-fake is available/);
    expect(info.content).toMatch(/tool\.py \(CadQuery\)/);
    expect(info.content).toMatch(/- lado = 9 \[1\.\.20\]/);
  });
});

// ---------------------------------------------------------------- real CadQuery

function realCqPython(): string | null {
  const c = [
    process.env.ZINARIX_CADQUERY_PYTHON,
    join(process.env.TEMP ?? tmpdir(), 'zs-cadquery-venv', 'Scripts', 'python.exe'),
    join(process.env.TEMP ?? tmpdir(), 'zs-cadquery-venv', 'bin', 'python'),
  ];
  return c.find((p): p is string => !!p && existsSync(p)) ?? null;
}
const REAL = realCqPython();

describe.skipIf(!REAL)('real CadQuery', () => {
  const proj = join(dir, 'real');
  const cq = new CadQueryService(join(dir, 'real.json'), {
    candidates: REAL ? [{ cmd: REAL, pre: [] }] : [],
  });
  beforeAll(() => mkdirSync(proj, { recursive: true }));

  it('renders the template with its parameters to a closed mesh', async () => {
    const file = join(proj, 'caja.py');
    writeFileSync(file, CQ_TEMPLATE);
    const r = await cq.render({ file, root: proj });
    expect(r.version).toMatch(/^\d+\.\d+/);
    const m = analyzeMesh(parseStl(r.data));
    expect(m.bounds.size.map((v) => Math.round(v))).toEqual([60, 40, 25]);
    expect(m.openEdges).toBe(0);
    const big = await cq.render({ file, values: { ancho: 100, con_agujero: false } });
    expect(Math.round(analyzeMesh(parseStl(big.data)).bounds.size[0]!)).toBe(100);
  }, 240_000);

  it('exports STEP and 3MF, and shows a CadQuery error with its line', async () => {
    const file = join(proj, 'caja.py');
    const step = await cq.render({ file, format: 'step' });
    expect(step.data.subarray(0, 13).toString()).toBe('ISO-10303-21;');
    const tmf = await cq.render({ file, format: '3mf' });
    expect(zipNames(tmf.data)).toContain('3D/3dmodel.model');
    expect(isSliced3mf(tmf.data)).toBe(false);
    const bad = await cq
      .render({
        file,
        code: 'import cadquery as cq\n\nr = cq.Workplane().box(10, 10, 10)\nr = r.edges("|Z").fillet(50)\n',
      })
      .catch((e: Error & { log?: { messages: { line?: number }[] } }) => e);
    expect(bad).toBeInstanceOf(Error);
    expect((bad as { log: { messages: { line?: number }[] } }).log.messages[0]!.line).toBe(4);
  }, 240_000);
});

// ---------------------------------------------------------------- Bambu Lab

/** A stored ZIP (what a 3MF is) with these files. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name);
    const d = Buffer.from(text);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt32LE(d.length, 18);
    h.writeUInt32LE(d.length, 22);
    h.writeUInt16LE(n.length, 26);
    locals.push(h, n, d);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt32LE(d.length, 20);
    c.writeUInt32LE(d.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(off, 42);
    central.push(c, n);
    off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Object.keys(files).length, 8);
  e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(cd.length, 12);
  e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}

describe('Bambu Lab: pure parts', () => {
  it('checks the address and the serial', () => {
    expect(normalizeBambuHost(' http://192.168.1.50:8883/x ')).toBe('192.168.1.50');
    expect(normalizeBambuHost('bambu-p1s.local')).toBe('bambu-p1s.local');
    expect(() => normalizeBambuHost('')).toThrow(/IP/);
    expect(normalizeBambuSerial(' 01p00a123456789 ')).toBe('01P00A123456789');
    expect(() => normalizeBambuSerial('12')).toThrow(/serie/);
  });

  it('knows a sliced plate (.gcode.3mf) from a plain 3MF', () => {
    const sliced = zip({
      '3D/3dmodel.model': '<model/>',
      'Metadata/plate_1.gcode': 'G28',
      'Metadata/plate_1.gcode.md5': 'x',
    });
    expect(zipNames(sliced)).toHaveLength(3);
    expect(isSliced3mf(sliced)).toBe(true);
    expect(isSliced3mf(zip({ '3D/3dmodel.model': '<model/>' }))).toBe(false);
    expect(isSliced3mf(Buffer.from('not a zip'))).toBe(false);
    expect(printerAccepts('bambu', 'a.gcode.3mf')).toBe(true);
    expect(printerAccepts('octoprint', 'a.gcode.3mf')).toBe(false);
    expect(printerAccepts('moonraker', 'a.gcode')).toBe(true);
  });

  it('reads its report and builds its print commands', () => {
    expect(
      bambuStatus({
        gcode_state: 'RUNNING',
        mc_percent: 42,
        mc_remaining_time: 30,
        nozzle_temper: 219.5,
        nozzle_target_temper: 220,
        bed_temper: 55,
        bed_target_temper: 55,
        subtask_name: 'pieza',
      }),
    ).toEqual({
      online: true,
      state: 'RUNNING',
      printing: true,
      paused: false,
      file: 'pieza',
      progress: 0.42,
      timeLeftS: 1800,
      nozzle: { actual: 219.5, target: 220 },
      bed: { actual: 55, target: 55 },
    });
    expect(bambuStatus({ gcode_state: 'PAUSE' })).toMatchObject({ paused: true, printing: false });
    expect(bambuStatus({ gcode_state: 'FAILED', print_error: 0x0300400c })).toMatchObject({
      error: 'Error de la impresora 0x300400C',
    });
    const p = bambuPrintCommand('pieza.gcode.3mf').print as Record<string, unknown>;
    expect(p).toMatchObject({
      command: 'project_file',
      param: 'Metadata/plate_1.gcode',
      url: 'file:///sdcard/pieza.gcode.3mf',
      subtask_name: 'pieza',
    });
    expect((bambuPrintCommand('a.gcode').print as Record<string, unknown>).param).toBe(
      '/sdcard/a.gcode',
    );
  });

  it('splits MQTT packets that arrive in pieces', () => {
    const r = new MqttReader();
    const pk = mqttPublish('device/X/report', JSON.stringify({ a: 'x'.repeat(300) }));
    expect(r.push(pk.subarray(0, 3))).toEqual([]);
    const got = r.push(Buffer.concat([pk.subarray(3), pk]));
    expect(got).toHaveLength(2);
    expect(parsePublish(got[0]!).topic).toBe('device/X/report');
  });
});

function findOpenssl(): string | null {
  for (const c of [
    process.env.ZINARIX_OPENSSL,
    'openssl',
    'C:/Program Files/Git/usr/bin/openssl.exe',
    'C:/Program Files/Git/mingw64/bin/openssl.exe',
  ]) {
    if (!c) continue;
    if (spawnSync(c, ['version'], { encoding: 'utf8' }).status === 0) return c;
  }
  return null;
}
const OPENSSL = findOpenssl();
const SERIAL = '01P00A123456789';
const CODE = '87654321';

/** A pretend Bambu printer: MQTT broker + implicit FTPS, both TLS with CN = serial. */
class FakeBambu {
  state: Record<string, unknown> = {
    gcode_state: 'IDLE',
    nozzle_temper: 24,
    nozzle_target_temper: 0,
    bed_temper: 23,
    bed_target_temper: 0,
    mc_percent: 0,
  };
  commands: Record<string, unknown>[] = [];
  files = new Map<string, Buffer>();
  mqttPort = 0;
  ftpPort = 0;
  private servers: { close(): void }[] = [];
  constructor(private readonly tls: { key: Buffer; cert: Buffer }) {}

  async start(): Promise<void> {
    const mqtt = tlsServer(this.tls, (s) => this.mqtt(s));
    const ftp = tlsServer(this.tls, (s) => this.ftp(s));
    for (const srv of [mqtt, ftp]) {
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
      this.servers.push(srv);
    }
    this.mqttPort = (mqtt.address() as AddressInfo).port;
    this.ftpPort = (ftp.address() as AddressInfo).port;
  }
  stop(): void {
    for (const s of this.servers) s.close();
  }

  private mqtt(s: TLSSocket): void {
    const r = new MqttReader();
    s.on('error', () => {});
    s.on('data', (d: Buffer) => {
      for (const p of r.push(d)) {
        if (p.type === 1) {
          // CONNECT: skip protocol name/level/flags/keepalive, then client id, user, password.
          let o = 10;
          const read = () => {
            const l = p.body.readUInt16BE(o);
            const v = p.body.subarray(o + 2, o + 2 + l).toString();
            o += 2 + l;
            return v;
          };
          read();
          const user = read();
          const pass = read();
          s.write(Buffer.from([0x20, 2, 0, user === 'bblp' && pass === CODE ? 0 : 5]));
        } else if (p.type === 8) {
          s.write(Buffer.from([0x90, 3, p.body[0]!, p.body[1]!, 0]));
        } else if (p.type === 3) {
          const { topic, payload } = parsePublish(p);
          if (topic !== `device/${SERIAL}/request`) continue;
          const msg = JSON.parse(payload.toString()) as Record<string, Record<string, unknown>>;
          this.commands.push(msg);
          const c = msg.print?.command;
          if (c === 'project_file' || c === 'gcode_file')
            Object.assign(this.state, {
              gcode_state: 'RUNNING',
              mc_percent: 10,
              mc_remaining_time: 20,
              subtask_name: msg.print!.subtask_name ?? msg.print!.param,
              nozzle_target_temper: 220,
            });
          if (c === 'pause') this.state.gcode_state = 'PAUSE';
          if (c === 'resume') this.state.gcode_state = 'RUNNING';
          if (c === 'stop') this.state.gcode_state = 'FAILED';
          if (msg.pushing?.command === 'pushall')
            s.write(
              mqttPublish(
                `device/${SERIAL}/report`,
                JSON.stringify({ print: { command: 'push_status', ...this.state } }),
              ),
            );
        }
      }
    });
  }

  private ftp(s: TLSSocket): void {
    s.setEncoding('utf8');
    s.on('error', () => {});
    let user = '';
    let authed = false;
    let pasv: ReturnType<typeof tlsServer> | null = null;
    let incoming: Promise<Buffer> | null = null;
    s.write('220 Bambu FTP\r\n');
    let buf = '';
    s.on('data', (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const [cmd, ...rest] = line.split(' ');
        const arg = rest.join(' ');
        if (cmd === 'USER') {
          user = arg;
          s.write('331 Password\r\n');
        } else if (cmd === 'PASS') {
          authed = user === 'bblp' && arg === CODE;
          s.write(authed ? '230 OK\r\n' : '530 Login incorrect\r\n');
        } else if (!authed) s.write('530 Login first\r\n');
        else if (cmd === 'PBSZ' || cmd === 'PROT' || cmd === 'TYPE') s.write('200 OK\r\n');
        else if (cmd === 'PASV') {
          pasv = tlsServer(this.tls);
          incoming = new Promise<Buffer>((res) =>
            pasv!.once('secureConnection', (ds: TLSSocket) => {
              const parts: Buffer[] = [];
              ds.on('data', (x: Buffer) => parts.push(x));
              ds.on('end', () => {
                ds.end();
                res(Buffer.concat(parts));
              });
            }),
          );
          pasv.listen(0, '127.0.0.1', () => {
            const port = (pasv!.address() as AddressInfo).port;
            s.write(`227 Entering Passive Mode (127,0,0,1,${port >> 8},${port & 255})\r\n`);
          });
        } else if (cmd === 'STOR') {
          s.write('150 Ok to send data\r\n');
          void incoming!.then((data) => {
            this.files.set(arg, data);
            pasv?.close();
            s.write('226 Transfer complete\r\n');
          });
        } else if (cmd === 'QUIT') s.end('221 Bye\r\n');
        else s.write('502 Not implemented\r\n');
      }
    });
  }
}

const mem = (): ((id: string) => Secret) => {
  const m = new Map<string, string>();
  return (id) => ({
    get: () => m.get(id) ?? null,
    set: (v) => void m.set(id, v),
    delete: () => void m.delete(id),
  });
};

describe.skipIf(!OPENSSL)('Bambu Lab over the LAN (simulated printer)', () => {
  let printer: FakeBambu;
  let store: PrinterStore;
  let id = '';
  const proj = join(dir, 'bambu');
  beforeAll(async () => {
    mkdirSync(proj, { recursive: true });
    const k = join(dir, 'bk.pem');
    const c = join(dir, 'bc.pem');
    const gen = spawnSync(
      OPENSSL!,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        k,
        '-out',
        c,
        '-days',
        '2',
        '-subj',
        `/CN=${SERIAL}`,
      ],
      { encoding: 'utf8' },
    );
    expect(gen.status, gen.stderr).toBe(0);
    printer = new FakeBambu({ key: readFileSync(k), cert: readFileSync(c) });
    await printer.start();
    store = new PrinterStore(join(dir, 'printers.json'), mem(), fetch, {
      mqttPort: printer.mqttPort,
      ftpPort: printer.ftpPort,
    });
    id = (
      await store.save({
        name: 'P1S',
        kind: 'bambu',
        url: '127.0.0.1',
        serial: SERIAL.toLowerCase(),
        key: CODE,
      })
    ).id;
  });
  afterAll(() => printer?.stop());

  it('saves it with its serial (the code goes to the keychain) and connects', async () => {
    const saved = store.list()[0]!;
    expect(saved).toMatchObject({ kind: 'bambu', url: '127.0.0.1', serial: SERIAL, hasKey: true });
    expect(readFileSync(join(dir, 'printers.json'), 'utf8')).not.toContain(CODE);
    expect(await store.client(id).test()).toBe(`Bambu Lab ${SERIAL} · IDLE`);
    expect(await store.client(id).status()).toMatchObject({
      online: true,
      printing: false,
      nozzle: { actual: 24, target: 0 },
    });
  });

  it('uploads a sliced plate by FTPS and starts it by MQTT, then pause, resume and stop', async () => {
    const plate = zip({
      '3D/3dmodel.model': '<model/>',
      'Metadata/plate_1.gcode': 'G28\nG1 X10\n',
    });
    await store.client(id).upload('pieza.gcode.3mf', plate, true);
    expect(printer.files.get('pieza.gcode.3mf')?.equals(plate)).toBe(true);
    const start = printer.commands.find(
      (c) => (c.print as { command?: string })?.command === 'project_file',
    );
    expect(start?.print).toMatchObject({
      param: 'Metadata/plate_1.gcode',
      url: 'file:///sdcard/pieza.gcode.3mf',
    });
    expect(await store.client(id).status()).toMatchObject({
      printing: true,
      progress: 0.1,
      timeLeftS: 1200,
      file: 'pieza',
    });
    await store.client(id).control('pause');
    expect(await store.client(id).status()).toMatchObject({ paused: true });
    await store.client(id).control('resume');
    expect(await store.client(id).status()).toMatchObject({ printing: true });
    await store.client(id).control('cancel');
    expect(printer.commands.at(-1)?.print).toMatchObject({ command: 'stop' });
    expect(await store.client(id).status()).toMatchObject({ printing: false, state: 'FAILED' });
  });

  it('only uploads (no start) and says why a wrong code or serial fails', async () => {
    const before = printer.commands.length;
    await store.client(id).upload('solo.gcode', Buffer.from('G28\n'), false);
    expect(printer.files.has('solo.gcode')).toBe(true);
    expect(printer.commands.slice(before).some((c) => 'print' in c)).toBe(false);
    const bad = new PrinterStore(join(dir, 'p2.json'), mem(), fetch, {
      mqttPort: printer.mqttPort,
      ftpPort: printer.ftpPort,
    });
    const b = await bad.save({
      name: 'X',
      kind: 'bambu',
      url: '127.0.0.1',
      serial: SERIAL,
      key: '00000000',
    });
    expect(await bad.client(b.id).status()).toMatchObject({
      online: false,
      error: expect.stringMatching(/no autorizado|código de acceso/),
    });
    await expect(bad.client(b.id).upload('a.gcode', Buffer.from('G28'), false)).rejects.toThrow(
      /código de acceso/,
    );
    const other = await bad.save({
      name: 'Y',
      kind: 'bambu',
      url: '127.0.0.1',
      serial: '01P00A999999999',
      key: CODE,
    });
    expect((await bad.client(other.id).status()).error).toMatch(
      /no corresponde al número de serie/,
    );
    // No code saved: says what is missing instead of trying.
    const nocode = await bad.save({ name: 'Z', kind: 'bambu', url: '127.0.0.1', serial: SERIAL });
    expect((await bad.client(nocode.id).status()).error).toMatch(/Falta el código de acceso/);
  });

  it('agent printer tool: sends a sliced plate, refuses a 3MF without G-code', async () => {
    writeFileSync(join(proj, 'placa.gcode.3mf'), zip({ 'Metadata/plate_1.gcode': 'G28' }));
    writeFileSync(join(proj, 'modelo.3mf'), zip({ '3D/3dmodel.model': '<model/>' }));
    const sig = new AbortController().signal;
    expect(
      cadPreview(
        'printer',
        { action: 'send', printer: 'P1S', path: 'placa.gcode.3mf', start: true },
        proj,
      ),
    ).toMatchObject({ risk: 'high' });
    const ok = await runCadTool(
      undefined,
      undefined,
      'printer',
      { action: 'send', printer: 'P1S', path: 'placa.gcode.3mf' },
      proj,
      sig,
      { printers: store },
    );
    expect(ok).toMatchObject({ ok: true, summary: 'subido' });
    expect(printer.files.has('placa.gcode.3mf')).toBe(true);
    const no = await runCadTool(
      undefined,
      undefined,
      'printer',
      { action: 'send', printer: 'P1S', path: 'modelo.3mf' },
      proj,
      sig,
      { printers: store },
    );
    expect(no).toMatchObject({ ok: false, summary: 'sin rebanar' });
  });
});
