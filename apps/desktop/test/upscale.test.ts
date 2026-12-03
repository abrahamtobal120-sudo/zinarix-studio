/**
 * Fase 1B (plan de funciones): "Mejorar resolución" on this PC. The official Real-ESRGAN
 * weights (.pth) are read without PyTorch and turned into ONNX by main/media/esrgan.ts; the
 * model must give the same numbers as the network written out by hand, the tiles must not leave
 * seams, and image_upscale must save a bigger picture.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  readPth,
  readZip,
  srvggShape,
  srvggToOnnx,
  type Tensor,
} from '../src/main/media/esrgan.js';
import { runSr } from '../src/main/media/bgWorker.js';
import {
  UpscaleService,
  srViaProcess,
  srViaUtility,
  type SrRunner,
} from '../src/main/media/upscale.js';
import { nodeForkUtility } from './helpers/nodeForkUtility.js';
import { ImageService, imagePreview, runImageTool } from '../src/main/media/imageTools.js';
import { findFfmpeg } from '../src/main/video/video.js';
import {
  SR_MODEL,
  planTiles,
  upscaleIssue,
  upscaleWith,
  upscaledName,
} from '../src/shared/upscale.js';
import type { Rgba } from '../src/shared/imageEdit.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const ortDir = join(appRoot, 'node_modules/onnxruntime-web/dist');
// The weights: next to the built worker, or in the build's cache (build.mjs fills both).
const modelDir = [
  join(appRoot, 'dist/bgremove'),
  join(appRoot, 'node_modules/.cache/zinarix-models'),
].find((d) => existsSync(join(d, SR_MODEL.pth)));
const ffmpeg = findFfmpeg(appRoot).ffmpeg;
const root = mkdtempSync(join(tmpdir(), 'zinarix-sr-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const inProcess: SrRunner = (req, progress) => runSr(req, ortDir, progress);

/** Soft shapes and an edge: something with detail for the model. */
function picture(w: number, h: number, alpha = false): Rgba {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const ring = Math.hypot(x - w / 2, y - h / 2) < h / 3;
      d[p] = ring ? 220 : 40 + ((x * 5) % 60);
      d[p + 1] = ring ? 60 : 90 + ((y * 7) % 50);
      d[p + 2] = (x + y) % 9 < 4 ? 200 : 30;
      d[p + 3] = alpha ? (x < w / 2 ? 255 : 0) : 255;
    }
  return { width: w, height: h, data: d };
}

describe('upscale: pure parts', () => {
  it('plans tiles that cover every pixel exactly once, with margins inside the picture', () => {
    const w = 450;
    const h = 200;
    const seen = new Uint8Array(w * h);
    for (const t of planTiles(w, h, 192, 16)) {
      expect(t.px).toBeGreaterThanOrEqual(0);
      expect(t.px + t.pw).toBeLessThanOrEqual(w);
      expect(t.px).toBeLessThanOrEqual(t.x);
      expect(t.px + t.pw).toBeGreaterThanOrEqual(t.x + t.w);
      for (let y = t.y; y < t.y + t.h; y++)
        for (let x = t.x; x < t.x + t.w; x++) seen[y * w + x]!++;
    }
    expect(seen.every((v) => v === 1)).toBe(true);
  });
  it('refuses results that are too big and names the copy', () => {
    expect(upscaleIssue(1000, 800, 4)).toBeNull();
    expect(upscaleIssue(4000, 3000, 4)).toMatch(/12000/);
    expect(upscaleIssue(3000, 3000, 4)).toMatch(/megapíxeles/);
    expect(upscaleIssue(3000, 3000, 2)).toBeNull();
    expect(upscaledName('fotos/gato.jpg', 4)).toBe('fotos/gato-x4.png');
  });
  it('reads a zip with deflated entries too (not only the stored ones PyTorch writes)', async () => {
    const { deflateRawSync } = await import('node:zlib');
    const data = Buffer.from('hola hola hola hola');
    const comp = deflateRawSync(data);
    const name = Buffer.from('a/b.txt');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    const cdStart = local.length + name.length + comp.length;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + name.length, 12);
    end.writeUInt32LE(cdStart, 16);
    const zip = Buffer.concat([local, name, comp, central, name, end]);
    expect(Buffer.from(readZip(zip).get('a/b.txt')!).toString()).toBe('hola hola hola hola');
  });
});

/** The network written out by hand (conv 3×3 pad 1, PReLU, pixel shuffle), in float64. */
function reference(w: Map<string, Tensor>, x: Float32Array, H: number, W: number): Float64Array {
  let cur = Float64Array.from(x);
  let C = 3;
  for (let i = 0; w.has(`body.${i}.weight`); i++) {
    const wt = w.get(`body.${i}.weight`)!;
    if (wt.shape.length === 4) {
      const O = wt.shape[0]!;
      const b = w.get(`body.${i}.bias`)!.data;
      const out = new Float64Array(O * H * W);
      for (let o = 0; o < O; o++)
        for (let y = 0; y < H; y++)
          for (let xx = 0; xx < W; xx++) {
            let s = b[o]!;
            for (let c = 0; c < C; c++)
              for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                  const yy = y + dy;
                  const xc = xx + dx;
                  if (yy < 0 || yy >= H || xc < 0 || xc >= W) continue;
                  s +=
                    wt.data[((o * C + c) * 3 + dy + 1) * 3 + dx + 1]! * cur[(c * H + yy) * W + xc]!;
                }
            out[(o * H + y) * W + xx] = s;
          }
      cur = out;
      C = O;
    } else {
      for (let c = 0; c < C; c++)
        for (let k = 0; k < H * W; k++) {
          const v = cur[c * H * W + k]!;
          if (v < 0) cur[c * H * W + k] = v * wt.data[c]!;
        }
    }
  }
  // Pixel shuffle ×4 (CRD): channel c·16 + i·4 + j → pixel (4y + i, 4x + j) of channel c.
  const r = 4;
  const out = new Float64Array(3 * H * r * W * r);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < r; i++)
      for (let j = 0; j < r; j++)
        for (let y = 0; y < H; y++)
          for (let xx = 0; xx < W; xx++)
            out[(c * H * r + y * r + i) * W * r + xx * r + j] =
              cur[((c * r * r + i * r + j) * H + y) * W + xx]!;
  return out;
}

describe.skipIf(!modelDir)('upscale with the real Real-ESRGAN weights', () => {
  const weights = () => readPth(readFileSync(join(modelDir!, SR_MODEL.pth)));

  it('reads the official .pth without PyTorch', () => {
    const w = weights();
    expect(srvggShape(w)).toEqual({ convs: 34, feat: 64, scale: 4 });
    expect(w.get('body.0.weight')!.shape).toEqual([64, 3, 3, 3]);
    expect(w.get('body.1.weight')!.shape).toEqual([64]);
    expect(w.get('body.66.weight')!.shape).toEqual([48, 64, 3, 3]);
  });

  it('the ONNX model gives the same numbers as the network written by hand', async () => {
    const w = weights();
    const ort = await import('onnxruntime-web');
    ort.env.wasm.wasmPaths = pathToFileURL(`${ortDir}/`).href;
    const session = await ort.InferenceSession.create(srvggToOnnx(w), {
      executionProviders: ['wasm'],
    });
    const H = 4;
    const W = 5;
    const x = new Float32Array(3 * H * W).map((_, i) => ((i * 37) % 100) / 100);
    const r = await session.run({ input: new ort.Tensor('float32', x, [1, 3, H, W]) });
    const got = r.residual!.data as Float32Array;
    expect(r.residual!.dims).toEqual([1, 3, H * 4, W * 4]);
    const want = reference(w, x, H, W);
    let max = 0;
    for (let i = 0; i < want.length; i++) max = Math.max(max, Math.abs(got[i]! - want[i]!));
    expect(max).toBeLessThan(1e-3);
  }, 60_000);

  it('tiles leave no visible seams (same result as one big tile)', async () => {
    const svc = new UpscaleService(modelDir!, join(root, 'seams'), inProcess);
    const ort = await import('onnxruntime-web');
    ort.env.wasm.wasmPaths = pathToFileURL(`${ortDir}/`).href;
    const session = await ort.InferenceSession.create(readFileSync(await svc.onnx()), {
      executionProviders: ['wasm'],
    });
    const run = async (input: Float32Array, w: number, h: number) =>
      (await session.run({ input: new ort.Tensor('float32', input, [1, 3, h, w]) })).residual!
        .data as Float32Array;
    const img = picture(60, 44);
    const whole = await upscaleWith(img, 4, run, () => {}, 256, 16);
    const tiled = await upscaleWith(img, 4, run, () => {}, 20, 16);
    let max = 0;
    for (let i = 0; i < whole.data.length; i++)
      max = Math.max(max, Math.abs(whole.data[i]! - tiled.data[i]!));
    expect(max).toBeLessThanOrEqual(3);
  }, 120_000);

  it('makes the picture ×2 and ×4 bigger, keeps transparency and caches the ONNX', async () => {
    const user = join(root, 'user');
    const svc = new UpscaleService(modelDir!, user, inProcess);
    expect(svc.status()).toMatchObject({ available: true, ready: true });
    const img = picture(50, 30, true);
    const ticks: number[] = [];
    const x4 = await svc.upscale(img, 4, (d) => ticks.push(d));
    expect([x4.width, x4.height]).toEqual([200, 120]);
    expect(ticks.at(-1)).toBe(1);
    // Left half opaque, right half transparent, as in the original.
    expect(x4.data[(60 * 200 + 20) * 4 + 3]).toBe(255);
    expect(x4.data[(60 * 200 + 180) * 4 + 3]).toBe(0);
    const onnx = join(user, SR_MODEL.onnx);
    const made = statSync(onnx).mtimeMs;
    const x2 = await svc.upscale(img, 2);
    expect([x2.width, x2.height]).toEqual([100, 60]);
    expect(statSync(onnx).mtimeMs).toBe(made);
    // Detail is added, not a blur: the ring's edge stays sharp (a steep step between pixels).
    let steep = 0;
    for (let x = 1; x < 100; x++) {
      const a = x2.data[(30 * 100 + x - 1) * 4]!;
      const b = x2.data[(30 * 100 + x) * 4]!;
      steep = Math.max(steep, Math.abs(a - b));
    }
    expect(steep).toBeGreaterThan(60);
  }, 120_000);

  it.skipIf(!existsSync(join(appRoot, 'dist/bgremove/bgWorker.mjs')))(
    'runs in its own process, with progress, and can be cancelled',
    async () => {
      const runner = srViaProcess(process.execPath, join(appRoot, 'dist/bgremove/bgWorker.mjs'));
      const svc = new UpscaleService(modelDir!, join(root, 'proc'), runner);
      const seen: [number, number][] = [];
      const out = await svc.upscale(picture(220, 200), 2, (d, t) => seen.push([d, t]));
      expect([out.width, out.height]).toEqual([440, 400]);
      expect(seen.length).toBeGreaterThanOrEqual(2);
      expect(seen.at(-1)).toEqual([4, 4]);
      const ac = new AbortController();
      const p = svc.upscale(picture(600, 400), 4, () => ac.abort(), ac.signal);
      await expect(p).rejects.toThrow(/Cancelado/);
    },
    120_000,
  );

  it.skipIf(!existsSync(join(appRoot, 'dist/bgremove/bgWorker.mjs')))(
    'runs as a utility process too (the app: RunAsNode is off), with progress and cancel',
    async () => {
      const runner = srViaUtility(join(appRoot, 'dist/bgremove/bgWorker.mjs'), nodeForkUtility);
      const svc = new UpscaleService(modelDir!, join(root, 'util'), runner);
      const seen: [number, number][] = [];
      const out = await svc.upscale(picture(220, 200), 2, (d, t) => seen.push([d, t]));
      expect([out.width, out.height]).toEqual([440, 400]);
      expect(seen.at(-1)).toEqual([4, 4]);
      const ac = new AbortController();
      const p = svc.upscale(picture(600, 400), 4, () => ac.abort(), ac.signal);
      await expect(p).rejects.toThrow(/Cancelado/);
    },
    120_000,
  );

  describe.skipIf(!ffmpeg)('image_upscale (agent tool)', () => {
    const proj = join(root, 'proj');
    mkdirSync(proj, { recursive: true });
    const images = new ImageService(() => ffmpeg);
    images.sr = new UpscaleService(modelDir!, join(root, 'tool'), inProcess);

    it('asks first, saying it runs on this PC; the cloud says it uploads and charges', () => {
      const p = imagePreview('image_upscale', { path: 'foto.png', scale: 4 }, proj);
      expect(p).toMatchObject({ action: expect.stringContaining('foto-x4.png') });
      expect((p as { warning: string }).warning).toMatch(/esta PC/);
      expect((p as { allowKey?: string }).allowKey).toBe('image_edit:new');
      const c = imagePreview('image_upscale', { path: 'foto.png', engine: 'cloud' }, proj);
      expect((c as { warning: string }).warning).toMatch(/Replicate/);
      expect((c as { allowKey?: string }).allowKey).toBeUndefined();
      expect(imagePreview('image_upscale', { path: 'foto.png', scale: 3 }, proj)).toEqual({
        error: '"scale" must be 2 or 4.',
      });
    });

    it('saves the bigger picture next to the original', async () => {
      await images.encode(picture(40, 30), join(proj, 'foto.png'));
      const r = await runImageTool(images, 'image_upscale', { path: 'foto.png', scale: 4 }, proj);
      expect(r.ok).toBe(true);
      expect(r.content).toMatch(/40 × 30 → 160 × 120/);
      const back = await images.decode(join(proj, 'foto-x4.png'));
      expect([back.width, back.height]).toEqual([160, 120]);
      expect(r.image?.mediaType).toBe('image/png');
    }, 120_000);
  });
});
