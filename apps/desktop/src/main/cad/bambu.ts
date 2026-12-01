/**
 * Subfase 0C.6: Bambu Lab printers on the local network (LAN mode), without their cloud.
 * - Status and commands: MQTT over TLS on port 8883, user "bblp", password = the access code
 *   shown on the printer; topics device/<serial>/report and device/<serial>/request.
 * - Files: implicit FTPS on port 990 (same user and code); they land on the SD card / storage.
 * The printer has a self-signed certificate whose CN is its serial number: Zinarix checks that
 * CN instead of a CA. A tiny MQTT 3.1.1 and FTP client live here (no extra dependencies).
 */
import { randomBytes } from 'node:crypto';
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import type { PrinterAction, PrinterStatus, Temp } from '../../shared/slicer.js';

export interface BambuTarget {
  host: string;
  serial: string;
  accessCode: string;
  /** Tests point these at local servers. */
  mqttPort?: number;
  ftpPort?: number;
  timeoutMs?: number;
}

const USER = 'bblp';

/** Host only (no scheme, port or path): "192.168.1.50" or "bambu-x1.local". */
export function normalizeBambuHost(raw: string): string {
  const v = raw
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/[/?#].*$/, '');
  const host = v.replace(/:\d+$/, '');
  if (!host || !/^[\w.-]+$/.test(host))
    throw new Error(
      'Escribe la IP de la impresora (Ajustes → Red/WLAN), por ejemplo 192.168.1.50.',
    );
  return host;
}

export function normalizeBambuSerial(raw: string | undefined): string {
  const s = (raw ?? '').trim().toUpperCase();
  if (!/^[0-9A-Z]{8,20}$/.test(s))
    throw new Error(
      'Falta el número de serie de la impresora (Ajustes → Dispositivo, o en Bambu Studio / Handy).',
    );
  return s;
}

/** The printer's certificate must name its serial number (CN). */
function checkPeer(sock: TLSSocket, serial: string): void {
  const cn = sock.getPeerCertificate()?.subject?.CN;
  const name = Array.isArray(cn) ? cn[0] : cn;
  if (!name || String(name).toUpperCase() !== serial)
    throw new Error(
      `El certificado de la impresora no corresponde al número de serie ${serial} (dice "${name ?? '?'}"). Revisa la IP y el número de serie.`,
    );
}

function tlsOpen(t: BambuTarget, port: number, extra: ConnectionOptions = {}): Promise<TLSSocket> {
  return new Promise((res, rej) => {
    const ms = t.timeoutMs ?? 8000;
    const sock = tlsConnect({
      host: t.host,
      port,
      // Self-signed by Bambu: the CN check below replaces the CA check.
      rejectUnauthorized: false,
      servername: /^\d+\.\d+\.\d+\.\d+$/.test(t.host) ? undefined : t.host,
      ...extra,
    });
    const timer = setTimeout(() => {
      sock.destroy();
      rej(new Error(`La impresora no respondió en ${t.host}:${port}.`));
    }, ms);
    sock.once('secureConnect', () => {
      clearTimeout(timer);
      try {
        checkPeer(sock, t.serial);
        res(sock);
      } catch (e) {
        sock.destroy();
        rej(e as Error);
      }
    });
    sock.once('error', (e) => {
      clearTimeout(timer);
      rej(new Error(`No se pudo conectar con ${t.host}:${port}: ${e.message}`));
    });
  });
}

// ---------------- MQTT 3.1.1 (only what Bambu needs) ----------------

const varint = (n: number): Buffer => {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
};
const str = (s: string): Buffer => {
  const b = Buffer.from(s, 'utf8');
  const l = Buffer.alloc(2);
  l.writeUInt16BE(b.length);
  return Buffer.concat([l, b]);
};
const packet = (type: number, body: Buffer): Buffer =>
  Buffer.concat([Buffer.from([type]), varint(body.length), body]);

export function mqttConnect(clientId: string, user: string, pass: string, keepAlive = 60): Buffer {
  const head = Buffer.concat([
    str('MQTT'),
    Buffer.from([4, 0xc2, keepAlive >> 8, keepAlive & 255]),
  ]);
  return packet(0x10, Buffer.concat([head, str(clientId), str(user), str(pass)]));
}
export function mqttSubscribe(id: number, topic: string): Buffer {
  return packet(
    0x82,
    Buffer.concat([Buffer.from([id >> 8, id & 255]), str(topic), Buffer.from([0])]),
  );
}
export function mqttPublish(topic: string, payload: string): Buffer {
  return packet(0x30, Buffer.concat([str(topic), Buffer.from(payload, 'utf8')]));
}

export interface MqttPacket {
  type: number;
  flags: number;
  body: Buffer;
}

/** Splits a byte stream into MQTT packets (keeps the incomplete tail). */
export class MqttReader {
  private buf = Buffer.alloc(0);
  push(d: Buffer): MqttPacket[] {
    this.buf = Buffer.concat([this.buf, d]);
    const out: MqttPacket[] = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let len = 0;
      let mul = 1;
      let i = 1;
      let ok = false;
      for (; i < Math.min(this.buf.length, 5); i++) {
        const b = this.buf[i]!;
        len += (b & 127) * mul;
        mul *= 128;
        if (!(b & 128)) {
          ok = true;
          break;
        }
      }
      if (!ok || this.buf.length < i + 1 + len) break;
      const h = this.buf[0]!;
      out.push({ type: h >> 4, flags: h & 15, body: this.buf.subarray(i + 1, i + 1 + len) });
      this.buf = this.buf.subarray(i + 1 + len);
    }
    return out;
  }
}

/** Topic and payload of a PUBLISH packet. */
export function parsePublish(p: MqttPacket): { topic: string; payload: Buffer } {
  const tl = p.body.readUInt16BE(0);
  const topic = p.body.subarray(2, 2 + tl).toString('utf8');
  const qos = (p.flags >> 1) & 3;
  return { topic, payload: p.body.subarray(2 + tl + (qos ? 2 : 0)) };
}

const CONNACK_WHY: Record<number, string> = {
  1: 'versión de MQTT no aceptada',
  2: 'identificador rechazado',
  3: 'servicio no disponible',
  4: 'código de acceso incorrecto',
  5: 'no autorizado (¿modo LAN activado?)',
};

/** One MQTT session with the printer: connect, subscribe to its report, publish. */
class BambuMqtt {
  private reader = new MqttReader();
  private waiters: ((msg: Record<string, unknown>) => boolean)[] = [];
  private constructor(
    private readonly sock: TLSSocket,
    private readonly serial: string,
  ) {
    sock.on('data', (d: Buffer) => {
      for (const p of this.reader.push(d)) {
        if (p.type !== 3) continue;
        try {
          const msg = JSON.parse(parsePublish(p).payload.toString('utf8')) as Record<
            string,
            unknown
          >;
          this.waiters = this.waiters.filter((w) => !w(msg));
        } catch {
          // not JSON: ignore
        }
      }
    });
  }

  static async open(t: BambuTarget): Promise<BambuMqtt> {
    const sock = await tlsOpen(t, t.mqttPort ?? 8883);
    const ms = t.timeoutMs ?? 8000;
    const reader = new MqttReader();
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => {
        sock.destroy();
        rej(new Error('La impresora no contestó al conectarse por MQTT.'));
      }, ms);
      const onData = (d: Buffer) => {
        for (const p of reader.push(d)) {
          if (p.type !== 2) continue;
          clearTimeout(timer);
          sock.off('data', onData);
          const rc = p.body[1] ?? 0;
          if (rc === 0) res();
          else {
            sock.destroy();
            rej(
              new Error(`La impresora rechazó la conexión: ${CONNACK_WHY[rc] ?? `código ${rc}`}.`),
            );
          }
        }
      };
      sock.on('data', onData);
      sock.once('close', () => {
        clearTimeout(timer);
        rej(new Error('La impresora cerró la conexión (¿código de acceso incorrecto?).'));
      });
      sock.write(mqttConnect(`zinarix_${randomBytes(4).toString('hex')}`, USER, t.accessCode));
    });
    const m = new BambuMqtt(sock, t.serial);
    sock.write(mqttSubscribe(1, `device/${t.serial}/report`));
    return m;
  }

  /** Waits for a report message that `pick` accepts. */
  wait<T>(pick: (msg: Record<string, unknown>) => T | undefined, ms: number): Promise<T> {
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== fn);
        rej(new Error('La impresora no mandó su estado a tiempo.'));
      }, ms);
      const fn = (msg: Record<string, unknown>) => {
        const v = pick(msg);
        if (v === undefined) return false;
        clearTimeout(timer);
        res(v);
        return true;
      };
      this.waiters.push(fn);
    });
  }

  publish(payload: Record<string, unknown>): void {
    this.sock.write(mqttPublish(`device/${this.serial}/request`, JSON.stringify(payload)));
  }

  close(): void {
    try {
      this.sock.end(Buffer.from([0xe0, 0]));
    } catch {
      // already closed
    }
    this.sock.destroy();
  }
}

// ---------------- Implicit FTPS (upload only) ----------------

class FtpCtl {
  private text = '';
  private pending: ((line: string) => void) | null = null;
  constructor(readonly sock: TLSSocket) {
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => {
      this.text += d;
      this.flush();
    });
  }
  private flush(): void {
    // A reply ends with a line "NNN text" (multi-line ones start with "NNN-").
    const m = /(?:^|\r?\n)(\d{3}) [^\r\n]*\r?\n/.exec(this.text);
    if (!m || !this.pending) return;
    const end = m.index + m[0].length;
    const reply = this.text.slice(0, end).trim();
    this.text = this.text.slice(end);
    const p = this.pending;
    this.pending = null;
    p(reply);
  }
  read(ms: number): Promise<string> {
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('La impresora no contestó por FTP.')), ms);
      this.pending = (l) => (clearTimeout(timer), res(l));
      this.flush();
    });
  }
  async cmd(line: string, ok: RegExp, ms: number): Promise<string> {
    this.sock.write(`${line}\r\n`);
    const r = await this.read(ms);
    if (!ok.test(r)) {
      const shown = line.startsWith('PASS') ? 'PASS ****' : line;
      throw new Error(
        /^530/.test(r)
          ? 'La impresora rechazó el código de acceso (FTP 530).'
          : `La impresora respondió "${r.slice(0, 200)}" a ${shown}.`,
      );
    }
    return r;
  }
}

/** Uploads `data` as `name` to the printer's storage (implicit FTPS, binary, passive). */
export async function bambuUpload(t: BambuTarget, name: string, data: Uint8Array): Promise<void> {
  const ms = t.timeoutMs ?? 8000;
  const sock = await tlsOpen(t, t.ftpPort ?? 990);
  const ctl = new FtpCtl(sock);
  try {
    if (!/^220/.test(await ctl.read(ms)))
      throw new Error('Esa dirección no parece una impresora Bambu (FTP).');
    await ctl.cmd(`USER ${USER}`, /^331/, ms);
    await ctl.cmd(`PASS ${t.accessCode}`, /^230/, ms);
    await ctl.cmd('PBSZ 0', /^200/, ms);
    await ctl.cmd('PROT P', /^200/, ms);
    await ctl.cmd('TYPE I', /^200/, ms);
    const pasv = await ctl.cmd('PASV', /^227/, ms);
    const n = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(pasv);
    if (!n) throw new Error('Respuesta PASV inválida.');
    const port = Number(n[5]) * 256 + Number(n[6]);
    // The printer wants the data connection to resume the control TLS session.
    const session = sock.getSession();
    const dataSock = await tlsOpen(t, port, session ? { session } : {});
    const done = new Promise<void>((res, rej) => {
      dataSock.once('close', () => res());
      dataSock.once('error', rej);
    });
    sock.write(`STOR ${name}\r\n`);
    const r1 = await ctl.read(ms);
    if (!/^1\d\d/.test(r1)) {
      dataSock.destroy();
      throw new Error(`La impresora no aceptó el archivo: ${r1.slice(0, 200)}`);
    }
    dataSock.end(Buffer.from(data));
    await done;
    const r2 = await ctl.read(10 * 60_000);
    if (!/^2\d\d/.test(r2)) throw new Error(`La subida falló: ${r2.slice(0, 200)}`);
    sock.write('QUIT\r\n');
  } finally {
    setTimeout(() => sock.destroy(), 200);
  }
}

// ---------------- Status and commands ----------------

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

/** Bambu's "print" report -> the status every printer kind shows. */
export function bambuStatus(p: Record<string, unknown>): PrinterStatus {
  const state = String(p.gcode_state ?? 'IDLE');
  const printing = /^(RUNNING|PREPARE|SLICING)$/i.test(state);
  const paused = /^PAUSE$/i.test(state);
  const pct = num(p.mc_percent);
  const left = num(p.mc_remaining_time);
  const t = (a: unknown, b: unknown): Temp | undefined =>
    num(a) === undefined ? undefined : { actual: num(a)!, target: num(b) ?? 0 };
  const nozzle = t(p.nozzle_temper, p.nozzle_target_temper);
  const bed = t(p.bed_temper, p.bed_target_temper);
  const file = String(p.subtask_name || p.gcode_file || '');
  const err = num(p.print_error);
  return {
    online: true,
    state,
    printing,
    paused,
    ...(file && (printing || paused) ? { file } : {}),
    ...(pct !== undefined && (printing || paused) ? { progress: pct / 100 } : {}),
    ...(left !== undefined && (printing || paused) ? { timeLeftS: left * 60 } : {}),
    ...(nozzle ? { nozzle } : {}),
    ...(bed ? { bed } : {}),
    ...(err && /FAILED/i.test(state)
      ? { error: `Error de la impresora 0x${err.toString(16).toUpperCase()}` }
      : {}),
  };
}

let seq = 0;
const nextSeq = () => String(++seq % 1_000_000);

/** The command that prints a file already on the printer. */
export function bambuPrintCommand(name: string, plate = 1): Record<string, unknown> {
  if (/\.3mf$/i.test(name))
    return {
      print: {
        sequence_id: nextSeq(),
        command: 'project_file',
        param: `Metadata/plate_${plate}.gcode`,
        url: `file:///sdcard/${name}`,
        subtask_name: name.replace(/\.gcode\.3mf$|\.3mf$/i, ''),
        project_id: '0',
        profile_id: '0',
        task_id: '0',
        subtask_id: '0',
        md5: '',
        timelapse: false,
        bed_type: 'auto',
        bed_levelling: true,
        flow_cali: false,
        vibration_cali: false,
        layer_inspect: false,
        use_ams: false,
      },
    };
  return { print: { sequence_id: nextSeq(), command: 'gcode_file', param: `/sdcard/${name}` } };
}

export class BambuClient {
  constructor(private readonly t: BambuTarget) {}

  private async session<T>(fn: (m: BambuMqtt) => Promise<T>): Promise<T> {
    const m = await BambuMqtt.open(this.t);
    try {
      return await fn(m);
    } finally {
      m.close();
    }
  }

  private report(m: BambuMqtt): Promise<Record<string, unknown>> {
    const got = m.wait((msg) => {
      const p = msg.print as Record<string, unknown> | undefined;
      return p && 'gcode_state' in p ? p : undefined;
    }, this.t.timeoutMs ?? 8000);
    m.publish({
      pushing: { sequence_id: nextSeq(), command: 'pushall', version: 1, push_target: 1 },
    });
    return got;
  }

  async status(): Promise<PrinterStatus> {
    return this.session(async (m) => bambuStatus(await this.report(m)));
  }

  async test(): Promise<string> {
    return this.session(async (m) => {
      const p = await this.report(m);
      return `Bambu Lab ${this.t.serial} · ${String(p.gcode_state ?? '?')}`;
    });
  }

  async upload(name: string, data: Uint8Array, start: boolean): Promise<void> {
    await bambuUpload(this.t, name, data);
    if (start)
      await this.session(async (m) => {
        m.publish(bambuPrintCommand(name));
        await new Promise((r) => setTimeout(r, 300));
      });
  }

  async control(action: PrinterAction): Promise<void> {
    const command = action === 'cancel' ? 'stop' : action;
    await this.session(async (m) => {
      m.publish({ print: { sequence_id: nextSeq(), command, param: '' } });
      // Give the broker a moment before closing.
      await new Promise((r) => setTimeout(r, 300));
    });
  }
}

/** Names of the files inside a ZIP (3MF), from its central directory. */
export function zipNames(buf: Uint8Array): string[] {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--)
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return [];
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const out: string[] = [];
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (b.readUInt32LE(p) !== 0x02014b50) break;
    const nl = b.readUInt16LE(p + 28);
    const xl = b.readUInt16LE(p + 30);
    const cl = b.readUInt16LE(p + 32);
    out.push(b.subarray(p + 46, p + 46 + nl).toString('utf8'));
    p += 46 + nl + xl + cl;
  }
  return out;
}

/** A 3MF that Bambu Studio / OrcaSlicer sliced ("Export plate sliced file"): it has G-code. */
export function isSliced3mf(buf: Uint8Array): boolean {
  return zipNames(buf).some((n) => /^Metadata\/plate_\d+\.gcode$/i.test(n));
}
