/**
 * Fase 1B (plan de funciones): "Mejorar resolución" on this PC with Real-ESRGAN general x4v3
 * (Xintao Wang et al., BSD-3-Clause). The authors publish the weights only as a PyTorch file
 * (.pth); instead of trusting a third-party ONNX copy, Zinarix downloads the official file
 * (checked with SHA-256) and turns it into an ONNX model itself, here, without PyTorch:
 *
 *   .pth = zip (stored) with data.pkl (a pickle of the state dict) + one raw file per tensor
 *   SRVGGNetCompact: conv 3→64, PReLU, 32 × (conv 64→64, PReLU), conv 64→48, PixelShuffle(4)
 *
 * The ONNX graph stops at the pixel shuffle: the "nearest ×4 of the input" that the network
 * adds at the end is added in shared/upscale.ts (fewer operators for ONNX Runtime Web).
 */
import { inflateRawSync } from 'node:zlib';

export interface Tensor {
  shape: number[];
  data: Float32Array;
}

// ------------------------------------------------------------------- zip (read)

/** The files of a zip (stored or deflated entries), by name. */
export function readZip(buf: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // End of central directory: the last 0x06054b50 within 64 KB of the end.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--)
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('Not a zip file.');
  let count = dv.getUint16(eocd + 10, true);
  let cd = dv.getUint32(eocd + 16, true);
  // Zip64 (PyTorch writes it for big files): the zip64 end record has the real numbers.
  if (cd === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
      const rec = Number(dv.getBigUint64(loc + 8, true));
      count = Number(dv.getBigUint64(rec + 32, true));
      cd = Number(dv.getBigUint64(rec + 48, true));
    }
  }
  const files = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  for (let n = 0, p = cd; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Broken zip directory.');
    const method = dv.getUint16(p + 10, true);
    let csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    let local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    // Zip64 extra field: 64-bit sizes / offset for the values set to 0xffffffff.
    if (csize === 0xffffffff || local === 0xffffffff) {
      let e = p + 46 + nameLen;
      const end = e + extraLen;
      while (e + 4 <= end) {
        const id = dv.getUint16(e, true);
        const len = dv.getUint16(e + 2, true);
        if (id === 1) {
          let q = e + 4;
          if (dv.getUint32(p + 24, true) === 0xffffffff) q += 8; // uncompressed size
          if (csize === 0xffffffff) {
            csize = Number(dv.getBigUint64(q, true));
            q += 8;
          }
          if (local === 0xffffffff) local = Number(dv.getBigUint64(q, true));
        }
        e += 4 + len;
      }
    }
    if (dv.getUint32(local, true) !== 0x04034b50) throw new Error('Broken zip entry.');
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = buf.subarray(start, start + csize);
    if (method === 0) files.set(name, raw);
    else if (method === 8) files.set(name, new Uint8Array(inflateRawSync(raw)));
    else throw new Error(`Zip method ${method} is not supported.`);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ------------------------------------------------------------------- pickle (state dict)

const MARK = Symbol('mark');
interface Global {
  global: string;
}
interface Reduced {
  call: string;
  args: unknown[];
}
interface Storage {
  storage: string;
  key: string;
  numel: number;
}

/**
 * A PyTorch state dict from its pickle: only the opcodes torch.save writes (protocol 2), and
 * only three globals (OrderedDict, FloatStorage, _rebuild_tensor_v2). Anything else is refused:
 * the file is data, never code.
 */
export function unpickleStateDict(
  pkl: Uint8Array,
  storage: (key: string) => Uint8Array | undefined,
): Map<string, Tensor> {
  const dv = new DataView(pkl.buffer, pkl.byteOffset, pkl.byteLength);
  const dec = new TextDecoder();
  const stack: unknown[] = [];
  const memo = new Map<number, unknown>();
  const popMark = (): unknown[] => {
    const i = stack.lastIndexOf(MARK);
    if (i < 0) throw new Error('Pickle: mark missing.');
    const items = stack.slice(i + 1);
    stack.length = i;
    return items;
  };
  const toTensor = (r: Reduced): Tensor => {
    const [st, offset, size, stride] = r.args as [Storage, number, number[], number[]];
    if (st?.storage !== 'torch FloatStorage') throw new Error('Only float32 weights are read.');
    const bytes = storage(st.key);
    if (!bytes) throw new Error(`Pickle: storage ${st.key} missing.`);
    const all = new Float32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const numel = size.reduce((a, b) => a * b, 1);
    // Contiguous (what state dicts hold); anything else is copied element by element.
    const contiguous = size.every(
      (_, i) => stride[i] === size.slice(i + 1).reduce((a, b) => a * b, 1),
    );
    if (contiguous) return { shape: size, data: all.slice(offset, offset + numel) };
    const out = new Float32Array(numel);
    const idx = new Array<number>(size.length).fill(0);
    for (let n = 0; n < numel; n++) {
      let src = offset;
      for (let d = 0; d < size.length; d++) src += idx[d]! * stride[d]!;
      out[n] = all[src]!;
      for (let d = size.length - 1; d >= 0; d--) {
        if (++idx[d]! < size[d]!) break;
        idx[d] = 0;
      }
    }
    return { shape: size, data: out };
  };
  let p = 0;
  const u8 = () => pkl[p++]!;
  for (;;) {
    if (p >= pkl.length) throw new Error('Pickle: unexpected end.');
    const op = u8();
    switch (op) {
      case 0x80: // PROTO
        p++;
        break;
      case 0x7d: // EMPTY_DICT
        stack.push(new Map<unknown, unknown>());
        break;
      case 0x29: // EMPTY_TUPLE
        stack.push([]);
        break;
      case 0x5d: // EMPTY_LIST
        stack.push([]);
        break;
      case 0x28: // MARK
        stack.push(MARK);
        break;
      case 0x71: // BINPUT
        memo.set(u8(), stack[stack.length - 1]);
        break;
      case 0x72: // LONG_BINPUT
        memo.set(dv.getUint32(p, true), stack[stack.length - 1]);
        p += 4;
        break;
      case 0x68: // BINGET
        stack.push(memo.get(u8()));
        break;
      case 0x6a: // LONG_BINGET
        stack.push(memo.get(dv.getUint32(p, true)));
        p += 4;
        break;
      case 0x58: {
        // BINUNICODE
        const len = dv.getUint32(p, true);
        p += 4;
        stack.push(dec.decode(pkl.subarray(p, p + len)));
        p += len;
        break;
      }
      case 0x4b: // BININT1
        stack.push(u8());
        break;
      case 0x4d: // BININT2
        stack.push(dv.getUint16(p, true));
        p += 2;
        break;
      case 0x4a: // BININT
        stack.push(dv.getInt32(p, true));
        p += 4;
        break;
      case 0x8a: {
        // LONG1 (small ints only)
        const n = u8();
        let v = 0;
        for (let i = 0; i < n; i++) v += pkl[p + i]! * 2 ** (8 * i);
        if (n && pkl[p + n - 1]! & 0x80) v -= 2 ** (8 * n);
        p += n;
        stack.push(v);
        break;
      }
      case 0x88: // NEWTRUE
        stack.push(true);
        break;
      case 0x89: // NEWFALSE
        stack.push(false);
        break;
      case 0x4e: // NONE
        stack.push(null);
        break;
      case 0x74: // TUPLE
        stack.push(popMark());
        break;
      case 0x85: // TUPLE1
        stack.push([stack.pop()]);
        break;
      case 0x86: {
        // TUPLE2
        const b = stack.pop();
        stack.push([stack.pop(), b]);
        break;
      }
      case 0x87: {
        // TUPLE3
        const c = stack.pop();
        const b = stack.pop();
        stack.push([stack.pop(), b, c]);
        break;
      }
      case 0x63: {
        // GLOBAL "module\nname\n"
        let e = pkl.indexOf(0x0a, p);
        const mod = dec.decode(pkl.subarray(p, e));
        p = e + 1;
        e = pkl.indexOf(0x0a, p);
        const name = dec.decode(pkl.subarray(p, e));
        p = e + 1;
        const g = `${mod} ${name}`;
        if (
          ![
            'collections OrderedDict',
            'torch._utils _rebuild_tensor_v2',
            'torch FloatStorage',
          ].includes(g)
        )
          throw new Error(`Pickle: "${g}" is not allowed.`);
        stack.push({ global: g } satisfies Global);
        break;
      }
      case 0x51: {
        // BINPERSID: ('storage', FloatStorage, key, location, numel)
        const t = stack.pop() as unknown[];
        const kind = (t[1] as Global | undefined)?.global ?? '';
        stack.push({ storage: kind, key: String(t[2]), numel: Number(t[4]) } satisfies Storage);
        break;
      }
      case 0x52: {
        // REDUCE
        const args = stack.pop() as unknown[];
        const fn = stack.pop() as Global;
        if (fn.global === 'collections OrderedDict') stack.push(new Map());
        else stack.push({ call: fn.global, args } satisfies Reduced);
        break;
      }
      case 0x73: {
        // SETITEM
        const v = stack.pop();
        const k = stack.pop();
        (stack[stack.length - 1] as Map<unknown, unknown>).set(k, v);
        break;
      }
      case 0x75: {
        // SETITEMS
        const items = popMark();
        const d = stack[stack.length - 1] as Map<unknown, unknown>;
        for (let i = 0; i + 1 < items.length; i += 2) d.set(items[i], items[i + 1]);
        break;
      }
      case 0x62: // BUILD (OrderedDict metadata): ignored
        stack.pop();
        break;
      case 0x2e: {
        // STOP
        const top = stack.pop();
        // {"params": OrderedDict} or the OrderedDict itself.
        let dict = top as Map<unknown, unknown>;
        if (dict instanceof Map && !(dict.values().next().value as Reduced | undefined)?.call) {
          const inner = dict.get('params_ema') ?? dict.get('params');
          if (inner instanceof Map) dict = inner;
        }
        const out = new Map<string, Tensor>();
        for (const [k, v] of dict) {
          const r = v as Reduced;
          if (typeof k === 'string' && r?.call === 'torch._utils _rebuild_tensor_v2')
            out.set(k, toTensor(r));
        }
        return out;
      }
      default:
        throw new Error(`Pickle opcode 0x${op.toString(16)} is not supported.`);
    }
  }
}

/** The weights of a .pth file. */
export function readPth(buf: Uint8Array): Map<string, Tensor> {
  const files = readZip(buf);
  const pklName = [...files.keys()].find((n) => n.endsWith('/data.pkl') || n === 'data.pkl');
  if (!pklName) throw new Error('No data.pkl in the .pth file.');
  const prefix = pklName.slice(0, -'data.pkl'.length);
  return unpickleStateDict(files.get(pklName)!, (key) => files.get(`${prefix}data/${key}`));
}

// ------------------------------------------------------------------- ONNX (write)

/** Minimal protobuf writer (varints, lengths, packed int64). */
class Pb {
  private parts: Uint8Array[] = [];
  private static varint(v: number): number[] {
    const out: number[] = [];
    let n = BigInt(v);
    if (n < 0n) n += 1n << 64n;
    do {
      let b = Number(n & 0x7fn);
      n >>= 7n;
      if (n) b |= 0x80;
      out.push(b);
    } while (n);
    return out;
  }
  int(field: number, v: number): this {
    this.parts.push(Uint8Array.from([...Pb.varint(field << 3), ...Pb.varint(v)]));
    return this;
  }
  bytes(field: number, b: Uint8Array): this {
    this.parts.push(Uint8Array.from([...Pb.varint((field << 3) | 2), ...Pb.varint(b.length)]));
    this.parts.push(b);
    return this;
  }
  str(field: number, s: string): this {
    return this.bytes(field, new TextEncoder().encode(s));
  }
  msg(field: number, m: Pb): this {
    return this.bytes(field, m.done());
  }
  packed(field: number, vs: number[]): this {
    return this.bytes(field, Uint8Array.from(vs.flatMap((v) => Pb.varint(v))));
  }
  done(): Uint8Array {
    const n = this.parts.reduce((a, b) => a + b.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

const attrInts = (name: string, v: number[]) => new Pb().str(1, name).int(20, 7).packed(8, v);
const attrInt = (name: string, v: number) => new Pb().str(1, name).int(20, 2).int(3, v);
const attrStr = (name: string, v: string) =>
  new Pb().str(1, name).int(20, 3).bytes(4, new TextEncoder().encode(v));

function node(op: string, inputs: string[], output: string, attrs: Pb[] = []): Pb {
  const n = new Pb();
  for (const i of inputs) n.str(1, i);
  n.str(2, output).str(3, output).str(4, op);
  for (const a of attrs) n.msg(5, a);
  return n;
}

function initializer(name: string, shape: number[], data: Float32Array): Pb {
  return new Pb()
    .packed(1, shape)
    .int(2, 1)
    .str(8, name)
    .bytes(9, new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}

function valueInfo(name: string, dims: (number | string)[]): Pb {
  const shape = new Pb();
  for (const d of dims)
    shape.msg(1, typeof d === 'number' ? new Pb().int(1, d) : new Pb().str(2, d));
  return new Pb().str(1, name).msg(2, new Pb().msg(1, new Pb().int(1, 1).msg(2, shape)));
}

/** Upscale factor and layer count of an SRVGGNetCompact state dict. */
export function srvggShape(w: Map<string, Tensor>): { convs: number; feat: number; scale: number } {
  const ids = [...w.keys()]
    .map((k) => /^body\.(\d+)\.weight$/.exec(k)?.[1])
    .filter((x): x is string => !!x)
    .map(Number)
    .sort((a, b) => a - b);
  const first = w.get('body.0.weight');
  const last = w.get(`body.${ids[ids.length - 1]}.weight`);
  if (!first || !last || first.shape.length !== 4 || first.shape[1] !== 3)
    throw new Error('This is not an SRVGGNetCompact model.');
  const scale = Math.round(Math.sqrt(last.shape[0]! / 3));
  if (scale * scale * 3 !== last.shape[0]) throw new Error('Unexpected last layer.');
  return {
    convs: ids.filter((i) => w.get(`body.${i}.weight`)!.shape.length === 4).length,
    feat: first.shape[0]!,
    scale,
  };
}

/**
 * The ONNX model (opset 13) of an SRVGGNetCompact state dict: input "input" [1, 3, h, w]
 * (RGB 0…1), output "residual" [1, 3, h·s, w·s] — add the nearest-upscaled input to it.
 */
export function srvggToOnnx(w: Map<string, Tensor>): Uint8Array {
  const { feat, scale } = srvggShape(w);
  const graph = new Pb().str(2, 'srvgg');
  let prev = 'input';
  for (let i = 0; ; i++) {
    const wt = w.get(`body.${i}.weight`);
    if (!wt) break;
    if (wt.shape.length === 4) {
      const b = w.get(`body.${i}.bias`);
      if (!b) throw new Error(`body.${i}.bias missing.`);
      graph.msg(5, initializer(`w${i}`, wt.shape, wt.data));
      graph.msg(5, initializer(`b${i}`, b.shape, b.data));
      graph.msg(
        1,
        node('Conv', [prev, `w${i}`, `b${i}`], `c${i}`, [
          attrInts('kernel_shape', wt.shape.slice(2)),
          attrInts('pads', [1, 1, 1, 1]),
          attrInts('strides', [1, 1]),
        ]),
      );
      prev = `c${i}`;
    } else {
      // PReLU: one slope per channel, broadcast over [C, 1, 1].
      graph.msg(5, initializer(`a${i}`, [wt.shape[0] ?? feat, 1, 1], wt.data));
      graph.msg(1, node('PRelu', [prev, `a${i}`], `p${i}`));
      prev = `p${i}`;
    }
  }
  graph.msg(
    1,
    node('DepthToSpace', [prev], 'residual', [attrInt('blocksize', scale), attrStr('mode', 'CRD')]),
  );
  graph.msg(11, valueInfo('input', [1, 3, 'h', 'w']));
  graph.msg(12, valueInfo('residual', [1, 3, 'H', 'W']));
  return new Pb()
    .int(1, 7)
    .str(2, 'zinarix-studio')
    .msg(7, graph)
    .msg(8, new Pb().str(1, '').int(2, 13))
    .done();
}
