/**
 * Publish integration: itch.io targets, the Steam app_build script, YouTube chunking and the
 * resumable upload (fetch mocked), and the approval cards.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  chunkRanges,
  contentRange,
  itchTarget,
  publish,
  steamBuildVdf,
  videoFile,
  youtubeMeta,
  youtubeUpload,
} from '../src/main/integrations/publish.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const root = mkdtempSync(join(tmpdir(), 'zs-publish-'));
const videos = mkdtempSync(join(tmpdir(), 'zs-videos-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(videos, { recursive: true, force: true });
});
mkdirSync(join(root, 'build', 'windows'), { recursive: true });
writeFileSync(join(root, 'build', 'windows', 'game.exe'), 'x');
writeFileSync(join(root, 'clip.mp4'), Buffer.alloc(300 * 1024, 7));
writeFileSync(join(root, 'part.stl'), 'solid x\nendsolid x\n');
writeFileSync(join(videos, 'export.mp4'), 'v');

const creds: Record<string, Record<string, string>> = {
  steam: { user: 'builder_1' },
  itch: { user: 'ana' },
};
const ctx: IntegrationCtx = { root, creds: (id) => creds[id] ?? null };

describe('itch.io targets', () => {
  it('accepts user/game:channel strictly', () => {
    expect(itchTarget('ana/space-run:windows', true)).toMatchObject({
      user: 'ana',
      game: 'space-run',
      channel: 'windows',
    });
    expect(itchTarget('ana/space-run', false).channel).toBeUndefined();
    expect(() => itchTarget('ana/space-run', true)).toThrow(/canal/);
    for (const bad of [
      '--help',
      'ana/space run:win',
      'ana/../x:win',
      'ana/x:-win',
      'ana/x:win;rm',
      'ana',
      '/x:win',
    ])
      expect(() => itchTarget(bad, false), bad).toThrow();
  });

  it('builds the target from game + channel and the saved user', () => {
    const card = publish.preview(
      'itch_push',
      { dir: 'build/windows', game: 'space-run', channel: 'windows', userversion: '1.0.2' },
      ctx,
    );
    expect(card).toMatchObject({ risk: 'high', path: 'build/windows' });
    expect((card as { command: string }).command).toBe(
      'butler push build/windows ana/space-run:windows --userversion 1.0.2',
    );
    expect(publish.preview('itch_push', { dir: '..', target: 'ana/x:win' }, ctx)).toHaveProperty(
      'error',
    );
    expect(
      publish.preview(
        'itch_push',
        { dir: 'build/windows', target: 'ana/x:win', userversion: '-x' },
        ctx,
      ),
    ).toHaveProperty('error');
    expect(publish.preview('itch_status', { target: 'ana/x' }, ctx)).toBeNull();
    expect(publish.readOnly).toEqual(['itch_status']);
  });
});

describe('Steam', () => {
  it('writes the app_build vdf', () => {
    const vdf = steamBuildVdf({
      appId: '480',
      depotId: '481',
      contentRoot: 'C:\\proj\\build\\windows',
      buildOutput: 'C:\\Temp\\out',
      desc: 'Build "nightly"\nwith newline',
      setLive: 'beta',
    });
    expect(vdf).toContain('"AppID" "480"');
    expect(vdf).toContain('"ContentRoot" "C:/proj/build/windows"');
    expect(vdf).toContain('"BuildOutput" "C:/Temp/out"');
    expect(vdf).toContain('"Desc" "Build  nightly  with newline"');
    expect(vdf).toContain('"SetLive" "beta"');
    expect(vdf).toMatch(
      /"Depots"\s*\{\s*"481"\s*\{\s*"FileMapping"\s*\{\s*"LocalPath" "\*"\s*"DepotPath" "\."\s*"recursive" "1"/,
    );
    expect(
      steamBuildVdf({ appId: '1', depotId: '2', contentRoot: '/c', buildOutput: '/o', desc: 'd' }),
    ).not.toContain('SetLive');
    // Balanced braces.
    expect(vdf.split('{').length).toBe(vdf.split('}').length);
  });

  it('never goes live on default unless live:true', () => {
    const base = { appid: '480', depotid: '481', dir: 'build/windows' };
    expect(publish.preview('steam_upload', { ...base, branch: 'default' }, ctx)).toHaveProperty(
      'error',
    );
    expect(
      publish.preview('steam_upload', { ...base, live: true, branch: 'beta' }, ctx),
    ).toHaveProperty('error');
    const beta = publish.preview('steam_upload', { ...base, branch: 'beta' }, ctx) as {
      risk: string;
      warning: string;
    };
    expect(beta.risk).toBe('high');
    expect(beta.warning).toContain('beta "beta"');
    const live = publish.preview('steam_upload', { ...base, live: true }, ctx) as {
      warning: string;
      command: string;
    };
    expect(live.warning).toMatch(/EN VIVO.*TODOS/);
    expect(live.command).toBe('steamcmd +login builder_1 +run_app_build <app_build.vdf> +quit');
    expect(publish.preview('steam_upload', { ...base, appid: '48a' }, ctx)).toHaveProperty('error');
    expect(publish.preview('steam_upload', base, { root, creds: () => null })).toHaveProperty(
      'error',
    );
  });
});

describe('YouTube', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('splits into 256 KiB multiples', () => {
    const MiB = 1024 * 1024;
    expect(chunkRanges(20 * MiB)).toEqual([
      { start: 0, end: 8 * MiB - 1 },
      { start: 8 * MiB, end: 16 * MiB - 1 },
      { start: 16 * MiB, end: 20 * MiB - 1 },
    ]);
    expect(chunkRanges(10)).toEqual([{ start: 0, end: 9 }]);
    expect(() => chunkRanges(10, 1000)).toThrow(/256 KiB/);
    expect(contentRange(0, 9, 10)).toBe('bytes 0-9/10');
  });

  it('allows the project and the Videos folder only', () => {
    expect(videoFile(root, 'clip.mp4', [videos])).toBe(join(root, 'clip.mp4'));
    expect(videoFile(root, join(videos, 'export.mp4'), [videos])).toBe(join(videos, 'export.mp4'));
    expect(() => videoFile(root, join(tmpdir(), 'elsewhere.mp4'), [videos])).toThrow(/Videos/);
    expect(() => videoFile(root, 'part.stl', [videos])).toThrow(/No es un video/);
    expect(() => videoFile(root, 'missing.mp4', [videos])).toThrow(/No existe/);
  });

  it('validates metadata', () => {
    expect(youtubeMeta({ title: 'Hola <b>' })).toMatchObject({
      title: 'Hola b',
      privacy: 'private',
      categoryId: '22',
      madeForKids: false,
    });
    expect(() => youtubeMeta({ title: '' })).toThrow();
    expect(() => youtubeMeta({ title: 'x'.repeat(101) })).toThrow(/100/);
    expect(() => youtubeMeta({ title: 'x', privacy: 'friends' })).toThrow(/privacy/);
  });

  it('uploads with the resumable protocol', async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; size: number }[] =
      [];
    const total = 300 * 1024;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>;
        const body = init.body as Uint8Array | string;
        calls.push({
          url,
          method: String(init.method),
          headers,
          size: typeof body === 'string' ? body.length : body.length,
        });
        if (init.method === 'POST')
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example/session/1' },
          });
        const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(headers['Content-Range']!)!;
        if (Number(range[2]) + 1 < total)
          return new Response(null, { status: 308, headers: { Range: `bytes=0-${range[2]}` } });
        return Response.json({
          id: 'abc123',
          status: { privacyStatus: 'private', uploadStatus: 'uploaded' },
        });
      }),
    );
    const v = await youtubeUpload({
      file: join(root, 'clip.mp4'),
      token: 'tok',
      meta: youtubeMeta({ title: 'Demo', tags: ['a', 'b'] }),
      chunk: 256 * 1024,
    });
    expect(v.id).toBe('abc123');
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).toContain('uploadType=resumable&part=snippet,status');
    expect(calls[0]!.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'X-Upload-Content-Length': String(total),
    });
    expect(calls[1]).toMatchObject({
      url: 'https://upload.example/session/1',
      method: 'PUT',
      size: 256 * 1024,
    });
    expect(calls[1]!.headers['Content-Range']).toBe(`bytes 0-262143/${total}`);
    expect(calls[2]!.headers['Content-Range']).toBe(`bytes 262144-${total - 1}/${total}`);
    expect(calls[2]!.size).toBe(total - 256 * 1024);
  });

  it('runs end to end and asks the user to sign in when there is no token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) =>
        init.method === 'POST'
          ? new Response(null, { status: 200, headers: { Location: 'https://upload.example/s' } })
          : Response.json({ id: 'XYZ', status: { privacyStatus: 'private' } }),
      ),
    );
    const signedIn = { ...ctx, google: { accessToken: async () => 'tok' } };
    const r = await publish.run(
      'youtube_upload',
      { file: 'clip.mp4', title: 'Demo', privacy: 'unlisted' },
      signedIn,
    );
    expect(r.ok).toBe(true);
    expect(r.content).toContain('https://www.youtube.com/watch?v=XYZ');
    expect(r.content).toContain('privados'); // asked unlisted, got private: explained
    const out = await publish.run(
      'youtube_upload',
      { file: 'clip.mp4', title: 'Demo' },
      { ...ctx, google: { accessToken: async () => null } },
    );
    expect(out.ok).toBe(false);
    expect(out.content).toContain('Iniciar sesión con Google');
  });

  it('cards: high when public, medium otherwise, no allowKey', () => {
    const pub = publish.preview(
      'youtube_upload',
      { file: 'clip.mp4', title: 'x', privacy: 'public' },
      ctx,
    ) as Record<string, unknown>;
    expect(pub.risk).toBe('high');
    expect(pub.allowKey).toBeUndefined();
    const priv = publish.preview('youtube_upload', { file: 'clip.mp4', title: 'x' }, ctx) as Record<
      string,
      unknown
    >;
    expect(priv.risk).toBe('medium');
    expect(priv.allowKey).toBeUndefined();
  });
});

describe('Thingiverse', () => {
  it('cards and validation', () => {
    const draft = publish.preview(
      'thingiverse_publish',
      { name: 'Hook', files: ['part.stl'] },
      ctx,
    ) as Record<string, string>;
    expect(draft.risk).toBe('high');
    expect(draft.warning).toContain('borrador');
    const pub = publish.preview(
      'thingiverse_publish',
      { name: 'Hook', files: ['part.stl'], publish: true },
      ctx,
    ) as Record<string, string>;
    expect(pub.warning).toContain('PUBLICARÁ');
    expect(
      publish.preview('thingiverse_publish', { name: 'Hook', files: ['../x.stl'] }, ctx),
    ).toHaveProperty('error');
    expect(
      publish.preview('thingiverse_publish', { name: 'Hook', files: ['clip.mp4'] }, ctx),
    ).toHaveProperty('error');
    expect(
      publish.preview(
        'thingiverse_publish',
        { name: 'Hook', files: ['part.stl'], license: 'mit' },
        ctx,
      ),
    ).toHaveProperty('error');
  });
});
