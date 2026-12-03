/**
 * Fase 1B (plan de funciones): "Mejorar resolución ×2 / ×4" on this PC with Real-ESRGAN
 * general x4v3 (BSD-3-Clause). The model is small (4.9 MB) but works on the whole picture, so
 * the picture goes through it in tiles with a margin (no seams), one tile at a time, in its own
 * process (main/media/bgWorker.ts). These pure parts plan the tiles, prepare each one, put the
 * result back and keep the transparency; the worker and the tests share them.
 */
import { MAX_SIDE, resizeImage, type Rgba } from './imageEdit.js';

export type UpscaleFactor = 2 | 4;
export const isUpscaleFactor = (x: unknown): x is UpscaleFactor => x === 2 || x === 4;

export interface SrModel {
  /** The official PyTorch weights (what is downloaded and checked). */
  pth: string;
  /** The ONNX model Zinarix makes from them (main/media/esrgan.ts). */
  onnx: string;
  bytes: number;
  sha256: string;
  url: string;
  /** What the network multiplies the size by. */
  native: 4;
}

export const SR_MODEL: SrModel = {
  pth: 'realesr-general-x4v3.pth',
  onnx: 'realesr-general-x4v3.onnx',
  bytes: 4_885_111,
  sha256: '8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292',
  url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth',
  native: 4,
};

/** What the image editor shows about the local upscaler. */
export interface UpscaleStatus {
  /** The worker process exists in this installation. */
  available: boolean;
  /** The weights are on disk (shipped or downloaded). */
  ready: boolean;
  bytes: number;
  /** Bytes downloaded so far while a download runs. */
  downloading?: number;
}

/** Biggest result, in pixels (≈ 200 MB of RGBA in memory while it is assembled). */
export const SR_MAX_PIXELS = 50_000_000;
/** Tile side the model sees (without the margin) and the margin around it. */
export const SR_TILE = 192;
export const SR_PAD = 16;

/** Why a picture cannot be upscaled by `k` (null = fine). */
export function upscaleIssue(w: number, h: number, k: UpscaleFactor): string | null {
  if (!(w >= 1 && h >= 1)) return 'La imagen está vacía.';
  const W = w * k;
  const H = h * k;
  if (W > MAX_SIDE || H > MAX_SIDE)
    return `El resultado mediría ${W} × ${H} px y el máximo es ${MAX_SIDE} px por lado. Prueba ×2 o reduce la imagen primero.`;
  if (W * H > SR_MAX_PIXELS)
    return `El resultado tendría ${Math.round((W * H) / 1e6)} megapíxeles y el máximo es ${SR_MAX_PIXELS / 1e6}. Prueba ×2 o recorta la imagen primero.`;
  return null;
}

/** "fotos/gato.jpg" → "fotos/gato-x4.png" (PNG: no new compression on top of the result). */
export function upscaledName(path: string, k: UpscaleFactor): string {
  return path.replace(/(\.[^./\\]+)?$/, `-x${k}.png`);
}

export interface Tile {
  /** The part of the picture this tile fills in the result (input pixels). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** What the model reads: the tile with its margin, cut at the picture's edges. */
  px: number;
  py: number;
  pw: number;
  ph: number;
}

/** The tiles that cover a w × h picture, left to right, top to bottom. */
export function planTiles(w: number, h: number, tile = SR_TILE, pad = SR_PAD): Tile[] {
  const out: Tile[] = [];
  for (let y = 0; y < h; y += tile)
    for (let x = 0; x < w; x += tile) {
      const tw = Math.min(tile, w - x);
      const th = Math.min(tile, h - y);
      const px = Math.max(0, x - pad);
      const py = Math.max(0, y - pad);
      out.push({
        x,
        y,
        w: tw,
        h: th,
        px,
        py,
        pw: Math.min(w, x + tw + pad) - px,
        ph: Math.min(h, y + th + pad) - py,
      });
    }
  return out;
}

/** The model's input for a tile: RGB planes 0…1, [3, ph, pw]. */
export function tileInput(img: Rgba, t: Tile): Float32Array {
  const n = t.pw * t.ph;
  const out = new Float32Array(3 * n);
  for (let y = 0; y < t.ph; y++) {
    let p = ((t.py + y) * img.width + t.px) * 4;
    for (let x = 0; x < t.pw; x++, p += 4) {
      const i = y * t.pw + x;
      out[i] = img.data[p]! / 255;
      out[n + i] = img.data[p + 1]! / 255;
      out[2 * n + i] = img.data[p + 2]! / 255;
    }
  }
  return out;
}

/**
 * Puts a tile's result into the picture `out` (k × the input size, RGBA): the network gives a
 * residual at ×4 [3, 4·ph, 4·pw], to which the nearest ×4 input is added (that is how the model
 * was trained). ×2 averages each 2 × 2 block of the ×4 result. Alpha is set by `upscaleAlpha`.
 */
export function placeTile(
  out: Rgba,
  img: Rgba,
  t: Tile,
  residual: Float32Array,
  k: UpscaleFactor,
): void {
  const N = 4;
  const RW = t.pw * N;
  const plane = RW * t.ph * N;
  if (residual.length < 3 * plane) throw new Error('The tile result has the wrong size.');
  const step = N / k; // 1 (×4) or 2 (×2)
  const inv = 1 / (step * step);
  for (let oy = 0; oy < t.h * k; oy++) {
    // Row of the tile's core in the ×4 result (skipping the margin).
    const ry0 = (t.y - t.py) * N + oy * step;
    const dst = ((t.y * k + oy) * out.width + t.x * k) * 4;
    for (let ox = 0; ox < t.w * k; ox++) {
      const rx0 = (t.x - t.px) * N + ox * step;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = 0; dy < step; dy++)
          for (let dx = 0; dx < step; dx++) {
            const ry = ry0 + dy;
            const rx = rx0 + dx;
            // The input pixel under this result pixel (nearest ×4).
            const src = ((t.py + (ry >> 2)) * img.width + t.px + (rx >> 2)) * 4;
            s += residual[c * plane + ry * RW + rx]! + img.data[src + c]! / 255;
          }
        out.data[dst + ox * 4 + c] = Math.round(s * inv * 255);
      }
      out.data[dst + ox * 4 + 3] = 255;
    }
  }
}

/** Does any pixel have transparency? */
export function hasAlpha(img: Rgba): boolean {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i]! < 255) return true;
  return false;
}

/** The transparency of the picture, smoothly enlarged onto the result (the model is RGB only). */
export function upscaleAlpha(out: Rgba, img: Rgba): void {
  if (!hasAlpha(img)) return;
  const a = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < img.width * img.height; i++) {
    a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = img.data[i * 4 + 3]!;
    a[i * 4 + 3] = 255;
  }
  const big = resizeImage({ width: img.width, height: img.height, data: a }, out.width, out.height);
  for (let i = 0; i < out.width * out.height; i++) out.data[i * 4 + 3] = big.data[i * 4]!;
}

/** Runs the model over every tile (`run` gets [3, ph, pw] and returns its ×4 residual). */
export async function upscaleWith(
  img: Rgba,
  k: UpscaleFactor,
  run: (input: Float32Array, w: number, h: number) => Promise<Float32Array>,
  progress: (done: number, total: number) => void = () => {},
  tile = SR_TILE,
  pad = SR_PAD,
): Promise<Rgba> {
  const issue = upscaleIssue(img.width, img.height, k);
  if (issue) throw new Error(issue);
  const out: Rgba = {
    width: img.width * k,
    height: img.height * k,
    data: new Uint8ClampedArray(img.width * k * img.height * k * 4),
  };
  const tiles = planTiles(img.width, img.height, tile, pad);
  for (const [i, t] of tiles.entries()) {
    placeTile(out, img, t, await run(tileInput(img, t), t.pw, t.ph), k);
    progress(i + 1, tiles.length);
  }
  upscaleAlpha(out, img);
  return out;
}
