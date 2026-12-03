import { useRovingGroup } from '../../a11y';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as RPointerEvent } from 'react';
import {
  FILTER_KEYS,
  IMAGE_FORMATS,
  IMAGE_PRESETS,
  MAX_SIDE,
  RANGES,
  MAX_PHOTO_LAYERS,
  clampCrop,
  cleanEdit,
  editedName,
  fitLayer,
  flipEdit,
  formatOf,
  isIdentity,
  orientedSize,
  outputSize,
  projectName,
  rotateEdit,
  serializePhotoProject,
  type AdjustKey,
  type CropRect,
  type FilterKey,
  type ImageEdit,
  type ImageFormat,
  type PhotoBase,
  type PhotoLayer,
  type PhotoProject,
} from '../../../shared/imageEdit';
import { BG_MODELS, type BgModelId, type BgStatusView } from '../../../shared/bgRemove';
import { upscaledName, type UpscaleFactor } from '../../../shared/upscale';
import type { GenAspect, GenModelView } from '../../../shared/mediaGen';
import { confirmDialog } from '../../confirm';
import { api, openFile, toast } from '../../store';
import { AiPanel } from './AiPanel';
import { LayersPanel } from './LayersPanel';
import { MaskBrush, type MaskBrushHandle } from './MaskBrush';
import { UpscalePanel } from './UpscalePanel';
import {
  bitmapOf,
  freeFile,
  fromB64,
  providerMaskPng,
  readAll,
  relOf,
  toB64,
  uid,
} from './photoIo';
import { ti, type KeyImg } from './imageStrings';
import { Icon } from '../Icon';
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  ProgressBar,
  Select,
} from '../../ui';
import type { ImageRequest, ImageResponse } from './imageWorkerProtocol';
import './image-editor.css';

/** Longest side of the copy the sliders work on (the full picture is only processed to save). */
const PREVIEW_SIDE = 1400;
/** Slider moves closer together than this are one undo step. */
const COALESCE_MS = 700;

const ASPECTS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: '', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
];

/** Light (tone) and colour sliders, in the order of the panel. */
const LIGHT_KEYS: AdjustKey[] = ['exposure', 'brightness', 'contrast', 'highlights', 'shadows'];
const COLOR_KEYS: AdjustKey[] = ['temperature', 'saturation', 'vibrance', 'hue'];

type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const EDGES: Edge[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Fase 1D: one undo step is the edit of the photo plus the layers above it. */
interface Step {
  e: ImageEdit;
  layers: PhotoLayer[];
  base: PhotoBase;
}
const FIRST: Step = { e: {}, layers: [], base: { visible: true, opacity: 1 } };

/** The aspect of an AI generation closest to the canvas. */
function nearestAspect(w: number, h: number): GenAspect {
  const r = w / h;
  const all: [GenAspect, number][] = [
    ['1:1', 1],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
  ];
  return all.reduce((a, b) =>
    Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a,
  )[0];
}

interface History {
  list: Step[];
  i: number;
  /** Slider that made the last step, and when (to merge a drag into one step). */
  key?: string;
  at?: number;
}

type Drag =
  | { mode: 'new'; x0: number; y0: number }
  | { mode: 'move'; dx: number; dy: number; start: CropRect }
  | { mode: 'resize'; edge: Edge; start: CropRect };

/** A request without its id (the client numbers them). */
type Req = ImageRequest extends infer T ? (T extends unknown ? Omit<T, 'id'> : never) : never;

/** A name for the copy that does not overwrite an earlier one. */
const freeName = (path: string, format: ImageFormat): Promise<string> =>
  freeFile(editedName(path, format));

/** Only rotation, flips, straighten, crop and size (what presets and Auto keep). */
/** The edit with the background back (cutout and backdrop removed). */
function withoutCutout(e: ImageEdit): ImageEdit {
  const { cutout: _c, backdrop: _b, ...rest } = e;
  return rest;
}

function geometryOnly(e: ImageEdit): ImageEdit {
  const g: ImageEdit = {};
  if (e.rotate) g.rotate = e.rotate;
  if (e.flipH) g.flipH = true;
  if (e.flipV) g.flipV = true;
  if (e.straighten) g.straighten = e.straighten;
  if (e.crop) g.crop = e.crop;
  if (e.resize) g.resize = e.resize;
  // The background removal is kept too (presets and Auto only change light and colour).
  if (e.cutout) g.cutout = true;
  if (e.backdrop) g.backdrop = e.backdrop;
  return g;
}

/** Draws the histogram (red, green, blue added, luminance as a line). */
function drawHistogram(c: HTMLCanvasElement, h: Uint32Array) {
  const g = c.getContext('2d');
  if (!g) return;
  const W = c.width;
  const H = c.height;
  g.clearRect(0, 0, W, H);
  // Scale on the 99th busiest bin, so one huge spike (a white background) does not flatten all.
  const sorted = Array.from(h.subarray(0, 768)).sort((a, b) => a - b);
  const top = Math.max(1, sorted[Math.floor(sorted.length * 0.99)]!);
  const col = ['rgba(255, 70, 70, 0.55)', 'rgba(70, 220, 90, 0.55)', 'rgba(80, 130, 255, 0.6)'];
  g.globalCompositeOperation = 'lighter';
  for (let ch = 0; ch < 3; ch++) {
    g.fillStyle = col[ch]!;
    g.beginPath();
    g.moveTo(0, H);
    for (let v = 0; v < 256; v++)
      g.lineTo((v / 255) * W, H - Math.min(1, h[ch * 256 + v]! / top) * H);
    g.lineTo(W, H);
    g.closePath();
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  g.lineWidth = 1;
  g.beginPath();
  for (let v = 0; v < 256; v++) {
    const y = H - Math.min(1, h[768 + v]! / top) * H;
    if (v) g.lineTo((v / 255) * W, y);
    else g.moveTo(0, y);
  }
  g.stroke();
}

export function ImageEditor({
  path,
  url,
  onClose,
  onReplaced,
  project,
}: {
  path: string;
  /** Blob URL of the file (already read by the viewer). */
  url: string;
  onClose: () => void;
  /** The original file was overwritten: the viewer reads it again. */
  onReplaced: () => void;
  /** Fase 1D: opened from a .zimg project (`path` is the project; `url` its photo). */
  project?: PhotoProject;
}) {
  const bgKeys = useRovingGroup('radio');
  const backdropKeys = useRovingGroup('radio');
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Retry": the load effect runs again with a fresh worker.
  const [attempt, setAttempt] = useState(0);
  const [hist, setHist] = useState<History>({ list: [FIRST], i: 0 });
  const [savedIndex, setSavedIndex] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const [cropDraft, setCropDraft] = useState<CropRect | null>(null);
  const [aspect, setAspect] = useState<string>('free');
  const [format, setFormat] = useState<ImageFormat>(formatOf(path) ?? 'png');
  const [quality, setQuality] = useState(92);
  const [busy, setBusy] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [histogram, setHistogram] = useState<Uint32Array | null>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const step = hist.list[hist.i]!;
  const edit = step.e;
  const layers = step.layers;
  const baseL = step.base;
  const W = dims?.w ?? 1;
  const H = dims?.h ?? 1;
  const oriented = orientedSize(W, H, edit.rotate);
  const outSize = outputSize(W, H, edit);
  const plain = isIdentity(edit) && !layers.length && baseL.visible && baseL.opacity >= 1;
  const dirty = hist.i !== savedIndex && (!plain || !!project);

  // ------------------------------------------------------------ worker
  const worker = useRef<Worker | null>(null);
  const seq = useRef(0);
  const waiters = useRef(
    new Map<number, { ok: (r: ImageResponse) => void; fail: (e: Error) => void }>(),
  );

  const call = useCallback((req: Req, transfer: Transferable[] = []): Promise<ImageResponse> => {
    const w = worker.current;
    if (!w) return Promise.reject(new Error('worker'));
    const id = ++seq.current;
    return new Promise((ok, fail) => {
      waiters.current.set(id, { ok, fail });
      w.postMessage({ ...req, id }, transfer);
    });
  }, []);

  // ------------------------------------------------------------ load
  useEffect(() => {
    const w = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    const pending = waiters.current;
    w.onmessage = (e: MessageEvent<ImageResponse>) => {
      const r = e.data;
      const p = pending.get(r.id);
      if (!p) return;
      pending.delete(r.id);
      if (r.kind === 'error') {
        const err = new Error(r.message);
        (err as Error & { code?: string }).code = r.code;
        p.fail(err);
      } else p.ok(r);
    };
    w.onerror = (e) => {
      for (const p of pending.values()) p.fail(new Error(e.message || 'worker'));
      pending.clear();
    };
    let alive = true;
    void (async () => {
      try {
        // Through <img> (the CSP lets blob: pictures in, not fetch() of them).
        const el = new Image();
        el.src = url;
        await el.decode();
        const bitmap = await createImageBitmap(el);
        const r = await call(
          { kind: 'init', bitmap, previewSide: PREVIEW_SIDE, maxSide: MAX_SIDE },
          [bitmap],
        );
        if (alive && r.kind === 'init') setDims({ w: r.width, h: r.height });
      } catch (err) {
        if (!alive) return;
        setError(
          (err as { code?: string }).code === 'tooBig'
            ? ti('tooBig', { max: MAX_SIDE })
            : ti('broken'),
        );
      }
    })();
    return () => {
      alive = false;
      w.terminate();
      worker.current = null;
      for (const p of pending.values()) p.fail(new Error('closed'));
      pending.clear();
    };
  }, [url, call, attempt]);

  // ------------------------------------------------------------ history
  /** A new undo step from the current one (`key`: a drag of one control merges into one step). */
  const commitStep = useCallback((change: (s: Step) => Step, key?: string) => {
    setHist((h) => {
      const now = Date.now();
      const next = change(h.list[h.i]!);
      if (JSON.stringify(next) === JSON.stringify(h.list[h.i])) return h;
      if (key && h.key === key && h.at && now - h.at < COALESCE_MS && h.i > 0) {
        const list = h.list.slice(0, h.i + 1);
        list[h.i] = next;
        return { list, i: h.i, key, at: now };
      }
      const list = [...h.list.slice(0, h.i + 1), next].slice(-200);
      return { list, i: list.length - 1, key, at: now };
    });
  }, []);
  const commit = useCallback(
    (next: ImageEdit, key?: string) => {
      const clean = cleanEdit(next, W, H);
      commitStep((s) => ({ ...s, e: clean }), key);
    },
    [W, H, commitStep],
  );
  const undo = () => setHist((h) => (h.i > 0 ? { ...h, i: h.i - 1, key: undefined } : h));
  const redo = () =>
    setHist((h) => (h.i < h.list.length - 1 ? { ...h, i: h.i + 1, key: undefined } : h));

  // ------------------------------------------------------------ preview
  /** What the canvas shows: while cropping, the whole (rotated, straightened) picture. */
  const shown = useMemo<ImageEdit>(() => {
    if (!cropDraft) return edit;
    const { crop: _c, resize: _r, ...rest } = edit;
    return rest;
  }, [edit, cropDraft]);

  // One render at a time; while one runs only the newest request waits (a slider drag skips
  // the frames the worker could not keep up with instead of queueing them all).
  const rendering = useRef(false);
  const queued = useRef<{ edit: ImageEdit; original: boolean; stack?: Partial<Step> } | null>(null);
  /** Pixel size of the preview (the brush zone is painted at this size). */
  const [px, setPx] = useState({ w: 0, h: 0 });
  const render = useCallback(
    (e: ImageEdit, original: boolean, stack?: Partial<Step>) => {
      if (rendering.current) {
        queued.current = { edit: e, original, stack };
        return;
      }
      rendering.current = true;
      call({
        kind: 'render',
        edit: e,
        original,
        ...(stack ? { layers: stack.layers, base: stack.base } : {}),
      })
        .then((r) => {
          if (r.kind !== 'render') return;
          const c = canvasRef.current;
          if (c) {
            c.width = r.width;
            c.height = r.height;
            setPx((p) => (p.w === r.width && p.h === r.height ? p : { w: r.width, h: r.height }));
            c.getContext('2d')?.putImageData(
              new ImageData(new Uint8ClampedArray(r.data), r.width, r.height),
              0,
              0,
            );
            setDrawn(true);
          }
          if (!original) setHistogram(new Uint32Array(r.hist));
        })
        .catch(() => undefined)
        .finally(() => {
          rendering.current = false;
          const q = queued.current;
          queued.current = null;
          if (q) render(q.edit, q.original, q.stack);
        });
    },
    [call],
  );
  // While cropping, only the photo (the layers sit on the cropped result).
  const stack = useMemo<Partial<Step> | undefined>(
    () => (cropDraft ? undefined : { layers, base: baseL }),
    [cropDraft, layers, baseL],
  );
  /** Bumped when a layer's pixels arrive, so the preview draws them. */
  const [srcRev, setSrcRev] = useState(0);
  useEffect(() => {
    if (dims) render(shown, showOriginal, stack);
  }, [dims, shown, showOriginal, render, stack, srcRev]);

  useEffect(() => {
    if (histRef.current && histogram) drawHistogram(histRef.current, histogram);
  }, [histogram]);

  // Fit the canvas in the stage (size in CSS pixels, kept in state so the crop box follows).
  const shownSize = showOriginal ? { w: W, h: H } : cropDraft ? oriented : outSize;
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const k = Math.min((r.width - 32) / shownSize.w, (r.height - 32) / shownSize.h, 2);
      setView({ w: Math.max(1, shownSize.w * k), h: Math.max(1, shownSize.h * k) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shownSize.w, shownSize.h, error]);

  // ------------------------------------------------------------ crop
  const ratio = ASPECTS.find((a) => a.id === aspect)?.ratio ?? null;
  const startCrop = () => setCropDraft(edit.crop ?? { x: 0, y: 0, w: oriented.w, h: oriented.h });
  const toPx = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(oriented.w, ((e.clientX - r.left) / r.width) * oriented.w)),
      y: Math.max(0, Math.min(oriented.h, ((e.clientY - r.top) / r.height) * oriented.h)),
    };
  };
  /** The box from an anchor corner to the pointer (in the shape picked, inside the picture). */
  const withRatio = (x0: number, y0: number, x1: number, y1: number): CropRect => {
    let w = Math.abs(x1 - x0);
    let h = Math.abs(y1 - y0);
    if (ratio) {
      if (w / ratio > h) h = w / ratio;
      else w = h * ratio;
      // Keep inside the picture on the side the drag goes to.
      const maxW = x1 >= x0 ? oriented.w - x0 : x0;
      const maxH = y1 >= y0 ? oriented.h - y0 : y0;
      const k = Math.min(1, maxW / w, maxH / h);
      w *= k;
      h *= k;
    }
    w = Math.max(1, w);
    h = Math.max(1, h);
    const x = x1 >= x0 ? x0 : x0 - w;
    const y = y1 >= y0 ? y0 : y0 - h;
    return { x, y, w, h };
  };
  /** Dragging a handle: corners move two sides, edges one (and the other axis follows a shape). */
  const resizeFrom = (edge: Edge, s: CropRect, p: { x: number; y: number }): CropRect => {
    const L = s.x;
    const T = s.y;
    const R = s.x + s.w;
    const B = s.y + s.h;
    if (edge.length === 2) {
      const ax = edge.includes('w') ? R : L;
      const ay = edge.includes('n') ? B : T;
      return withRatio(ax, ay, p.x, p.y);
    }
    const vertical = edge === 'n' || edge === 's';
    if (!ratio) {
      if (vertical) {
        const a = edge === 'n' ? B : T;
        return { x: L, y: Math.min(a, p.y), w: s.w, h: Math.max(1, Math.abs(p.y - a)) };
      }
      const a = edge === 'w' ? R : L;
      return { x: Math.min(a, p.x), y: T, w: Math.max(1, Math.abs(p.x - a)), h: s.h };
    }
    // With a shape: the dragged side sets one length, the other grows around the centre.
    if (vertical) {
      const a = edge === 'n' ? B : T;
      const up = p.y < a;
      let h = Math.max(1, Math.min(Math.abs(p.y - a), up ? a : oriented.h - a));
      let w = h * ratio;
      if (w > oriented.w) {
        w = oriented.w;
        h = w / ratio;
      }
      const x = Math.max(0, Math.min(oriented.w - w, L + s.w / 2 - w / 2));
      return { x, y: up ? a - h : a, w, h };
    }
    const a = edge === 'w' ? R : L;
    const left = p.x < a;
    let w = Math.max(1, Math.min(Math.abs(p.x - a), left ? a : oriented.w - a));
    let h = w / ratio;
    if (h > oriented.h) {
      h = oriented.h;
      w = h * ratio;
    }
    const y = Math.max(0, Math.min(oriented.h - h, T + s.h / 2 - h / 2));
    return { x: left ? a - w : a, y, w, h };
  };
  const onCropDown = (e: RPointerEvent) => {
    if (!cropDraft) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPx(e);
    const c = cropDraft;
    const edge = (e.target as HTMLElement).dataset.edge as Edge | undefined;
    if (edge) {
      drag.current = { mode: 'resize', edge, start: c };
      return;
    }
    const inside = p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h;
    drag.current = inside
      ? { mode: 'move', dx: p.x - c.x, dy: p.y - c.y, start: c }
      : { mode: 'new', x0: p.x, y0: p.y };
  };
  const onCropMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || !cropDraft) return;
    const p = toPx(e);
    if (d.mode === 'move') {
      const x = Math.max(0, Math.min(oriented.w - d.start.w, p.x - d.dx));
      const y = Math.max(0, Math.min(oriented.h - d.start.h, p.y - d.dy));
      setCropDraft({ ...d.start, x, y });
    } else if (d.mode === 'resize') {
      setCropDraft(resizeFrom(d.edge, d.start, p));
    } else {
      setCropDraft(withRatio(d.x0, d.y0, p.x, p.y));
    }
  };
  const onCropUp = () => {
    drag.current = null;
  };
  const pickAspect = (id: string) => {
    setAspect(id);
    const r = ASPECTS.find((a) => a.id === id)?.ratio;
    if (!r || !cropDraft) return;
    // The biggest box of that shape, centred on the current one.
    let w = oriented.w;
    let h = w / r;
    if (h > oriented.h) {
      h = oriented.h;
      w = h * r;
    }
    const cx = cropDraft.x + cropDraft.w / 2;
    const cy = cropDraft.y + cropDraft.h / 2;
    setCropDraft({
      x: Math.max(0, Math.min(oriented.w - w, cx - w / 2)),
      y: Math.max(0, Math.min(oriented.h - h, cy - h / 2)),
      w,
      h,
    });
  };
  const applyCrop = () => {
    if (!cropDraft) return;
    const { resize: _r, ...rest } = edit;
    commit({ ...rest, crop: clampCrop(cropDraft, oriented.w, oriented.h) });
    setCropDraft(null);
  };
  /** Arrow keys nudge the crop box (Shift: 10 px of the picture). */
  const nudgeCrop = (dx: number, dy: number) => {
    if (!cropDraft) return;
    setCropDraft({
      ...cropDraft,
      x: Math.max(0, Math.min(oriented.w - cropDraft.w, cropDraft.x + dx)),
      y: Math.max(0, Math.min(oriented.h - cropDraft.h, cropDraft.y + dy)),
    });
  };

  // ------------------------------------------------------------ size
  const base = outputSize(W, H, { ...edit, resize: undefined });
  const [sizeW, setSizeW] = useState('');
  const [sizeH, setSizeH] = useState('');
  const [lock, setLock] = useState(true);
  useEffect(() => {
    setSizeW(String(outSize.w));
    setSizeH(String(outSize.h));
  }, [outSize.w, outSize.h]);
  const typeW = (v: string) => {
    setSizeW(v);
    const n = Number(v);
    if (lock && n > 0) setSizeH(String(Math.max(1, Math.round((n * base.h) / base.w))));
  };
  const typeH = (v: string) => {
    setSizeH(v);
    const n = Number(v);
    if (lock && n > 0) setSizeW(String(Math.max(1, Math.round((n * base.w) / base.h))));
  };
  const applySize = (k?: number) => {
    const w = k ? Math.round(base.w * k) : Math.round(Number(sizeW));
    const h = k ? Math.round(base.h * k) : Math.round(Number(sizeH));
    if (!(w > 0 && h > 0)) return;
    commit({ ...edit, resize: { w: Math.min(MAX_SIDE, w), h: Math.min(MAX_SIDE, h) } });
  };

  // ------------------------------------------------------------ auto
  const auto = async () => {
    try {
      const r = await call({ kind: 'auto' });
      if (r.kind !== 'auto') return;
      // Keeps geometry and filters; replaces light and colour.
      const keep: ImageEdit = { ...geometryOnly(edit) };
      for (const k of FILTER_KEYS) if (edit[k] !== undefined) keep[k] = edit[k];
      commit({ ...keep, ...r.edit });
    } catch {
      /* the picture closed meanwhile */
    }
  };

  // ------------------------------------------------------------ background (Fase 1B)
  const [bgStatus, setBgStatus] = useState<BgStatusView | null>(null);
  const [bgModel, setBgModel] = useState<BgModelId | 'cloud'>('fast');
  /** Model of the mask the worker holds (null: none yet). */
  const [maskModel, setMaskModel] = useState<BgModelId | 'cloud' | 'saved' | null>(null);
  const [bgBusy, setBgBusy] = useState(false);
  const [dl, setDl] = useState<{ got: number; total: number } | null>(null);
  const refreshBg = useCallback(() => {
    void api()
      .bg.status()
      .then(setBgStatus)
      .catch(() => setBgStatus(null));
  }, []);
  useEffect(() => {
    refreshBg();
    return api().on((ev) => {
      if (ev.type !== 'bg:progress') return;
      if (ev.error) {
        setDl(null);
        toast(ti('bgFailed', { err: ev.error }));
      } else if (ev.done) {
        setDl(null);
        toast(ti('bgDownloaded'));
        refreshBg();
      } else setDl({ got: ev.got, total: ev.total });
    });
  }, [refreshBg]);
  // Fase 1B: the cloud option (Replicate) needs its key.
  const [cloudOk, setCloudOk] = useState(false);
  useEffect(() => {
    void api()
      .photo.cloudConnected()
      .then(setCloudOk)
      .catch(() => setCloudOk(false));
  }, []);
  const modelReady = (m: BgModelId | 'cloud') =>
    m === 'cloud' ? cloudOk : !!bgStatus?.models.find((x) => x.id === m)?.ready;
  const bgReq = useRef<string | null>(null);
  const removeBg = async (m: BgModelId | 'cloud' = bgModel) => {
    if (!dims || bgBusy) return;
    if (maskModel === m) {
      commit({ ...edit, cutout: true });
      return;
    }
    if (m === 'cloud' && !(await confirmDialog(ti('bgCloudAsk')))) return;
    setBgBusy(true);
    try {
      let coverage: number;
      if (m === 'cloud') {
        // The original goes up; the cut-out's alpha comes back as the mask.
        const o = await call({ kind: 'original' });
        if (o.kind !== 'png') throw new Error('worker');
        const id = uid('bg');
        bgReq.current = id;
        const cut = await api().photo.cloudCutout(id, new Uint8Array(o.bytes));
        const bmp = await bitmapOf(cut);
        const s2 = await call({ kind: 'maskFromImage', bitmap: bmp, channel: 'alpha' }, [bmp]);
        if (s2.kind !== 'setMask') throw new Error('worker');
        coverage = s2.coverage;
      } else {
        const r = await call({ kind: 'cutoutInput', model: m });
        if (r.kind !== 'cutoutInput') throw new Error('worker');
        const output = await api().bg.infer(m, r.input);
        const s2 = await call({ kind: 'setMask', output, side: BG_MODELS[m].side }, [
          output.buffer,
        ]);
        if (s2.kind !== 'setMask') throw new Error('worker');
        coverage = s2.coverage;
      }
      setMaskModel(m);
      if (coverage < 0.002) {
        toast(ti('bgNone'));
        return;
      }
      if (format === 'jpg' && !edit.backdrop) {
        setFormat('png');
        toast(ti('bgPng'));
      }
      // A new mask under the same edit: render again even when the edit does not change.
      if (edit.cutout) render(shown, showOriginal, stack);
      else commit({ ...edit, cutout: true });
    } catch (e) {
      if ((e as Error).message !== 'closed')
        toast(ti('bgFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      bgReq.current = null;
      setBgBusy(false);
    }
  };
  /** picker: dragging in the colour picker is one undo step, a swatch click is its own. */
  const setBackdrop = (c: string | null, picker = false) => {
    const { backdrop: _b, ...rest } = edit;
    commit(c ? { ...rest, cutout: true, backdrop: c } : rest, picker ? 'backdrop' : undefined);
  };

  // ------------------------------------------------------------ layers (Fase 1D)
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (selected && !layers.some((l) => l.id === selected)) setSelected(null);
  }, [layers, selected]);
  const changeLayer = useCallback(
    (id: string, patch: Partial<PhotoLayer>, key?: string) =>
      commitStep(
        (s) => ({ ...s, layers: s.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }),
        key,
      ),
    [commitStep],
  );
  const changeBase = (patch: Partial<PhotoBase>, key?: string) =>
    commitStep((s) => ({ ...s, base: { ...s.base, ...patch } }), key);
  /** Puts a picture on a new layer: fitted in the middle, or covering the whole canvas. */
  const addLayer = useCallback(
    async (
      bmp: ImageBitmap,
      name: string,
      place: 'fit' | 'full',
      mask?: { data: Uint8Array; width: number; height: number },
    ): Promise<PhotoLayer | null> => {
      if (layers.length >= MAX_PHOTO_LAYERS) {
        bmp.close();
        toast(ti('layersMax', { n: MAX_PHOTO_LAYERS }));
        return null;
      }
      const id = uid('l');
      const r = await call(
        { kind: 'addSource', srcId: id, bitmap: bmp, ...(mask ? { mask } : {}) },
        [bmp],
      );
      if (r.kind !== 'addSource') throw new Error('worker');
      const rect =
        place === 'full'
          ? { x: 0, y: 0, w: outSize.w, h: outSize.h }
          : fitLayer(r.width, r.height, outSize.w, outSize.h);
      const layer: PhotoLayer = {
        id,
        name: name.trim().slice(0, 60) || ti('layers'),
        visible: true,
        opacity: 1,
        blend: 'normal',
        ...rect,
      };
      commitStep((s) => ({ ...s, layers: [...s.layers, layer] }));
      setSelected(id);
      setSrcRev((n) => n + 1);
      return layer;
    },
    [call, commitStep, layers.length, outSize.w, outSize.h],
  );
  const addFiles = async (files: File[]) => {
    for (const f of files.filter((x) => x.type.startsWith('image/'))) {
      try {
        await addLayer(await createImageBitmap(f), f.name.replace(/\.[^.]+$/, ''), 'fit');
      } catch {
        toast(ti('layerBad'));
      }
    }
  };
  const moveLayer = (id: string, dir: 1 | -1) =>
    commitStep((s) => {
      const i = s.layers.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= s.layers.length) return s;
      const list = [...s.layers];
      [list[i], list[j]] = [list[j]!, list[i]!];
      return { ...s, layers: list };
    });
  const duplicateLayer = (id: string) => {
    const l = layers.find((x) => x.id === id);
    if (!l || layers.length >= MAX_PHOTO_LAYERS) return;
    const copy: PhotoLayer = {
      ...l,
      id: uid('l'),
      src: l.src ?? l.id,
      name: `${l.name} 2`.slice(0, 60),
      x: l.x + 20,
      y: l.y + 20,
    };
    commitStep((s) => {
      const i = s.layers.findIndex((x) => x.id === id);
      const list = [...s.layers];
      list.splice(i + 1, 0, copy);
      return { ...s, layers: list };
    });
    setSelected(copy.id);
  };
  const deleteLayer = (id: string) =>
    commitStep((s) => ({ ...s, layers: s.layers.filter((l) => l.id !== id) }));
  const fitToCanvas = (id: string) => {
    const l = layers.find((x) => x.id === id);
    if (!l) return;
    const k = Math.min(outSize.w / l.w, outSize.h / l.h);
    const w = Math.max(1, Math.round(l.w * k));
    const h = Math.max(1, Math.round(l.h * k));
    changeLayer(id, {
      w,
      h,
      x: Math.round((outSize.w - w) / 2),
      y: Math.round((outSize.h - h) / 2),
    });
  };
  const selLayer = layers.find((l) => l.id === selected) ?? null;
  const layerDrag = useRef<{ px: number; py: number; x: number; y: number; id: string } | null>(
    null,
  );
  const onLayerDown = (e: RPointerEvent) => {
    if (!selLayer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    layerDrag.current = {
      px: e.clientX,
      py: e.clientY,
      x: selLayer.x,
      y: selLayer.y,
      id: selLayer.id,
    };
  };
  const onLayerMove = (e: RPointerEvent) => {
    const d = layerDrag.current;
    if (!d) return;
    const k = outSize.w / Math.max(1, view.w);
    changeLayer(
      d.id,
      { x: Math.round(d.x + (e.clientX - d.px) * k), y: Math.round(d.y + (e.clientY - d.py) * k) },
      `move:${d.id}`,
    );
  };
  const onLayerUp = () => {
    layerDrag.current = null;
  };

  // ------------------------------------------------------------ AI edit and generation (Fase 1C)
  const brushRef = useRef<MaskBrushHandle>(null);
  const [brushOn, setBrushOn] = useState(false);
  const [brushSize, setBrushSize] = useState(40);
  const [erase, setErase] = useState(false);
  const [hasZone, setHasZone] = useState(false);
  const onZone = useCallback((p: boolean) => setHasZone(p), []);
  const [aiBusy, setAiBusy] = useState<'edit' | 'gen' | null>(null);
  const aiReq = useRef<string | null>(null);
  /** A generated file (saved by main in media/generated) as a bitmap. */
  const resultBitmap = async (abs: string): Promise<ImageBitmap> => {
    const rel = relOf(abs);
    if (!rel) throw new Error(abs);
    return bitmapOf(await readAll(rel));
  };
  const aiEdit = async (m: GenModelView, prompt: string, cost: string) => {
    if (!dims || aiBusy) return;
    const ok = await confirmDialog(
      ti('aiAsk', { provider: m.providerName, model: m.label, cost: cost || '?' }),
    );
    if (!ok) return;
    const id = uid('ai');
    aiReq.current = id;
    setAiBusy('edit');
    try {
      // What the user sees now (photo and layers), at most 2048 px: models do not use more.
      const r = await call({
        kind: 'save',
        edit,
        format: 'png',
        quality: 92,
        layers,
        base: baseL,
        maxSide: 2048,
      });
      if (r.kind !== 'save') throw new Error('worker');
      const zone = brushRef.current?.mask() ?? null;
      const zoneCanvas = brushRef.current?.canvas();
      const mask =
        zone && zoneCanvas && m.mask
          ? await providerMaskPng(zoneCanvas, r.width, r.height)
          : undefined;
      const res = await api().media.editImage(
        id,
        { kind: 'image', provider: m.provider, model: m.id, prompt },
        new Uint8Array(r.bytes),
        mask,
      );
      const got = res.paths[0];
      if (!got) throw new Error('—');
      // The result covers the canvas; with a zone, only the zone shows (soft edge).
      const layer = await addLayer(
        await resultBitmap(got),
        `IA: ${prompt}`,
        'full',
        zone ?? undefined,
      );
      brushRef.current?.clear();
      setBrushOn(false);
      if (layer) toast(ti('aiDone', { name: layer.name }));
      for (const w of res.warnings) toast(w);
    } catch (e) {
      if (!/cancel/i.test((e as Error).message ?? ''))
        toast(ti('aiFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      aiReq.current = null;
      setAiBusy(null);
    }
  };
  const aiGenerate = async (m: GenModelView, prompt: string, cost: string) => {
    if (!dims || aiBusy) return;
    const ok = await confirmDialog(
      ti('aiAsk', { provider: m.providerName, model: m.label, cost: cost || '?' }),
    );
    if (!ok) return;
    const id = uid('gen');
    aiReq.current = id;
    setAiBusy('gen');
    try {
      const aspect = nearestAspect(outSize.w, outSize.h);
      const res = await api().media.generate(id, {
        kind: 'image',
        provider: m.provider,
        model: m.id,
        prompt,
        ...(!m.aspects || m.aspects.includes(aspect) ? { aspect } : {}),
      });
      const got = res.paths[0];
      if (!got) throw new Error('—');
      const layer = await addLayer(await resultBitmap(got), `IA: ${prompt}`, 'fit');
      if (layer) toast(ti('aiDone', { name: layer.name }));
    } catch (e) {
      if (!/cancel/i.test((e as Error).message ?? ''))
        toast(ti('aiFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      aiReq.current = null;
      setAiBusy(null);
    }
  };

  // ------------------------------------------------------------ better resolution (Fase 1B)
  const [upProgress, setUpProgress] = useState<{ share: number | null } | null>(null);
  const upReq = useRef<string | null>(null);
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type !== 'photo:progress' || !ev.requestId || ev.requestId !== upReq.current) return;
        setUpProgress({ share: ev.stage ? null : ev.total ? ev.done / ev.total : 0 });
      }),
    [],
  );
  const upscale = async (k: UpscaleFactor, engine: 'local' | 'cloud', faces: boolean) => {
    if (!dims || upProgress) return;
    if (engine === 'cloud' && !(await confirmDialog(ti('upAskCloud')))) return;
    const id = uid('up');
    upReq.current = id;
    setUpProgress({ share: engine === 'cloud' ? null : 0 });
    try {
      const r = await call({ kind: 'save', edit, format: 'png', quality: 92, layers, base: baseL });
      if (r.kind !== 'save') throw new Error('worker');
      const out = await freeFile(upscaledName(path, k));
      const res = await api().photo.upscale(id, new Uint8Array(r.bytes), k, engine, out, faces);
      const name = res.path.split(/[\\/]/).pop() ?? res.path;
      toast(ti('upDone', { name, w: res.width, h: res.height }));
      const rel = relOf(res.path);
      if (rel) void openFile(rel).catch(() => undefined);
    } catch (e) {
      if (!/cancel/i.test((e as Error).message ?? ''))
        toast(ti('upFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      upReq.current = null;
      setUpProgress(null);
    }
  };

  // ------------------------------------------------------------ project (.zimg, Fase 1D)
  const saveProject = async () => {
    if (!dims || busy) return;
    const at = hist.i;
    setBusy(true);
    try {
      const ids = [...new Set(layers.map((l) => l.src ?? l.id))];
      const r = await call({ kind: 'exportProject', ids });
      if (r.kind !== 'exportProject') throw new Error('worker');
      const text = serializePhotoProject({
        base: {
          png: toB64(r.original),
          edit,
          visible: baseL.visible,
          opacity: baseL.opacity,
          ...(edit.cutout && r.mask ? { mask: toB64(r.mask) } : {}),
        },
        layers: layers.map((l) => ({
          name: l.name,
          visible: l.visible,
          opacity: l.opacity,
          blend: l.blend,
          x: l.x,
          y: l.y,
          w: l.w,
          h: l.h,
          png: toB64(r.sources[l.src ?? l.id] ?? new ArrayBuffer(0)),
        })),
      });
      const out = project ? path : await freeFile(projectName(path));
      await api().workspace.writeBytes(out, new TextEncoder().encode(text));
      setSavedIndex(at);
      toast(ti('projectSaved', { name: out.split(/[\\/]/).pop() ?? out }));
    } catch (e) {
      if ((e as Error).message !== 'closed')
        toast(ti('projectFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      setBusy(false);
    }
  };
  // Opening a .zimg: its mask and layers go to the worker, its edit and layers become step 0.
  const projectLoaded = useRef(false);
  useEffect(() => {
    if (!dims || !project || projectLoaded.current) return;
    projectLoaded.current = true;
    void (async () => {
      try {
        if (project.base.mask) {
          const b = await bitmapOf(fromB64(project.base.mask));
          await call({ kind: 'maskFromImage', bitmap: b, channel: 'red' }, [b]);
          setMaskModel('saved');
        }
        const list: PhotoLayer[] = [];
        for (const f of project.layers) {
          const id = uid('l');
          const b = await bitmapOf(fromB64(f.png));
          await call({ kind: 'addSource', srcId: id, bitmap: b }, [b]);
          const { png: _png, ...rest } = f;
          list.push({ ...rest, id });
        }
        setHist({
          list: [
            {
              e: cleanEdit(project.base.edit, dims.w, dims.h),
              layers: list,
              base: { visible: project.base.visible, opacity: project.base.opacity },
            },
          ],
          i: 0,
        });
        setSavedIndex(0);
        setSrcRev((n) => n + 1);
      } catch (e) {
        toast(ti('projectBroken', { err: (e as Error).message ?? String(e) }));
      }
    })();
  }, [dims, project, call]);

  // ------------------------------------------------------------ save
  const save = async (replace: boolean) => {
    if (!dims || busy) return;
    const fmt = replace ? formatOf(path) : format;
    if (!fmt) return;
    if (replace) {
      const name = path.split(/[\\/]/).pop() ?? path;
      const ok = await confirmDialog(ti('replaceAsk', { name }), {
        danger: true,
        okLabel: ti('replaceOk'),
      });
      if (!ok) return;
    }
    const at = hist.i;
    setBusy(true);
    try {
      const out = replace ? path : await freeName(path, fmt);
      // The worker does the full-size pass and the encoding: the window stays responsive.
      const r = await call({ kind: 'save', edit, format: fmt, quality, layers, base: baseL });
      if (r.kind !== 'save') throw new Error('worker');
      await api().workspace.writeBytes(out, new Uint8Array(r.bytes));
      setSavedIndex(at);
      toast(ti('saved', { name: out.split(/[\\/]/).pop() ?? out }));
      if (replace) onReplaced();
      else void openFile(out).catch(() => undefined);
    } catch (e) {
      if ((e as Error).message !== 'closed')
        toast(ti('saveFailed', { err: (e as Error).message ?? String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (dirty && !(await confirmDialog(ti('unsaved')))) return;
    onClose();
  };

  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (
      (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range') ||
      el.tagName === 'SELECT'
    )
      return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      redo();
    } else if (mod && key === 's') {
      e.preventDefault();
      void save(false);
    } else if (e.key === 'Escape' && cropDraft) {
      setCropDraft(null);
    } else if (e.key === 'Enter' && cropDraft) {
      applyCrop();
    } else if (cropDraft && el.tagName !== 'INPUT' && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const s = e.shiftKey ? 10 : 1;
      nudgeCrop(
        e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0,
        e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0,
      );
    } else if (selLayer && !cropDraft && el.tagName !== 'INPUT' && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const st = e.shiftKey ? 10 : 1;
      changeLayer(
        selLayer.id,
        {
          x: selLayer.x + (e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0),
          y: selLayer.y + (e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0),
        },
        `move:${selLayer.id}`,
      );
    } else if (!mod && key === 'c' && !cropDraft && dims) {
      startCrop();
    }
  };

  // ------------------------------------------------------------ view
  const cropKeysId = useId();
  if (error)
    return (
      <PanelState
        kind="error"
        message={error}
        onRetry={() => {
          setError(null);
          setDims(null);
          setDrawn(false);
          setAttempt((n) => n + 1);
        }}
      />
    );
  if (!url) return <PanelState kind="empty" icon={<Icon name="image" />} title={ti('noImage')} />;
  const slider = (k: AdjustKey | FilterKey | 'straighten', disabled = !!cropDraft) => {
    const [min, max, step] = RANGES[k];
    const v = edit[k] ?? 0;
    const shownVal =
      k === 'exposure'
        ? v.toFixed(2)
        : k === 'straighten'
          ? `${v.toFixed(1)}°`
          : Math.round(v * 10) / 10;
    return (
      <label
        className="ie-slider"
        key={k}
        title={ti('resetHint')}
        onDoubleClick={() => commit({ ...edit, [k]: 0 })}
      >
        <span className="ie-slider-name">{ti(k as KeyImg)}</span>
        <span className={`ie-slider-val${v ? ' set' : ''}`}>{shownVal}</span>
        <Input
          type="range"
          min={min}
          max={max}
          step={step}
          value={v}
          disabled={disabled}
          className={min < 0 ? 'centered' : ''}
          onChange={(e) => commit({ ...edit, [k]: Number(e.target.value) }, k)}
        />
      </label>
    );
  };
  const sectionSet = (keys: readonly (AdjustKey | FilterKey)[]) =>
    keys.some((k) => edit[k] !== undefined);
  const clearKeys = (keys: readonly (AdjustKey | FilterKey)[]) => {
    const next = { ...edit };
    for (const k of keys) delete next[k];
    commit(next);
  };
  const sectionHead = (title: string, keys: readonly (AdjustKey | FilterKey)[]) => (
    <h4>
      {title}
      {sectionSet(keys) && !cropDraft && (
        <Button size="sm" variant="ghost" className="ie-mini" onClick={() => clearKeys(keys)}>
          {ti('sectionReset')}
        </Button>
      )}
    </h4>
  );
  const ready = !!dims;

  return (
    <div
      className="image-editor"
      tabIndex={0}
      onKeyDown={onKey}
      aria-describedby={cropDraft ? cropKeysId : undefined}
    >
      <div className="image-tools">
        <IconButton icon="↶" aria-label={ti('undo')} onClick={undo} disabled={hist.i === 0} />
        <IconButton
          icon="↷"
          aria-label={ti('redo')}
          onClick={redo}
          disabled={hist.i >= hist.list.length - 1}
        />
        <Button onClick={() => commit({})} disabled={isIdentity(edit)}>
          {ti('reset')}
        </Button>
        <Button
          title={ti('compare')}
          disabled={!ready || !!cropDraft}
          onPointerDown={() => setShowOriginal(true)}
          onPointerUp={() => setShowOriginal(false)}
          onPointerLeave={() => setShowOriginal(false)}
        >
          {ti('original')}
        </Button>
        <Button
          title={ti('autoHint')}
          disabled={!ready || !!cropDraft}
          onClick={() => void auto()}
          start={<Icon name="sparkle" size={14} />}
        >
          {ti('auto')}
        </Button>
        <span className="viewer-dim">{ti('sizeNow', { w: outSize.w, h: outSize.h })}</span>
        <div className="spacer" />
        {busy && <span className="viewer-dim">{ti('saving')}</span>}
        <Button onClick={() => void close()}>{ti('close')}</Button>
      </div>
      <p id={cropKeysId} className="ui-sr-only">
        {ti('cropKeys')}
      </p>
      <div className="ie-body">
        <div
          className="ie-stage"
          ref={stageRef}
          // Fase 1D: pictures dropped on the photo become layers.
          onDragOver={(e) => {
            if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = [...e.dataTransfer.files];
            if (!files.length || !ready) return;
            e.preventDefault();
            e.stopPropagation();
            void addFiles(files);
          }}
        >
          {!ready && <PanelState kind="loading" label={ti('loading')} className="ie-loading" />}
          <div
            className="ie-canvas-wrap"
            style={{ width: view.w, height: view.h, display: ready && drawn ? undefined : 'none' }}
          >
            {/* F6.4.4: the picture is named by its file (and says when the original shows). */}
            <canvas
              ref={canvasRef}
              style={{ width: view.w, height: view.h }}
              role="img"
              aria-label={ti(showOriginal ? 'canvasNameOriginal' : 'canvasName', {
                name: path.split(/[\\/]/).pop() ?? path,
              })}
            />
            {cropDraft && !showOriginal && (
              <div
                className="ie-crop-layer"
                onPointerDown={onCropDown}
                onPointerMove={onCropMove}
                onPointerUp={onCropUp}
                onPointerCancel={onCropUp}
              >
                <div
                  className="ie-crop-box"
                  style={{
                    left: `${(cropDraft.x / oriented.w) * 100}%`,
                    top: `${(cropDraft.y / oriented.h) * 100}%`,
                    width: `${(cropDraft.w / oriented.w) * 100}%`,
                    height: `${(cropDraft.h / oriented.h) * 100}%`,
                  }}
                >
                  <span className="ie-crop-size">
                    {Math.round(cropDraft.w)} × {Math.round(cropDraft.h)}
                  </span>
                  {EDGES.map((d) => (
                    <span key={d} className={`ie-h ie-h-${d}`} data-edge={d} />
                  ))}
                </div>
              </div>
            )}
            {selLayer && !cropDraft && !brushOn && !showOriginal && (
              <div
                className="ie-layer-move"
                onPointerDown={onLayerDown}
                onPointerMove={onLayerMove}
                onPointerUp={onLayerUp}
                onPointerCancel={onLayerUp}
              >
                <div
                  className="ie-layer-box"
                  style={{
                    left: `${(selLayer.x / outSize.w) * 100}%`,
                    top: `${(selLayer.y / outSize.h) * 100}%`,
                    width: `${(selLayer.w / outSize.w) * 100}%`,
                    height: `${(selLayer.h / outSize.h) * 100}%`,
                  }}
                />
              </div>
            )}
            {(brushOn || hasZone) && !cropDraft && !showOriginal && px.w > 0 && (
              <div className={`ie-mask-wrap${brushOn ? ' on' : ''}`}>
                <MaskBrush
                  ref={brushRef}
                  width={px.w}
                  height={px.h}
                  viewW={view.w}
                  viewH={view.h}
                  size={brushSize}
                  erase={erase}
                  onChange={onZone}
                  label={ti('aiZoneLabel')}
                />
              </div>
            )}
          </div>
        </div>
        <aside className="ie-side">
          <section>
            <canvas
              ref={histRef}
              className="ie-hist"
              width={256}
              height={70}
              role="img"
              aria-label={ti('histogram')}
            />
          </section>
          <LayersPanel
            layers={layers}
            base={baseL}
            selected={selected}
            disabled={!ready || !!cropDraft}
            onSelect={setSelected}
            onChange={changeLayer}
            onBase={changeBase}
            onMove={moveLayer}
            onDuplicate={duplicateLayer}
            onDelete={deleteLayer}
            onFit={fitToCanvas}
            onAddFiles={(f) => void addFiles(f)}
          />
          <section>
            <h4>{ti('geometry')}</h4>
            <div className="ie-row">
              <IconButton
                icon="⟲"
                aria-label={ti('rotateLeft')}
                size="sm"
                variant="secondary"
                disabled={!!cropDraft}
                onClick={() => commit(rotateEdit(edit, W, H, -1))}
              />
              <IconButton
                icon="⟳"
                aria-label={ti('rotateRight')}
                size="sm"
                variant="secondary"
                disabled={!!cropDraft}
                onClick={() => commit(rotateEdit(edit, W, H, 1))}
              />
              <IconButton
                icon="⇋"
                aria-label={ti('flipH')}
                size="sm"
                variant="secondary"
                disabled={!!cropDraft}
                onClick={() => commit(flipEdit(edit, W, H, 'h'))}
              />
              <IconButton
                icon="⇵"
                aria-label={ti('flipV')}
                size="sm"
                variant="secondary"
                disabled={!!cropDraft}
                onClick={() => commit(flipEdit(edit, W, H, 'v'))}
              />
              {!cropDraft && (
                <Button size="sm" onClick={startCrop} disabled={!ready} title={ti('cropKey')}>
                  {ti('crop')}
                </Button>
              )}
            </div>
            {slider('straighten', false)}
            {cropDraft && (
              <>
                <p className="ie-hint">{ti('cropHint')}</p>
                <div className="ie-row ie-wrap">
                  {ASPECTS.map((a) => (
                    <Button
                      key={a.id}
                      size="sm"
                      variant={aspect === a.id ? 'primary' : 'secondary'}
                      pressed={aspect === a.id}
                      onClick={() => pickAspect(a.id)}
                    >
                      {a.ratio ? a.label : ti('free')}
                    </Button>
                  ))}
                </div>
                <div className="ie-row">
                  <Button size="sm" variant="primary" onClick={applyCrop}>
                    {ti('cropApply')}
                  </Button>
                  <Button size="sm" onClick={() => setCropDraft(null)}>
                    {ti('cropCancel')}
                  </Button>
                </div>
              </>
            )}
            {edit.crop && !cropDraft && (
              <div className="ie-row">
                <Button
                  size="sm"
                  onClick={() => {
                    const { crop: _c, resize: _r, ...rest } = edit;
                    commit(rest);
                  }}
                >
                  {ti('cropClear')}
                </Button>
              </div>
            )}
          </section>
          <section>
            <h4>{ti('size')}</h4>
            <div className="ie-row">
              <Field label={ti('width')} className="ie-num">
                <Input
                  type="number"
                  min={1}
                  max={MAX_SIDE}
                  value={sizeW}
                  onChange={(e) => typeW(e.target.value)}
                />
              </Field>
              <Field label={ti('height')} className="ie-num">
                <Input
                  type="number"
                  min={1}
                  max={MAX_SIDE}
                  value={sizeH}
                  onChange={(e) => typeH(e.target.value)}
                />
              </Field>
            </div>
            <div className="ie-row">
              <Checkbox
                className="ie-check"
                label={ti('keepRatio')}
                checked={lock}
                onChange={(e) => setLock(e.target.checked)}
              />
              <Button size="sm" onClick={() => applySize()} disabled={!!cropDraft}>
                {ti('applySize')}
              </Button>
            </div>
            <div className="ie-row ie-wrap">
              {[0.25, 0.5, 0.75].map((k) => (
                <Button size="sm" key={k} disabled={!!cropDraft} onClick={() => applySize(k)}>
                  {k * 100}%
                </Button>
              ))}
              {edit.resize && (
                <Button
                  size="sm"
                  disabled={!!cropDraft}
                  onClick={() => {
                    const { resize: _r, ...rest } = edit;
                    commit(rest);
                  }}
                >
                  {ti('sizeClear')}
                </Button>
              )}
            </div>
          </section>
          <section className="ie-bg">
            <h4>{ti('bg')}</h4>
            {bgStatus && !bgStatus.available ? (
              <p className="ie-hint">{ti('bgUnavailable')}</p>
            ) : (
              <>
                <div className="ie-row ie-wrap" role="radiogroup" {...bgKeys} aria-label={ti('bg')}>
                  {(['fast', 'precise', 'cloud'] as const).map((m) => (
                    <Button
                      key={m}
                      size="sm"
                      role="radio"
                      aria-checked={bgModel === m}
                      variant={bgModel === m ? 'primary' : 'secondary'}
                      title={ti(
                        m === 'fast'
                          ? 'bgFastHint'
                          : m === 'precise'
                            ? 'bgPreciseHint'
                            : 'bgCloudHint',
                      )}
                      onClick={() => setBgModel(m)}
                    >
                      {ti(m === 'fast' ? 'bgFast' : m === 'precise' ? 'bgPrecise' : 'bgCloud')}
                    </Button>
                  ))}
                </div>
                {bgModel === 'cloud' && !cloudOk && (
                  <p className="ie-hint">{ti('cloudNeedsKey')}</p>
                )}
                {bgModel !== 'cloud' && !modelReady(bgModel) && bgStatus && (
                  <div className="ie-row ie-wrap">
                    {dl ? (
                      <>
                        <ProgressBar
                          className="ie-progress"
                          value={dl.total ? dl.got / dl.total : null}
                          label={ti('bgDownloading', {
                            pct: Math.floor((dl.got / dl.total) * 100),
                          })}
                        />
                        <span className="viewer-dim">
                          {ti('bgDownloading', { pct: Math.floor((dl.got / dl.total) * 100) })}
                        </span>
                        <Button size="sm" onClick={() => void api().bg.cancelDownload(bgModel)}>
                          {ti('bgCancel')}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => {
                          setDl({ got: 0, total: BG_MODELS[bgModel].bytes });
                          void api().bg.download(bgModel);
                        }}
                      >
                        {ti('bgDownload', {
                          name: ti(bgModel === 'fast' ? 'bgFast' : 'bgPrecise').toLowerCase(),
                          mb: Math.max(1, Math.round(BG_MODELS[bgModel].bytes / 1e6)),
                        })}
                      </Button>
                    )}
                  </div>
                )}
                <div className="ie-row ie-wrap">
                  {!edit.cutout ? (
                    <Button
                      size="sm"
                      variant="primary"
                      title={ti('bgRemoveHint')}
                      disabled={!ready || !!cropDraft || !modelReady(bgModel)}
                      loading={bgBusy}
                      start={<Icon name="scissors" size={14} />}
                      onClick={() => void removeBg()}
                    >
                      {bgBusy ? ti('bgWorking') : ti('bgRemove')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        disabled={!!cropDraft}
                        onClick={() => commit({ ...withoutCutout(edit) })}
                      >
                        {ti('bgRestore')}
                      </Button>
                      {maskModel !== bgModel && (
                        <Button
                          size="sm"
                          disabled={!ready || !!cropDraft || !modelReady(bgModel)}
                          loading={bgBusy}
                          onClick={() => void removeBg()}
                        >
                          {bgBusy ? ti('bgWorking') : ti('bgRedo')}
                        </Button>
                      )}
                    </>
                  )}
                </div>
                {edit.cutout && (
                  <div
                    className="ie-row ie-wrap ie-backdrops"
                    role="radiogroup"
                    {...backdropKeys}
                    aria-label={ti('bgBehind')}
                  >
                    <span className="viewer-dim">{ti('bgBehind')}</span>
                    {[
                      { c: null, label: ti('bgTransparent') },
                      { c: '#ffffff', label: ti('bgWhite') },
                      { c: '#000000', label: ti('bgBlack') },
                    ].map((o) => (
                      <IconButton
                        key={o.label}
                        icon={null}
                        role="radio"
                        aria-checked={(edit.backdrop ?? null) === o.c}
                        className={`ie-swatch${(edit.backdrop ?? null) === o.c ? ' on' : ''}${o.c ? '' : ' clear'}`}
                        style={o.c ? { background: o.c } : undefined}
                        aria-label={o.label}
                        disabled={!!cropDraft}
                        onClick={() => setBackdrop(o.c)}
                      />
                    ))}
                    <label className="ie-swatch-pick" title={ti('bgColor')}>
                      <Input
                        type="color"
                        aria-label={ti('bgColor')}
                        value={edit.backdrop ?? '#3b82f6'}
                        disabled={!!cropDraft}
                        onChange={(e) => setBackdrop(e.target.value, true)}
                      />
                    </label>
                  </div>
                )}
                {!edit.cutout && <p className="ie-hint">{ti('bgRemoveHint')}</p>}
              </>
            )}
          </section>
          <AiPanel
            disabled={!ready || !!cropDraft}
            brushOn={brushOn}
            onBrush={(on) => {
              setBrushOn(on);
              if (on) setSelected(null);
              else setErase(false);
            }}
            brushSize={brushSize}
            onBrushSize={setBrushSize}
            erase={erase}
            onErase={setErase}
            hasZone={hasZone}
            onClearZone={() => brushRef.current?.clear()}
            busy={aiBusy}
            onEdit={(m, p, c) => void aiEdit(m, p, c)}
            onGenerate={(m, p, c) => void aiGenerate(m, p, c)}
            onCancel={() => aiReq.current && void api().media.abort(aiReq.current)}
          />
          <UpscalePanel
            disabled={!ready || !!cropDraft}
            outW={outSize.w}
            outH={outSize.h}
            progress={upProgress}
            onRun={(k, e, f) => void upscale(k, e, f)}
            onCancel={() => upReq.current && void api().photo.abort(upReq.current)}
          />
          <section>
            <h4>{ti('presets')}</h4>
            <div className="ie-row ie-wrap">
              {IMAGE_PRESETS.map((p) => (
                <Button
                  key={p.id}
                  size="sm"
                  disabled={!!cropDraft}
                  onClick={() => commit({ ...geometryOnly(edit), ...p.edit })}
                >
                  {ti(`p_${p.id}` as KeyImg)}
                </Button>
              ))}
            </div>
          </section>
          <section>
            {sectionHead(ti('light'), LIGHT_KEYS)}
            {LIGHT_KEYS.map((k) => slider(k))}
          </section>
          <section>
            {sectionHead(ti('color'), COLOR_KEYS)}
            {COLOR_KEYS.map((k) => slider(k))}
          </section>
          <section>
            {sectionHead(ti('filters'), FILTER_KEYS)}
            {FILTER_KEYS.map((k) => slider(k))}
          </section>
          <section>
            <h4>{ti('save')}</h4>
            <div className="ie-row">
              <Field label={ti('format')} className="ie-num">
                <Select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as ImageFormat)}
                  options={IMAGE_FORMATS.map((f) => ({ value: f, label: f.toUpperCase() }))}
                />
              </Field>
              {format !== 'png' && (
                <Field label={ti('quality')} className="ie-num">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={quality}
                    onChange={(e) =>
                      setQuality(Math.max(1, Math.min(100, Number(e.target.value) || 92)))
                    }
                  />
                </Field>
              )}
            </div>
            {format === 'jpg' && <p className="ie-hint">{ti('jpgNoAlpha')}</p>}
            <div className="ie-row ie-wrap">
              <Button
                size="sm"
                variant="primary"
                disabled={busy || !ready || !!cropDraft}
                title={ti('saveCopyHint', {
                  name: editedName(path.split(/[\\/]/).pop() ?? path, format),
                })}
                onClick={() => void save(false)}
              >
                {ti('saveCopy')}
              </Button>
              <Button
                size="sm"
                disabled={busy || !ready || !!cropDraft || !formatOf(path) || plain}
                onClick={() => void save(true)}
              >
                {ti('replace')}
              </Button>
              <Button
                size="sm"
                disabled={busy || !ready || !!cropDraft}
                title={ti('projectSaveHint')}
                start={<Icon name="layers" size={14} />}
                onClick={() => void saveProject()}
              >
                {ti('projectSave')}
              </Button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
