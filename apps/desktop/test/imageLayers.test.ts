/**
 * Fase 1C–1D (plan de funciones): the pure parts of the photo editor's layers, blend modes,
 * .zimg project file and AI-edit masks (shared/imageEdit.ts and shared/paint.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  cleanLayer,
  compositeLayer,
  featherMask,
  fitLayer,
  flattenLayers,
  maskFromBox,
  mergeByMask,
  parsePhotoProject,
  projectName,
  providerMask,
  serializePhotoProject,
  withMaskAlpha,
  aiEditedName,
  type PhotoLayer,
  type Rgba,
} from '../src/shared/imageEdit.js';
import { BLEND_MODES, blendChannel } from '../src/shared/paint.js';

const solid = (w: number, h: number, rgba: [number, number, number, number]): Rgba => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(rgba, i * 4);
  return { width: w, height: h, data: d };
};
const px = (img: Rgba, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const layer = (over: Partial<PhotoLayer> = {}): PhotoLayer => ({
  id: 'a',
  name: 'A',
  visible: true,
  opacity: 1,
  blend: 'normal',
  x: 0,
  y: 0,
  w: 2,
  h: 2,
  ...over,
});

describe('blend modes as maths (W3C)', () => {
  it('gives the textbook value of each mode', () => {
    expect(blendChannel('normal', 0.2, 0.6)).toBeCloseTo(0.6);
    expect(blendChannel('multiply', 0.5, 0.5)).toBeCloseTo(0.25);
    expect(blendChannel('screen', 0.5, 0.5)).toBeCloseTo(0.75);
    expect(blendChannel('overlay', 0.25, 0.5)).toBeCloseTo(0.25); // 2·b·s
    expect(blendChannel('overlay', 0.75, 0.5)).toBeCloseTo(0.75); // 1 − 2(1−b)(1−s)
    expect(blendChannel('darken', 0.3, 0.7)).toBeCloseTo(0.3);
    expect(blendChannel('lighten', 0.3, 0.7)).toBeCloseTo(0.7);
    expect(blendChannel('color-dodge', 0.5, 0.5)).toBeCloseTo(1);
    expect(blendChannel('color-dodge', 0, 0.9)).toBe(0);
    expect(blendChannel('color-burn', 0.5, 0.5)).toBeCloseTo(0);
    expect(blendChannel('color-burn', 1, 0.1)).toBe(1);
  });
  it('stays inside 0…1 for every mode', () => {
    for (const m of BLEND_MODES)
      for (const b of [0, 0.1, 0.5, 0.9, 1])
        for (const s of [0, 0.1, 0.5, 0.9, 1]) {
          const v = blendChannel(m, b, s);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
  });
});

describe('compositing a layer', () => {
  it('normal, opaque: the layer replaces what is below, only where it lies', () => {
    const dst = solid(4, 4, [0, 0, 255, 255]);
    compositeLayer(dst, solid(2, 2, [255, 0, 0, 255]), 1, 1);
    expect(px(dst, 0, 0)).toEqual([0, 0, 255, 255]);
    expect(px(dst, 1, 1)).toEqual([255, 0, 0, 255]);
    expect(px(dst, 2, 2)).toEqual([255, 0, 0, 255]);
    expect(px(dst, 3, 3)).toEqual([0, 0, 255, 255]);
  });
  it('opacity mixes with what is below', () => {
    const dst = solid(1, 1, [0, 0, 0, 255]);
    compositeLayer(dst, solid(1, 1, [200, 100, 0, 255]), 0, 0, 0.5);
    expect(px(dst, 0, 0)).toEqual([100, 50, 0, 255]);
  });
  it('multiply darkens, screen lightens', () => {
    const a = solid(1, 1, [128, 128, 128, 255]);
    compositeLayer(a, solid(1, 1, [128, 128, 128, 255]), 0, 0, 1, 'multiply');
    expect(px(a, 0, 0)[0]).toBe(64);
    const b = solid(1, 1, [128, 128, 128, 255]);
    compositeLayer(b, solid(1, 1, [128, 128, 128, 255]), 0, 0, 1, 'screen');
    expect(px(b, 0, 0)[0]).toBe(192);
  });
  it('over a transparent backdrop a blend mode acts like normal (W3C weighting)', () => {
    const dst = solid(1, 1, [0, 0, 0, 0]);
    compositeLayer(dst, solid(1, 1, [255, 255, 255, 255]), 0, 0, 1, 'multiply');
    expect(px(dst, 0, 0)).toEqual([255, 255, 255, 255]);
  });
  it('a half-transparent layer pixel over a transparent one keeps half alpha', () => {
    const dst = solid(1, 1, [0, 0, 0, 0]);
    compositeLayer(dst, solid(1, 1, [255, 0, 0, 128]), 0, 0);
    expect(px(dst, 0, 0)).toEqual([255, 0, 0, 128]);
  });
  it('clips a layer that goes past the edges (also negative positions)', () => {
    const dst = solid(3, 3, [0, 0, 0, 255]);
    compositeLayer(dst, solid(3, 3, [9, 9, 9, 255]), -2, -2);
    expect(px(dst, 0, 0)).toEqual([9, 9, 9, 255]);
    expect(px(dst, 1, 0)).toEqual([0, 0, 0, 255]);
    compositeLayer(dst, solid(3, 3, [7, 7, 7, 255]), 5, 5); // fully outside: no-op
    expect(px(dst, 2, 2)).toEqual([0, 0, 0, 255]);
  });
});

describe('flattening the stack', () => {
  const base = solid(4, 2, [0, 0, 255, 255]);
  it('skips hidden layers and draws them in order (bottom to top)', () => {
    const red = { layer: layer({ id: 'r', w: 4, h: 2 }), img: solid(4, 2, [255, 0, 0, 255]) };
    const green = {
      layer: layer({ id: 'g', x: 2, w: 2, h: 2 }),
      img: solid(2, 2, [0, 255, 0, 255]),
    };
    const out = flattenLayers(base, { visible: true, opacity: 1 }, [red, green]);
    expect(px(out, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(out, 3, 1)).toEqual([0, 255, 0, 255]);
    const hidden = flattenLayers(base, { visible: true, opacity: 1 }, [
      { ...red, layer: { ...red.layer, visible: false } },
    ]);
    expect(px(hidden, 0, 0)).toEqual([0, 0, 255, 255]);
    // The input is not changed.
    expect(px(base, 0, 0)).toEqual([0, 0, 255, 255]);
  });
  it('hides or fades the photo layer', () => {
    expect(px(flattenLayers(base, { visible: false, opacity: 1 }, []), 0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(flattenLayers(base, { visible: true, opacity: 0.5 }, []), 0, 0)[3]).toBe(128);
  });
  it('places layers at the preview scale', () => {
    const small = solid(2, 1, [0, 0, 0, 255]);
    const l = { layer: layer({ x: 2, y: 0, w: 2, h: 2 }), img: solid(2, 2, [255, 255, 255, 255]) };
    const out = flattenLayers(small, { visible: true, opacity: 1 }, [l], 0.5);
    expect(px(out, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(out, 1, 0)).toEqual([255, 255, 255, 255]);
  });
});

describe('layer helpers', () => {
  it('fits a picture in the canvas (never enlarged when it fits) or covers it', () => {
    expect(fitLayer(100, 50, 400, 400)).toEqual({ x: 150, y: 175, w: 100, h: 50 });
    expect(fitLayer(800, 400, 400, 400)).toEqual({ x: 0, y: 100, w: 400, h: 200 });
    expect(fitLayer(100, 50, 400, 400, 'cover')).toEqual({ x: -200, y: 0, w: 800, h: 400 });
    expect(fitLayer(10, 10, 30, 20, 'fill')).toEqual({ x: 0, y: 0, w: 30, h: 20 });
  });
  it('cleans untrusted layers', () => {
    expect(cleanLayer(null)).toBeNull();
    expect(cleanLayer({ w: 0, h: 5 })).toBeNull();
    const c = cleanLayer({ name: '  ', opacity: 7, blend: 'nope', x: 1.6, w: 10.2, h: 3 }, 2)!;
    expect(c).toMatchObject({ name: 'Capa 3', opacity: 1, blend: 'normal', x: 2, w: 10, h: 3 });
    expect(c.visible).toBe(true);
  });
  it('names the outputs', () => {
    expect(projectName('fotos/gato.jpg')).toBe('fotos/gato.zimg');
    expect(aiEditedName('fotos/gato.jpg')).toBe('fotos/gato-ia.png');
  });
});

describe('.zimg project file', () => {
  const png = Buffer.from('not-really-a-png').toString('base64');
  it('round-trips the photo, its edit, the mask and the layers', () => {
    const text = serializePhotoProject({
      base: { png, edit: { brightness: 10, cutout: true }, visible: true, opacity: 0.8, mask: png },
      layers: [
        {
          name: 'Logo',
          visible: false,
          opacity: 0.5,
          blend: 'multiply',
          x: -4,
          y: 3,
          w: 20,
          h: 10,
          png,
        },
      ],
    });
    const p = parsePhotoProject(text);
    expect(p.base).toEqual({
      png,
      edit: { brightness: 10, cutout: true },
      visible: true,
      opacity: 0.8,
      mask: png,
    });
    expect(p.layers).toEqual([
      {
        name: 'Logo',
        visible: false,
        opacity: 0.5,
        blend: 'multiply',
        x: -4,
        y: 3,
        w: 20,
        h: 10,
        png,
      },
    ]);
  });
  it('refuses what is not a project and drops broken layers', () => {
    expect(() => parsePhotoProject('{')).toThrow(/JSON/);
    expect(() => parsePhotoProject('{"format":"zinarix-draw"}')).toThrow(/\.zimg/);
    expect(() => parsePhotoProject('{"format":"zinarix-photo","base":{}}')).toThrow(/foto/);
    const p = parsePhotoProject(
      JSON.stringify({
        format: 'zinarix-photo',
        base: { png: `data:image/png;base64,${png}` },
        layers: [{ w: 5, h: 5 }, { w: 5, h: 5, png }, 'x'],
      }),
    );
    expect(p.base.png).toBe(png);
    expect(p.base.edit).toEqual({});
    expect(p.layers).toHaveLength(1);
  });
});

describe('AI edit masks', () => {
  it('a box becomes a mask; the provider mask is transparent there', () => {
    const m = maskFromBox(4, 3, { x: 1, y: 1, w: 2, h: 5 });
    expect(Array.from(m)).toEqual([0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0]);
    const pm = providerMask(m, 4, 3);
    expect(px(pm, 0, 0)[3]).toBe(255);
    expect(px(pm, 1, 1)[3]).toBe(0);
  });
  it('a soft edge keeps the middle and fades the border', () => {
    const m = featherMask(maskFromBox(40, 40, { x: 10, y: 10, w: 20, h: 20 }), 40, 40, 3);
    expect(m[20 * 40 + 20]).toBe(255);
    expect(m[2 * 40 + 2]).toBe(0);
    const edge = m[20 * 40 + 10]!;
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(255);
  });
  it('merges the AI picture only inside the mask, resizing it to the original', () => {
    const orig = solid(4, 4, [0, 0, 255, 255]);
    const ai = solid(8, 8, [255, 0, 0, 255]);
    const out = mergeByMask(orig, ai, maskFromBox(4, 4, { x: 0, y: 0, w: 2, h: 4 }));
    expect(px(out, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(out, 3, 3)).toEqual([0, 0, 255, 255]);
  });
  it('a result layer covers only the zone', () => {
    const l = withMaskAlpha(solid(2, 1, [1, 2, 3, 255]), Uint8Array.from([255, 0]));
    expect(px(l, 0, 0)).toEqual([1, 2, 3, 255]);
    expect(px(l, 1, 0)[3]).toBe(0);
  });
});
