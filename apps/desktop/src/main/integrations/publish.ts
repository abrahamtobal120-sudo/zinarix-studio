import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { childEnv } from '../terminal/env.js';
import {
  argSafe,
  bool,
  fail,
  findCli,
  httpJson,
  inProject,
  launchOf,
  needKeys,
  ok,
  runCli,
  str,
  strs,
  tail,
  type IntegrationCtx,
  type IntegrationModule,
} from './types.js';

/**
 * Publish what was made in Zinarix: games to itch.io (butler) or Steam (steamcmd), videos to
 * YouTube (resumable upload with the user's Google sign-in) and 3D models to Thingiverse.
 * Every upload is approved by the user; nothing here ever handles a password.
 */

const rel = (root: string | undefined, p: string) =>
  root ? relative(root, p).replace(/\\/g, '/') || '.' : p;

const under = (dir: string, p: string) => {
  const r = relative(dir, p);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** A folder inside the project that exists (the export to upload). */
function projectDir(root: string | undefined, p: string): string {
  const abs = inProject(root, p);
  if (!existsSync(abs) || !statSync(abs).isDirectory())
    throw new Error(`No existe la carpeta ${p}.`);
  if (!under(real(root!), real(abs)))
    throw new Error(`La ruta debe estar dentro del proyecto: ${p}`);
  return abs;
}

// ---------------------------------------------------------------------------------------
// itch.io (butler)

export interface ItchTarget {
  user: string;
  game: string;
  channel?: string;
  text: string;
}

const ITCH_RE =
  /^([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,128})(?::([A-Za-z0-9][A-Za-z0-9._-]{0,63}))?$/;

/** "user/game:channel" (channel required for a push), strictly: no spaces, options or paths. */
export function itchTarget(text: string, needChannel: boolean): ItchTarget {
  const m = ITCH_RE.exec(text);
  if (!m)
    throw new Error(
      `Destino de itch.io no válido: "${text}" (formato: usuario/juego:canal, p. ej. ana/mi-juego:windows).`,
    );
  if (needChannel && !m[3])
    throw new Error(`Falta el canal: ${text}:windows, :linux, :mac o :html5.`);
  return { user: m[1]!, game: m[2]!, channel: m[3], text };
}

function targetOf(
  a: Record<string, unknown>,
  ctx: IntegrationCtx,
  needChannel: boolean,
): ItchTarget {
  let t = str(a, 'target');
  if (!t) {
    const user = str(a, 'user') || ctx.creds('itch')?.user || '';
    const game = str(a, 'game');
    const channel = str(a, 'channel');
    if (!user)
      throw new Error(
        'Falta el usuario de itch.io: pásalo en "target" (usuario/juego:canal) o guárdalo en Configuración → Integraciones → itch.io.',
      );
    if (!game)
      throw new Error('Falta el juego (su nombre en la URL de itch.io: usuario.itch.io/<juego>).');
    t = `${user}/${game}${channel ? `:${channel}` : ''}`;
  }
  return itchTarget(t, needChannel);
}

function userVersion(v: string): string {
  if (!v) return '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(v)) throw new Error(`Versión no válida: ${v}`);
  return v;
}

/** Where butler keeps the session of `butler login`. */
function butlerLoggedIn(): boolean {
  const h = homedir();
  const xdg = process.env.XDG_CONFIG_HOME;
  const places = [
    xdg && join(xdg, 'itch', 'butler_creds'),
    join(h, '.config', 'itch', 'butler_creds'),
    join(h, 'Library', 'Application Support', 'itch', 'butler_creds'),
    process.env.APPDATA && join(process.env.APPDATA, 'itch', 'butler_creds'),
  ].filter((p): p is string => !!p);
  return places.some((p) => existsSync(p));
}

function butlerEnv(ctx: IntegrationCtx): Record<string, string> {
  const token = ctx.creds('itch')?.token;
  if (token) return { BUTLER_API_KEY: token };
  if (!butlerLoggedIn())
    throw new Error(
      'butler no tiene sesión. Pide al usuario que ponga su API key en Configuración → Integraciones → itch.io, o que entre una vez en la terminal con: butler login',
    );
  return {};
}

const BUTLER_HINT =
  'butler no está instalado. Descárgalo de https://itch.io/docs/butler/installing.html (o con la app de itch) y ponlo en el PATH.';

// ---------------------------------------------------------------------------------------
// Steam (steamcmd)

export interface SteamBuild {
  appId: string;
  depotId: string;
  contentRoot: string;
  buildOutput: string;
  desc: string;
  setLive?: string;
}

/** Plain value for a VDF string: forward slashes, no quotes or escapes (steamcmd reads them raw). */
const vdfValue = (v: string) => v.replace(/\\/g, '/').replace(/["\r\n\t]/g, ' ');

/** The app_build script steamcmd runs (one depot, the whole content folder). */
export function steamBuildVdf(b: SteamBuild): string {
  const lines = [
    '"AppBuild"',
    '{',
    `\t"AppID" "${vdfValue(b.appId)}"`,
    `\t"Desc" "${vdfValue(b.desc)}"`,
    `\t"BuildOutput" "${vdfValue(b.buildOutput)}"`,
    `\t"ContentRoot" "${vdfValue(b.contentRoot)}"`,
    ...(b.setLive ? [`\t"SetLive" "${vdfValue(b.setLive)}"`] : []),
    '\t"Preview" "0"',
    '\t"Depots"',
    '\t{',
    `\t\t"${vdfValue(b.depotId)}"`,
    '\t\t{',
    '\t\t\t"FileMapping"',
    '\t\t\t{',
    '\t\t\t\t"LocalPath" "*"',
    '\t\t\t\t"DepotPath" "."',
    '\t\t\t\t"recursive" "1"',
    '\t\t\t}',
    '\t\t}',
    '\t}',
    '}',
    '',
  ];
  return lines.join('\n');
}

interface SteamPlan {
  user: string;
  appId: string;
  depotId: string;
  dir: string;
  desc: string;
  setLive?: string;
}

function steamPlan(a: Record<string, unknown>, ctx: IntegrationCtx): SteamPlan {
  const user = ctx.creds('steam')?.user ?? '';
  if (!user) throw new Error(needKeys('Steam'));
  if (!/^[A-Za-z0-9_]{2,64}$/.test(user)) throw new Error(`Usuario de Steam no válido: ${user}`);
  const appId = String(a.appid ?? a.appId ?? '').trim();
  const depotId = String(a.depotid ?? a.depotId ?? '').trim();
  if (!/^\d{1,10}$/.test(appId)) throw new Error('appid: el número de la app en Steamworks.');
  if (!/^\d{1,10}$/.test(depotId))
    throw new Error('depotid: el número del depot (Steamworks → SteamPipe → Depots).');
  const dir = projectDir(ctx.root, str(a, 'dir'));
  const desc = (
    str(a, 'description') || `Zinarix Studio ${new Date().toISOString().slice(0, 16)}`
  ).slice(0, 200);
  const live = bool(a, 'live');
  let branch = str(a, 'branch');
  if (branch && !/^[A-Za-z0-9_.-]{1,64}$/.test(branch))
    throw new Error(`Rama no válida: ${branch}`);
  if (branch.toLowerCase() === 'default' && !live)
    throw new Error(
      'La rama "default" es la que reciben todos los jugadores: solo con live:true, cuando el usuario lo pida explícitamente.',
    );
  if (live) {
    if (branch && branch.toLowerCase() !== 'default')
      throw new Error('live:true pone la compilación en "default"; no indiques otra rama.');
    branch = 'default';
  }
  return { user, appId, depotId, dir, desc, setLive: branch || undefined };
}

const STEAM_LOGIN =
  /password:|steam guard|two[- ]factor|authenticator|enter the current code|cached credentials not found|login failure|invalid password|rate limit/i;

/** steamcmd, watching its output: a login prompt (no cached session) stops it at once. */
function runSteamcmd(
  args: string[],
  ctx: IntegrationCtx,
  user: string,
  timeout = 60 * 60_000,
): Promise<{ code: number; out: string }> {
  const path = findCli('steamcmd');
  if (!path)
    return Promise.reject(
      new Error(
        'steamcmd no está instalado. Descárgalo de https://developer.valvesoftware.com/wiki/SteamCMD (o define ZINARIX_STEAMCMD).',
      ),
    );
  const { file, pre } = launchOf(path);
  return new Promise((res, rej) => {
    const child = spawn(file, [...pre, ...args], {
      windowsHide: true,
      env: { ...childEnv(process.env), NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.end();
    let out = '';
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => rej(new Error('steamcmd tardó demasiado y se detuvo.')));
    }, timeout);
    const onAbort = () => {
      child.kill();
      finish(() => rej(new Error('Cancelado.')));
    };
    ctx.signal?.addEventListener('abort', onAbort);
    const onData = (d: Buffer) => {
      out += d.toString();
      if (out.length > 4_000_000) out = out.slice(-2_000_000);
      if (STEAM_LOGIN.test(d.toString())) {
        child.kill();
        finish(() =>
          rej(
            new Error(
              `steamcmd no tiene la sesión guardada. Pide al usuario que inicie sesión una vez en la terminal: steamcmd +login ${user} (con su contraseña y Steam Guard), y luego repite.`,
            ),
          ),
        );
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => finish(() => rej(e)));
    child.on('close', (code) => finish(() => res({ code: code ?? 1, out })));
  });
}

// ---------------------------------------------------------------------------------------
// YouTube (resumable upload)

const YT_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
const YT_INIT =
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const QUANTUM = 256 * 1024;
export const YT_CHUNK = 8 * 1024 * 1024;

const VIDEO_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

/** The byte ranges (inclusive) of a resumable upload, each a multiple of 256 KiB but the last. */
export function chunkRanges(total: number, size = YT_CHUNK): { start: number; end: number }[] {
  if (size <= 0 || size % QUANTUM)
    throw new Error('El tamaño de cada parte debe ser múltiplo de 256 KiB.');
  const out: { start: number; end: number }[] = [];
  for (let s = 0; s < total; s += size) out.push({ start: s, end: Math.min(s + size, total) - 1 });
  return out;
}

export const contentRange = (start: number, end: number, total: number) =>
  `bytes ${start}-${end}/${total}`;

/** The folders an absolute video path may be in besides the project: the user's Videos. */
export function videoDirs(): string[] {
  const h = homedir();
  return [
    join(h, 'Videos'),
    join(h, 'Movies'),
    join(h, 'OneDrive', 'Videos'),
    process.env.OneDrive ? join(process.env.OneDrive, 'Videos') : '',
  ].filter(Boolean);
}

/** A video to upload: inside the project, or (absolute) inside the user's Videos folder. */
export function videoFile(root: string | undefined, p: string, dirs = videoDirs()): string {
  if (!p) throw new Error('Falta "file" (el video exportado).');
  let abs: string;
  if (isAbsolute(p)) {
    abs = resolve(p);
    const r = real(abs);
    const ok = (root && under(real(root), r)) || dirs.some((d) => under(real(d), r));
    if (!ok) throw new Error(`Solo se suben videos del proyecto o de la carpeta Videos: ${p}`);
  } else abs = inProject(root, p);
  if (!VIDEO_TYPES[extname(abs).toLowerCase()])
    throw new Error(`No es un video (mp4, mov, webm, mkv): ${p}`);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`No existe el video: ${p}`);
  return abs;
}

export interface YoutubeMeta {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  privacy: 'private' | 'unlisted' | 'public';
  madeForKids: boolean;
}

export function youtubeMeta(a: Record<string, unknown>): YoutubeMeta {
  const clean = (s: string) => s.replace(/[<>]/g, '');
  const title = clean(str(a, 'title'));
  if (!title) throw new Error('Falta el título del video.');
  if (title.length > 100) throw new Error('El título de YouTube tiene como máximo 100 caracteres.');
  const description = clean(str(a, 'description'));
  if (Buffer.byteLength(description) > 5000)
    throw new Error('La descripción de YouTube tiene como máximo 5000 bytes.');
  const tags = strs(a, 'tags')
    .map((t) => clean(t).replace(/,/g, ' ').trim())
    .filter(Boolean);
  if (tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 2 : 0) + 1, 0) > 500)
    throw new Error('Las etiquetas de YouTube suman como máximo 500 caracteres.');
  const privacy = (str(a, 'privacy') || 'private') as YoutubeMeta['privacy'];
  if (!['private', 'unlisted', 'public'].includes(privacy))
    throw new Error('privacy: private, unlisted o public.');
  const categoryId = String(a.categoryId ?? '22').trim() || '22';
  if (!/^\d{1,3}$/.test(categoryId)) throw new Error(`categoryId no válido: ${categoryId}`);
  return { title, description, tags, categoryId, privacy, madeForKids: bool(a, 'madeForKids') };
}

async function googleError(r: Response): Promise<string> {
  const text = await r.text().catch(() => '');
  let msg = text.slice(0, 300) || r.statusText;
  try {
    const e = (JSON.parse(text) as { error?: { message?: string; errors?: { reason?: string }[] } })
      .error;
    if (e?.message) msg = `${e.message}${e.errors?.[0]?.reason ? ` (${e.errors[0].reason})` : ''}`;
  } catch {
    /* not JSON */
  }
  if (r.status === 401)
    msg +=
      ' — la sesión de Google caducó: Configuración → Integraciones → YouTube → "Iniciar sesión con Google".';
  return `${r.status}: ${msg}`;
}

/** Uploads a file with YouTube's resumable protocol; returns the video resource. */
export async function youtubeUpload(opts: {
  file: string;
  token: string;
  meta: YoutubeMeta;
  signal?: AbortSignal;
  chunk?: number;
}): Promise<{ id: string; status?: { privacyStatus?: string; uploadStatus?: string } }> {
  const { file, token, meta, signal } = opts;
  const size = statSync(file).size;
  if (!size) throw new Error('El video está vacío.');
  const chunk = opts.chunk ?? YT_CHUNK;
  chunkRanges(size, chunk); // validates the chunk size
  const mime = VIDEO_TYPES[extname(file).toLowerCase()] ?? 'video/*';
  const init = await fetch(YT_INIT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': mime,
    },
    body: JSON.stringify({
      snippet: {
        title: meta.title,
        description: meta.description,
        tags: meta.tags,
        categoryId: meta.categoryId,
      },
      status: { privacyStatus: meta.privacy, selfDeclaredMadeForKids: meta.madeForKids },
    }),
    signal,
  });
  if (!init.ok) throw new Error(`YouTube no aceptó la subida: ${await googleError(init)}`);
  const session = init.headers.get('location');
  if (!session || !/^https:\/\//.test(session))
    throw new Error('YouTube no devolvió la URL de la subida.');

  const fh = await open(file, 'r');
  try {
    let offset = 0;
    let retries = 0;
    const next = (r: Response) => {
      const range = r.headers.get('range');
      const m = range ? /bytes=\d+-(\d+)/.exec(range) : null;
      return m ? Number(m[1]) + 1 : 0;
    };
    const status = async () => {
      const r = await fetch(session, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes */${size}` },
        body: new Uint8Array(0),
        signal,
      });
      return r;
    };
    for (;;) {
      if (signal?.aborted) throw new Error('Cancelado.');
      const end = Math.min(offset + chunk, size) - 1;
      const buf = Buffer.alloc(end - offset + 1);
      await fh.read(buf, 0, buf.length, offset);
      let r: Response;
      try {
        r = await fetch(session, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': mime,
            'Content-Range': contentRange(offset, end, size),
          },
          body: buf,
          signal,
        });
      } catch (e) {
        if (signal?.aborted) throw new Error('Cancelado.');
        if (++retries > 5) throw e;
        await new Promise((ok) => setTimeout(ok, 1000 * retries));
        r = await status();
      }
      if (r.status === 308) {
        offset = next(r);
        continue;
      }
      if (r.ok) return (await r.json()) as { id: string; status?: { privacyStatus?: string } };
      if (r.status >= 500 && ++retries <= 5) {
        await new Promise((ok) => setTimeout(ok, 1000 * retries));
        const s = await status();
        if (s.ok) return (await s.json()) as { id: string };
        if (s.status === 308) {
          offset = next(s);
          continue;
        }
      }
      throw new Error(`La subida a YouTube falló: ${await googleError(r)}`);
    }
  } finally {
    await fh.close();
  }
}

// ---------------------------------------------------------------------------------------
// Thingiverse

const TV = 'https://api.thingiverse.com';
const TV_LICENSES = [
  'cc',
  'cc-sa',
  'cc-nd',
  'cc-nc-sa',
  'cc-nc-nd',
  'cc-nc',
  'pd0',
  'gpl',
  'lgpl',
  'bsd',
];
const TV_FILES = /\.(stl|3mf|obj|amf|ply|step|stp|scad|f3d|png|jpe?g|gif|pdf|zip|txt|md)$/i;

interface TvPlan {
  name: string;
  description: string;
  instructions: string;
  license: string;
  category: string;
  tags: string[];
  isWip: boolean;
  publish: boolean;
  files: string[];
}

function tvPlan(a: Record<string, unknown>, ctx: IntegrationCtx): TvPlan {
  const name = str(a, 'name');
  if (!name) throw new Error('Falta el nombre (name).');
  const files = strs(a, 'files');
  if (!files.length)
    throw new Error('Falta "files": los modelos exportados (.stl, .3mf…) y fotos.');
  if (files.length > 30) throw new Error('Como máximo 30 archivos.');
  const abs = files.map((f) => {
    const p = inProject(ctx.root, f);
    if (!TV_FILES.test(p)) throw new Error(`Tipo de archivo no admitido en Thingiverse: ${f}`);
    if (!existsSync(p) || !statSync(p).isFile()) throw new Error(`No existe: ${f}`);
    return p;
  });
  const license = str(a, 'license') || 'cc';
  if (!TV_LICENSES.includes(license)) throw new Error(`license: ${TV_LICENSES.join(', ')}.`);
  return {
    name: name.slice(0, 200),
    description: str(a, 'description'),
    instructions: str(a, 'instructions'),
    license,
    category: str(a, 'category'),
    tags: strs(a, 'tags').slice(0, 30),
    isWip: bool(a, 'is_wip'),
    publish: bool(a, 'publish'),
    files: abs,
  };
}

async function tvUpload(
  token: string,
  thingId: string,
  file: string,
  signal?: AbortSignal,
): Promise<void> {
  const auth = { Authorization: `Bearer ${token}` };
  const up = await httpJson<{
    action?: string;
    fields?: Record<string, string>;
    finalize_url?: string;
  }>(`${TV}/things/${thingId}/files`, {
    method: 'POST',
    headers: auth,
    json: { filename: basename(file) },
    signal,
  });
  if (!up.action || !/^https:\/\//.test(up.action) || !up.fields)
    throw new Error(`Thingiverse no devolvió dónde subir ${basename(file)}.`);
  const form = new FormData();
  for (const [k, v] of Object.entries(up.fields)) form.append(k, String(v));
  form.append('file', new Blob([readFileSync(file)]), basename(file));
  const s3 = await fetch(up.action, { method: 'POST', body: form, redirect: 'manual', signal });
  if (!(s3.ok || (s3.status >= 300 && s3.status < 400)))
    throw new Error(
      `La subida de ${basename(file)} falló: ${s3.status} ${(await s3.text().catch(() => '')).slice(0, 300)}`,
    );
  const finalize =
    up.finalize_url || up.fields.success_action_redirect || s3.headers.get('location') || '';
  if (!/^https:\/\/api\.thingiverse\.com\//.test(finalize))
    throw new Error(`Thingiverse no dio cómo terminar la subida de ${basename(file)}.`);
  await httpJson(finalize, { method: 'POST', headers: auth, raw: '', signal, timeout: 60_000 });
}

// ---------------------------------------------------------------------------------------

const PATHS = (root: string | undefined, p: string) => rel(root, p);

export const publish: IntegrationModule = {
  group: {
    id: 'publish',
    summary:
      'Publish what you made: games to itch.io (butler) or Steam (steamcmd), videos to YouTube, 3D models to Thingiverse',
    prompt:
      '- itch_push, itch_status, steam_upload, youtube_upload, thingiverse_publish: publish the user\'s work, the step after exporting it. Games: godot_export (or a web build) → itch_push the export folder to user/game:channel (channels like windows, linux, mac, html5; the game page must already exist on itch.io) or steam_upload (appid + depotid from Steamworks; it goes to a beta branch or none, "default" only with live:true when the user explicitly asks to release to every player). Videos: video_export → youtube_upload (private by default; only public when the user asks). 3D models: cad_export → thingiverse_publish (draft unless publish:true). Every upload is approved by the user; ask for titles, descriptions and the channel/branch when they are not clear, never invent account names. TikTok and Printables have no upload API: open the page with the browser tools (browser_open https://www.tiktok.com/tiktokstudio/upload or https://www.printables.com/model/upload), fill in what you can and tell the user to pick the file and finish the upload (you cannot choose files on their disk).',
    hint: /\b(itch|itch\.io|butler|steam|steamcmd|youtube|sube (el|mi) video|thingiverse|printables|tiktok|publica\w*)\b/i,
  },
  tools: [
    {
      name: 'itch_push',
      description:
        'Upload a folder of the project (an exported game) to itch.io with butler push: target "user/game:channel" (or game + channel, user from Settings). Optional userversion. The user approves it (it publishes).',
      parameters: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: 'Export folder in the project, e.g. build/windows' },
          target: { type: 'string', description: 'user/game:channel, e.g. ana/space-run:windows' },
          game: { type: 'string', description: 'Game slug (when no target)' },
          channel: {
            type: 'string',
            description: 'Channel (when no target): windows, linux, mac, html5…',
          },
          userversion: { type: 'string', description: 'Version shown on itch.io, e.g. 1.0.2' },
        },
        required: ['dir'],
      },
    },
    {
      name: 'itch_status',
      description:
        'butler status of an itch.io game: its channels, latest build and version of each.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'user/game or user/game:channel' },
          game: { type: 'string', description: 'Game slug (user from Settings)' },
        },
      },
    },
    {
      name: 'steam_upload',
      description:
        'Upload a build to Steam with steamcmd (cached login of the Steam user from Settings; never a password): one depot with the whole export folder. branch: beta branch to set it live on (optional). live:true sets it live on "default" for every player, only when the user explicitly asks. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          appid: { type: 'string', description: 'Steam app id' },
          depotid: { type: 'string', description: 'Depot id' },
          dir: {
            type: 'string',
            description: 'Export folder in the project (the depot content root)',
          },
          description: { type: 'string', description: 'Build description shown in Steamworks' },
          branch: { type: 'string', description: 'Beta branch to set live (not "default")' },
          live: {
            type: 'boolean',
            description: 'Set live on the default branch (every player). Only on explicit request.',
          },
        },
        required: ['appid', 'depotid', 'dir'],
      },
    },
    {
      name: 'youtube_upload',
      description:
        "Upload a video to the user's YouTube channel (Google sign-in): file in the project or in the Videos folder (mp4, mov, webm), title, description, tags, privacy (private by default), categoryId (22 People & Blogs, 20 Gaming, 27 Education, 28 Science & Technology, 10 Music, 24 Entertainment). Returns the video URL. The user approves it.",
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          title: { type: 'string', description: 'Max 100 characters' },
          description: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          privacy: { type: 'string', enum: ['private', 'unlisted', 'public'] },
          madeForKids: { type: 'boolean', description: 'Default false' },
          categoryId: { type: 'string', description: 'Default 22' },
        },
        required: ['file', 'title'],
      },
    },
    {
      name: 'thingiverse_publish',
      description:
        'Create a Thingiverse thing and upload its files (models .stl/.3mf/.obj/.step/.scad and images from the project). Stays a draft unless publish:true. license: cc (default), cc-sa, cc-nd, cc-nc-sa, cc-nc-nd, cc-nc, pd0, gpl, lgpl, bsd. The user approves it.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          instructions: { type: 'string', description: 'Print settings / assembly' },
          files: { type: 'array', items: { type: 'string' } },
          license: { type: 'string', enum: TV_LICENSES },
          category: {
            type: 'string',
            description:
              'Thingiverse category name, e.g. "3D Printing", "Household", "Toys & Games"',
          },
          tags: { type: 'array', items: { type: 'string' } },
          is_wip: { type: 'boolean' },
          publish: { type: 'boolean', description: 'Publish it (default: keep as draft)' },
        },
        required: ['name', 'files'],
      },
    },
  ],
  readOnly: ['itch_status'],
  preview(name, a, ctx) {
    try {
      switch (name) {
        case 'itch_push': {
          const t = targetOf(a, ctx, true);
          const dir = projectDir(ctx.root, str(a, 'dir'));
          const v = userVersion(str(a, 'userversion'));
          return {
            risk: 'high',
            warning: `La IA publicará ${PATHS(ctx.root, dir)} en itch.io (${t.text}). Quien tenga acceso al juego recibirá esta versión.`,
            action: `itch.io · butler push → ${t.text}${v ? ` (versión ${v})` : ''}`,
            path: PATHS(ctx.root, dir),
            command: `butler push ${PATHS(ctx.root, dir)} ${t.text}${v ? ` --userversion ${v}` : ''}`,
          };
        }
        case 'steam_upload': {
          const p = steamPlan(a, ctx);
          return {
            risk: 'high',
            warning:
              p.setLive === 'default'
                ? `⚠ La IA subirá ${PATHS(ctx.root, p.dir)} a Steam (app ${p.appId}) y la pondrá EN VIVO en la rama "default": TODOS los jugadores la descargarán. Aprueba solo si quieres lanzar esta versión ahora.`
                : `La IA subirá ${PATHS(ctx.root, p.dir)} a Steam (app ${p.appId}, depot ${p.depotId})${p.setLive ? ` y la pondrá en la rama beta "${p.setLive}"` : ' sin ponerla en ninguna rama'}.`,
            action: `Steam · steamcmd run_app_build ${p.appId}${p.setLive ? ` → ${p.setLive}` : ''}`,
            path: PATHS(ctx.root, p.dir),
            command: `steamcmd +login ${p.user} +run_app_build <app_build.vdf> +quit`,
          };
        }
        case 'youtube_upload': {
          const file = videoFile(ctx.root, str(a, 'file'));
          const m = youtubeMeta(a);
          const es = { private: 'privado', unlisted: 'oculto', public: 'PÚBLICO' }[m.privacy];
          return {
            risk: m.privacy === 'public' ? 'high' : 'medium',
            warning:
              m.privacy === 'public'
                ? `La IA subirá el video a tu canal de YouTube como PÚBLICO: cualquiera podrá verlo y tus suscriptores pueden recibir un aviso.`
                : `La IA subirá el video a tu canal de YouTube como ${es}.`,
            action: `YouTube · subir "${m.title}" (${es})`,
            path: PATHS(ctx.root, file),
          };
        }
        case 'thingiverse_publish': {
          const p = tvPlan(a, ctx);
          return {
            risk: 'high',
            warning: p.publish
              ? `La IA creará "${p.name}" en Thingiverse con ${p.files.length} archivos y lo PUBLICARÁ (licencia ${p.license}).`
              : `La IA creará "${p.name}" en Thingiverse con ${p.files.length} archivos, como borrador (licencia ${p.license}).`,
            action: `Thingiverse · ${p.publish ? 'publicar' : 'borrador'} "${p.name}": ${p.files.map((f) => PATHS(ctx.root, f)).join(', ')}`,
          };
        }
      }
      return null;
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      switch (name) {
        case 'itch_push': {
          const t = targetOf(a, ctx, true);
          const dir = projectDir(ctx.root, str(a, 'dir'));
          const v = userVersion(str(a, 'userversion'));
          const env = butlerEnv(ctx);
          const r = await runCli(
            'butler',
            ['push', argSafe(dir, 'Carpeta'), t.text, ...(v ? ['--userversion', v] : [])],
            {
              cwd: ctx.root,
              env,
              input: '',
              timeout: 60 * 60_000,
              signal: ctx.signal,
              installHint: BUTLER_HINT,
            },
          );
          if (r.code !== 0)
            return fail(`butler push falló (código ${r.code}):\n${tail(r.out + r.err)}`);
          return ok(
            `Subido a itch.io: ${t.text}${v ? ` (versión ${v})` : ''}. Página: https://${t.user.toLowerCase()}.itch.io/${t.game}\nbutler procesa la compilación unos minutos; itch_status muestra cuándo está lista.\n${tail(r.out + r.err, 8)}`,
            t.text,
          );
        }
        case 'itch_status': {
          const t = targetOf(a, ctx, false);
          const r = await runCli('butler', ['status', t.text], {
            env: butlerEnv(ctx),
            input: '',
            timeout: 60_000,
            signal: ctx.signal,
            installHint: BUTLER_HINT,
          });
          if (r.code !== 0)
            return fail(`butler status falló (código ${r.code}):\n${tail(r.out + r.err)}`);
          return ok(r.out.trim() || r.err.trim() || '(sin canales)', t.text);
        }
        case 'steam_upload': {
          const p = steamPlan(a, ctx);
          const t = mkdtempSync(join(tmpdir(), 'zs-steam-'));
          try {
            const output = join(t, 'output');
            mkdirSync(output, { recursive: true });
            const vdf = join(t, `app_build_${p.appId}.vdf`);
            writeFileSync(
              vdf,
              steamBuildVdf({
                appId: p.appId,
                depotId: p.depotId,
                contentRoot: p.dir,
                buildOutput: output,
                desc: p.desc,
                setLive: p.setLive,
              }),
            );
            const r = await runSteamcmd(
              ['+login', p.user, '+run_app_build', vdf, '+quit'],
              ctx,
              p.user,
            );
            const done = /Successfully finished AppID (\d+) build \(BuildID (\d+)\)/i.exec(r.out);
            if (!done)
              return fail(`steamcmd no terminó la compilación (código ${r.code}):\n${tail(r.out)}`);
            return ok(
              `Steam: compilación ${done[2]} de la app ${done[1]} subida${p.setLive ? ` y puesta en "${p.setLive}"` : ' (sin rama: ponla en vivo en Steamworks → SteamPipe → Builds)'}.\n${tail(r.out, 10)}`,
              `BuildID ${done[2]}`,
            );
          } finally {
            rmSync(t, { recursive: true, force: true });
          }
        }
        case 'youtube_upload': {
          const file = videoFile(ctx.root, str(a, 'file'));
          const meta = youtubeMeta(a);
          if (!ctx.google)
            return fail('El inicio de sesión con Google no está disponible en esta instalación.');
          const token = await ctx.google.accessToken(YT_SCOPE);
          if (!token)
            return fail(
              'YouTube no está conectado. Pide al usuario: Configuración → Integraciones → YouTube → "Iniciar sesión con Google". No pidas claves en el chat.',
            );
          const v = await youtubeUpload({ file, token, meta, signal: ctx.signal });
          const url = `https://www.youtube.com/watch?v=${v.id}`;
          const got = v.status?.privacyStatus;
          const note =
            got && got !== meta.privacy
              ? `\nOjo: YouTube lo dejó como ${got} (las apps de Google sin verificar solo pueden subir videos privados); el usuario puede cambiarlo en YouTube Studio.`
              : '';
          return ok(
            `Video subido (${got ?? meta.privacy}): ${url}\nEditar: https://studio.youtube.com/video/${v.id}/edit${note}`,
            url,
          );
        }
        case 'thingiverse_publish': {
          const p = tvPlan(a, ctx);
          const token = ctx.creds('thingiverse')?.token;
          if (!token) return fail(needKeys('Thingiverse'));
          const auth = { Authorization: `Bearer ${token}` };
          const thing = await httpJson<{ id?: number | string; public_url?: string }>(
            `${TV}/things`,
            {
              method: 'POST',
              headers: auth,
              json: {
                name: p.name,
                license: p.license,
                ...(p.category ? { category: p.category } : {}),
                description: p.description,
                instructions: p.instructions,
                is_wip: p.isWip,
                tags: p.tags,
              },
              signal: ctx.signal,
            },
          );
          if (!thing.id) return fail('Thingiverse no devolvió el id de la cosa creada.');
          const id = String(thing.id);
          const done: string[] = [];
          for (const f of p.files) {
            try {
              await tvUpload(token, id, f, ctx.signal);
              done.push(basename(f));
            } catch (e) {
              return fail(
                `Se creó la cosa ${id} (borrador) pero falló un archivo: ${(e as Error).message}\nSubidos: ${done.join(', ') || 'ninguno'}. Edítala en https://www.thingiverse.com/thing:${id}/edit`,
              );
            }
          }
          if (p.publish)
            await httpJson(`${TV}/things/${id}/publish`, {
              method: 'POST',
              headers: auth,
              raw: '',
              signal: ctx.signal,
            });
          const url = thing.public_url || `https://www.thingiverse.com/thing:${id}`;
          return ok(
            `Thingiverse: "${p.name}" ${p.publish ? 'publicada' : 'creada como borrador'} con ${done.length} archivos (${done.join(', ')}).\n${url}${p.publish ? '' : `\nPara publicarla: https://www.thingiverse.com/thing:${id}/edit`}`,
            url,
          );
        }
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
};
