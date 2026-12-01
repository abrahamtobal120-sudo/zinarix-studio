/**
 * TikTok (plan B: browser + file manager) and Instagram Reels (Graph API resumable upload,
 * or plan B without a token): requests with fetch mocked, the token kept out of URLs, and
 * the approval cards.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reelTiming, social } from '../src/main/integrations/social.js';
import { setDesktop } from '../src/main/integrations/optional.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const root = mkdtempSync(join(tmpdir(), 'zs-social-'));
const outside = mkdtempSync(join(tmpdir(), 'zs-social-out-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});
mkdirSync(join(root, 'export'));
writeFileSync(join(root, 'export', 'clip.mp4'), Buffer.alloc(2048, 1));
writeFileSync(join(root, 'export', 'clip.webm'), 'w');
writeFileSync(join(root, 'notes.txt'), 'x');
writeFileSync(join(outside, 'secret.mp4'), 'v');
let linked = false;
try {
  symlinkSync(join(outside, 'secret.mp4'), join(root, 'link.mp4'));
  linked = true;
} catch {
  /* no symlinks without privileges on Windows */
}

const TOKEN = 'EAAsecret123';
const IG = { token: TOKEN, igUser: '17841400000000000' };
const ctx = (creds: Record<string, Record<string, string>> = {}): IntegrationCtx => ({
  root,
  creds: (id) => creds[id] ?? null,
});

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
  reelTiming.pollMs = 1;
  reelTiming.maxWaitMs = 200;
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

describe('tiktok_upload', () => {
  it('opens TikTok Studio and shows the file', async () => {
    const calls = stubFetch(() => ({}));
    const r = await social.run('tiktok_upload', { path: 'export/clip.mp4' }, ctx());
    expect(r.ok).toBe(true);
    expect(opened).toEqual(['https://www.tiktok.com/tiktokstudio/upload']);
    expect(shown).toEqual([join(root, 'export', 'clip.mp4')]);
    expect(r.content).toMatch(/arrastre/);
    expect(calls).toHaveLength(0);
  });

  it('a medium approval card every time; only project videos', () => {
    const card = social.preview('tiktok_upload', { path: 'export/clip.webm' }, ctx()) as {
      risk: string;
      path: string;
      allowKey?: string;
    };
    expect(card).toMatchObject({ risk: 'medium', path: 'export/clip.webm' });
    expect(card.allowKey).toBeUndefined();
    for (const path of ['notes.txt', '../x.mp4', join(outside, 'secret.mp4'), 'nope.mp4', ''])
      expect(social.preview('tiktok_upload', { path }, ctx()), path).toHaveProperty('error');
    if (linked)
      expect(social.preview('tiktok_upload', { path: 'link.mp4' }, ctx())).toHaveProperty('error');
  });
});

describe('instagram_publish_reel', () => {
  it('without a token: plan B with Instagram open and a medium card', async () => {
    const card = social.preview('instagram_publish_reel', { path: 'export/clip.mp4' }, ctx()) as {
      risk: string;
      allowKey?: string;
    };
    expect(card.risk).toBe('medium');
    expect(card.allowKey).toBeUndefined();
    const r = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4', caption: 'Hola' },
      ctx(),
    );
    expect(r.ok).toBe(true);
    expect(opened).toEqual(['https://www.instagram.com/']);
    expect(shown).toHaveLength(1);
    expect(r.content).toContain('Hola');
    // Only part of the setup: still plan B, and it says what is missing.
    const p = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4' },
      ctx({ instagram: { token: TOKEN } }),
    );
    expect(p.content).toMatch(/faltan el token o el ID/);
  });

  it('with a token: a high card showing the caption', () => {
    const card = social.preview(
      'instagram_publish_reel',
      { path: 'export/clip.mp4', caption: 'Mi reel #3d' },
      ctx({ instagram: IG }),
    ) as { risk: string; command: string; allowKey?: string };
    expect(card.risk).toBe('high');
    expect(card.command).toBe('Mi reel #3d');
    expect(card.allowKey).toBeUndefined();
    expect(
      social.preview(
        'instagram_publish_reel',
        { path: 'export/clip.webm' },
        ctx({ instagram: IG }),
      ),
    ).toHaveProperty('error');
    expect(
      social.preview(
        'instagram_publish_reel',
        { path: 'export/clip.mp4', caption: 'x'.repeat(2201) },
        ctx({ instagram: IG }),
      ),
    ).toHaveProperty('error');
  });

  it('container → resumable upload → wait → publish → permalink', async () => {
    let polls = 0;
    const calls = stubFetch((url) => {
      if (url.endsWith('/media')) return { id: '9001' };
      if (url.startsWith('https://rupload.facebook.com/')) return { success: true };
      if (url.includes('fields=status_code')) {
        polls++;
        return { status_code: polls < 3 ? 'IN_PROGRESS' : 'FINISHED' };
      }
      if (url.endsWith('/media_publish')) return { id: '1790000' };
      if (url.includes('fields=permalink'))
        return { permalink: 'https://www.instagram.com/reel/abc/' };
      return new Response('{}', { status: 404 });
    });
    const r = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4', caption: 'Hola' },
      ctx({ instagram: IG }),
    );
    expect(r.ok, r.content).toBe(true);
    expect(r.content).toContain('https://www.instagram.com/reel/abc/');
    expect(opened).toHaveLength(0);

    const [create, upload] = calls;
    expect(create!.url).toBe('https://graph.facebook.com/v23.0/17841400000000000/media');
    expect(create!.init.method).toBe('POST');
    const form = new URLSearchParams(String(create!.init.body));
    expect(Object.fromEntries(form)).toEqual({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: 'Hola',
      access_token: TOKEN,
    });
    expect(upload!.url).toBe('https://rupload.facebook.com/ig-api-upload/v23.0/9001');
    const h = upload!.init.headers as Record<string, string>;
    expect(h).toMatchObject({ Authorization: `OAuth ${TOKEN}`, offset: '0', file_size: '2048' });
    expect((upload!.init.body as Blob).size).toBe(2048);
    expect(polls).toBe(3);
    const pub = calls.find((c) => c.url.endsWith('/media_publish'))!;
    expect(new URLSearchParams(String(pub.init.body)).get('creation_id')).toBe('9001');
    // The token never goes in a URL.
    for (const c of calls) expect(c.url).not.toContain(TOKEN);
    expect(r.content).not.toContain(TOKEN);
  });

  it('fails with the status when Instagram cannot process the video', async () => {
    stubFetch((url) =>
      url.endsWith('/media')
        ? { id: '9001' }
        : url.includes('status_code')
          ? { status_code: 'ERROR', status: 'Error: formato no válido' }
          : { success: true },
    );
    const r = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4' },
      ctx({ instagram: IG }),
    );
    expect(r.ok).toBe(false);
    expect(r.content).toContain('formato no válido');
  });

  it('gives up after the wait without publishing', async () => {
    const calls = stubFetch((url) =>
      url.endsWith('/media')
        ? { id: '9001' }
        : url.includes('status_code')
          ? { status_code: 'IN_PROGRESS' }
          : { success: true },
    );
    reelTiming.maxWaitMs = 20;
    const r = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4' },
      ctx({ instagram: IG }),
    );
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/No se publicó/);
    expect(calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false);
  });

  it('connection test: username with a token, a note without', async () => {
    expect(await social.tests.instagram!(ctx())).toBe(
      'Sin token: se abrirá Instagram en el navegador.',
    );
    const calls = stubFetch(() => ({ username: 'ana3d', id: '1' }));
    expect(await social.tests.instagram!(ctx({ instagram: IG }))).toContain('@ana3d');
    expect(calls[0]!.url).toBe(
      'https://graph.facebook.com/v23.0/17841400000000000?fields=username',
    );
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(social.tests.tiktok).toBeUndefined();
  });

  it('refuses a malformed account id', async () => {
    const r = await social.run(
      'instagram_publish_reel',
      { path: 'export/clip.mp4' },
      ctx({ instagram: { token: TOKEN, igUser: '../me' } }),
    );
    expect(r.ok).toBe(false);
    expect(r.content).not.toContain(TOKEN);
  });
});
