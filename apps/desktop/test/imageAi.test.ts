/**
 * Fase 1B–1C (plan de funciones): editing a picture with an AI model (edit_image and the image
 * editor's media:editImage) and the cloud option on Replicate (background removal, upscaling).
 * The providers are fakes behind `fetch`: nothing is sent and nothing is paid.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import type { ProviderConfig } from '@omni/providers';
import { Secret } from '@omni/security';
import type { CatalogEntry } from '@omni/shared';
import { MediaService } from '../src/main/media/media.js';
import { ImageCloudService } from '../src/main/media/imageCloud.js';
import {
  ImageService,
  decodeBytes,
  editModel,
  imagePreview,
  imagePreviewAsync,
  runImageTool,
} from '../src/main/media/imageTools.js';
import { findFfmpeg } from '../src/main/video/video.js';
import { cloudInput, imageUrlOf } from '../src/shared/imageCloud.js';
import type { Rgba } from '../src/shared/imageEdit.js';
import { TOOLS } from '../src/main/agent.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const ffmpeg = findFfmpeg(appRoot).ffmpeg;
const root = mkdtempSync(join(tmpdir(), 'zinarix-ai-img-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

interface Call {
  url: string;
  method: string;
  body?: unknown;
  form?: Map<string, { type: string; bytes: Uint8Array } | string>;
}

/** A fetch that records calls (JSON or multipart bodies) and answers with `handler`. */
function fakeFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const c: Call = { url: String(input), method: init?.method ?? 'GET' };
    if (typeof init?.body === 'string') c.body = JSON.parse(init.body);
    if (init?.body instanceof FormData) {
      c.form = new Map();
      for (const [k, v] of init.body.entries())
        c.form.set(
          k,
          typeof v === 'string'
            ? v
            : { type: v.type, bytes: new Uint8Array(await v.arrayBuffer()) },
        );
    }
    calls.push(c);
    return handler(c);
  }) as typeof fetch;
  return { fetch: f, calls };
}
const json = (v: unknown) =>
  new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });

function cfg(id: string, baseUrl: string, f: typeof fetch): ProviderConfig {
  return {
    entry: {
      id,
      name: id,
      adapter: 'openai-compatible',
      baseUrl,
      auth: { type: 'bearer' },
    } as CatalogEntry,
    baseUrl,
    apiKey: new Secret('sk-test'),
    fetch: f,
    maxRetries: 0,
  };
}

/** The parts of OmniCore the media services use. */
function fakeCore(connected: string[], configs: Record<string, ProviderConfig>): OmniCore {
  return {
    connectedProviders: async () => connected.map((id) => ({ id })),
    provider: (id: string) => ({ name: id === 'openai' ? 'OpenAI' : id }),
    providerConfig: async (id: string) => configs[id]!,
  } as unknown as OmniCore;
}

function solid(w: number, h: number, rgba: [number, number, number, number]): Rgba {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set(rgba, i * 4);
  return { width: w, height: h, data: d };
}
const at = (img: Rgba, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

describe('edit_image and the cloud options: tool list and pure parts', () => {
  it('the agent has the new tools', () => {
    const names = TOOLS.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['edit_image', 'image_upscale', 'image_remove_bg']),
    );
    const bg = TOOLS.find((t) => t.name === 'image_remove_bg')!;
    expect(JSON.stringify(bg.parameters)).toContain('cloud');
  });
  it('builds the Replicate input from the model schema', () => {
    expect(cloudInput(undefined, 'upscale', 'data:x', { scale: 4 })).toEqual({
      image: 'data:x',
      scale: 4,
    });
    expect(
      cloudInput(
        { input_image: {}, upscale_factor: { type: 'integer' }, face_enhance: { type: 'boolean' } },
        'upscale',
        'data:x',
        { scale: 2, faces: true },
      ),
    ).toEqual({ input_image: 'data:x', upscale_factor: 2, face_enhance: true });
    expect(
      cloudInput({ image: {}, preserve_alpha: { type: 'boolean' } }, 'removeBg', 'data:x'),
    ).toEqual({ image: 'data:x', preserve_alpha: true });
  });
  it('finds the picture in a prediction output', () => {
    expect(imageUrlOf('https://r.d/a.png')).toBe('https://r.d/a.png');
    expect(imageUrlOf(['https://r.d/log.txt', { file: 'https://r.d/b.webp?x=1' }])).toBe(
      'https://r.d/b.webp?x=1',
    );
    expect(imageUrlOf({ url: 'https://r.d/no-ext' })).toBe('https://r.d/no-ext');
    expect(imageUrlOf('http://insecure/a.png')).toBeNull();
  });
});

describe('Replicate (cloud option)', () => {
  const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const replicate = (status: 'succeeded' | 'failed' = 'succeeded') =>
    fakeFetch((c) => {
      if (c.method === 'GET' && c.url.endsWith('/models/bria/remove-background'))
        return json({
          latest_version: {
            id: 'v9',
            openapi_schema: {
              components: {
                schemas: {
                  Input: {
                    properties: { image: { type: 'string' }, preserve_alpha: { type: 'boolean' } },
                  },
                },
              },
            },
          },
        });
      if (c.method === 'POST' && c.url.endsWith('/predictions'))
        return json({
          id: 'p1',
          status: 'starting',
          urls: {
            get: 'https://api.replicate.com/v1/predictions/p1',
            cancel: 'https://api.replicate.com/v1/predictions/p1/cancel',
          },
        });
      if (c.url.endsWith('/predictions/p1'))
        return json(
          status === 'succeeded'
            ? { id: 'p1', status, output: 'https://replicate.delivery/x/out.png' }
            : { id: 'p1', status, error: 'NSFW content detected' },
        );
      if (c.url === 'https://replicate.delivery/x/out.png') return new Response(PNG);
      return new Response('?', { status: 404 });
    });

  it('runs a model with the picture and downloads the result', async () => {
    const { fetch, calls } = replicate();
    const svc = new ImageCloudService(
      fakeCore(['replicate'], {
        replicate: cfg('replicate', 'https://api.replicate.com/v1', fetch),
      }),
      1,
    );
    const stages: string[] = [];
    const r = await svc.run('removeBg', new Uint8Array([1, 2]), 'image/png', {}, undefined, (s) =>
      stages.push(s),
    );
    expect(Array.from(r.bytes)).toEqual(Array.from(PNG));
    expect(r.model).toBe('bria/remove-background');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toEqual({
      version: 'v9',
      input: { image: 'data:image/png;base64,AQI=', preserve_alpha: true },
    });
    expect(stages).toEqual(['sending', 'waiting', 'downloading']);
  });

  it('says what went wrong, and refuses without a Replicate key', async () => {
    const { fetch } = replicate('failed');
    const c = fakeCore(['replicate'], {
      replicate: cfg('replicate', 'https://api.replicate.com/v1', fetch),
    });
    await expect(
      new ImageCloudService(c, 1).run('removeBg', new Uint8Array([1]), 'image/png'),
    ).rejects.toThrow(/NSFW/);
    await expect(
      new ImageCloudService(fakeCore([], {}), 1).run('upscale', new Uint8Array([1]), 'image/png'),
    ).rejects.toThrow(/Replicate no está conectado/);
  });

  it('cancels the prediction on Replicate when stopped', async () => {
    const { fetch, calls } = fakeFetch((c) => {
      if (c.method === 'POST' && c.url.endsWith('/cancel')) return json({});
      if (c.method === 'POST')
        return json({
          id: 'p2',
          status: 'processing',
          urls: {
            get: 'https://api.replicate.com/v1/predictions/p2',
            cancel: 'https://api.replicate.com/v1/predictions/p2/cancel',
          },
        });
      return json(c.url.includes('/models/') ? {} : { id: 'p2', status: 'processing' });
    });
    const svc = new ImageCloudService(
      fakeCore(['replicate'], {
        replicate: cfg('replicate', 'https://api.replicate.com/v1', fetch),
      }),
      50,
    );
    const ac = new AbortController();
    const p = svc.run('upscale', new Uint8Array([1]), 'image/png', { scale: 2 }, ac.signal);
    setTimeout(() => ac.abort(), 120);
    await expect(p).rejects.toThrow(/Cancelado/);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/p2/cancel'))).toBe(true);
    // Without a schema, the model's documented fields are sent.
    expect(calls.find((c) => c.url.endsWith('nightmareai/real-esrgan/predictions'))?.body).toEqual({
      input: { image: 'data:image/png;base64,AQ==', scale: 2 },
    });
  });
});

describe.skipIf(!ffmpeg)('edit_image and the editor’s AI edit (fake OpenAI)', () => {
  const proj = join(root, 'proj');
  mkdirSync(proj, { recursive: true });
  const images = new ImageService(() => ffmpeg);
  let redPng = '';
  const openai = fakeFetch((c) => {
    if (c.url.endsWith('/images/edits')) return json({ data: [{ b64_json: redPng }] });
    return new Response('?', { status: 404 });
  });
  const media = new MediaService(
    fakeCore(['openai'], { openai: cfg('openai', 'https://api.openai.com/v1', openai.fetch) }),
    join(root, 'data'),
  );
  images.media = media;

  it('picks a connected model that edits and takes a mask', async () => {
    const m = await editModel(media, undefined);
    expect(m).toMatchObject({ provider: 'openai', edit: true, mask: true });
    expect(await editModel(media, 'openai/tts-1')).toMatchObject({
      error: expect.stringContaining('not an image model that edits'),
    });
    const none = new MediaService(fakeCore([], {}), join(root, 'd2'));
    expect(await editModel(none, undefined)).toMatchObject({
      error: expect.stringContaining('No image model that edits is connected'),
    });
  });

  it('the approval card shows the model, the cost and the zone, never "always"', async () => {
    const p = await imagePreviewAsync(
      images,
      'edit_image',
      { path: 'foto.png', prompt: 'un cielo rojo', mask: { x: 0, y: 0, w: 10, h: 20 } },
      proj,
    );
    expect(p).toMatchObject({
      risk: 'high',
      action: expect.stringContaining('foto-ia.png'),
      warning: expect.stringMatching(/Costo estimado: .*se sube a OpenAI/s),
      command: expect.stringContaining('solo la zona 10×20 en (0, 0)'),
    });
    expect((p as { allowKey?: string }).allowKey).toBeUndefined();
    expect(
      await imagePreviewAsync(images, 'edit_image', { path: 'foto.png', prompt: ' ' }, proj),
    ).toEqual({ error: '"prompt" is required.' });
    expect(
      await imagePreviewAsync(
        images,
        'edit_image',
        { path: 'foto.png', prompt: 'x', mask: 'm.jpg' },
        proj,
      ),
    ).toEqual({ error: 'A mask file must be a .png (transparent = the zone to change).' });
    // The other tools keep their synchronous card.
    expect(await imagePreviewAsync(images, 'image_info', { path: 'foto.png' }, proj)).toBeNull();
  });

  it('changes only the zone of the mask and sends the mask the way OpenAI wants it', async () => {
    await images.encode(solid(40, 20, [0, 0, 255, 255]), join(proj, 'foto.png'));
    redPng = (await images.png(solid(40, 20, [255, 0, 0, 255]))).toString('base64');
    const r = await runImageTool(
      images,
      'edit_image',
      { path: 'foto.png', prompt: 'pinta de rojo', mask: { x: 0, y: 0, w: 20, h: 20 } },
      proj,
    );
    expect(r.ok).toBe(true);
    expect(r.content).toMatch(/only inside the mask/);
    expect(r.changed).toBe(join(proj, 'foto-ia.png'));
    const out = await images.decode(join(proj, 'foto-ia.png'));
    expect(at(out, 2, 10)).toEqual([255, 0, 0, 255]);
    expect(at(out, 37, 10)).toEqual([0, 0, 255, 255]);
    // The request: the picture, the prompt and a mask transparent on the left half.
    const call = openai.calls.at(-1)!;
    expect(call.form?.get('prompt')).toBe('pinta de rojo');
    const mask = call.form?.get('mask') as { bytes: Uint8Array };
    const m = await decodeBytes(images, mask.bytes);
    expect(at(m, 5, 10)[3]).toBe(0);
    expect(at(m, 35, 10)[3]).toBe(255);
    expect(call.form?.has('image[]') || call.form?.has('image')).toBe(true);
  }, 60_000);

  it('without a mask the whole picture is the model’s answer', async () => {
    const r = await runImageTool(
      images,
      'edit_image',
      { path: 'foto.png', prompt: 'todo rojo', out: 'todo.png' },
      proj,
    );
    expect(r.ok).toBe(true);
    const out = await images.decode(join(proj, 'todo.png'));
    expect(at(out, 37, 10)).toEqual([255, 0, 0, 255]);
    expect(openai.calls.at(-1)!.form?.has('mask')).toBe(false);
  }, 60_000);

  it('the editor sends its own bytes (media:editImage) and gets a file back', async () => {
    const before = openai.calls.length;
    const img = new Uint8Array(await images.png(solid(8, 8, [1, 2, 3, 255])));
    const res = await media.generate(
      'ed1',
      { kind: 'image', provider: 'openai', model: 'gpt-image-2', prompt: 'x' },
      proj,
      () => {},
      undefined,
      { image: img },
    );
    expect(res.paths).toHaveLength(1);
    expect(res.paths[0]).toContain(join('media', 'generated'));
    expect(openai.calls.length).toBe(before + 1);
    await expect(
      media.generate(
        'ed2',
        { kind: 'image', provider: 'openai', model: 'tts-1', prompt: 'x' },
        proj,
        () => {},
        undefined,
        { image: img },
      ),
    ).rejects.toThrow();
  });
});

describe.skipIf(!ffmpeg)('cloud background removal and upscaling through the tools', () => {
  const proj = join(root, 'cloud');
  mkdirSync(proj, { recursive: true });
  const images = new ImageService(() => ffmpeg);
  let answer = '';
  const { fetch, calls } = fakeFetch((c) => {
    if (c.method === 'POST')
      return json({ id: 'q', status: 'succeeded', output: 'https://replicate.delivery/q/out.png' });
    if (c.url === 'https://replicate.delivery/q/out.png')
      return new Response(Buffer.from(answer, 'base64'));
    return json({});
  });
  images.cloud = new ImageCloudService(
    fakeCore(['replicate'], { replicate: cfg('replicate', 'https://api.replicate.com/v1', fetch) }),
    1,
  );

  it('asks first (upload and cost), then saves the cut-out with its transparency', async () => {
    const p = imagePreview('image_remove_bg', { path: 'cosa.png', model: 'cloud' }, proj);
    expect((p as { warning: string }).warning).toMatch(/Replicate/);
    expect((p as { allowKey?: string }).allowKey).toBeUndefined();
    await images.encode(solid(30, 20, [200, 200, 200, 255]), join(proj, 'cosa.png'));
    const cut = solid(30, 20, [200, 50, 50, 255]);
    for (let y = 0; y < 20; y++) for (let x = 15; x < 30; x++) cut.data[(y * 30 + x) * 4 + 3] = 0;
    answer = (await images.png(cut)).toString('base64');
    const r = await runImageTool(
      images,
      'image_remove_bg',
      { path: 'cosa.png', model: 'cloud' },
      proj,
    );
    expect(r.ok).toBe(true);
    const out = await images.decode(join(proj, 'cosa-sin-fondo.png'));
    expect(at(out, 5, 10)[3]).toBe(255);
    expect(at(out, 25, 10)[3]).toBe(0);
    expect(calls.find((c) => c.method === 'POST')?.url).toContain('bria/remove-background');
  }, 60_000);

  it('upscales on Replicate and keeps exactly k × the size', async () => {
    await images.encode(solid(10, 8, [9, 9, 9, 255]), join(proj, 'mini.png'));
    // The model rounds the size: 41 × 31 instead of 40 × 32.
    answer = (await images.png(solid(41, 31, [9, 9, 9, 255]))).toString('base64');
    const r = await runImageTool(
      images,
      'image_upscale',
      { path: 'mini.png', scale: 4, engine: 'cloud', faces: true },
      proj,
    );
    expect(r.ok).toBe(true);
    const out = await images.decode(join(proj, 'mini-x4.png'));
    expect([out.width, out.height]).toEqual([40, 32]);
    const post = calls.filter((c) => c.method === 'POST').at(-1)!;
    expect(post.url).toContain('nightmareai/real-esrgan');
    expect((post.body as { input: Record<string, unknown> }).input).toMatchObject({
      scale: 4,
    });
  }, 60_000);
});
