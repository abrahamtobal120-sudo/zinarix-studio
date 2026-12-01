// Module worker of the image editor: holds the full picture and its preview copy, and does every
// pixel pass (preview, histogram, Auto, the full-size save) so the window never freezes.
// Fase 1D: it also keeps the pixels of each layer and composites them over the edited photo.
import {
  MIME_OF,
  applyEdit,
  autoEdit,
  featherMask,
  flattenLayers,
  flattenOnWhite,
  histogramOf,
  outputSize,
  resizeImage,
  withMaskAlpha,
  type ImageEdit,
  type Rgba,
} from '../../../shared/imageEdit';
import {
  BG_MODELS,
  maskCoverage,
  maskFromOutput,
  modelInput,
  resizeMask,
} from '../../../shared/bgRemove';
import type { ImageRequest, ImageResponse, LayerStack } from './imageWorkerProtocol';

// The renderer tsconfig has the DOM lib, not WebWorker: type just what we use.
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ImageRequest>) => void) | null;
  postMessage(msg: ImageResponse, transfer?: Transferable[]): void;
};

let full: Rgba | null = null;
let preview: { img: Rgba; scale: number } | null = null;
/** Fase 1B: background-removal alpha of the original, and of the preview copy. */
let mask: { full: Uint8Array; preview: Uint8Array } | null = null;
/** Fase 1D: the pixels of each layer, and the last size it was drawn at in the preview. */
const sources = new Map<string, { full: Rgba; fitted?: Rgba }>();

function pixels(bmp: ImageBitmap, w: number, h: number): Rgba {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('canvas');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
}

async function encodeAs(img: Rgba, format: 'png' | 'jpg' | 'webp', quality = 92) {
  const src = format === 'jpg' ? flattenOnWhite(img) : img;
  const c = new OffscreenCanvas(src.width, src.height);
  const g = c.getContext('2d');
  if (!g) throw new Error('canvas');
  g.putImageData(
    new ImageData(src.data as Uint8ClampedArray<ArrayBuffer>, src.width, src.height),
    0,
    0,
  );
  const type = MIME_OF[format];
  const blob = await c.convertToBlob({ type, quality: quality / 100 });
  // Chromium falls back to PNG for a type it cannot write: never save PNG bytes as .webp.
  if (blob.type !== type) throw new Error(`${format} no disponible`);
  return blob.arrayBuffer();
}

const greyOf = (m: Uint8Array, w: number, h: number): Rgba => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = m[i]!;
    d[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data: d };
};

/** The edited photo with the layers on top; `scale` < 1 for the preview copy. */
function composite(
  base: Rgba,
  edit: ImageEdit,
  stack: Partial<LayerStack>,
  scale: number,
  preview: boolean,
): Rgba {
  const layers = stack.layers ?? [];
  const baseLayer = stack.base ?? { visible: true, opacity: 1 };
  if (!layers.length && baseLayer.visible && baseLayer.opacity >= 1) return base;
  // Layers are placed in pixels of the final picture; the preview is smaller.
  const real = full ? outputSize(full.width, full.height, edit) : { w: base.width, h: base.height };
  const k = preview ? base.width / real.w : scale;
  const list = [];
  for (const l of layers) {
    const s = sources.get(l.src ?? l.id);
    if (!s || !l.visible) continue;
    const w = Math.max(1, Math.round(l.w * k));
    const h = Math.max(1, Math.round(l.h * k));
    let img = s.full;
    if (img.width !== w || img.height !== h) {
      // The preview keeps its last fitted copy: dragging a slider does not resample again.
      if (preview && s.fitted?.width === w && s.fitted.height === h) img = s.fitted;
      else {
        img = resizeImage(s.full, w, h);
        if (preview) s.fitted = img;
      }
    }
    list.push({ layer: l, img });
  }
  return flattenLayers(base, baseLayer, list, k);
}

async function handle(req: ImageRequest): Promise<void> {
  switch (req.kind) {
    case 'init': {
      const bmp = req.bitmap;
      if (bmp.width > req.maxSide || bmp.height > req.maxSide) {
        bmp.close();
        ctx.postMessage({ kind: 'error', id: req.id, message: 'too big', code: 'tooBig' });
        return;
      }
      full = pixels(bmp, bmp.width, bmp.height);
      const k = Math.min(1, req.previewSide / Math.max(bmp.width, bmp.height));
      const pw = Math.max(1, Math.round(bmp.width * k));
      const ph = Math.max(1, Math.round(bmp.height * k));
      preview = { img: k < 1 ? pixels(bmp, pw, ph) : full, scale: pw / bmp.width };
      bmp.close();
      ctx.postMessage({
        kind: 'init',
        id: req.id,
        width: full.width,
        height: full.height,
        scale: preview.scale,
      });
      return;
    }
    case 'render': {
      if (!preview) throw new Error('not loaded');
      const out = req.original
        ? preview.img
        : composite(
            applyEdit(preview.img, req.edit, preview.scale, mask?.preview),
            req.edit,
            req,
            preview.scale,
            true,
          );
      // A copy when the result is the stored preview itself (it must stay here).
      const data = out.data === preview.img.data ? new Uint8ClampedArray(out.data) : out.data;
      const h = histogramOf(out);
      const hist = new Uint32Array(1024);
      hist.set(h.r, 0);
      hist.set(h.g, 256);
      hist.set(h.b, 512);
      hist.set(h.l, 768);
      const buf = data.buffer as ArrayBuffer;
      ctx.postMessage(
        {
          kind: 'render',
          id: req.id,
          width: out.width,
          height: out.height,
          data: buf,
          hist: hist.buffer,
        },
        [buf, hist.buffer],
      );
      return;
    }
    case 'auto': {
      if (!preview) throw new Error('not loaded');
      ctx.postMessage({ kind: 'auto', id: req.id, edit: autoEdit(preview.img) });
      return;
    }
    case 'save': {
      if (!full) throw new Error('not loaded');
      let out = composite(applyEdit(full, req.edit, 1, mask?.full), req.edit, req, 1, false);
      if (req.maxSide && Math.max(out.width, out.height) > req.maxSide) {
        const k = req.maxSide / Math.max(out.width, out.height);
        out = resizeImage(out, out.width * k, out.height * k);
      }
      const bytes = await encodeAs(out, req.format, req.quality);
      ctx.postMessage({ kind: 'save', id: req.id, bytes, width: out.width, height: out.height }, [
        bytes,
      ]);
      return;
    }
    case 'cutoutInput': {
      if (!full) throw new Error('not loaded');
      const input = modelInput(full, BG_MODELS[req.model]);
      ctx.postMessage({ kind: 'cutoutInput', id: req.id, input }, [input.buffer]);
      return;
    }
    case 'setMask': {
      if (!full || !preview) throw new Error('not loaded');
      const m = maskFromOutput(req.output, req.side, full.width, full.height);
      const p = resizeMask(m, full.width, full.height, preview.img.width, preview.img.height);
      mask = { full: m, preview: p };
      ctx.postMessage({ kind: 'setMask', id: req.id, coverage: maskCoverage(p) });
      return;
    }
    case 'maskFromImage': {
      if (!full || !preview) throw new Error('not loaded');
      const px = pixels(req.bitmap, full.width, full.height);
      req.bitmap.close();
      const off = req.channel === 'alpha' ? 3 : 0;
      const m = new Uint8Array(full.width * full.height);
      for (let i = 0; i < m.length; i++) m[i] = px.data[i * 4 + off]!;
      const p = resizeMask(m, full.width, full.height, preview.img.width, preview.img.height);
      mask = { full: m, preview: p };
      ctx.postMessage({ kind: 'setMask', id: req.id, coverage: maskCoverage(p) });
      return;
    }
    case 'original': {
      if (!full) throw new Error('not loaded');
      const bytes = await encodeAs(full, 'png');
      ctx.postMessage({ kind: 'png', id: req.id, bytes }, [bytes]);
      return;
    }
    case 'addSource': {
      const bmp = req.bitmap;
      let img = pixels(bmp, bmp.width, bmp.height);
      bmp.close();
      if (req.mask) {
        const m = resizeMask(req.mask.data, req.mask.width, req.mask.height, img.width, img.height);
        const soft = featherMask(
          m,
          img.width,
          img.height,
          Math.max(1, Math.round(Math.max(img.width, img.height) * 0.004)),
        );
        img = withMaskAlpha(img, soft);
      }
      sources.set(req.srcId, { full: img });
      ctx.postMessage({ kind: 'addSource', id: req.id, width: img.width, height: img.height });
      return;
    }
    case 'exportProject': {
      if (!full) throw new Error('not loaded');
      const original = await encodeAs(full, 'png');
      const m = mask
        ? await encodeAs(greyOf(mask.full, full.width, full.height), 'png')
        : undefined;
      const out: Record<string, ArrayBuffer> = {};
      for (const id of req.ids) {
        const s = sources.get(id);
        if (s) out[id] = await encodeAs(s.full, 'png');
      }
      ctx.postMessage({
        kind: 'exportProject',
        id: req.id,
        original,
        ...(m ? { mask: m } : {}),
        sources: out,
      });
      return;
    }
  }
}

ctx.onmessage = (e) => {
  const req = e.data;
  handle(req).catch((err: unknown) =>
    ctx.postMessage({ kind: 'error', id: req.id, message: (err as Error)?.message ?? String(err) }),
  );
};
