/**
 * Freesound and Pixabay: searches, downloads into the project with their license .txt,
 * the Pixabay key kept out of what is returned, and the approval cards.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { freeMedia, licenseName, slug } from '../src/main/integrations/freeMedia.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const root = mkdtempSync(join(tmpdir(), 'zs-freemedia-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const FS_KEY = 'fs-secret-key';
const PX_KEY = '12345-pxsecretkey';
const ctx = (creds: Record<string, Record<string, string>> = {}): IntegrationCtx => ({
  root,
  creds: (id) => creds[id] ?? null,
});
const all = () => ctx({ freesound: { token: FS_KEY }, pixabay: { token: PX_KEY } });

type Call = { url: string; init?: RequestInit };
function stubFetch(handler: (url: string) => unknown) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const r = handler(String(url));
      return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200 });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const SOUND = {
  id: 4321,
  name: 'Door Creak (old)',
  username: 'foley_ana',
  license: 'http://creativecommons.org/licenses/by/4.0/',
  duration: 2.5,
  url: 'https://freesound.org/people/foley_ana/sounds/4321/',
  previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/4/4321_1-hq.mp3' },
};

describe('helpers', () => {
  it('names licenses and makes slugs', () => {
    expect(licenseName('http://creativecommons.org/licenses/by/4.0/')).toBe('CC BY 4.0');
    expect(licenseName('https://creativecommons.org/licenses/by-nc/3.0/')).toBe('CC BY-NC 3.0');
    expect(licenseName('http://creativecommons.org/publicdomain/zero/1.0/')).toMatch(/CC0/);
    expect(licenseName('Attribution')).toBe('Attribution');
    expect(slug('Puerta Rechinando — ¡vieja!')).toBe('puerta-rechinando-vieja');
    expect(slug('***')).toBe('archivo');
  });
});

describe('Freesound', () => {
  it('searches with the token header and a duration filter', async () => {
    const calls = stubFetch(() => ({ count: 1, results: [SOUND] }));
    const r = await freeMedia.run(
      'freesound_search',
      { query: 'door creak', limit: 5, max_duration: 4 },
      all(),
    );
    expect(r.ok).toBe(true);
    expect(r.content).toContain('4321 · Door Creak (old) · foley_ana · CC BY 4.0 · 2.5 s');
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://freesound.org/apiv2/search/text/');
    expect(u.searchParams.get('query')).toBe('door creak');
    expect(u.searchParams.get('page_size')).toBe('5');
    expect(u.searchParams.get('fields')).toBe('id,name,username,license,duration,previews,url');
    expect(u.searchParams.get('filter')).toBe('duration:[0 TO 4]');
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe(
      `Token ${FS_KEY}`,
    );
  });

  it('downloads the HQ preview and writes the credit next to it', async () => {
    const calls = stubFetch((url) =>
      url.startsWith('https://cdn.freesound.org/')
        ? new Response(Buffer.from('ID3mp3data'), { status: 200 })
        : SOUND,
    );
    const r = await freeMedia.run('freesound_download', { id: '4321' }, all());
    expect(r.ok, r.content).toBe(true);
    expect(r.changed).toBe('media/sonidos/door-creak-old-4321.mp3');
    expect(calls[0]!.url).toContain('https://freesound.org/apiv2/sounds/4321/?fields=');
    // The key is not sent to the CDN.
    expect(calls[1]!.init?.headers).toBeUndefined();
    const dir = join(root, 'media', 'sonidos');
    expect(readFileSync(join(dir, 'door-creak-old-4321.mp3'), 'utf8')).toBe('ID3mp3data');
    const txt = readFileSync(join(dir, 'door-creak-old-4321.txt'), 'utf8');
    expect(txt).toContain('Autor: foley_ana');
    expect(txt).toContain('Licencia: CC BY 4.0');
    expect(txt).toContain('http://creativecommons.org/licenses/by/4.0/');
    expect(txt).toContain('Fuente: https://freesound.org/people/foley_ana/sounds/4321/');
    expect(txt).toMatch(/"Door Creak \(old\)" de foley_ana/);
  });

  it('refuses previews from other hosts and bad ids', async () => {
    stubFetch(() => ({ ...SOUND, previews: { 'preview-hq-mp3': 'https://evil.example/x.mp3' } }));
    const r = await freeMedia.run('freesound_download', { id: '4321', folder: 'sfx' }, all());
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/sitio inesperado/);
    expect(freeMedia.preview('freesound_download', { id: '../1' }, all())).toHaveProperty('error');
    expect(
      freeMedia.preview('freesound_download', { id: '1', folder: '../fuera' }, all()),
    ).toHaveProperty('error');
  });

  it('a medium card with the destination, never "always"; reads have none', () => {
    const card = freeMedia.preview('freesound_download', { id: '4321' }, all()) as {
      risk: string;
      path: string;
      action: string;
      allowKey?: string;
    };
    expect(card).toMatchObject({ risk: 'medium', path: 'media/sonidos' });
    expect(card.action).toContain('media/sonidos/<nombre>-4321.mp3');
    expect(card.allowKey).toBeUndefined();
    expect(freeMedia.preview('freesound_search', { query: 'x' }, all())).toBeNull();
  });

  it('asks to connect without a key; the test does one search', async () => {
    const calls = stubFetch(() => ({ count: 77 }));
    const r = await freeMedia.run('freesound_search', { query: 'x' }, ctx());
    expect(r.content).toMatch(/Freesound no está conectado/);
    expect(calls).toHaveLength(0);
    expect(await freeMedia.tests.freesound!(all())).toContain('77');
    expect(new URL(calls[0]!.url).searchParams.get('page_size')).toBe('1');
  });
});

describe('Pixabay', () => {
  it('searches images and videos with safesearch, never returning the key', async () => {
    const calls = stubFetch((url) =>
      url.includes('/api/videos/')
        ? { totalHits: 1, hits: [{ id: 9, tags: 'sea', user: 'bob', duration: 12, videos: {} }] }
        : {
            totalHits: 1,
            hits: [
              { id: 7, tags: 'flower, red', user: 'ana', imageWidth: 4000, imageHeight: 3000 },
            ],
          },
    );
    const r = await freeMedia.run('pixabay_search', { query: 'flor roja', limit: 1 }, all());
    expect(r.ok).toBe(true);
    expect(r.content).toContain('7 · flower, red · ana · 4000×3000');
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://pixabay.com/api/');
    expect(u.searchParams.get('key')).toBe(PX_KEY);
    expect(u.searchParams.get('q')).toBe('flor roja');
    expect(u.searchParams.get('per_page')).toBe('3');
    expect(u.searchParams.get('safesearch')).toBe('true');
    expect(r.content).not.toContain(PX_KEY);
    const v = await freeMedia.run('pixabay_search', { query: 'sea', kind: 'video' }, all());
    expect(v.content).toContain('9 · sea · bob · 12 s');
    expect(calls[1]!.url.startsWith('https://pixabay.com/api/videos/?')).toBe(true);
    expect(
      (await freeMedia.run('pixabay_search', { query: 'x', kind: 'music' }, all())).content,
    ).toMatch(/no tiene música/);
  });

  it('downloads an image by id with its license .txt', async () => {
    const calls = stubFetch((url) =>
      url.startsWith('https://pixabay.com/get/')
        ? new Response(Buffer.from('JPEGDATA'), { status: 200 })
        : {
            hits: [
              {
                id: 7,
                tags: 'flower, red',
                user: 'ana',
                pageURL: 'https://pixabay.com/photos/flower-7/',
                largeImageURL: 'https://pixabay.com/get/abc_1280.jpg',
              },
            ],
          },
    );
    const r = await freeMedia.run('pixabay_download', { id: '7' }, all());
    expect(r.ok, r.content).toBe(true);
    expect(r.changed).toBe('media/pixabay/flower-7.jpg');
    expect(new URL(calls[0]!.url).searchParams.get('id')).toBe('7');
    const dir = join(root, 'media', 'pixabay');
    expect(readFileSync(join(dir, 'flower-7.jpg'), 'utf8')).toBe('JPEGDATA');
    const txt = readFileSync(join(dir, 'flower-7.txt'), 'utf8');
    expect(txt).toContain('Autor: ana');
    expect(txt).toContain('Pixabay Content License');
    expect(txt).toContain('https://pixabay.com/service/license-summary/');
    expect(txt).toContain('https://pixabay.com/photos/flower-7/');
    expect(r.content).not.toContain(PX_KEY);
  });

  it('downloads a video (large, or medium when large is empty)', async () => {
    stubFetch((url) =>
      url.startsWith('https://cdn.pixabay.com/')
        ? new Response(Buffer.from('MP4'), { status: 200 })
        : {
            hits: [
              {
                id: 9,
                tags: 'sea',
                user: 'bob',
                pageURL: 'https://pixabay.com/videos/sea-9/',
                videos: {
                  large: { url: '' },
                  medium: { url: 'https://cdn.pixabay.com/video/9_medium.mp4' },
                },
              },
            ],
          },
    );
    const r = await freeMedia.run(
      'pixabay_download',
      { id: '9', kind: 'video', folder: 'clips' },
      all(),
    );
    expect(r.ok, r.content).toBe(true);
    expect(r.changed).toBe('clips/sea-9.mp4');
    expect(existsSync(join(root, 'clips', 'sea-9.txt'))).toBe(true);
  });

  it('keeps the key out of errors', async () => {
    stubFetch(() => new Response(`[ERROR 400] bad key ${PX_KEY}`, { status: 400 }));
    const r = await freeMedia.run('pixabay_search', { query: 'x' }, all());
    expect(r.ok).toBe(false);
    expect(r.content).not.toContain(PX_KEY);
    await expect(freeMedia.tests.pixabay!(all())).rejects.toThrow(/Pixabay/);
    const err = await freeMedia.tests.pixabay!(all()).catch((e: Error) => e.message);
    expect(err).not.toContain(PX_KEY);
  });

  it('cards and missing key', async () => {
    const card = freeMedia.preview('pixabay_download', { id: '7', kind: 'video' }, all()) as {
      risk: string;
      path: string;
      allowKey?: string;
    };
    expect(card).toMatchObject({ risk: 'medium', path: 'media/pixabay' });
    expect(card.allowKey).toBeUndefined();
    expect(freeMedia.preview('pixabay_download', { id: '7', kind: 'audio' }, all())).toHaveProperty(
      'error',
    );
    const calls = stubFetch(() => ({}));
    expect((await freeMedia.run('pixabay_download', { id: '7' }, ctx())).content).toMatch(
      /Pixabay no está conectado/,
    );
    expect(calls).toHaveLength(0);
  });
});
