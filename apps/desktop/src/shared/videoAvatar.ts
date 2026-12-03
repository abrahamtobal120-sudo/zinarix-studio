/**
 * Fase 4D (plan de funciones): talking avatars, the part shared by main, the renderer and the
 * tests. Pure (no Node, no DOM).
 *
 * Three ways to make one:
 * - "local": a drawn character of Zinarix whose mouth follows the loudness of the voice. Free,
 *   nothing leaves the computer; the frames are drawn here and FFmpeg makes the MP4.
 * - "heygen" (API v3) and "did" (D-ID Talks): a photo of a real person that talks. Paid, with
 *   the user's own key; the photo and the voice are uploaded to that service.
 *
 * The voice is the same for the three: the user's audio file, or the text read by the free
 * voice of the computer (or, for the cloud ones, by a voice of the service when one is named).
 */

export type AvatarProvider = 'local' | 'heygen' | 'did';
export const AVATAR_PROVIDERS: readonly AvatarProvider[] = ['local', 'heygen', 'did'];
export type AvatarAspect = '16:9' | '9:16' | '1:1';
export const AVATAR_ASPECTS: readonly AvatarAspect[] = ['16:9', '9:16', '1:1'];
export type AvatarLook = 'sol' | 'mar' | 'noche' | 'bosque';
export const AVATAR_LOOKS: readonly AvatarLook[] = ['sol', 'mar', 'noche', 'bosque'];

export const AVATAR_MAX_TEXT = 5_000;
/** Longest clip (seconds): bounds the local render and what the services accept. */
export const AVATAR_MAX_SECONDS = 300;
export const AVATAR_FPS = 25;

export interface AvatarRequest {
  provider: AvatarProvider;
  /** What the avatar says (read by a voice). Either this or `audioPath`. */
  text?: string;
  /** The user's own voice recording (absolute path). */
  audioPath?: string;
  /** The person's photo (absolute path; JPG or PNG). Needed for heygen and did. */
  imagePath?: string;
  /** Voice: a system voice for "local" text; a voice id of the service for heygen / did. */
  voice?: string;
  aspect?: AvatarAspect;
  /** Colours of the drawn character ("local"). */
  look?: AvatarLook;
}

export interface AvatarProviderInfo {
  id: AvatarProvider;
  label: string;
  /** Needs a key of the service (kept in the system keychain). */
  needsKey: boolean;
  needsImage: boolean;
  /** 0 = free; null = the service bills in credits of the user's plan (no unit price). */
  usd: number | null;
  note: string;
  keyUrl?: string;
  source: string;
  verifiedAt: string;
}

export const AVATAR_INFO: Record<AvatarProvider, AvatarProviderInfo> = {
  local: {
    id: 'local',
    label: 'Personaje animado (gratis, en esta PC)',
    needsKey: false,
    needsImage: false,
    usd: 0,
    note: 'Un personaje dibujado que mueve la boca y parpadea al ritmo de la voz. No usa internet ni cuesta nada.',
    source: 'local',
    verifiedAt: '2026-11-30',
  },
  heygen: {
    id: 'heygen',
    label: 'HeyGen (foto que habla)',
    needsKey: true,
    needsImage: true,
    usd: null,
    note: 'Hace hablar la foto de una persona. HeyGen cobra en créditos de tu plan: el costo no se estima. La foto y la voz se suben a HeyGen.',
    keyUrl: 'https://app.heygen.com/settings?nav=API',
    source: 'https://developers.heygen.com/photo-avatar.md',
    verifiedAt: '2026-11-30',
  },
  did: {
    id: 'did',
    label: 'D-ID (foto que habla)',
    needsKey: true,
    needsImage: true,
    usd: null,
    note: 'Hace hablar la foto de una persona. D-ID cobra en créditos de tu plan: el costo no se estima. La foto y la voz se suben a D-ID.',
    keyUrl: 'https://studio.d-id.com/account-settings',
    source: 'https://docs.d-id.com/reference/createtalk',
    verifiedAt: '2026-11-30',
  },
};

/** What the panel and the tool know of each provider right now. */
export interface AvatarStatus {
  provider: AvatarProvider;
  /** Key saved (cloud) / FFmpeg and a voice found (local). */
  ready: boolean;
  /** Why it is not ready, in the user's words. */
  reason?: string;
}

const IMAGE_EXT = /\.(jpe?g|png)$/i;
const AUDIO_EXT = /\.(wav|mp3|m4a|aac|ogg|flac|opus|webm|mp4)$/i;

/** Problems that make a request impossible before anything runs (null = fine). */
export function avatarIssue(req: AvatarRequest, status?: AvatarStatus): string | null {
  if (!AVATAR_PROVIDERS.includes(req.provider))
    return `"${String(req.provider)}" no es un proveedor de avatares (local, heygen o did).`;
  const info = AVATAR_INFO[req.provider];
  const text = req.text?.trim() ?? '';
  if (!text && !req.audioPath) return 'Escribe lo que dice el avatar o elige un audio con la voz.';
  if (text && req.audioPath) return 'Da el texto o el audio, no los dos.';
  if (text.length > AVATAR_MAX_TEXT) return `El texto pasa de ${AVATAR_MAX_TEXT} caracteres.`;
  if (req.audioPath && !AUDIO_EXT.test(req.audioPath))
    return 'El audio tiene que ser WAV, MP3, M4A, AAC, OGG, FLAC u Opus.';
  if (info.needsImage && !req.imagePath)
    return `${info.label} necesita la foto de la persona (JPG o PNG).`;
  if (req.imagePath && !IMAGE_EXT.test(req.imagePath)) return 'La foto tiene que ser JPG o PNG.';
  if (req.aspect && !AVATAR_ASPECTS.includes(req.aspect))
    return 'El formato tiene que ser 16:9, 9:16 o 1:1.';
  if (req.look && !AVATAR_LOOKS.includes(req.look))
    return `El estilo tiene que ser ${AVATAR_LOOKS.join(', ')}.`;
  if (status && !status.ready) return status.reason ?? `${info.label} no está listo.`;
  return null;
}

/** Cost line for the approval card. */
export function avatarCostText(provider: AvatarProvider): string {
  const info = AVATAR_INFO[provider];
  if (info.usd === 0) return 'Gratis: se hace en esta PC y nada sale de tu equipo.';
  const name = provider === 'heygen' ? 'HeyGen' : 'D-ID';
  return `${name} cobra en créditos de tu plan (no publica un precio por segundo que se pueda estimar). Se usa tu cuenta de ${name}; la foto y la voz se suben a ${name}.`;
}

/** Frame size of the local render. */
export function avatarSize(aspect: AvatarAspect = '16:9'): { width: number; height: number } {
  if (aspect === '9:16') return { width: 720, height: 1280 };
  if (aspect === '1:1') return { width: 720, height: 720 };
  return { width: 1280, height: 720 };
}

// ---------------------------------------------------------------- lip sync

/** Mouth shapes: 0 closed, 1 a little open, 2 open, 3 wide open. */
export type Mouth = 0 | 1 | 2 | 3;

/**
 * How open the mouth is on each video frame, from the voice's samples (mono, -1…1 or int16).
 * Loudness per frame relative to the loud part of this voice (90th percentile), opened fast and
 * closed a bit slower so it does not flicker, with short pauses closing it.
 */
export function mouthTrack(
  samples: ArrayLike<number>,
  sampleRate: number,
  fps = AVATAR_FPS,
): Mouth[] {
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  const per = sampleRate / fps;
  const frames = Math.max(1, Math.ceil(samples.length / per));
  const rms = new Array<number>(frames).fill(0);
  for (let f = 0; f < frames; f++) {
    const a = Math.floor(f * per);
    const b = Math.min(samples.length, Math.floor((f + 1) * per));
    let s = 0;
    for (let i = a; i < b; i++) {
      const v = (samples[i] as number) * scale;
      s += v * v;
    }
    rms[f] = b > a ? Math.sqrt(s / (b - a)) : 0;
  }
  const FLOOR = 0.008;
  const loud = rms.filter((v) => v > FLOOR).sort((x, y) => x - y);
  const ref = loud.length ? Math.max(loud[Math.floor((loud.length - 1) * 0.9)]!, FLOOR * 2) : 1;
  const out: Mouth[] = [];
  let env = 0;
  for (const v of rms) {
    const level = v <= FLOOR ? 0 : v / ref;
    env = level >= env ? level : Math.max(level, env * 0.55);
    out.push(env < 0.12 ? 0 : env < 0.35 ? 1 : env < 0.7 ? 2 : 3);
  }
  return out;
}

/** Which frames have the eyes closed: a 3-frame blink every 2.5–5 s (repeatable with seed). */
export function blinkTrack(frames: number, fps = AVATAR_FPS, seed = 7): boolean[] {
  const out = new Array<boolean>(frames).fill(false);
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  let f = Math.round(fps * (1 + rand() * 1.5));
  while (f < frames) {
    for (let i = 0; i < 3 && f + i < frames; i++) out[f + i] = true;
    f += Math.round(fps * (2.5 + rand() * 2.5));
  }
  return out;
}

// ---------------------------------------------------------------- the drawn character

interface LookColors {
  bg: string;
  disc: string;
  skin: string;
  hair: string;
  shirt: string;
  collar: string;
}

export const LOOK_COLORS: Record<AvatarLook, LookColors> = {
  sol: {
    bg: '#fde7c8',
    disc: '#f9c98b',
    skin: '#e8b48f',
    hair: '#5a3825',
    shirt: '#e0603a',
    collar: '#f4f1ea',
  },
  mar: {
    bg: '#d6ecf5',
    disc: '#9fd0e6',
    skin: '#c98e6b',
    hair: '#1f2a36',
    shirt: '#2f6fa8',
    collar: '#e9f2f7',
  },
  noche: {
    bg: '#1d2233',
    disc: '#323a57',
    skin: '#f0c9a8',
    hair: '#c9a24a',
    shirt: '#7856c8',
    collar: '#d9d3ee',
  },
  bosque: {
    bg: '#e3efd9',
    disc: '#b9d7a2',
    skin: '#8f5f43',
    hair: '#16120f',
    shirt: '#3f7d4a',
    collar: '#f1efe6',
  },
};

type RGB = [number, number, number];

function hex(c: string): RGB {
  const v = /^#?([0-9a-f]{6})$/i.exec(c)?.[1] ?? '000000';
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/** A tiny RGB painter with anti-aliased ellipses and rounded boxes (distance fields). */
class Painter {
  readonly px: Uint8Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Uint8Array(w * h * 3);
  }

  fill(c: string): void {
    const [r, g, b] = hex(c);
    for (let i = 0; i < this.px.length; i += 3) {
      this.px[i] = r;
      this.px[i + 1] = g;
      this.px[i + 2] = b;
    }
  }

  private blend(i: number, [r, g, b]: RGB, a: number): void {
    const p = this.px;
    p[i] = p[i]! + (r - p[i]!) * a;
    p[i + 1] = p[i + 1]! + (g - p[i + 1]!) * a;
    p[i + 2] = p[i + 2]! + (b - p[i + 2]!) * a;
  }

  /** Signed distance (pixels, < 0 inside) over the shape's box, then blended. */
  private shape(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    dist: (x: number, y: number) => number,
  ): void {
    const c = hex(color);
    const xa = Math.max(0, Math.floor(x0) - 1);
    const xb = Math.min(this.w - 1, Math.ceil(x1) + 1);
    const ya = Math.max(0, Math.floor(y0) - 1);
    const yb = Math.min(this.h - 1, Math.ceil(y1) + 1);
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) {
        const d = dist(x + 0.5, y + 0.5);
        const a = d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d;
        if (a > 0) this.blend((y * this.w + x) * 3, c, a);
      }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: string): void {
    if (rx <= 0 || ry <= 0) return;
    const m = Math.min(rx, ry);
    this.shape(cx - rx, cy - ry, cx + rx, cy + ry, color, (x, y) => {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      return (Math.sqrt(nx * nx + ny * ny) - 1) * m;
    });
  }

  box(x0: number, y0: number, x1: number, y1: number, radius: number, color: string): void {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const hx = (x1 - x0) / 2;
    const hy = (y1 - y0) / 2;
    const r = Math.min(radius, hx, hy);
    this.shape(x0, y0, x1, y1, color, (x, y) => {
      const qx = Math.abs(x - cx) - (hx - r);
      const qy = Math.abs(y - cy) - (hy - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
    });
  }
}

/**
 * One frame of the drawn character (RGB24, row by row, `width × height × 3` bytes). The
 * character sits centred at the bottom on a disc; `mouth` and `eyesClosed` change per frame.
 */
export function drawAvatar(
  width: number,
  height: number,
  look: AvatarLook,
  mouth: Mouth,
  eyesClosed: boolean,
): Uint8Array {
  const c = LOOK_COLORS[look] ?? LOOK_COLORS.sol;
  const p = new Painter(width, height);
  p.fill(c.bg);
  const S = Math.min(width, height);
  const ox = (width - S) / 2;
  const oy = height - S;
  const X = (u: number) => ox + u * S;
  const Y = (v: number) => oy + v * S;
  const L = (u: number) => u * S;
  const dark = '#2b1d1a';

  p.ellipse(X(0.5), Y(0.5), L(0.42), L(0.42), c.disc);
  // Shoulders and neck.
  p.ellipse(X(0.5), Y(1.08), L(0.36), L(0.3), c.shirt);
  p.box(X(0.45), Y(0.66), X(0.55), Y(0.82), L(0.03), c.skin);
  p.ellipse(X(0.5), Y(0.8), L(0.08), L(0.035), c.collar);
  p.ellipse(X(0.5), Y(0.82), L(0.055), L(0.022), c.skin);
  // Hair behind, ears, head.
  p.ellipse(X(0.5), Y(0.42), L(0.205), L(0.22), c.hair);
  p.ellipse(X(0.31), Y(0.47), L(0.035), L(0.05), c.skin);
  p.ellipse(X(0.69), Y(0.47), L(0.035), L(0.05), c.skin);
  p.ellipse(X(0.5), Y(0.48), L(0.18), L(0.2), c.skin);
  // Fringe.
  p.ellipse(X(0.43), Y(0.31), L(0.14), L(0.07), c.hair);
  p.ellipse(X(0.6), Y(0.3), L(0.1), L(0.06), c.hair);
  // Brows.
  p.box(X(0.385), Y(0.39), X(0.465), Y(0.402), L(0.006), c.hair);
  p.box(X(0.535), Y(0.39), X(0.615), Y(0.402), L(0.006), c.hair);
  // Eyes.
  for (const ex of [0.425, 0.575]) {
    if (eyesClosed) {
      p.box(X(ex - 0.035), Y(0.448), X(ex + 0.035), Y(0.458), L(0.005), dark);
    } else {
      p.ellipse(X(ex), Y(0.45), L(0.036), L(0.03), '#ffffff');
      p.ellipse(X(ex), Y(0.452), L(0.018), L(0.019), dark);
      p.ellipse(X(ex + 0.007), Y(0.444), L(0.006), L(0.006), '#ffffff');
    }
  }
  // Cheeks and nose.
  p.ellipse(X(0.39), Y(0.53), L(0.03), L(0.018), '#e88f86');
  p.ellipse(X(0.61), Y(0.53), L(0.03), L(0.018), '#e88f86');
  p.ellipse(X(0.5), Y(0.515), L(0.014), L(0.01), '#c9866a');
  // Mouth.
  const my = 0.585;
  if (mouth === 0) {
    p.box(X(0.46), Y(my - 0.005), X(0.54), Y(my + 0.006), L(0.005), dark);
  } else {
    const rx = [0, 0.04, 0.052, 0.058][mouth]!;
    const ry = [0, 0.016, 0.03, 0.045][mouth]!;
    p.ellipse(X(0.5), Y(my + ry * 0.4), L(rx), L(ry), '#5b1f24');
    if (mouth >= 2) {
      p.box(
        X(0.5 - rx * 0.7),
        Y(my + ry * 0.4 - ry),
        X(0.5 + rx * 0.7),
        Y(my + ry * 0.4 - ry * 0.55),
        L(0.006),
        '#ffffff',
      );
      p.ellipse(X(0.5), Y(my + ry * 0.4 + ry * 0.55), L(rx * 0.55), L(ry * 0.4), '#d9636b');
    }
  }
  return p.px;
}

// ---------------------------------------------------------------- D-ID (Talks API)

export const DID_BASE = 'https://api.d-id.com';

/**
 * D-ID's Basic credentials. The key the studio shows is already the base64 of "user:password";
 * a key pasted as "user:password" is encoded here.
 */
export function didAuth(key: string, b64: (s: string) => string): string {
  const k = key.trim();
  return `Basic ${k.includes(':') ? b64(k) : k}`;
}

export function didTalkBody(
  imageUrl: string,
  voice: { audioUrl: string } | { text: string; voiceId: string },
): Record<string, unknown> {
  const script =
    'audioUrl' in voice
      ? { type: 'audio', audio_url: voice.audioUrl }
      : {
          type: 'text',
          input: voice.text,
          provider: { type: 'microsoft', voice_id: voice.voiceId },
        };
  return { source_url: imageUrl, script, config: { stitch: true, result_format: 'mp4' } };
}

export type JobState =
  { state: 'running' } | { state: 'done'; url: string } | { state: 'failed'; error: string };

const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === 'object' ? (x as Record<string, unknown>) : {};

function errorText(x: unknown): string {
  if (typeof x === 'string') return x;
  const o = obj(x);
  for (const k of ['description', 'message', 'failure_message', 'kind', 'code'])
    if (typeof o[k] === 'string' && o[k]) return o[k] as string;
  return 'sin detalle';
}

export function didTalkState(json: unknown): JobState {
  const t = obj(json);
  const status = String(t.status ?? '');
  if (status === 'done') {
    return typeof t.result_url === 'string' && t.result_url
      ? { state: 'done', url: t.result_url }
      : { state: 'failed', error: 'D-ID terminó sin dar el video.' };
  }
  if (status === 'error' || status === 'rejected')
    return {
      state: 'failed',
      error: `D-ID: ${status === 'rejected' ? 'rechazó el pedido' : 'falló'} (${errorText(t.error)}).`,
    };
  return { state: 'running' };
}

// ---------------------------------------------------------------- HeyGen (API v3)

export const HEYGEN_BASE = 'https://api.heygen.com';

export function heygenVideoBody(
  avatarId: string,
  voice: { audioAssetId: string } | { text: string; voiceId: string },
  aspect: AvatarAspect = '16:9',
): Record<string, unknown> {
  return {
    type: 'avatar',
    avatar_id: avatarId,
    title: 'Zinarix Studio',
    resolution: '720p',
    aspect_ratio: aspect,
    ...('audioAssetId' in voice
      ? { audio_asset_id: voice.audioAssetId }
      : { script: voice.text, voice_id: voice.voiceId }),
  };
}

/** The id inside HeyGen's answers ({data:{asset_id}}, {data:{avatar_item:{id}}}, {data:{video_id}}…). */
export function heygenId(json: unknown, keys: string[]): string | null {
  const root = obj(json);
  for (const scope of [
    obj(root.data),
    root,
    obj(obj(root.data).avatar_item),
    obj(root.avatar_item),
  ])
    for (const k of keys) if (typeof scope[k] === 'string' && scope[k]) return scope[k] as string;
  return null;
}

export function heygenVideoState(json: unknown): JobState {
  const root = obj(json);
  const d = obj(root.data ?? root);
  const status = String(d.status ?? '');
  if (status === 'completed')
    return typeof d.video_url === 'string' && d.video_url
      ? { state: 'done', url: d.video_url }
      : { state: 'failed', error: 'HeyGen terminó sin dar el video.' };
  if (status === 'failed')
    return {
      state: 'failed',
      error: `HeyGen falló (${typeof d.failure_message === 'string' ? d.failure_message : errorText(root.error ?? d.failure_code)}).`,
    };
  return { state: 'running' };
}

/** Message of an error answer of either service. */
export function serviceError(name: string, status: number, body: unknown): string {
  const o = obj(body);
  const detail = errorText(o.error ?? o);
  if (status === 401 || status === 403)
    return `${name} no aceptó la clave (${status}). Revísala en el panel de avatares.`;
  if (status === 402) return `${name}: no te quedan créditos (${detail}).`;
  if (status === 451)
    return `${name} rechazó la foto o el texto por sus reglas de contenido (${detail}).`;
  return `${name} respondió ${status}: ${detail}.`;
}
