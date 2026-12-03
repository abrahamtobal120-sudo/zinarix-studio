import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ToolDefinition } from '@omni/shared';
import {
  EDITABLE_EXT,
  MAX_SIDE,
  applyEdit,
  cleanEdit,
  describeEdit,
  editedName,
  flattenOnWhite,
  formatOf,
  autoEdit,
  aiEditedName,
  featherMask,
  isIdentity,
  maskFromBox,
  mergeByMask,
  outputSize,
  providerMask,
  resizeImage,
  type ImageFormat,
  type Rgba,
} from '../../shared/imageEdit.js';
import { formatEstimate } from '../../shared/mediaGen.js';
import type { GenModelView, GenRequest } from '../../shared/mediaGen.js';
import { CLOUD_IMAGE_MODELS } from '../../shared/imageCloud.js';
import {
  isUpscaleFactor,
  upscaleIssue,
  upscaledName,
  type UpscaleFactor,
} from '../../shared/upscale.js';
import type { ImageCloudService } from './imageCloud.js';
import type { MediaService } from './media.js';
import type { UpscaleService } from './upscale.js';
import {
  BG_MODELS,
  applyMask,
  contentBox,
  fillBackdrop,
  isBgModelId,
  maskCoverage,
  parseHex,
} from '../../shared/bgRemove.js';
import type { BgRemoveService } from './bgRemove.js';
import type { ComputerShot } from '../computer/computerTools.js';
import type { SystemPreview } from '../system.js';

/**
 * Fase 1A (plan de funciones): the agent edits pictures of the project with the same pure
 * functions as the image editor (shared/imageEdit.ts). FFmpeg (bundled for Video Studio)
 * decodes the file to raw RGBA and encodes the result, so PNG, JPEG, WebP and BMP all work
 * without a native image library. Reading is free; writing a file is approved with a summary.
 */

/** Pictures bigger than this on disk are refused (the decode would need gigabytes). */
const MAX_FILE = 200 * 1024 * 1024;

export class ImageService {
  /** Fase 1B: background removal on this PC (set by main.ts). */
  bg?: BgRemoveService;
  /** Fase 1B: "Mejorar resolución" on this PC (Real-ESRGAN). */
  sr?: UpscaleService;
  /** Fase 1B: the cloud option (Replicate) for background removal and upscaling. */
  cloud?: ImageCloudService;
  /** Fase 1C: the image models that edit a picture from a description (edit_image). */
  media?: MediaService;

  constructor(private readonly ffmpegPath: () => string | null) {}

  /** RGBA → PNG bytes (for the small pictures the agent gets back). */
  async png(img: Rgba, signal?: AbortSignal): Promise<Buffer> {
    const { out } = await runFfmpeg(
      this.ffmpeg(),
      [
        '-hide_banner',
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${img.width}x${img.height}`,
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength),
      signal,
    );
    return out;
  }

  private ffmpeg(): string {
    const f = this.ffmpegPath();
    if (!f) throw new Error('FFmpeg is not available, and the image tools need it.');
    return f;
  }

  /** Decodes the first frame of a picture to RGBA. */
  async decode(abs: string, signal?: AbortSignal): Promise<Rgba> {
    const st = await stat(abs);
    if (!st.isFile()) throw new Error('Not a file.');
    if (st.size > MAX_FILE) throw new Error('The picture is too large to edit.');
    const { out, err } = await runFfmpeg(
      this.ffmpeg(),
      [
        '-hide_banner',
        '-nostdin',
        '-i',
        abs,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        'pipe:1',
      ],
      null,
      signal,
    );
    const size = parseSize(err);
    if (!size) throw new Error('FFmpeg did not report the size of the picture.');
    if (size.w > MAX_SIDE || size.h > MAX_SIDE)
      throw new Error(`The picture is larger than ${MAX_SIDE} px on a side.`);
    if (out.length !== size.w * size.h * 4) throw new Error('The picture could not be decoded.');
    return {
      width: size.w,
      height: size.h,
      data: new Uint8ClampedArray(out.buffer, out.byteOffset, out.length),
    };
  }

  /** Encodes RGBA to a file (format from the extension, quality 1–100 for JPEG / WebP). */
  async encode(img: Rgba, abs: string, quality = 92, signal?: AbortSignal): Promise<void> {
    const format = formatOf(abs);
    if (!format) throw new Error('Only .png, .jpg and .webp can be written.');
    const src = format === 'jpg' ? flattenOnWhite(img) : img;
    const q = Math.max(1, Math.min(100, Math.round(quality)));
    const codec: Record<ImageFormat, string[]> = {
      png: ['-c:v', 'png', '-pix_fmt', 'rgba'],
      // -q:v 2 (best) … 31 (worst).
      jpg: [
        '-c:v',
        'mjpeg',
        '-pix_fmt',
        'yuvj444p',
        '-q:v',
        String(Math.round(2 + ((100 - q) / 100) * 29)),
      ],
      webp: ['-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', String(q)],
    };
    await mkdir(dirname(abs), { recursive: true });
    await runFfmpeg(
      this.ffmpeg(),
      [
        '-hide_banner',
        '-v',
        'error',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        `${src.width}x${src.height}`,
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        ...codec[format],
        '-update',
        '1',
        '-y',
        abs,
      ],
      Buffer.from(src.data.buffer, src.data.byteOffset, src.data.byteLength),
      signal,
    );
  }
}

/** "Stream #0:0: Video: png, rgba(pc), 640x480, 25 fps" → 640 × 480. */
export function parseSize(stderr: string): { w: number; h: number } | null {
  for (const line of stderr.split('\n')) {
    if (!/Stream #\d+:\d+.*Video:/.test(line)) continue;
    const m = /[,\s](\d{1,5})x(\d{1,5})[\s,[]/.exec(`${line} `);
    if (m) return { w: Number(m[1]), h: Number(m[2]) };
  }
  return null;
}

function runFfmpeg(
  bin: string,
  args: string[],
  input: Buffer | null,
  signal?: AbortSignal,
): Promise<{ out: Buffer; err: string }> {
  return new Promise((done, fail) => {
    const p = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 120_000);
    const abort = () => p.kill('SIGKILL');
    signal?.addEventListener('abort', abort, { once: true });
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-16_000)));
    p.stdin.on('error', () => {}); // FFmpeg may close stdin early on a bad file
    p.on('error', (e) => (clearTimeout(timer), fail(e)));
    p.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return fail(new Error('Canceled.'));
      if (code === 0) done({ out: Buffer.concat(out), err });
      else fail(new Error(err.trim().split('\n').slice(-3).join('\n') || `ffmpeg exit ${code}`));
    });
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

// ------------------------------------------------------------------- agent tools

const n = (description: string, minimum: number, maximum: number) => ({
  type: 'number',
  minimum,
  maximum,
  description,
});

export const IMAGE_TOOLS: ToolDefinition[] = [
  {
    name: 'image_info',
    description:
      'Size (width × height in pixels), format and file size of a picture of the project (png, jpg, webp, bmp). Call it before image_edit to pick crop coordinates.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Path of the picture in the project' } },
      required: ['path'],
    },
  },
  {
    name: 'image_edit',
    description:
      'Edit a picture of the project and save the result: rotate, flip, straighten, crop, resize, exposure, brightness, contrast, highlights, shadows, temperature, hue, saturation, vibrance, black & white, sepia, blur, sharpen, vignette. Applied in that order to the original. auto=true measures the picture and fixes light and colour by itself (other values given are added on top). By default saves a copy next to it ("name-editada.ext"); "out" picks the path (.png, .jpg or .webp) and may be the same file to replace it. The user approves each call.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Picture to edit (png, jpg, webp or bmp)' },
        out: { type: 'string', description: 'Where to save (optional, .png / .jpg / .webp)' },
        rotate: { type: 'integer', enum: [0, 90, 180, 270], description: 'Clockwise degrees' },
        flipH: { type: 'boolean', description: 'Mirror left ↔ right' },
        flipV: { type: 'boolean', description: 'Mirror top ↔ bottom' },
        straighten: n(
          'Small turn to level a horizon, degrees -45…45 (clockwise +); zooms in so no corner is empty, size unchanged',
          -45,
          45,
        ),
        auto: {
          type: 'boolean',
          description: 'Automatic fix of contrast, brightness, colour cast and vibrance',
        },
        crop: {
          type: 'object',
          description: 'Box to keep, in pixels of the rotated picture: x, y (top-left), w, h',
          properties: {
            x: { type: 'integer', minimum: 0 },
            y: { type: 'integer', minimum: 0 },
            w: { type: 'integer', minimum: 1 },
            h: { type: 'integer', minimum: 1 },
          },
          required: ['x', 'y', 'w', 'h'],
        },
        width: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_SIDE,
          description: 'Final width in pixels (keeps the proportion when height is left out)',
        },
        height: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_SIDE,
          description: 'Final height in pixels (keeps the proportion when width is left out)',
        },
        exposure: n('Stops, -3…3', -3, 3),
        brightness: n('-100…100', -100, 100),
        contrast: n('-100…100', -100, 100),
        highlights: n(
          'Only the bright parts: − recovers a burnt sky, + brightens, -100…100',
          -100,
          100,
        ),
        shadows: n('Only the dark parts: + lifts them, − deepens them, -100…100', -100, 100),
        hue: n('Turn all colours, degrees -180…180', -180, 180),
        vibrance: n('Saturation that spares strong colours and skin, -100…100', -100, 100),
        saturation: n('-100 (grey)…100', -100, 100),
        temperature: n('Cool (−) or warm (+), -100…100', -100, 100),
        grayscale: n('Black & white, 0…100 %', 0, 100),
        sepia: n('0…100 %', 0, 100),
        blur: n('Radius in pixels, 0…50', 0, 50),
        sharpen: n('0…100', 0, 100),
        vignette: n('Darker (+) or lighter (−) corners, -100…100', -100, 100),
        quality: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'JPEG / WebP quality (default 92)',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'image_remove_bg',
    description:
      'Remove the background of a picture of the project ON THIS PC (free, nothing is uploaded): keeps the main subject (person, animal, product, object) and makes the rest transparent. Saves a PNG next to it ("name-sin-fondo.png") unless "out" says otherwise. model "fast" (default, ~1 s) or "precise" (finer hair and edges, ~3 s; needs a one-time 179 MB download the user starts in the image editor). background "#rrggbb" puts a solid colour behind instead of transparency (then .jpg is allowed). trim=true crops to the subject. You get back a small preview over a checkerboard to check the cut. The user approves each call.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Picture (png, jpg, webp or bmp)' },
        out: { type: 'string', description: 'Where to save (optional; .png keeps transparency)' },
        model: {
          type: 'string',
          enum: ['fast', 'precise', 'cloud'],
          description:
            'Default fast. "cloud" uses Bria RMBG 2.0 on Replicate (best edges; the picture is uploaded and the user’s Replicate account pays)',
        },
        background: {
          type: 'string',
          description: 'Optional solid colour behind the subject, "#rrggbb"',
        },
        trim: { type: 'boolean', description: 'Crop to the subject (with a small margin)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'image_upscale',
    description:
      'Make a picture of the project 2 or 4 times bigger with an AI upscaler that adds detail instead of blur (Real-ESRGAN). engine "local" (default) runs ON THIS PC, free, nothing is uploaded (a few seconds to a few minutes for big pictures); engine "cloud" uses Replicate (the user’s Replicate account pays; the picture is uploaded), stronger on faces with faces=true. Saves a PNG next to it ("name-x2.png" / "name-x4.png") unless "out" says otherwise. The result may be at most 12000 px on a side and 50 megapixels. The user approves each call.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Picture (png, jpg, webp or bmp)' },
        scale: { type: 'integer', enum: [2, 4], description: 'Default 2' },
        out: { type: 'string', description: 'Where to save (optional, .png / .jpg / .webp)' },
        engine: { type: 'string', enum: ['local', 'cloud'], description: 'Default local' },
        faces: { type: 'boolean', description: 'cloud only: also restore faces' },
      },
      required: ['path'],
    },
  },
  {
    name: 'edit_image',
    description:
      'Change a picture of the project from a description with a connected image model that edits ("change the sky to a sunset", "remove the person on the left", "make it look like a watercolour"). "mask" limits the change to a zone: a box {x, y, w, h} in pixels of the picture (see image_info), or the path of a PNG mask of the same size where TRANSPARENT = the zone to change. With a mask, everything outside the zone stays exactly as it was. Saves a PNG next to it ("name-ia.png") unless "out" says otherwise. Costs money on the user’s provider account and the picture is uploaded to it: the user approves each call after seeing the estimated cost. You get back a small preview to check the result.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Picture to change (png, jpg, webp or bmp)' },
        prompt: { type: 'string', description: 'What to change, in plain words' },
        mask: {
          description:
            'Optional zone: {x, y, w, h} in pixels, or the path of a PNG mask (transparent = change)',
          anyOf: [
            { type: 'string' },
            {
              type: 'object',
              properties: {
                x: { type: 'integer', minimum: 0 },
                y: { type: 'integer', minimum: 0 },
                w: { type: 'integer', minimum: 1 },
                h: { type: 'integer', minimum: 1 },
              },
              required: ['x', 'y', 'w', 'h'],
            },
          ],
        },
        out: { type: 'string', description: 'Where to save (optional, .png / .jpg / .webp)' },
        model: {
          type: 'string',
          description:
            'Optional "provider/model" of an image model that edits (e.g. "openai/gpt-image-2"). Omit it to use the first connected one.',
        },
      },
      required: ['path', 'prompt'],
    },
  },
];

export const IMAGE_TOOL_NAMES = new Set(IMAGE_TOOLS.map((t) => t.name));

export const IMAGE_PROMPT_PART =
  '- image_info and image_edit: look at and edit pictures of the project (crop, rotate, straighten, resize, light, colour, filters, vignette, auto fix). image_edit saves a copy unless "out" says otherwise; tell the user the path. image_remove_bg cuts out the subject on this PC (transparent PNG or a solid colour behind; model "cloud" uses Replicate); look at the preview it returns. image_upscale makes a picture 2× or 4× bigger with real detail (on this PC by default). edit_image changes a picture from a description with an AI model (costs money; give a mask box to change only one zone). For pictures that do not exist yet use generate_image.';

/** A path of the project (relative or absolute), refused when it leaves the project. */
export function projectPath(root: string, p: unknown): string {
  if (typeof p !== 'string' || !p.trim()) throw new Error('"path" is required.');
  const abs = isAbsolute(p) ? resolve(p) : resolve(root, p);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel))
    throw new Error('The picture must be inside the open project.');
  return abs;
}

/** Where image_edit writes (and whether it replaces a file). */
function target(
  root: string,
  a: Record<string, unknown>,
): { src: string; out: string; replaces: boolean } {
  const src = projectPath(root, a.path);
  const ext = src.split('.').pop()?.toLowerCase() ?? '';
  if (!EDITABLE_EXT.has(ext))
    throw new Error('Only png, jpg, webp and bmp pictures can be edited.');
  const out =
    typeof a.out === 'string' && a.out.trim()
      ? projectPath(root, a.out)
      : editedName(src, formatOf(src) ?? 'png');
  if (!formatOf(out)) throw new Error('"out" must end in .png, .jpg or .webp.');
  return { src, out, replaces: existsSync(out) };
}

/** "fotos/gato.jpg" → "fotos/gato-sin-fondo.png". */
export function cutoutName(path: string, ext = 'png'): string {
  return path.replace(/(\.[^./\\]+)?$/, `-sin-fondo.${ext}`);
}

function cutoutTarget(
  root: string,
  a: Record<string, unknown>,
): { src: string; out: string; replaces: boolean } {
  const src = projectPath(root, a.path);
  const ext = src.split('.').pop()?.toLowerCase() ?? '';
  if (!EDITABLE_EXT.has(ext))
    throw new Error('Only png, jpg, webp and bmp pictures can be cut out.');
  if (a.background !== undefined && !parseHex(a.background))
    throw new Error('"background" must be a colour like "#ffffff".');
  if (a.model !== undefined && a.model !== 'cloud' && !isBgModelId(a.model))
    throw new Error('"model" must be "fast", "precise" or "cloud".');
  const out =
    typeof a.out === 'string' && a.out.trim() ? projectPath(root, a.out) : cutoutName(src);
  const f = formatOf(out);
  if (!f) throw new Error('"out" must end in .png, .jpg or .webp.');
  if (f === 'jpg' && !parseHex(a.background))
    throw new Error('JPEG has no transparency: save as .png, or give a "background" colour.');
  return { src, out, replaces: existsSync(out) };
}

/** The edit asked for, for a picture of w × h (width / height alone keep the proportion). */
export function editFromArgs(a: Record<string, unknown>, w: number, h: number) {
  const base = cleanEdit({ ...a, resize: undefined }, w, h);
  const size = outputSize(w, h, base);
  const W = typeof a.width === 'number' && a.width > 0 ? a.width : undefined;
  const H = typeof a.height === 'number' && a.height > 0 ? a.height : undefined;
  if (!W && !H) return base;
  const rw = W ?? Math.round((size.w * H!) / size.h);
  const rh = H ?? Math.round((size.h * W!) / size.w);
  return cleanEdit({ ...a, resize: { w: rw, h: rh } }, w, h);
}

const rel = (root: string, p: string) => relative(root, p).replace(/\\/g, '/');

/** Approval card of image_edit (null for image_info: reading needs no approval). */
export function imagePreview(
  name: string,
  a: Record<string, unknown>,
  root: string | undefined,
): SystemPreview | { error: string } | null {
  if (name === 'image_remove_bg') {
    if (!root) return { error: 'No folder is open in the editor.' };
    try {
      const t = cutoutTarget(root, a);
      const cloud = a.model === 'cloud';
      const model = cloud
        ? `${CLOUD_IMAGE_MODELS.removeBg.label} en Replicate`
        : a.model === 'precise'
          ? 'preciso'
          : 'rápido';
      const colour = parseHex(a.background)
        ? `fondo ${String(a.background)}`
        : 'fondo transparente';
      return {
        risk: t.replaces || cloud ? 'high' : 'medium',
        action: `quitar el fondo de ${rel(root, t.src)} → ${rel(root, t.out)}`,
        warning: [
          t.replaces
            ? `Se reemplaza ${rel(root, t.out)} (no se puede deshacer desde el chat).`
            : 'Se guarda una copia nueva; el original no cambia.',
          cloud
            ? 'La foto se sube a Replicate y el uso se cobra a tu cuenta de Replicate.'
            : 'Se hace en esta PC: la foto no se sube.',
        ].join(' '),
        command: `modelo ${model}, ${colour}${a.trim === true ? ', recortar al sujeto' : ''}`,
        path: rel(root, t.out),
        ...(t.replaces || cloud ? {} : { allowKey: 'image_edit:new' }),
      };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }
  if (name === 'image_upscale') {
    if (!root) return { error: 'No folder is open in the editor.' };
    try {
      const t = upscaleTarget(root, a);
      const cloud = a.engine === 'cloud';
      return {
        risk: t.replaces || cloud ? 'high' : 'medium',
        action: `mejorar la resolución ×${t.k} de ${rel(root, t.src)} → ${rel(root, t.out)}`,
        warning: [
          t.replaces
            ? `Se reemplaza ${rel(root, t.out)} (no se puede deshacer desde el chat).`
            : 'Se guarda una copia nueva; el original no cambia.',
          cloud
            ? 'La foto se sube a Replicate y el uso se cobra a tu cuenta de Replicate.'
            : 'Se hace en esta PC: la foto no se sube y no cuesta nada.',
        ].join(' '),
        command: cloud
          ? `${CLOUD_IMAGE_MODELS.upscale.label} en Replicate${a.faces === true ? ', con caras' : ''}`
          : 'Real-ESRGAN en esta PC',
        path: rel(root, t.out),
        ...(t.replaces || cloud ? {} : { allowKey: 'image_edit:new' }),
      };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }
  if (name !== 'image_edit') return null;
  if (!root) return { error: 'No folder is open in the editor.' };
  try {
    const t = target(root, a);
    // The real size is only known after decoding; the card shows what was asked.
    const e = cleanEdit({ ...a, resize: undefined }, MAX_SIDE, MAX_SIDE);
    const size =
      typeof a.width === 'number' || typeof a.height === 'number'
        ? `, tamaño ${a.width ?? 'auto'}×${a.height ?? 'auto'}`
        : '';
    return {
      risk: t.replaces ? 'high' : 'medium',
      action: `editar ${rel(root, t.src)} → ${rel(root, t.out)}`,
      warning: t.replaces
        ? `Se reemplaza ${rel(root, t.out)} (no se puede deshacer desde el chat).`
        : 'Se guarda una copia nueva; el original no cambia.',
      command:
        (a.auto === true ? `ajuste automático${isIdentity(e) ? '' : ', '}` : '') +
        (a.auto === true && isIdentity(e) ? '' : describeEdit(e)) +
        size,
      path: rel(root, t.out),
      // A new file only adds; replacing one is asked every time.
      ...(t.replaces ? {} : { allowKey: 'image_edit:new' }),
    };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

/** Where image_upscale writes, and the factor. */
function upscaleTarget(
  root: string,
  a: Record<string, unknown>,
): { src: string; out: string; replaces: boolean; k: UpscaleFactor } {
  const src = projectPath(root, a.path);
  const ext = src.split('.').pop()?.toLowerCase() ?? '';
  if (!EDITABLE_EXT.has(ext))
    throw new Error('Only png, jpg, webp and bmp pictures can be upscaled.');
  const k = a.scale === undefined ? 2 : a.scale;
  if (!isUpscaleFactor(k)) throw new Error('"scale" must be 2 or 4.');
  if (a.engine !== undefined && a.engine !== 'local' && a.engine !== 'cloud')
    throw new Error('"engine" must be "local" or "cloud".');
  const out =
    typeof a.out === 'string' && a.out.trim() ? projectPath(root, a.out) : upscaledName(src, k);
  if (!formatOf(out)) throw new Error('"out" must end in .png, .jpg or .webp.');
  return { src, out, replaces: existsSync(out), k };
}

/** Where edit_image writes. */
function aiEditTarget(
  root: string,
  a: Record<string, unknown>,
): { src: string; out: string; replaces: boolean } {
  const src = projectPath(root, a.path);
  const ext = src.split('.').pop()?.toLowerCase() ?? '';
  if (!EDITABLE_EXT.has(ext))
    throw new Error('Only png, jpg, webp and bmp pictures can be edited.');
  if (typeof a.prompt !== 'string' || !a.prompt.trim()) throw new Error('"prompt" is required.');
  if (a.prompt.length > 4000) throw new Error('"prompt" is too long (4000 characters at most).');
  const m = a.mask;
  if (m !== undefined && typeof m !== 'string') {
    const b = m as Record<string, unknown> | null;
    if (!b || !['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number'))
      throw new Error('"mask" must be a box {x, y, w, h} or the path of a PNG mask.');
    if (!((b.w as number) >= 1 && (b.h as number) >= 1))
      throw new Error('The mask box must be at least 1 × 1 px.');
  } else if (typeof m === 'string' && !/\.png$/i.test(m)) {
    throw new Error('A mask file must be a .png (transparent = the zone to change).');
  }
  const out =
    typeof a.out === 'string' && a.out.trim() ? projectPath(root, a.out) : aiEditedName(src);
  if (!formatOf(out)) throw new Error('"out" must end in .png, .jpg or .webp.');
  return { src, out, replaces: existsSync(out) };
}

/** The image model edit_image uses: the one asked for, else the first connected that edits. */
export async function editModel(
  media: MediaService,
  asked: unknown,
): Promise<GenModelView | { error: string }> {
  const all = (await media.models()).filter((m) => m.kind === 'image' && m.edit);
  if (typeof asked === 'string' && asked.trim()) {
    const [provider, ...rest] = asked.trim().split('/');
    const m = all.find((x) => x.provider === provider && x.id === rest.join('/'));
    return (
      m ?? {
        error: `"${asked}" is not an image model that edits. Available: ${all.map((x) => `${x.provider}/${x.id}`).join(', ')}.`,
      }
    );
  }
  const m =
    all.find((x) => x.connected && x.priced && x.mask) ??
    all.find((x) => x.connected && x.priced) ??
    all.find((x) => x.connected);
  return (
    m ?? {
      error: `No image model that edits is connected. Ask the user to connect ${[...new Set(all.map((x) => x.providerName))].join(' or ')} in Settings → Providers.`,
    }
  );
}

const editRequest = (m: GenModelView, prompt: string): GenRequest => ({
  kind: 'image',
  provider: m.provider,
  model: m.id,
  prompt: prompt.trim(),
});

/**
 * Approval cards that need to look something up: edit_image shows the model and its estimated
 * cost. The rest go through the synchronous imagePreview.
 */
export async function imagePreviewAsync(
  images: ImageService | undefined,
  name: string,
  a: Record<string, unknown>,
  root: string | undefined,
): Promise<SystemPreview | { error: string } | null> {
  if (name !== 'edit_image') return imagePreview(name, a, root);
  if (!root) return { error: 'No folder is open in the editor.' };
  if (!images?.media) return { error: 'Image models are not available.' };
  try {
    const t = aiEditTarget(root, a);
    const m = await editModel(images.media, a.model);
    if ('error' in m) return { error: m.error };
    const est = images.media.estimate(editRequest(m, String(a.prompt)));
    const zone =
      a.mask === undefined
        ? 'toda la imagen'
        : typeof a.mask === 'string'
          ? `zona de la máscara ${String(a.mask)}`
          : (() => {
              const b = a.mask as { x: number; y: number; w: number; h: number };
              return `solo la zona ${Math.round(b.w)}×${Math.round(b.h)} en (${Math.round(b.x)}, ${Math.round(b.y)})`;
            })();
    return {
      risk: 'high',
      action: `editar con IA ${rel(root, t.src)} → ${rel(root, t.out)} (${m.providerName} · ${m.label})`,
      warning: [
        est.usd === null
          ? `${m.providerName} no publica un precio por imagen para ${m.label}: no se puede estimar el costo.`
          : `Costo estimado: ${formatEstimate(est)}.`,
        `La foto se sube a ${m.providerName} y se cobra a tu cuenta.`,
        t.replaces ? `Se reemplaza ${rel(root, t.out)}.` : 'El original no cambia.',
      ].join(' '),
      command: `${String(a.prompt).trim()} — ${zone}`,
      path: rel(root, t.out),
    };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

export async function runImageTool(
  images: ImageService,
  name: string,
  a: Record<string, unknown>,
  root: string | undefined,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  content: string;
  summary: string;
  image?: ComputerShot;
  changed?: string;
}> {
  if (!root)
    return { ok: false, content: 'No folder is open in the editor.', summary: 'sin carpeta' };
  try {
    if (name === 'image_remove_bg') return await removeBackground(images, a, root, signal);
    if (name === 'image_upscale') return await upscaleTool(images, a, root, signal);
    if (name === 'edit_image') return await editImageTool(images, a, root, signal);
    if (name === 'image_info') {
      const abs = projectPath(root, a.path);
      const st = await stat(abs);
      const img = await images.decode(abs, signal);
      let opaque = true;
      for (let i = 3; i < img.data.length; i += 4)
        if (img.data[i]! < 255) {
          opaque = false;
          break;
        }
      return {
        ok: true,
        content: `${rel(root, abs)}: ${img.width} × ${img.height} px, ${(st.size / 1024).toFixed(1)} KB, ${opaque ? 'no transparency' : 'has transparency'}.`,
        summary: `${img.width}×${img.height}`,
      };
    }
    if (name === 'image_edit') {
      const t = target(root, a);
      const img = await images.decode(t.src, signal);
      let edit = editFromArgs(a, img.width, img.height);
      if (a.auto === true) {
        // The automatic values, with what the call also asked added on top.
        const fix = autoEdit(img);
        const sum: Record<string, unknown> = { ...fix, ...edit };
        for (const [k, v] of Object.entries(fix))
          if (typeof v === 'number' && typeof edit[k as keyof typeof edit] === 'number')
            sum[k] = v + (edit[k as keyof typeof edit] as number);
        edit = cleanEdit(sum, img.width, img.height);
      }
      if (isIdentity(edit) && t.out === t.src)
        return {
          ok: false,
          content: 'Nothing to change: give at least one edit.',
          summary: 'sin cambios',
        };
      const res = applyEdit(img, edit);
      const quality = typeof a.quality === 'number' ? a.quality : 92;
      await images.encode(res, t.out, quality, signal);
      return {
        ok: true,
        content: `Saved ${rel(root, t.out)} (${res.width} × ${res.height} px): ${describeEdit(edit)}.`,
        summary: `${rel(root, t.out)} · ${res.width}×${res.height}`,
      };
    }
    return { ok: false, content: `Unknown image tool ${name}`, summary: 'desconocida' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, content: `Image tool failed: ${msg}`, summary: 'falló' };
  }
}

/** A checkerboard behind transparent pixels, so a preview shows what was cut. */
function overChecker(img: Rgba): Rgba {
  const d = new Uint8ClampedArray(img.data);
  for (let y = 0, p = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++, p += 4) {
      const a = d[p + 3]! / 255;
      const c = ((x >> 3) + (y >> 3)) % 2 ? 204 : 255;
      d[p] = d[p]! * a + c * (1 - a);
      d[p + 1] = d[p + 1]! * a + c * (1 - a);
      d[p + 2] = d[p + 2]! * a + c * (1 - a);
      d[p + 3] = 255;
    }
  return { width: img.width, height: img.height, data: d };
}

/** The part of a picture inside a box (copied). */
function cropBox(img: Rgba, b: { x: number; y: number; w: number; h: number }): Rgba {
  const d = new Uint8ClampedArray(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) {
    const from = ((b.y + y) * img.width + b.x) * 4;
    d.set(img.data.subarray(from, from + b.w * 4), y * b.w * 4);
  }
  return { width: b.w, height: b.h, data: d };
}

async function removeBackground(
  images: ImageService,
  a: Record<string, unknown>,
  root: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  content: string;
  summary: string;
  image?: ComputerShot;
  changed?: string;
}> {
  const t = cutoutTarget(root, a);
  const cloud = a.model === 'cloud';
  const model = cloud ? 'cloud' : a.model === 'precise' ? 'precise' : 'fast';
  const bg = images.bg;
  if (cloud ? !images.cloud : !bg?.available)
    return {
      ok: false,
      content: 'Background removal is not available in this installation.',
      summary: 'no disponible',
    };
  if (!cloud && !bg!.modelPath(model as 'fast' | 'precise'))
    return {
      ok: false,
      content:
        model === 'precise'
          ? `The precise model is not downloaded (${Math.round(BG_MODELS.precise.bytes / 1e6)} MB). Use model "fast", or ask the user to download it once from the image editor ("Quitar fondo" → "Preciso").`
          : 'The fast background model is missing in this installation.',
      summary: 'falta el modelo',
    };
  const img = await images.decode(t.src, signal);
  const t0 = Date.now();
  let mask: Uint8Array;
  if (cloud) {
    const up = await uploadable(images, t.src, img, signal);
    const r = await images.cloud!.run('removeBg', up.bytes, up.mime, {}, signal);
    const cut = await decodeBytes(images, r.bytes, signal);
    const a2 =
      cut.width === img.width && cut.height === img.height
        ? cut
        : resizeImage(cut, img.width, img.height);
    mask = new Uint8Array(img.width * img.height);
    for (let i = 0; i < mask.length; i++) mask[i] = a2.data[i * 4 + 3]!;
  } else {
    mask = await bg!.mask(img, model as 'fast' | 'precise', signal);
  }
  const share = maskCoverage(mask);
  if (share < 0.002)
    return {
      ok: false,
      content: 'No clear subject was found in the picture: nothing was saved.',
      summary: 'sin sujeto',
    };
  let out = applyMask(img, mask);
  if (a.trim === true) {
    const box = contentBox(out, Math.round(Math.max(out.width, out.height) * 0.02));
    if (box) out = cropBox(out, box);
  }
  const colour = parseHex(a.background) ? String(a.background) : null;
  if (colour) out = fillBackdrop(out, colour);
  await images.encode(out, t.out, 92, signal);
  const k = Math.min(1, 512 / Math.max(out.width, out.height));
  const small = k < 1 ? resizeImage(out, out.width * k, out.height * k) : out;
  const png = await images.png(colour ? small : overChecker(small), signal);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  return {
    ok: true,
    content: `Saved ${rel(root, t.out)} (${out.width} × ${out.height} px, ${colour ? `background ${colour}` : 'transparent background'}). The subject covers ${Math.round(share * 100)} % of the original picture. Model ${model}, ${secs} s. The preview shows the result${colour ? '' : ' over a checkerboard (= transparent)'}.`,
    summary: `${rel(root, t.out)} · ${out.width}×${out.height}`,
    changed: t.out,
    image: {
      mediaType: 'image/png',
      data: png.toString('base64'),
      width: small.width,
      height: small.height,
    },
  };
}

type ToolResult = {
  ok: boolean;
  content: string;
  summary: string;
  image?: ComputerShot;
  changed?: string;
};

/** The picture as a provider takes it: the file itself when PNG / JPEG / WebP, else as PNG. */
async function uploadable(
  images: ImageService,
  src: string,
  img: Rgba,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; mime: string }> {
  const f = formatOf(src);
  if (f) {
    const mime = f === 'jpg' ? 'image/jpeg' : f === 'webp' ? 'image/webp' : 'image/png';
    return { bytes: new Uint8Array(await readFile(src)), mime };
  }
  return { bytes: new Uint8Array(await images.png(img, signal)), mime: 'image/png' };
}

/** Decodes picture bytes (a provider's answer) through a temporary file. */
export async function decodeBytes(
  images: ImageService,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<Rgba> {
  const dir = join(tmpdir(), `zinarix-img-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  try {
    const p = join(dir, 'result.bin');
    await writeFile(p, bytes);
    return await images.decode(p, signal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A small preview of a result for the model to look at (512 px at most). */
async function previewOf(
  images: ImageService,
  img: Rgba,
  signal?: AbortSignal,
): Promise<ComputerShot> {
  const k = Math.min(1, 512 / Math.max(img.width, img.height));
  const small = k < 1 ? resizeImage(img, img.width * k, img.height * k) : img;
  const png = await images.png(overChecker(small), signal);
  return {
    mediaType: 'image/png' as const,
    data: png.toString('base64'),
    width: small.width,
    height: small.height,
  };
}

async function upscaleTool(
  images: ImageService,
  a: Record<string, unknown>,
  root: string,
  signal?: AbortSignal,
): Promise<ToolResult> {
  const t = upscaleTarget(root, a);
  const cloud = a.engine === 'cloud';
  const img = await images.decode(t.src, signal);
  const issue = upscaleIssue(img.width, img.height, t.k);
  if (issue) return { ok: false, content: issue, summary: 'demasiado grande' };
  const t0 = Date.now();
  let out: Rgba;
  if (cloud) {
    if (!images.cloud)
      return { ok: false, content: 'The cloud option is not available.', summary: 'no disponible' };
    const up = await uploadable(images, t.src, img, signal);
    const r = await images.cloud.run(
      'upscale',
      up.bytes,
      up.mime,
      { scale: t.k, faces: a.faces === true },
      signal,
    );
    out = await decodeBytes(images, r.bytes, signal);
    // Exactly k × (some models round the size).
    if (out.width !== img.width * t.k || out.height !== img.height * t.k)
      out = resizeImage(out, img.width * t.k, img.height * t.k);
  } else {
    const sr = images.sr;
    if (!sr?.available)
      return {
        ok: false,
        content: 'Upscaling on this PC is not available in this installation. Try engine "cloud".',
        summary: 'no disponible',
      };
    // The weights ship with the app; a build without them downloads them once (4.9 MB).
    if (!sr.status().ready) await sr.download();
    out = await sr.upscale(img, t.k, () => {}, signal);
  }
  await images.encode(out, t.out, 95, signal);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  return {
    ok: true,
    content: `Saved ${rel(root, t.out)}: ${img.width} × ${img.height} → ${out.width} × ${out.height} px (×${t.k}, ${cloud ? `${CLOUD_IMAGE_MODELS.upscale.label} on Replicate` : `Real-ESRGAN on this PC`}, ${secs} s).`,
    summary: `${rel(root, t.out)} · ${out.width}×${out.height}`,
    changed: t.out,
    image: await previewOf(images, out, signal),
  };
}

/** Longest side sent to an image model (bigger pictures cost more and models do not use it). */
const AI_EDIT_SIDE = 2048;

async function editImageTool(
  images: ImageService,
  a: Record<string, unknown>,
  root: string,
  signal?: AbortSignal,
): Promise<ToolResult> {
  const media = images.media;
  if (!media)
    return { ok: false, content: 'Image models are not available.', summary: 'no disponible' };
  const t = aiEditTarget(root, a);
  const m = await editModel(media, a.model);
  if ('error' in m) return { ok: false, content: m.error, summary: 'modelo no disponible' };
  const img = await images.decode(t.src, signal);
  // The zone (255 = change), at the picture's size.
  let zone: Uint8Array | null = null;
  if (typeof a.mask === 'string') {
    const mk = await images.decode(projectPath(root, a.mask), signal);
    const fit =
      mk.width === img.width && mk.height === img.height
        ? mk
        : resizeImage(mk, img.width, img.height);
    zone = new Uint8Array(img.width * img.height);
    for (let i = 0; i < zone.length; i++) zone[i] = fit.data[i * 4 + 3]! < 128 ? 255 : 0;
  } else if (a.mask && typeof a.mask === 'object') {
    zone = maskFromBox(
      img.width,
      img.height,
      a.mask as { x: number; y: number; w: number; h: number },
    );
  }
  if (zone && !zone.some((v) => v > 0))
    return {
      ok: false,
      content: 'The mask is empty: nothing to change.',
      summary: 'máscara vacía',
    };
  const k = Math.min(1, AI_EDIT_SIDE / Math.max(img.width, img.height));
  const sent = k < 1 ? resizeImage(img, img.width * k, img.height * k) : img;
  let maskPng: Uint8Array | undefined;
  if (zone && m.mask) {
    const small =
      k < 1
        ? (() => {
            const g = new Uint8ClampedArray(img.width * img.height * 4);
            for (let i = 0; i < zone!.length; i++) {
              g[i * 4] = g[i * 4 + 1] = g[i * 4 + 2] = zone![i]!;
              g[i * 4 + 3] = 255;
            }
            const r = resizeImage(
              { width: img.width, height: img.height, data: g },
              sent.width,
              sent.height,
            );
            const z = new Uint8Array(sent.width * sent.height);
            for (let i = 0; i < z.length; i++) z[i] = r.data[i * 4]!;
            return z;
          })()
        : zone;
    maskPng = new Uint8Array(
      await images.png(providerMask(small, sent.width, sent.height), signal),
    );
  }
  const req = editRequest(m, String(a.prompt));
  const res = await media.generate(`edit_image:${randomUUID()}`, req, root, () => {}, signal, {
    image: new Uint8Array(await images.png(sent, signal)),
    ...(maskPng ? { mask: maskPng } : {}),
  });
  const got = res.paths[0];
  if (!got) return { ok: false, content: 'The model returned no picture.', summary: 'sin imagen' };
  let edited = await images.decode(got, signal);
  let out: Rgba;
  if (zone) {
    // Only the zone changes; a soft edge so the change blends in.
    const soft = featherMask(
      zone,
      img.width,
      img.height,
      Math.max(1, Math.round(Math.max(img.width, img.height) * 0.004)),
    );
    out = mergeByMask(img, edited, soft);
  } else {
    // Same shape as the original: back to its size; another shape stays as the model made it.
    const same = Math.abs(edited.width / edited.height - img.width / img.height) < 0.02;
    if (same && (edited.width !== img.width || edited.height !== img.height))
      edited = resizeImage(edited, img.width, img.height);
    out = edited;
  }
  await images.encode(out, t.out, 95, signal);
  const notes = res.warnings.length ? ` Notes: ${res.warnings.join(' ')}` : '';
  return {
    ok: true,
    content: `Saved ${rel(root, t.out)} (${out.width} × ${out.height} px) with ${m.provider}/${m.id}${zone ? ', only inside the mask' : ''}. Estimated cost: ${formatEstimate(res.estimate, 'en')}. The model's raw answer is in ${rel(root, got)}. Look at the preview to check it.${notes}`,
    summary: `${rel(root, t.out)} · ${formatEstimate(res.estimate)}`,
    changed: t.out,
    image: await previewOf(images, out, signal),
  };
}
