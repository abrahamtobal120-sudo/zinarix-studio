import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

const cli = vi.hoisted(() => ({
  calls: [] as { name: string; args: string[]; input?: string }[],
  code: 0,
}));
vi.mock('../src/main/integrations/types.js', async (orig) => {
  const real = await orig<typeof import('../src/main/integrations/types.js')>();
  return {
    ...real,
    runCli: vi.fn(async (name: string, args: string[], opts: { input?: string } = {}) => {
      cli.calls.push({ name, args, input: opts.input });
      return { code: cli.code, out: '', err: cli.code ? 'curl: (67) Access denied' : '' };
    }),
  };
});

const B = await import('../src/main/integrations/bambu.js');
type Ctx = import('../src/main/integrations/types.js').IntegrationCtx;

const CODE = '87654321';
const SERIAL = '01P00A123456789';
const root = mkdtempSync(join(tmpdir(), 'zs-bambu-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ctx = (on = true): Ctx => ({
  root,
  creds: (id) =>
    on && id === 'bambu' ? { host: '192.168.1.50', serial: SERIAL, code: CODE } : null,
});

const REPORT = {
  print: {
    command: 'push_status',
    gcode_state: 'RUNNING',
    mc_percent: 42,
    mc_remaining_time: 83,
    layer_num: 120,
    total_layer_num: 300,
    nozzle_temper: 219.6,
    nozzle_target_temper: 220,
    bed_temper: 59.8,
    bed_target_temper: 60,
    subtask_name: 'soporte',
    print_error: 0,
  },
};

/** A fake printer broker: answers CONNECT, SUBSCRIBE and the JSON requests, in split chunks. */
function fakePrinter(opts: { connack?: number; state?: string } = {}) {
  const got: { topic: string; json: Record<string, unknown> }[] = [];
  let state = opts.state ?? 'RUNNING';
  let connect: Buffer | null = null;
  const reader = new B.PacketReader();
  const sock = new Duplex({
    read() {},
    write(chunk: Buffer, _enc, cb) {
      for (const p of reader.push(chunk)) {
        if (p.type === B.PKT.CONNECT) {
          connect = p.body;
          send(Buffer.from([0x20, 2, 0, opts.connack ?? 0]), true);
        } else if (p.type === B.PKT.SUBSCRIBE) {
          send(Buffer.from([0x90, 3, p.body[0]!, p.body[1]!, 0]), true);
        } else if (p.type === B.PKT.PUBLISH) {
          const { topic, payload } = B.parsePublish(p);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON of any shape, read deep in the test
          const json = JSON.parse(payload.toString()) as Record<string, any>;
          got.push({ topic, json });
          const report = `device/${SERIAL}/report`;
          if (json.pushing?.command === 'pushall') {
            // a delta first, then the full report, glued together and split oddly
            const a = B.publishPacket(report, JSON.stringify({ print: { mc_percent: 41 } }));
            const b = B.publishPacket(
              report,
              JSON.stringify({ print: { ...REPORT.print, gcode_state: state } }),
            );
            const all = Buffer.concat([a, b]);
            send(all.subarray(0, 7));
            send(all.subarray(7, a.length + 3));
            send(all.subarray(a.length + 3));
          } else if (json.print?.command) {
            if (json.print.command === 'pause') state = 'PAUSE';
            send(
              B.publishPacket(
                report,
                JSON.stringify({ print: { command: json.print.command, result: 'success' } }),
              ),
            );
          }
        } else if (p.type === B.PKT.DISCONNECT) {
          sock.push(null);
        }
      }
      cb();
    },
  });
  function send(buf: Buffer, byteByByte = false) {
    setImmediate(() => {
      if (byteByByte) for (const b of buf) sock.push(Buffer.from([b]));
      else sock.push(buf);
    });
  }
  return { sock, got, connect: () => connect };
}

afterEach(() => {
  B.setBambuConnector(null);
  cli.calls.length = 0;
  cli.code = 0;
});

describe('MQTT packets', () => {
  it('encodes and decodes the remaining length', () => {
    for (const n of [0, 1, 127, 128, 16_383, 16_384, 2_097_151, 2_097_152, 268_435_455]) {
      const b = B.encodeLength(n);
      expect(B.decodeLength(b, 0)).toEqual({ value: n, bytes: b.length });
    }
    expect([...B.encodeLength(321)]).toEqual([0xc1, 0x02]);
    expect(B.decodeLength(Buffer.from([0x80]), 0)).toBeNull();
    expect(() => B.decodeLength(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]), 0)).toThrow();
  });

  it('builds CONNECT with user, password and keepalive', () => {
    const p = B.connectPacket('zinarix-1', 'bblp', CODE, 30);
    expect(p[0]).toBe(0x10);
    const body = p.subarray(2);
    expect(body.subarray(0, 6).toString('latin1')).toBe('\0\x04MQTT');
    expect(body[6]).toBe(4);
    expect(body[7]).toBe(0xc2);
    expect(body.readUInt16BE(8)).toBe(30);
    expect(body.toString()).toContain('bblp');
  });

  it('builds SUBSCRIBE and PUBLISH, and reads split and glued packets', () => {
    const sub = B.subscribePacket(1, 'device/X/report');
    expect(sub[0]).toBe(0x82);
    const big = 'x'.repeat(300);
    const pub = B.publishPacket('t/1', big);
    const r = new B.PacketReader();
    const both = Buffer.concat([pub, B.PINGREQ, pub]);
    const out = [
      ...r.push(both.subarray(0, 2)),
      ...r.push(both.subarray(2, 310)),
      ...r.push(both.subarray(310)),
    ];
    expect(out.map((p) => p.type)).toEqual([3, 12, 3]);
    expect(B.parsePublish(out[2]!)).toEqual({ topic: 't/1', payload: Buffer.from(big) });
  });

  it('explains refused sign-ins', () => {
    expect(B.connackError(0)).toBeNull();
    expect(B.connackError(5)).toMatch(/código de acceso/);
    expect(B.connackError(5)).toMatch(/Modo desarrollador/);
  });
});

describe('printer commands', () => {
  it('builds pushall, control and start commands', () => {
    expect(B.pushallCmd()).toEqual({ pushing: { sequence_id: '0', command: 'pushall' } });
    expect(B.controlCmd('stop')).toEqual({ print: { sequence_id: '0', command: 'stop' } });
    const p = B.projectFileCmd('caja.gcode.3mf', 2, true).print;
    expect(p).toMatchObject({
      command: 'project_file',
      param: 'Metadata/plate_2.gcode',
      url: 'file:///sdcard/caja.gcode.3mf',
      subtask_name: 'caja',
      use_ams: true,
      ams_mapping: [0],
    });
    expect(B.gcodeFileCmd('a.gcode')).toEqual({
      print: { sequence_id: '0', command: 'gcode_file', param: '/sdcard/a.gcode' },
    });
  });

  it('makes safe file names', () => {
    expect(B.printerFileName('modelos/Mi caja "v2".3mf')).toBe('Mi_caja_v2_.3mf');
    expect(B.printerFileName('C:\\x\\piñata.gcode')).toBe('pinata.gcode');
    expect(() => B.printerFileName('a.stl')).toThrow(/3mf/);
  });

  it('keeps the access code out of curl arguments', () => {
    const u = B.curlUpload('/p/a.3mf', '192.168.1.50', 'a.3mf', CODE);
    expect(u.args.join(' ')).not.toContain(CODE);
    expect(u.args).toContain('ftps://192.168.1.50:990/a.3mf');
    expect(u.args.slice(-2)).toEqual(['-K', '-']);
    expect(u.input).toBe(`user = "bblp:${CODE}"\n`);
  });

  it('describes a status in one line', () => {
    const s = B.describeStatus(REPORT.print);
    expect(s).toContain('RUNNING (imprimiendo)');
    expect(s).toContain('42 %');
    expect(s).toContain('faltan 1 h 23 min');
    expect(s).toContain('capa 120/300');
    expect(s).toContain('boquilla 220/220 °C');
    expect(s).toContain('cama 60/60 °C');
  });
});

describe('Bambu tools (fake printer)', () => {
  it('reads the status: sign-in, subscribe, pushall', async () => {
    const f = fakePrinter();
    B.setBambuConnector(async () => f.sock);
    const r = await B.bambu.run('bambu_status', {}, ctx());
    expect(r.ok, r.content).toBe(true);
    expect(r.content).toContain('RUNNING');
    expect(r.content).toContain('42 %');
    expect(f.connect()!.toString()).toContain(CODE);
    expect(f.got[0]).toEqual({ topic: `device/${SERIAL}/request`, json: B.pushallCmd() });
    expect(r.content).not.toContain(CODE);
  });

  it('pauses and reports the new state', async () => {
    const f = fakePrinter();
    B.setBambuConnector(async () => f.sock);
    const r = await B.bambu.run('bambu_control', { action: 'pause' }, ctx());
    expect(r.ok, r.content).toBe(true);
    expect(r.content).toContain('success');
    expect(r.content).toContain('PAUSE');
    expect(f.got[0]!.json).toEqual(B.controlCmd('pause'));
  });

  it('a refused access code says so, with the LAN mode hint', async () => {
    const f = fakePrinter({ connack: 5 });
    B.setBambuConnector(async () => f.sock);
    const r = await B.bambu.run('bambu_status', {}, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/código de acceso/);
    expect(r.content).toMatch(/Modo solo LAN/);
  });

  it('connection refused mentions LAN Only + Developer Mode', async () => {
    B.setBambuConnector(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    });
    const r = await B.bambu.run('bambu_status', {}, ctx());
    expect(r.content).toMatch(/rechazó la conexión/);
    expect(r.content).toMatch(/Modo desarrollador/);
  });

  it('uploads with curl and starts a .3mf', async () => {
    writeFileSync(join(root, 'pieza fina.3mf'), 'PK');
    const f = fakePrinter({ state: 'PREPARE' });
    B.setBambuConnector(async () => f.sock);
    const r = await B.bambu.run('bambu_send', { path: 'pieza fina.3mf', start: true }, ctx());
    expect(r.ok, r.content).toBe(true);
    expect(cli.calls[0]!.name).toBe('curl');
    expect(cli.calls[0]!.args).toContain('ftps://192.168.1.50:990/pieza_fina.3mf');
    expect(cli.calls[0]!.args.join(' ')).not.toContain(CODE);
    expect(cli.calls[0]!.input).toContain(CODE);
    expect(f.got[0]!.json).toEqual(B.projectFileCmd('pieza_fina.3mf', 1, false));
    expect(r.content).toContain('PREPARE');
  });

  it('upload only does not touch MQTT; a curl failure is explained', async () => {
    writeFileSync(join(root, 'a.gcode'), 'G28');
    B.setBambuConnector(async () => {
      throw new Error('should not connect');
    });
    expect((await B.bambu.run('bambu_send', { path: 'a.gcode' }, ctx())).ok).toBe(true);
    cli.code = 67;
    const r = await B.bambu.run('bambu_send', { path: 'a.gcode' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/código de acceso/);
  });

  it('every send and control card is high risk, without "always"', () => {
    writeFileSync(join(root, 'b.gcode'), 'G28');
    for (const [name, a] of [
      ['bambu_send', { path: 'b.gcode', start: true }],
      ['bambu_send', { path: 'b.gcode' }],
      ['bambu_control', { action: 'stop' }],
    ] as const) {
      const p = B.bambu.preview(name, a, ctx()) as {
        risk: string;
        allowKey?: string;
        command: string;
      };
      expect(p.risk, name).toBe('high');
      expect(p.allowKey).toBeUndefined();
      expect(p.command).not.toContain(CODE);
    }
    expect(B.bambu.preview('bambu_status', {}, ctx())).toBeNull();
    expect(B.bambu.preview('bambu_send', { path: '../x.gcode' }, ctx())).toEqual({
      error: expect.any(String),
    });
    expect(B.bambu.preview('bambu_control', { action: 'home' }, ctx())).toEqual({
      error: expect.any(String),
    });
  });

  it('the connection test gives state and temperatures', async () => {
    const f = fakePrinter();
    B.setBambuConnector(async () => f.sock);
    const msg = await B.bambu.tests.bambu!(ctx());
    expect(msg).toContain('RUNNING');
    expect(msg).toContain('boquilla 220/220 °C');
  });

  it('asks to connect when the printer is not set up', async () => {
    const r = await B.bambu.run('bambu_status', {}, ctx(false));
    expect(r.content).toMatch(/Configuración → Integraciones → Bambu Lab/);
  });
});
