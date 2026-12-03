/**
 * Fase 1B (plan de funciones): the cloud option for people who want more quality than the
 * models that run on this PC. Background removal and upscaling run on Replicate with the key
 * of the Replicate provider; the picture is uploaded only after the user agrees (the editor
 * asks, the agent's card says it). Pure parts: the models, their input, and the file they give.
 */
import type { InputProps } from './gen3d.js';

export const IMAGE_CLOUD_PROVIDER = 'replicate';
export type CloudImageTask = 'removeBg' | 'upscale';

export interface CloudImageModel {
  id: string;
  label: string;
  source: string;
}

export const CLOUD_IMAGE_MODELS: Record<CloudImageTask, CloudImageModel> = {
  // Bria RMBG 2.0, run by Bria on Replicate (licensed for commercial use through the API).
  removeBg: {
    id: 'bria/remove-background',
    label: 'Bria RMBG 2.0',
    source: 'https://replicate.com/bria/remove-background',
  },
  // Real-ESRGAN x4plus (bigger than the local one), optionally with face restoration.
  upscale: {
    id: 'nightmareai/real-esrgan',
    label: 'Real-ESRGAN x4plus',
    source: 'https://replicate.com/nightmareai/real-esrgan',
  },
};

/** Pictures up to this size are sent (a data URL inside the request). */
export const CLOUD_IMAGE_MAX = 20 * 1024 * 1024;

const IMAGE_FIELDS = ['image', 'input_image', 'image_url', 'img'];
const SCALE_FIELDS = ['scale', 'upscale_factor', 'scale_factor'];
const pick = (props: InputProps, names: string[]) => names.find((n) => props[n] !== undefined);

/**
 * The prediction input for this model's schema. Without a schema (it could not be read), the
 * fields both models take: `image` (and `scale` to upscale).
 */
export function cloudInput(
  props: InputProps | undefined,
  task: CloudImageTask,
  imageDataUrl: string,
  opts: { scale?: number; faces?: boolean } = {},
): Record<string, unknown> {
  const p: InputProps =
    props ?? (task === 'upscale' ? { image: {}, scale: { type: 'number' } } : { image: {} });
  const input: Record<string, unknown> = {};
  const imf = pick(p, IMAGE_FIELDS) ?? 'image';
  input[imf] = imageDataUrl;
  if (task === 'upscale') {
    const sf = pick(p, SCALE_FIELDS);
    if (sf && opts.scale) input[sf] = opts.scale;
    if (p.face_enhance?.type === 'boolean') input.face_enhance = !!opts.faces;
  } else {
    // Keep the picture's own transparency (a logo on a clear background).
    if (p.preserve_alpha?.type === 'boolean') input.preserve_alpha = true;
  }
  return input;
}

const IMAGE_URL = /\.(png|jpe?g|webp)(?:$|[?#])/i;

/** The picture of a prediction output: a URL, a list, or an object holding one. */
export function imageUrlOf(output: unknown): string | null {
  let found: string | null = null;
  let any: string | null = null;
  const walk = (v: unknown, depth: number) => {
    if (found || depth > 4) return;
    if (typeof v === 'string') {
      if (!/^https:\/\//i.test(v)) return;
      any ??= v;
      try {
        if (IMAGE_URL.test(new URL(v).pathname)) found = v;
      } catch {
        /* not a URL */
      }
      return;
    }
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(output, 0);
  return found ?? any;
}
