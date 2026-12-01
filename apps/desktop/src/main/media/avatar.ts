/**
 * Fase 4D (plan de funciones): talking avatars (generate_avatar and the Generate panel).
 *
 * - local: the drawn character of shared/videoAvatar.ts. The voice is decoded by FFmpeg to
 *   16 kHz mono samples, the mouth follows its loudness, and the frames are piped raw to FFmpeg,
 *   which writes an H.264 + AAC MP4. Only the few distinct frames (mouth × eyes) are drawn.
 * - heygen (API v3): upload the photo as an asset, make a photo avatar of it, upload the voice,
 *   create the video, poll it, download it.
 * - did (D-ID Talks): upload the photo and the voice, create a talk, poll it, download it.
 *
 * The keys live in the system keychain (one TokenStore each), never in a settings file, and
 * never reach the renderer: the panel only learns whether one is saved.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AVATAR_FPS,
  AVATAR_INFO,
  AVATAR_MAX_SECONDS,
  AVATAR_PROVIDERS,
  DID_BASE,
  HEYGEN_BASE,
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
  type AvatarProvider,
  type AvatarRequest,
  type AvatarStatus,
  type JobState,
  type Mouth,
} from '../../shared/videoAvatar.js';
import { slugify } from '../../shared/mediaGen.js';

export interface AvatarKeys {
  get(provider: 'heygen' | 'did'): string | null;
  set(provider: 'heygen' | 'did', key: string | null): void;
}

export interface AvatarDeps {
  ffmpeg: () => string | null;
  keys: AvatarKeys;
  /** Text → WAV bytes with the free voice of the computer. */
  speak: (text: string, voice: string | undefined, signal: AbortSignal) => Promise<Uint8Array>;
  /** Whether the computer has a voice (for the local status). */
  hasVoice?: () => Promise<boolean>;
  fetch?: typeof fetch;
  /** Poll interval of the cloud jobs (short in the tests). */
  pollMs?: number;
  /** Longest wait for a cloud job. */
  maxWaitMs?: number;
}

export type AvatarProgress = (p: { stage: string; percent?: number }) => void;

export interface AvatarResult {
  path: string;
  provider: AvatarProvider;
  seconds: number;
  ms: number;
  warnings: string[];
}

const MAX_UPLOAD = 30 * 1024 * 1024;
const MAX_RESULT = 500 * 1024 * 1024;
const SAMPLE_RATE = 16_000;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Cancelado.'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('Cancelado.'));
      },
      { once: true },
    );
  });

/** Runs FFmpeg; resolves with stdout (bounded) or rejects with the end of stderr. */
function ffmpegRun(
  bin: string,
  args: string[],
  signal: AbortSignal,
  opts: { stdin?: (w: NodeJS.WritableStream) => Promise<void>; maxOut?: number } = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', ...args], {
      stdio: [opts.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const out: Buffer[] = [];
    let size = 0;
    let err = '';
    const kill = () => p.kill('SIGKILL');
    signal.addEventListener('abort', kill, { once: true });
    p.stdout!.on('data', (d: Buffer) => {
      size += d.length;
      if (size > (opts.maxOut ?? 64 * 1024 * 1024)) return kill();
      out.push(d);
    });
    p.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    p.on('error', reject);
    p.on('close', (code) => {
      signal.removeEventListener('abort', kill);
      if (signal.aborted) return reject(new Error('Cancelado.'));
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`FFmpeg falló (${code}): ${err.trim() || 'sin detalle'}`));
    });
    if (opts.stdin && p.stdin) {
      p.stdin.on('error', () => {
        /* FFmpeg closed early: its exit code tells why */
      });
      opts
        .stdin(p.stdin)
        .then(() => p.stdin!.end())
        .catch(() => kill());
    }
  });
}

export class AvatarService {
  private readonly fetch: typeof fetch;
  private readonly pollMs: number;
  private readonly maxWaitMs: number;
  private running = new Map<string, AbortController>();

  constructor(private readonly d: AvatarDeps) {
    // Read on every call (not bound once), so a test can stand in for the services.
    this.fetch = d.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.pollMs = d.pollMs ?? 3000;
    this.maxWaitMs = d.maxWaitMs ?? 15 * 60_000;
  }

  async status(): Promise<AvatarStatus[]> {
    const ff = Boolean(this.d.ffmpeg());
    const voice = this.d.hasVoice ? await this.d.hasVoice().catch(() => false) : true;
    return AVATAR_PROVIDERS.map((provider) => {
      if (provider === 'local')
        return ff
          ? {
              provider,
              ready: true,
              ...(voice ? {} : { reason: 'No hay voz del sistema: usa un audio tuyo.' }),
            }
          : { provider, ready: false, reason: 'Falta FFmpeg (instálalo desde Video Studio).' };
      const key = this.d.keys.get(provider);
      return key
        ? { provider, ready: true }
        : {
            provider,
            ready: false,
            reason: `Agrega tu clave de ${provider === 'heygen' ? 'HeyGen' : 'D-ID'} en Generar → Avatar.`,
          };
    });
  }

  setKey(provider: 'heygen' | 'did', key: string | null): void {
    this.d.keys.set(provider, key && key.trim() ? key.trim() : null);
  }

  abort(id: string): void {
    this.running.get(id)?.abort();
  }

  /** Makes the clip and saves it in `outDir`; returns its path. */
  async generate(
    id: string,
    req: AvatarRequest,
    outDir: string,
    onProgress: AvatarProgress = () => {},
    outer?: AbortSignal,
  ): Promise<AvatarResult> {
    const st = (await this.status()).find((s) => s.provider === req.provider);
    const issue = avatarIssue(req, st);
    if (issue) throw new Error(issue);
    const ac = new AbortController();
    const stop = () => ac.abort();
    outer?.addEventListener('abort', stop, { once: true });
    this.running.set(id, ac);
    const started = Date.now();
    const tmp = await mkdtemp(join(tmpdir(), 'zs-avatar-'));
    try {
      const warnings: string[] = [];
      const useServiceVoice = req.provider !== 'local' && !!req.text && !!req.voice;
      // The voice as a file (unless the service reads the text with its own voice).
      let audio: string | null = null;
      if (req.audioPath) audio = req.audioPath;
      else if (!useServiceVoice) {
        onProgress({ stage: 'voice' });
        audio = join(tmp, 'voice.wav');
        await writeFile(
          audio,
          await this.d.speak(
            req.text!,
            req.provider === 'local' ? req.voice : undefined,
            ac.signal,
          ),
        );
      }
      if (req.provider === 'local' && req.imagePath)
        warnings.push(
          'El personaje animado no usa la foto: para hacer hablar una foto usa HeyGen o D-ID.',
        );
      await mkdir(outDir, { recursive: true });
      const name = `avatar-${slugify(req.text ?? req.audioPath?.split(/[\\/]/).pop() ?? 'voz') || 'voz'}-${Date.now().toString(36)}.mp4`;
      const out = join(outDir, name);
      let seconds: number;
      if (req.provider === 'local')
        seconds = await this.renderLocal(req, audio!, out, tmp, ac.signal, onProgress);
      else {
        const url =
          req.provider === 'did'
            ? await this.runDid(req, audio, tmp, ac.signal, onProgress)
            : await this.runHeygen(req, audio, tmp, ac.signal, onProgress);
        onProgress({ stage: 'downloading' });
        await writeFile(out, await this.download(url, ac.signal));
        seconds = await this.duration(out, ac.signal).catch(() => 0);
      }
      return { path: out, provider: req.provider, seconds, ms: Date.now() - started, warnings };
    } catch (e) {
      if (ac.signal.aborted) throw new Error('Cancelado.');
      throw e instanceof Error ? e : new Error(String(e));
    } finally {
      outer?.removeEventListener('abort', stop);
      this.running.delete(id);
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  private ff(): string {
    const f = this.d.ffmpeg();
    if (!f) throw new Error('Falta FFmpeg (instálalo desde Video Studio).');
    return f;
  }

  /** 16 kHz mono int16 samples of any audio FFmpeg reads. */
  private async samples(audio: string, signal: AbortSignal): Promise<Int16Array> {
    const raw = await ffmpegRun(
      this.ff(),
      [
        '-i',
        audio,
        '-t',
        String(AVATAR_MAX_SECONDS),
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1',
      ],
      signal,
      { maxOut: AVATAR_MAX_SECONDS * SAMPLE_RATE * 2 + 1024 },
    );
    const copy = new Uint8Array(raw.length - (raw.length % 2));
    copy.set(raw.subarray(0, copy.length));
    return new Int16Array(copy.buffer);
  }

  private async duration(file: string, signal: AbortSignal): Promise<number> {
    const s = await this.samples(file, signal);
    return s.length / SAMPLE_RATE;
  }

  private async renderLocal(
    req: AvatarRequest,
    audio: string,
    out: string,
    tmp: string,
    signal: AbortSignal,
    onProgress: AvatarProgress,
  ): Promise<number> {
    onProgress({ stage: 'lipsync' });
    const samples = await this.samples(audio, signal);
    if (!samples.length) throw new Error('El audio no tiene sonido que se pueda leer.');
    const mouths = mouthTrack(samples, SAMPLE_RATE, AVATAR_FPS);
    const blinks = blinkTrack(mouths.length, AVATAR_FPS);
    const { width, height } = avatarSize(req.aspect);
    const look = req.look ?? 'sol';
    const cache = new Map<string, Uint8Array>();
    const frame = (m: Mouth, closed: boolean) => {
      const k = `${m}${closed ? 1 : 0}`;
      let f = cache.get(k);
      if (!f) cache.set(k, (f = drawAvatar(width, height, look, m, closed)));
      return f;
    };
    // The voice in a plain WAV next to the frames, so FFmpeg reads both at its own pace.
    const wav = join(tmp, 'voice16k.wav');
    await ffmpegRun(
      this.ff(),
      ['-y', '-i', audio, '-t', String(AVATAR_MAX_SECONDS), '-ac', '1', '-ar', '48000', wav],
      signal,
    );
    onProgress({ stage: 'rendering', percent: 0 });
    const total = mouths.length;
    await ffmpegRun(
      this.ff(),
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${width}x${height}`,
        '-r',
        String(AVATAR_FPS),
        '-i',
        'pipe:0',
        '-i',
        wav,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-tune',
        'animation',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-shortest',
        '-movflags',
        '+faststart',
        out,
      ],
      signal,
      {
        stdin: async (w) => {
          for (let i = 0; i < total; i++) {
            if (signal.aborted) throw new Error('Cancelado.');
            const ok = w.write(frame(mouths[i]!, blinks[i]!));
            if (!ok) await new Promise<void>((r) => w.once('drain', () => r()));
            if (i % 25 === 0)
              onProgress({ stage: 'rendering', percent: Math.round((i / total) * 100) });
          }
        },
      },
    );
    onProgress({ stage: 'rendering', percent: 100 });
    return total / AVATAR_FPS;
  }

  // ------------------------------------------------------------ cloud helpers

  private async readUpload(path: string, what: string): Promise<Uint8Array<ArrayBuffer>> {
    if ((await stat(path)).size > MAX_UPLOAD) throw new Error(`${what} pasa de 30 MB.`);
    const b = await readFile(path);
    const out = new Uint8Array(b.length);
    out.set(b);
    return out;
  }

  /** The voice as MP3 (small enough for the upload limits: D-ID takes 6 MB). */
  private async voiceMp3(audio: string, tmp: string, signal: AbortSignal): Promise<string> {
    const mp3 = join(tmp, 'voice.mp3');
    await ffmpegRun(
      this.ff(),
      [
        '-y',
        '-i',
        audio,
        '-t',
        String(AVATAR_MAX_SECONDS),
        '-ac',
        '1',
        '-ar',
        '44100',
        '-b:a',
        '96k',
        mp3,
      ],
      signal,
    );
    return mp3;
  }

  private async json(
    name: string,
    url: string,
    init: RequestInit,
    signal: AbortSignal,
  ): Promise<unknown> {
    const res = await this.fetch(url, { ...init, signal });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      /* not JSON: keep the text */
    }
    if (!res.ok) throw new Error(serviceError(name, res.status, body));
    return body;
  }

  private async poll(
    check: () => Promise<JobState>,
    signal: AbortSignal,
    onProgress: AvatarProgress,
  ): Promise<string> {
    const until = Date.now() + this.maxWaitMs;
    onProgress({ stage: 'waiting' });
    for (;;) {
      const s = await check();
      if (s.state === 'done') return s.url;
      if (s.state === 'failed') throw new Error(s.error);
      if (Date.now() > until) throw new Error('El servicio tardó demasiado (más de 15 min).');
      await sleep(this.pollMs, signal);
    }
  }

  private async download(url: string, signal: AbortSignal): Promise<Uint8Array> {
    if (!/^https:\/\//i.test(url))
      throw new Error('El servicio dio una dirección del video que no es https.');
    const res = await this.fetch(url, { signal });
    if (!res.ok) throw new Error(`No se pudo bajar el video (${res.status}).`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > MAX_RESULT) throw new Error('El video pasa de 500 MB.');
    return buf;
  }

  private key(p: 'heygen' | 'did'): string {
    const k = this.d.keys.get(p);
    if (!k) throw new Error(`Falta la clave de ${p === 'heygen' ? 'HeyGen' : 'D-ID'}.`);
    return k;
  }

  private static mime(path: string): string {
    return /\.png$/i.test(path) ? 'image/png' : 'image/jpeg';
  }

  private async runDid(
    req: AvatarRequest,
    audio: string | null,
    tmp: string,
    signal: AbortSignal,
    onProgress: AvatarProgress,
  ): Promise<string> {
    const auth = didAuth(this.key('did'), (s) => Buffer.from(s, 'utf8').toString('base64'));
    const headers = { Authorization: auth, Accept: 'application/json' };
    onProgress({ stage: 'uploading' });
    const img = new FormData();
    const imgName = AvatarService.mime(req.imagePath!) === 'image/png' ? 'photo.png' : 'photo.jpg';
    img.append(
      'image',
      new Blob([await this.readUpload(req.imagePath!, 'La foto')], {
        type: AvatarService.mime(req.imagePath!),
      }),
      imgName,
    );
    const imageUrl = String(
      obj(
        await this.json(
          'D-ID',
          `${DID_BASE}/images`,
          { method: 'POST', headers, body: img },
          signal,
        ),
      ).url ?? '',
    );
    if (!imageUrl) throw new Error('D-ID no devolvió la dirección de la foto.');
    let voice: Parameters<typeof didTalkBody>[1];
    if (audio) {
      const mp3 = await this.voiceMp3(audio, tmp, signal);
      const fd = new FormData();
      fd.append(
        'audio',
        new Blob([await this.readUpload(mp3, 'El audio')], { type: 'audio/mpeg' }),
        'voice.mp3',
      );
      const audioUrl = String(
        obj(
          await this.json(
            'D-ID',
            `${DID_BASE}/audios`,
            { method: 'POST', headers, body: fd },
            signal,
          ),
        ).url ?? '',
      );
      if (!audioUrl) throw new Error('D-ID no devolvió la dirección del audio.');
      voice = { audioUrl };
    } else voice = { text: req.text!, voiceId: req.voice! };
    onProgress({ stage: 'sending' });
    const talk = obj(
      await this.json(
        'D-ID',
        `${DID_BASE}/talks`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(didTalkBody(imageUrl, voice)),
        },
        signal,
      ),
    );
    const id = typeof talk.id === 'string' ? talk.id : '';
    if (!/^[\w-]+$/.test(id)) throw new Error('D-ID no devolvió el id del video.');
    return this.poll(
      async () =>
        didTalkState(await this.json('D-ID', `${DID_BASE}/talks/${id}`, { headers }, signal)),
      signal,
      onProgress,
    );
  }

  private async heygenAsset(
    headers: Record<string, string>,
    data: Uint8Array<ArrayBuffer>,
    type: string,
    name: string,
    signal: AbortSignal,
  ): Promise<string> {
    const fd = new FormData();
    fd.append('file', new Blob([data], { type }), name);
    const id = heygenId(
      await this.json(
        'HeyGen',
        `${HEYGEN_BASE}/v3/assets`,
        { method: 'POST', headers, body: fd },
        signal,
      ),
      ['asset_id', 'id'],
    );
    if (!id) throw new Error('HeyGen no devolvió el id del archivo subido.');
    return id;
  }

  private async runHeygen(
    req: AvatarRequest,
    audio: string | null,
    tmp: string,
    signal: AbortSignal,
    onProgress: AvatarProgress,
  ): Promise<string> {
    const headers = { 'x-api-key': this.key('heygen'), Accept: 'application/json' };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };
    onProgress({ stage: 'uploading' });
    const mime = AvatarService.mime(req.imagePath!);
    const photo = await this.heygenAsset(
      headers,
      await this.readUpload(req.imagePath!, 'La foto'),
      mime,
      mime === 'image/png' ? 'photo.png' : 'photo.jpg',
      signal,
    );
    const avatar = heygenId(
      await this.json(
        'HeyGen',
        `${HEYGEN_BASE}/v3/avatars`,
        {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            type: 'photo',
            name: 'Zinarix Studio',
            file: { type: 'asset_id', asset_id: photo },
          }),
        },
        signal,
      ),
      ['avatar_id', 'id'],
    );
    if (!avatar) throw new Error('HeyGen no devolvió el id del avatar de la foto.');
    const voice = audio
      ? {
          audioAssetId: await this.heygenAsset(
            headers,
            await this.readUpload(await this.voiceMp3(audio, tmp, signal), 'El audio'),
            'audio/mpeg',
            'voice.mp3',
            signal,
          ),
        }
      : { text: req.text!, voiceId: req.voice! };
    onProgress({ stage: 'sending' });
    const video = heygenId(
      await this.json(
        'HeyGen',
        `${HEYGEN_BASE}/v3/videos`,
        {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify(heygenVideoBody(avatar, voice, req.aspect)),
        },
        signal,
      ),
      ['video_id', 'id'],
    );
    if (!video || !/^[\w-]+$/.test(video)) throw new Error('HeyGen no devolvió el id del video.');
    return this.poll(
      async () =>
        heygenVideoState(
          await this.json('HeyGen', `${HEYGEN_BASE}/v3/videos/${video}`, { headers }, signal),
        ),
      signal,
      onProgress,
    );
  }
}

const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' ? (x as Record<string, unknown>) : {};

export { AVATAR_INFO };
