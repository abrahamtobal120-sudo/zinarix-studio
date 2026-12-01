/**
 * Printables / MakerWorld (plan B: browser + file manager) and Sketchfab (list, multipart
 * upload as draft or published): fetch mocked, approval cards and tag slugs.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { models3d, sketchfabTags } from '../src/main/integrations/models3d.js';
import { setDesktop } from '../src/main/integrations/optional.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const root = mkdtempSync(join(tmpdir(), 'zs-models3d-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, 'part.stl'), 'solid x\nendsolid x\n');
writeFileSync(join(root, 'robot.glb'), Buffer.alloc(1000, 2));
writeFileSync(join(root, 'part.scad'), 'cube(1);');

const TOKEN = 'sf-secret-token';
const ctx = (creds: Record<string, Record<string, string>> = {}): IntegrationCtx => ({
  root,
  creds: (id) => creds[id] ?? null,
});
const sfc = () => ctx({ sketchfab: { token: TOKEN } });

let opened: string[] = [];
let shown: string[] = [];
beforeEach(() => {
  opened = [];
  shown = [];
  setDesktop({
    openUrl: async (u) => {
      opened.push(u);
    },
    showFile: (p) => shown.push(p),
  });
});
afterEach(() => {
  setDesktop(null);
  vi.unstubAllGlobals();
});

type Call = { url: string; init: RequestInit };
function stubFetch(handler: (url: string, init: RequestInit) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = handler(url, init);
      return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
    }),
  );
  return calls;
}

describe('printables_upload', () => {
  it('opens the site and shows the file (Printables by default, or MakerWorld)', async () => {
    const r = await models3d.run('printables_upload', { path: 'part.stl' }, ctx());
    expect(r.ok).toBe(true);
    expect(opened).toEqual(['https://www.printables.com/']);
    expect(shown).toEqual([join(root, 'part.stl')]);
    await models3d.run('printables_upload', { path: 'part.stl', site: 'makerworld' }, ctx());
    expect(opened[1]).toBe('https://makerworld.com/');
  });

  it('a medium card every time; refuses other files and sites', () => {
    const card = models3d.preview('printables_upload', { path: 'part.stl' }, ctx()) as {
      risk: string;
      allowKey?: string;
    };
    expect(card.risk).toBe('medium');
    expect(card.allowKey).toBeUndefined();
    expect(models3d.preview('printables_upload', { path: 'part.scad' }, ctx())).toHaveProperty(
      'error',
    );
    expect(models3d.preview('printables_upload', { path: '../x.stl' }, ctx())).toHaveProperty(
      'error',
    );
    expect(
      models3d.preview('printables_upload', { path: 'part.stl', site: 'thingiverse' }, ctx()),
    ).toHaveProperty('error');
  });
});

describe('Sketchfab', () => {
  it('turns tags into slugs, 48 characters and 42 tags at most', () => {
    expect(sketchfabTags(['Robot Arm', 'impresión 3D', 'robot-arm', '!!'])).toEqual([
      'robot-arm',
      'impresion-3d',
    ]);
    expect(sketchfabTags(['a'.repeat(60)])[0]).toHaveLength(48);
    expect(sketchfabTags(Array.from({ length: 50 }, (_, i) => `t${i}`))).toHaveLength(42);
  });

  it("lists the user's models with the token header", async () => {
    const calls = stubFetch(() => ({
      results: [
        {
          uid: 'abc123',
          name: 'Robot',
          isPublished: false,
          viewerUrl: 'https://sketchfab.com/3d-models/robot-abc123',
          status: { processing: 'SUCCEEDED' },
        },
      ],
    }));
    const r = await models3d.run('sketchfab_models', {}, sfc());
    expect(r.ok).toBe(true);
    expect(r.content).toContain('Robot · uid abc123 · borrador · SUCCEEDED');
    expect(calls[0]!.url).toBe('https://api.sketchfab.com/v3/me/models');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Token ${TOKEN}`);
  });

  it('falls back to /me then /models?user= when /me/models is not there', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/me/models')
        ? new Response('{"detail":"Not found"}', { status: 404 })
        : url.endsWith('/me')
          ? { uid: 'u1', username: 'ana' }
          : { results: [{ uid: 'm1', name: 'Pieza', isPublished: true }] },
    );
    const r = await models3d.run('sketchfab_models', {}, sfc());
    expect(r.content).toContain('Pieza · uid m1 · publicado');
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.sketchfab.com/v3/me/models',
      'https://api.sketchfab.com/v3/me',
      'https://api.sketchfab.com/v3/models?user=u1',
    ]);
  });

  it('uploads a draft as multipart with every field', async () => {
    const calls = stubFetch(() => ({
      uid: 'new123',
      uri: 'https://api.sketchfab.com/v3/models/new123',
    }));
    const r = await models3d.run(
      'sketchfab_upload',
      { path: 'robot.glb', name: 'Robot', description: 'Un robot', tags: ['Robot', 'Low Poly'] },
      sfc(),
    );
    expect(r.ok, r.content).toBe(true);
    expect(r.content).toContain('https://sketchfab.com/models/new123');
    expect(calls[0]!.url).toBe('https://api.sketchfab.com/v3/models');
    expect(calls[0]!.init.method).toBe('POST');
    const form = calls[0]!.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const file = form.get('modelFile') as File;
    expect(file.name).toBe('robot.glb');
    expect(file.size).toBe(1000);
    expect(form.get('name')).toBe('Robot');
    expect(form.get('description')).toBe('Un robot');
    expect(form.getAll('tags')).toEqual(['robot', 'low-poly']);
    expect(form.get('isPublished')).toBe('false');
    expect(r.content).not.toContain(TOKEN);
  });

  it('draft is a medium card, publishing a high one; never "always"', () => {
    const draft = models3d.preview('sketchfab_upload', { path: 'robot.glb', name: 'R' }, sfc()) as {
      risk: string;
      allowKey?: string;
      path: string;
    };
    expect(draft).toMatchObject({ risk: 'medium', path: 'robot.glb' });
    expect(draft.allowKey).toBeUndefined();
    const pub = models3d.preview(
      'sketchfab_upload',
      { path: 'robot.glb', name: 'R', publish: true },
      sfc(),
    ) as { risk: string; warning: string; allowKey?: string };
    expect(pub.risk).toBe('high');
    expect(pub.warning).toMatch(/PUBLICARÁ/);
    expect(pub.allowKey).toBeUndefined();
    expect(models3d.preview('sketchfab_upload', { path: 'robot.glb' }, sfc())).toHaveProperty(
      'error',
    );
    expect(
      models3d.preview('sketchfab_upload', { path: 'part.scad', name: 'x' }, sfc()),
    ).toHaveProperty('error');
    expect(models3d.preview('sketchfab_models', {}, sfc())).toBeNull();
  });

  it('asks to connect without a token, and the test names the user', async () => {
    const calls = stubFetch(() => ({ username: 'ana', uid: 'u1' }));
    const r = await models3d.run('sketchfab_upload', { path: 'robot.glb', name: 'R' }, ctx());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Sketchfab no está conectado/);
    expect(calls).toHaveLength(0);
    expect(await models3d.tests.sketchfab!(sfc())).toBe('Conectado como ana.');
    expect(calls[0]!.url).toBe('https://api.sketchfab.com/v3/me');
    expect(models3d.tests.printables).toBeUndefined();
  });
});
