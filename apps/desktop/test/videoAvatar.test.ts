import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AVATAR_INFO,
  avatarIssue,
  avatarSize,
  blinkTrack,
  didAuth,
  didTalkBody,
  didTalkState,
  drawAvatar,
  heygenId,
  heygenVideoBody,
  heygenVideoState,
  mouthTrack,
  serviceError,
} from '../src/shared/videoAvatar.js';
import { AvatarService, type AvatarKeys } from '../src/main/media/avatar.js';
import { findFfmpeg } from '../src/main/video/video.js';
import {
  MEDIA_TOOLS,
  avatarRequest,
  mediaPreview,
  runMediaTool,
} from '../src/main/media/mediaTools.js';
import type { MediaService } from '../src/main/media/media.js';
import { localVoices, speakLocally } from '../src/main/media/localVoice.js';
import { TOOLS } from '../src/main/agent.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const tools = findFfmpeg(appRoot);
const ffmpeg = tools.ffmpeg;
const dir = mkdtempSync(join(tmpdir(), 'zs-avatar-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/** Mono samples: a 220 Hz tone that is on for `on` s and off for `off` s, repeated. */
function bursts(seconds: number, sr: number, on = 0.5, off = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * sr));
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    out[i] = t % (on + off) < on ? 0.5 * Math.sin(2 * Math.PI * 220 * t) : 0;
  }
  return out;
}

function memKeys(init: Partial<Record<'heygen' | 'did', string>> = {}): AvatarKeys {
  const m = new Map(Object.entries(init));
  return {
    get: (p) => m.get(p) ?? null,
    set: (p, k) => (k ? m.set(p, k) : m.delete(p)),
  };
}

describe('avatar: pure parts', () => {
  it('mouth follows loudness: closed in silence, open while it sounds', () => {
    const m = mouthTrack(bursts(2, 16000), 16000, 25);
    expect(m.length).toBe(50);
    // First half second sounds, second is silent (with a short close-down).
    expect(m.slice(2, 12).every((v) => v >= 2)).toBe(true);
    expect(m.slice(17, 25).every((v) => v === 0)).toBe(true);
    expect(m.slice(27, 37).every((v) => v >= 2)).toBe(true);
    expect(mouthTrack(new Float32Array(16000), 16000).every((v) => v === 0)).toBe(true);
    // int16 input is scaled the same.
    const i16 = Int16Array.from(bursts(1, 16000), (v) => Math.round(v * 32767));
    expect(mouthTrack(i16, 16000)).toEqual(mouthTrack(bursts(1, 16000), 16000));
  });

  it('quieter syllables open the mouth less', () => {
    const sr = 16000;
    const s = new Float32Array(sr);
    for (let i = 0; i < sr; i++)
      s[i] = (i < sr / 2 ? 0.6 : 0.12) * Math.sin((2 * Math.PI * 200 * i) / sr);
    const m = mouthTrack(s, sr);
    expect(m[6]).toBe(3);
    expect(m[20]!).toBeLessThan(3);
    expect(m[20]!).toBeGreaterThan(0);
  });

  it('blinks for 3 frames every few seconds, the same with the same seed', () => {
    const b = blinkTrack(25 * 20);
    const starts = b.flatMap((v, i) => (v && !b[i - 1] ? [i] : []));
    expect(starts.length).toBeGreaterThanOrEqual(3);
    expect(starts.length).toBeLessThanOrEqual(8);
    for (const s of starts) expect(b.slice(s, s + 3).every(Boolean)).toBe(true);
    for (let i = 1; i < starts.length; i++)
      expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(25 * 2.5 - 1);
    expect(blinkTrack(500)).toEqual(b);
    expect(blinkTrack(500, 25, 99)).not.toEqual(b);
  });

  it('draws the character: mouth and eyes change only their part of the frame', () => {
    const { width, height } = avatarSize('1:1');
    const closed = drawAvatar(width, height, 'sol', 0, false);
    const open = drawAvatar(width, height, 'sol', 3, false);
    const blink = drawAvatar(width, height, 'sol', 0, true);
    expect(closed.length).toBe(width * height * 3);
    const diffBox = (a: Uint8Array, b: Uint8Array) => {
      let x0 = width,
        y0 = height,
        x1 = -1,
        y1 = -1;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 3;
          if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) > 30) {
            x0 = Math.min(x0, x);
            y0 = Math.min(y0, y);
            x1 = Math.max(x1, x);
            y1 = Math.max(y1, y);
          }
        }
      return { x0, y0, x1, y1 };
    };
    const mouth = diffBox(closed, open);
    expect(mouth.y0).toBeGreaterThan(height * 0.5);
    expect(mouth.y1).toBeLessThan(height * 0.7);
    const eyes = diffBox(closed, blink);
    expect(eyes.y0).toBeGreaterThan(height * 0.38);
    expect(eyes.y1).toBeLessThan(height * 0.5);
    // Looks change the colours; 16:9 puts the character in the middle.
    expect(drawAvatar(64, 64, 'noche', 0, false)).not.toEqual(drawAvatar(64, 64, 'sol', 0, false));
    expect(avatarSize('16:9')).toEqual({ width: 1280, height: 720 });
    expect(avatarSize('9:16')).toEqual({ width: 720, height: 1280 });
  });

  it('checks requests before spending anything', () => {
    expect(avatarIssue({ provider: 'local', text: 'Hola' })).toBeNull();
    expect(avatarIssue({ provider: 'local' })).toMatch(/Escribe/);
    expect(avatarIssue({ provider: 'local', text: 'a', audioPath: '/a.wav' })).toMatch(
      /no los dos/,
    );
    expect(avatarIssue({ provider: 'heygen', text: 'Hola' })).toMatch(/foto/);
    expect(avatarIssue({ provider: 'did', text: 'Hola', imagePath: '/p.gif' })).toMatch(
      /JPG o PNG/,
    );
    expect(avatarIssue({ provider: 'did', text: 'Hola', imagePath: '/p.jpg' })).toBeNull();
    expect(avatarIssue({ provider: 'local', audioPath: '/v.exe' })).toMatch(/WAV/);
    expect(avatarIssue({ provider: 'local', text: 'x'.repeat(5001) })).toMatch(/5000/);
    expect(
      avatarIssue(
        { provider: 'did', text: 'Hola', imagePath: '/p.png' },
        { provider: 'did', ready: false, reason: 'Falta la clave' },
      ),
    ).toBe('Falta la clave');
    expect(AVATAR_INFO.local.usd).toBe(0);
    expect(AVATAR_INFO.heygen.usd).toBeNull();
  });

  it('D-ID: Basic auth, talk body and states', () => {
    expect(didAuth('dXNlcjpwYXNz', b64)).toBe('Basic dXNlcjpwYXNz');
    expect(didAuth('user:pass', b64)).toBe(`Basic ${b64('user:pass')}`);
    expect(didTalkBody('https://img', { audioUrl: 's3://a.mp3' })).toEqual({
      source_url: 'https://img',
      script: { type: 'audio', audio_url: 's3://a.mp3' },
      config: { stitch: true, result_format: 'mp4' },
    });
    expect(
      didTalkBody('https://img', { text: 'Hola', voiceId: 'es-MX-DaliaNeural' }).script,
    ).toEqual({
      type: 'text',
      input: 'Hola',
      provider: { type: 'microsoft', voice_id: 'es-MX-DaliaNeural' },
    });
    expect(didTalkState({ status: 'started' })).toEqual({ state: 'running' });
    expect(didTalkState({ status: 'done', result_url: 'https://v.mp4' })).toEqual({
      state: 'done',
      url: 'https://v.mp4',
    });
    expect(didTalkState({ status: 'rejected', error: { description: 'face' } })).toMatchObject({
      state: 'failed',
    });
    expect(serviceError('D-ID', 402, { kind: 'InsufficientCreditsError' })).toMatch(/créditos/);
    expect(serviceError('D-ID', 401, {})).toMatch(/clave/);
  });

  it('HeyGen v3: video body, ids and states', () => {
    expect(heygenVideoBody('av1', { audioAssetId: 'as1' }, '9:16')).toEqual({
      type: 'avatar',
      avatar_id: 'av1',
      title: 'Zinarix Studio',
      resolution: '720p',
      aspect_ratio: '9:16',
      audio_asset_id: 'as1',
    });
    expect(heygenVideoBody('av1', { text: 'Hola', voiceId: 'v1' })).toMatchObject({
      script: 'Hola',
      voice_id: 'v1',
    });
    expect(heygenId({ data: { asset_id: 'a' } }, ['asset_id'])).toBe('a');
    expect(heygenId({ data: { avatar_item: { id: 'b' } } }, ['avatar_id', 'id'])).toBe('b');
    expect(heygenId({ data: { video_id: 'c' } }, ['video_id', 'id'])).toBe('c');
    expect(heygenVideoState({ data: { status: 'processing' } })).toEqual({ state: 'running' });
    expect(heygenVideoState({ data: { status: 'completed', video_url: 'https://x' } })).toEqual({
      state: 'done',
      url: 'https://x',
    });
    expect(heygenVideoState({ data: { status: 'failed', failure_message: 'bad photo' } })).toEqual({
      state: 'failed',
      error: 'HeyGen falló (bad photo).',
    });
  });

  it('generate_avatar is offered to the agent and resolves project paths', () => {
    expect(MEDIA_TOOLS.some((t) => t.name === 'generate_avatar')).toBe(true);
    expect(TOOLS.some((t) => t.name === 'generate_avatar')).toBe(true);
    const r = avatarRequest({ text: 'Hola', provider: 'did', image: 'fotos/ana.jpg' }, dir);
    expect(r).toEqual({ provider: 'did', text: 'Hola', imagePath: join(dir, 'fotos', 'ana.jpg') });
    expect(
      avatarRequest({ text: 'Hola', image: '../fuera.jpg', provider: 'did' }, dir),
    ).toMatchObject({
      error: expect.stringMatching(/inside the open project/),
    });
    expect(avatarRequest({ provider: 'local' }, dir)).toMatchObject({ error: expect.any(String) });
  });
});

/** Raw RGB of one frame of a video at `t` seconds. */
function frameAt(file: string, t: number, w: number, h: number): Uint8Array {
  const out = execFileSync(
    ffmpeg!,
    [
      '-v',
      'error',
      '-ss',
      String(t),
      '-i',
      file,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  expect(out.length).toBe(w * h * 3);
  return new Uint8Array(out);
}

/** Dark-red mouth pixels around the mouth of a 1280×720 frame. */
function mouthPixels(f: Uint8Array, w: number): number {
  let n = 0;
  for (let y = 400; y < 470; y++)
    for (let x = 590; x < 690; x++) {
      const i = (y * w + x) * 3;
      if (f[i]! > 60 && f[i]! < 130 && f[i + 1]! < 60 && f[i + 2]! < 70) n++;
    }
  return n;
}

function probe(file: string): string {
  return execFileSync(
    tools.ffprobe!,
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,width,height:format=duration',
      '-of',
      'compact',
      file,
    ],
    { encoding: 'utf8' },
  );
}

describe.skipIf(!ffmpeg || !tools.ffprobe)('avatar: real render with FFmpeg', () => {
  let voice: string;
  beforeAll(() => {
    // 3 s: a tone for half a second, then half a second of silence (like syllables and pauses).
    voice = join(dir, 'voz.wav');
    execFileSync(ffmpeg!, [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=3:sample_rate=48000',
      '-af',
      "volume='if(lt(mod(t,1),0.5),1,0)':eval=frame",
      voice,
    ]);
  });

  it('renders a short clip of the drawn character whose mouth moves with the voice', async () => {
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys(),
      speak: () => Promise.reject(new Error('not used')),
    });
    const stages: string[] = [];
    const r = await svc.generate(
      't1',
      { provider: 'local', audioPath: voice, look: 'mar' },
      join(dir, 'out'),
      (p) => stages.push(p.stage),
    );
    expect(existsSync(r.path)).toBe(true);
    expect(r.path).toMatch(/avatar-.*\.mp4$/);
    expect(r.seconds).toBeCloseTo(3, 0);
    expect(stages).toContain('rendering');
    const info = probe(r.path);
    expect(info).toMatch(/codec_name=h264\|codec_type=video\|width=1280\|height=720/);
    expect(info).toMatch(/codec_name=aac\|codec_type=audio/);
    const dur = Number(/duration=([\d.]+)/.exec(info)?.[1]);
    expect(dur).toBeGreaterThan(2.8);
    expect(dur).toBeLessThan(3.3);
    // While the tone sounds the mouth is open; in the silences it is closed.
    const loud = mouthPixels(frameAt(r.path, 0.3, 1280, 720), 1280);
    const quiet = mouthPixels(frameAt(r.path, 0.9, 1280, 720), 1280);
    const loud2 = mouthPixels(frameAt(r.path, 2.3, 1280, 720), 1280);
    expect(loud).toBeGreaterThan(300);
    expect(loud2).toBeGreaterThan(300);
    expect(quiet).toBeLessThan(loud / 4);
  }, 60_000);

  it('vertical format and cancel', async () => {
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys(),
      speak: () => Promise.reject(new Error('x')),
    });
    const r = await svc.generate(
      't2',
      { provider: 'local', audioPath: voice, aspect: '9:16' },
      join(dir, 'out'),
    );
    expect(probe(r.path)).toMatch(/width=720\|height=1280/);
    const ac = new AbortController();
    const p = svc.generate(
      't3',
      { provider: 'local', audioPath: voice },
      join(dir, 'out'),
      () => ac.abort(),
      ac.signal,
    );
    await expect(p).rejects.toThrow(/Cancelado/);
  }, 60_000);

  it('local is not ready without FFmpeg; cloud is not ready without a key', async () => {
    const svc = new AvatarService({
      ffmpeg: () => null,
      keys: memKeys({ did: 'k' }),
      speak: async () => new Uint8Array(),
    });
    const st = await svc.status();
    expect(st.find((s) => s.provider === 'local')).toMatchObject({ ready: false });
    expect(st.find((s) => s.provider === 'did')).toMatchObject({ ready: true });
    expect(st.find((s) => s.provider === 'heygen')).toMatchObject({
      ready: false,
      reason: expect.stringMatching(/HeyGen/),
    });
    await expect(svc.generate('x', { provider: 'local', text: 'Hola' }, dir)).rejects.toThrow(
      /FFmpeg/,
    );
  });

  it.runIf(process.platform === 'win32')(
    'with the free voice of the computer (text → speech → avatar)',
    async () => {
      if (!(await localVoices()).available) return;
      const svc = new AvatarService({ ffmpeg: () => ffmpeg, keys: memKeys(), speak: speakLocally });
      const r = await svc.generate(
        't4',
        { provider: 'local', text: 'Hola, soy el avatar de Zinarix Studio.' },
        join(dir, 'out'),
      );
      expect(r.seconds).toBeGreaterThan(1);
      expect(statSync(r.path).size).toBeGreaterThan(10_000);
      // Somewhere in the clip the mouth is open.
      const opened = [0.4, 0.8, 1.2, 1.6].map((t) =>
        mouthPixels(frameAt(r.path, t, 1280, 720), 1280),
      );
      expect(Math.max(...opened)).toBeGreaterThan(150);
    },
    90_000,
  );

  // ---------------------------------------------------------------- cloud, with fake services

  const photo = join(dir, 'ana.jpg');
  const video = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]);
  beforeAll(() => writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])));

  interface Seen {
    method: string;
    url: string;
    headers: Headers;
    body: unknown;
  }
  function fake(routes: (s: Seen, n: number) => Response | undefined) {
    const seen: Seen[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const s: Seen = {
        method: init?.method ?? 'GET',
        url: String(input),
        headers: new Headers(init?.headers),
        body: init?.body,
      };
      seen.push(s);
      const r = routes(s, seen.filter((x) => x.url === s.url).length);
      if (!r) throw new Error(`unexpected ${s.method} ${s.url}`);
      return r;
    }) as typeof fetch;
    return { f, seen };
  }
  const json = (x: unknown, status = 200) =>
    new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });

  it('D-ID: uploads the photo and the voice, creates a talk, waits and downloads it', async () => {
    const { f, seen } = fake((s, n) => {
      if (s.url === 'https://api.d-id.com/images')
        return json({ url: 's3://img.jpg', id: 'i1' }, 201);
      if (s.url === 'https://api.d-id.com/audios')
        return json({ url: 's3://a.mp3', id: 'a1' }, 201);
      if (s.url === 'https://api.d-id.com/talks')
        return json({ id: 'tlk_1', status: 'created' }, 201);
      if (s.url === 'https://api.d-id.com/talks/tlk_1')
        return json(
          n < 2
            ? { status: 'started' }
            : { status: 'done', result_url: 'https://cdn.d-id.com/v.mp4' },
        );
      if (s.url === 'https://cdn.d-id.com/v.mp4') return new Response(video);
      return undefined;
    });
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys({ did: 'user:secret' }),
      speak: async () => new Uint8Array(readFileSync(voice)),
      fetch: f,
      pollMs: 5,
    });
    const r = await svc.generate(
      'd1',
      { provider: 'did', text: 'Hola', imagePath: photo },
      join(dir, 'cloud'),
    );
    expect(new Uint8Array(readFileSync(r.path))).toEqual(video);
    expect(seen[0]!.headers.get('authorization')).toBe(`Basic ${b64('user:secret')}`);
    const img = seen[0]!.body as FormData;
    expect((img.get('image') as File).type).toBe('image/jpeg');
    const aud = seen[1]!.body as FormData;
    expect((aud.get('audio') as File).type).toBe('audio/mpeg');
    expect((aud.get('audio') as File).size).toBeGreaterThan(1000);
    const talk = JSON.parse(seen[2]!.body as string);
    expect(talk).toEqual(didTalkBody('s3://img.jpg', { audioUrl: 's3://a.mp3' }));
    expect(seen.filter((s) => s.url.endsWith('/talks/tlk_1')).length).toBe(2);
  }, 30_000);

  it('D-ID: a named service voice skips the audio upload; errors are explained', async () => {
    const { f, seen } = fake((s) => {
      if (s.url.endsWith('/images')) return json({ url: 'https://i.jpg' }, 201);
      if (s.url.endsWith('/talks'))
        return json({ kind: 'InsufficientCreditsError', description: 'no credits' }, 402);
      return undefined;
    });
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys({ did: 'k' }),
      speak: async () => {
        throw new Error('no');
      },
      fetch: f,
      pollMs: 5,
    });
    await expect(
      svc.generate(
        'd2',
        { provider: 'did', text: 'Hola', voice: 'es-MX-DaliaNeural', imagePath: photo },
        dir,
      ),
    ).rejects.toThrow(/créditos/);
    expect(seen.some((s) => s.url.endsWith('/audios'))).toBe(false);
    expect(JSON.parse(seen[1]!.body as string).script.provider.voice_id).toBe('es-MX-DaliaNeural');
  });

  it('HeyGen: asset, photo avatar, voice asset, video, status and download', async () => {
    let assets = 0;
    const { f, seen } = fake((s, n) => {
      if (s.url === 'https://api.heygen.com/v3/assets')
        return json({ data: { asset_id: ++assets === 1 ? 'photo1' : 'voice1', url: 'https://a' } });
      if (s.url === 'https://api.heygen.com/v3/avatars')
        return json({ data: { avatar_item: { id: 'av9' } } });
      if (s.url === 'https://api.heygen.com/v3/videos') return json({ data: { video_id: 'vid7' } });
      if (s.url === 'https://api.heygen.com/v3/videos/vid7')
        return json({
          data:
            n < 3
              ? { status: 'processing' }
              : { status: 'completed', video_url: 'https://files.heygen.ai/v.mp4' },
        });
      if (s.url === 'https://files.heygen.ai/v.mp4') return new Response(video);
      return undefined;
    });
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys({ heygen: 'hg-key' }),
      speak: async () => new Uint8Array(),
      fetch: f,
      pollMs: 5,
    });
    const r = await svc.generate(
      'h1',
      { provider: 'heygen', audioPath: voice, imagePath: photo, aspect: '9:16' },
      join(dir, 'cloud'),
    );
    expect(new Uint8Array(readFileSync(r.path))).toEqual(video);
    expect(
      seen.every(
        (s) => s.url.startsWith('https://files') || s.headers.get('x-api-key') === 'hg-key',
      ),
    ).toBe(true);
    expect(((seen[0]!.body as FormData).get('file') as File).type).toBe('image/jpeg');
    expect(JSON.parse(seen[1]!.body as string)).toEqual({
      type: 'photo',
      name: 'Zinarix Studio',
      file: { type: 'asset_id', asset_id: 'photo1' },
    });
    expect(((seen[2]!.body as FormData).get('file') as File).type).toBe('audio/mpeg');
    expect(JSON.parse(seen[3]!.body as string)).toEqual(
      heygenVideoBody('av9', { audioAssetId: 'voice1' }, '9:16'),
    );
  }, 30_000);

  it('HeyGen: a failed video and a refused key come back as clear errors', async () => {
    const failed = fake((s) => {
      if (s.url.endsWith('/v3/assets')) return json({ data: { asset_id: 'p' } });
      if (s.url.endsWith('/v3/avatars')) return json({ data: { avatar_id: 'a' } });
      if (s.url.endsWith('/v3/videos')) return json({ data: { video_id: 'v' } });
      if (s.url.endsWith('/v3/videos/v'))
        return json({ data: { status: 'failed', failure_message: 'no face found' } });
      return undefined;
    });
    const mk = (f: typeof fetch) =>
      new AvatarService({
        ffmpeg: () => ffmpeg,
        keys: memKeys({ heygen: 'k' }),
        speak: async () => new Uint8Array(),
        fetch: f,
        pollMs: 5,
      });
    await expect(
      mk(failed.f).generate(
        'h2',
        { provider: 'heygen', text: 'Hola', voice: 'v1', imagePath: photo },
        dir,
      ),
    ).rejects.toThrow(/no face found/);
    const refused = fake(() => json({ error: { message: 'invalid key' } }, 401));
    await expect(
      mk(refused.f).generate(
        'h3',
        { provider: 'heygen', text: 'Hola', voice: 'v1', imagePath: photo },
        dir,
      ),
    ).rejects.toThrow(/no aceptó la clave/);
  });

  it('the approval card says what it costs (free here, credits on HeyGen / D-ID)', async () => {
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys({ did: 'k' }),
      speak: async () => new Uint8Array(),
    });
    const media = { avatar: svc } as unknown as MediaService;
    const local = await mediaPreview(media, 'generate_avatar', { text: 'Hola' }, dir);
    expect(local.action).toMatch(/Personaje animado/);
    expect(local.warning).toMatch(/Gratis/);
    expect(local.command).toBe('Hola');
    const did = await mediaPreview(
      media,
      'generate_avatar',
      { text: 'Hola', provider: 'did', image: 'ana.jpg' },
      dir,
    );
    expect(did.warning).toMatch(/créditos.*D-ID/);
    const heygen = await mediaPreview(
      media,
      'generate_avatar',
      { text: 'Hola', provider: 'heygen', image: 'ana.jpg' },
      dir,
    );
    expect(heygen.warning).toMatch(/clave de HeyGen/);
  });

  it('the generate_avatar tool makes the clip in media/generated of the project', async () => {
    const project = join(dir, 'proyecto');
    const svc = new AvatarService({
      ffmpeg: () => ffmpeg,
      keys: memKeys(),
      speak: async () => new Uint8Array(readFileSync(voice)),
    });
    const media = {
      avatar: svc,
      outDir: (root?: string) => join(root!, 'media', 'generated'),
    } as unknown as MediaService;
    const r = await runMediaTool(
      media,
      'generate_avatar',
      { text: 'Hola a todos', look: 'bosque', aspect: '1:1' },
      project,
      new AbortController().signal,
      'c1',
    );
    expect(r.ok).toBe(true);
    const path = /File: (.+)/.exec(r.content)?.[1]?.trim();
    expect(path && path.startsWith(join(project, 'media', 'generated'))).toBe(true);
    expect(probe(path!)).toMatch(/width=720\|height=720/);
    expect(r.content).toMatch(/video_add_media/);
    const bad = await runMediaTool(
      media,
      'generate_avatar',
      { provider: 'heygen', text: 'Hola' },
      project,
      new AbortController().signal,
      'c2',
    );
    expect(bad.ok).toBe(false);
    expect(bad.content).toMatch(/foto/);
  }, 60_000);
});
