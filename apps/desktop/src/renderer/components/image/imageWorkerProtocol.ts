import type { BgModelId } from '../../../shared/bgRemove';
import type { ImageEdit, ImageFormat, PhotoBase, PhotoLayer } from '../../../shared/imageEdit';

/** Fase 1D: the layers above the photo and the photo layer itself, as the worker draws them. */
export interface LayerStack {
  layers: PhotoLayer[];
  base: PhotoBase;
}

/** Messages between the image editor and its worker (all pixel work runs off the UI thread). */
export type ImageRequest =
  /** The decoded file; the worker keeps the full picture and makes the preview copy. */
  | { kind: 'init'; id: number; bitmap: ImageBitmap; previewSide: number; maxSide: number }
  /** The preview with an edit and the layers (or untouched, to compare), plus its histogram. */
  | ({ kind: 'render'; id: number; edit: ImageEdit; original: boolean } & Partial<LayerStack>)
  /** The "Auto" fix measured on the preview. */
  | { kind: 'auto'; id: number }
  /**
   * The full-size picture with the edit and the layers, encoded. `maxSide` makes it smaller
   * (what is sent to an AI model).
   */
  | ({
      kind: 'save';
      id: number;
      edit: ImageEdit;
      format: ImageFormat;
      quality: number;
      maxSide?: number;
    } & Partial<LayerStack>)
  /** Fase 1B: the background model's input, made from the original picture. */
  | { kind: 'cutoutInput'; id: number; model: BgModelId }
  /** Fase 1B: the model's output; the worker keeps it as the mask (full size and preview). */
  | { kind: 'setMask'; id: number; output: Float32Array; side: number }
  /**
   * Fase 1B/1D: a mask from a picture — the alpha of a cut-out made in the cloud, or the grey
   * mask stored in a .zimg project (red channel).
   */
  | { kind: 'maskFromImage'; id: number; bitmap: ImageBitmap; channel: 'alpha' | 'red' }
  /** Fase 1B: the original picture as PNG (what the cloud background removal gets). */
  | { kind: 'original'; id: number }
  /**
   * Fase 1D: the pixels of a layer, kept under `srcId`. `mask` (0…255, any size) becomes its
   * transparency with a soft edge: an AI edit only covers the zone painted with the brush.
   */
  | {
      kind: 'addSource';
      id: number;
      srcId: string;
      bitmap: ImageBitmap;
      mask?: { data: Uint8Array; width: number; height: number };
    }
  /** Fase 1D: PNGs of the original, the background mask and each layer, for a .zimg project. */
  | { kind: 'exportProject'; id: number; ids: string[] };

export type ImageResponse =
  | { kind: 'init'; id: number; width: number; height: number; scale: number }
  | {
      kind: 'render';
      id: number;
      width: number;
      height: number;
      data: ArrayBuffer;
      /** r, g, b, luminance: 256 counts each. */
      hist: ArrayBuffer;
    }
  | { kind: 'auto'; id: number; edit: ImageEdit }
  | { kind: 'save'; id: number; bytes: ArrayBuffer; width: number; height: number }
  | { kind: 'cutoutInput'; id: number; input: Float32Array }
  | { kind: 'setMask'; id: number; coverage: number }
  | { kind: 'png'; id: number; bytes: ArrayBuffer }
  | { kind: 'addSource'; id: number; width: number; height: number }
  | {
      kind: 'exportProject';
      id: number;
      original: ArrayBuffer;
      mask?: ArrayBuffer;
      sources: Record<string, ArrayBuffer>;
    }
  | { kind: 'error'; id: number; message: string; code?: 'tooBig' };
