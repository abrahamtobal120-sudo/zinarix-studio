import type { ToolDefinition } from '@omni/shared';
import { formatEstimate, GEN_ASPECTS } from '../../shared/mediaGen.js';
import type { GenKind, GenModelView, GenRequest } from '../../shared/mediaGen.js';
import type { MediaService } from './media.js';
import type { SystemPreview } from '../system.js';
import { projectPath } from './imageTools.js';
import {
  AVATAR_ASPECTS,
  AVATAR_INFO,
  AVATAR_LOOKS,
  AVATAR_PROVIDERS,
  avatarCostText,
  avatarIssue,
  type AvatarProvider,
  type AvatarRequest,
} from '../../shared/videoAvatar.js';

/**
 * Fase 10: agent tools that generate media. Each call spends money on the user's provider
 * account, so every one is approved with its estimated cost (no "always").
 */
const MODEL_ARG = {
  type: 'string',
  description:
    'Optional "provider/model" (e.g. "openai/gpt-image-2"). Omit it to use the first connected model of that kind.',
};

export const MEDIA_TOOLS: ToolDefinition[] = [
  {
    name: 'generate_image',
    description:
      "Generate images from a description with a connected image model and save them to media/generated in the project. Costs money on the user's provider account: the user approves each call after seeing the estimated cost. Returns the file paths.",
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'What the image shows' },
        style: {
          type: 'string',
          description: 'Visual style (watercolor, photo, flat illustration…)',
        },
        aspect: { type: 'string', enum: [...GEN_ASPECTS] },
        count: { type: 'integer', minimum: 1, maximum: 4 },
        quality: { type: 'string', enum: ['low', 'medium', 'high'] },
        model: MODEL_ARG,
      },
      required: ['prompt'],
    },
  },
  {
    name: 'generate_video',
    description:
      'Generate a short video clip from a description with a connected video model and save it to media/generated. Costs money; approved with the estimated cost. Returns the file path.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Shot, subject, action, setting and lighting' },
        style: { type: 'string' },
        aspect: { type: 'string', enum: ['16:9', '9:16'] },
        duration: { type: 'integer', minimum: 1, maximum: 60, description: 'Seconds' },
        model: MODEL_ARG,
      },
      required: ['prompt'],
    },
  },
  {
    name: 'generate_speech',
    description:
      'Turn text into spoken audio (voice-over) with a connected text-to-speech model and save it to media/generated. Costs money; approved with the estimated cost. Returns the file path.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Exactly what the voice says' },
        voice: { type: 'string', description: 'Voice name of the model (optional)' },
        style: { type: 'string', description: 'How to say it (calm, excited, whispering…)' },
        model: MODEL_ARG,
      },
      required: ['text'],
    },
  },
  {
    name: 'generate_avatar',
    description:
      'Make a short video of an avatar that talks and save it to media/generated (then video_add_media can put it on the timeline). provider "local" (default): a drawn character that moves its mouth and blinks with the voice, free, made on this PC, nothing is uploaded. "heygen" or "did": a PHOTO of a person (image, JPG/PNG of the project) talks; paid with the user\'s HeyGen / D-ID account, the photo and the voice are uploaded. The voice: "text" read by the free voice of the computer (or, for heygen / did, by the service voice named in "voice"), or "audio", a recording of the project. The user approves each call.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What the avatar says (or give "audio")' },
        audio: {
          type: 'string',
          description: 'A voice recording of the project (wav, mp3, m4a…) instead of text',
        },
        image: { type: 'string', description: 'Photo of the person (heygen / did only)' },
        provider: { type: 'string', enum: [...AVATAR_PROVIDERS] },
        voice: {
          type: 'string',
          description:
            'Optional. local: a system voice name. heygen: a HeyGen voice_id. did: a Microsoft voice id like "es-MX-DaliaNeural". Omit it to use the free voice of the computer.',
        },
        aspect: { type: 'string', enum: [...AVATAR_ASPECTS] },
        look: {
          type: 'string',
          enum: [...AVATAR_LOOKS],
          description: 'Colours of the drawn character (local)',
        },
      },
    },
  },
];

export const MEDIA_TOOL_NAMES = new Set(MEDIA_TOOLS.map((t) => t.name));

export const MEDIA_PROMPT_PART =
  '- generate_image, generate_video and generate_speech: create media with the models the user connected. Each call costs money and needs approval with its estimated cost, so ask for exactly what is needed (one image unless more are useful). Files land in media/generated; tell the user the paths.\n- generate_avatar: a talking avatar video (free drawn character on this PC, or a photo that talks with HeyGen / D-ID, paid).';

const KIND: Record<string, GenKind> = {
  generate_image: 'image',
  generate_video: 'video',
  generate_speech: 'speech',
};

const text = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'string' ? (a[k] as string).trim() : '';
const int = (a: Record<string, unknown>, k: string) =>
  typeof a[k] === 'number' && Number.isFinite(a[k]) ? Math.round(a[k] as number) : undefined;

/** The request a tool call stands for, with the model picked (or an error for the model). */
export async function mediaRequest(
  media: MediaService,
  name: string,
  a: Record<string, unknown>,
): Promise<{ req: GenRequest; model: GenModelView } | { error: string }> {
  const kind = KIND[name];
  if (!kind) return { error: `Unknown media tool ${name}` };
  const models = (await media.models()).filter((m) => m.kind === kind);
  const asked = text(a, 'model');
  let model: GenModelView | undefined;
  if (asked) {
    const [provider, ...rest] = asked.split('/');
    model = models.find((m) => m.provider === provider && m.id === rest.join('/'));
    if (!model)
      return {
        error: `"${asked}" is not a ${kind} model in Zinarix. Available: ${models.map((m) => `${m.provider}/${m.id}`).join(', ')}.`,
      };
  } else {
    // Connected first, then with a published price (so the user sees a real cost).
    model = models.find((m) => m.connected && m.priced) ?? models.find((m) => m.connected);
    if (!model)
      return {
        error: `No ${kind} model is connected. Ask the user to connect ${[...new Set(models.map((m) => m.providerName))].join(' or ')} in Settings → Providers.`,
      };
  }
  const aspect = text(a, 'aspect');
  const quality = text(a, 'quality');
  const req: GenRequest = {
    kind,
    provider: model.provider,
    model: model.id,
    prompt: kind === 'speech' ? text(a, 'text') : text(a, 'prompt'),
    ...(text(a, 'style') ? { style: text(a, 'style') } : {}),
    ...((GEN_ASPECTS as readonly string[]).includes(aspect)
      ? { aspect: aspect as GenRequest['aspect'] }
      : {}),
    ...(int(a, 'count') ? { count: Math.max(1, Math.min(4, int(a, 'count')!)) } : {}),
    ...(['low', 'medium', 'high'].includes(quality)
      ? { quality: quality as GenRequest['quality'] }
      : {}),
    ...(int(a, 'duration') ? { durationSec: int(a, 'duration') } : {}),
    ...(text(a, 'voice') ? { voice: text(a, 'voice') } : {}),
  };
  return { req, model };
}

const WHAT: Record<GenKind, (n: number) => string> = {
  image: (n) => (n > 1 ? `${n} imágenes` : 'una imagen'),
  video: () => 'un video',
  speech: () => 'una voz en off',
  music: () => 'música',
  sound: () => 'un efecto de sonido',
};

/** Approval card: what will be generated, with which model and how much it costs. */
export async function mediaPreview(
  media: MediaService,
  name: string,
  a: Record<string, unknown>,
  root?: string,
): Promise<SystemPreview> {
  if (name === 'generate_avatar') return avatarPreview(media, a, root);
  const r = await mediaRequest(media, name, a);
  if ('error' in r) return { risk: 'medium', warning: r.error, action: `generar (${name})` };
  const { req, model } = r;
  const est = media.estimate(req);
  const cost = formatEstimate(est);
  return {
    risk: 'medium',
    action: `generar ${WHAT[req.kind](req.count ?? 1)} con ${model.providerName} · ${model.label}`,
    warning:
      est.usd === null
        ? `${model.providerName} no publica un precio por unidad para ${model.label}: no se puede estimar el costo. Se cobrará a tu cuenta de ${model.providerName}.`
        : `Costo estimado: ${cost} (${est.detail}). Se cobra a tu cuenta de ${model.providerName}. El archivo se guarda en media/generated.`,
    command: req.prompt,
  };
}

export async function runMediaTool(
  media: MediaService,
  name: string,
  a: Record<string, unknown>,
  workspaceRoot: string | undefined,
  signal: AbortSignal,
  callId: string,
): Promise<{ ok: boolean; content: string; summary: string }> {
  if (name === 'generate_avatar') return runAvatarTool(media, a, workspaceRoot, signal, callId);
  const r = await mediaRequest(media, name, a);
  if ('error' in r) return { ok: false, content: r.error, summary: 'modelo no disponible' };
  try {
    const res = await media.generate(`agent:${callId}`, r.req, workspaceRoot, undefined, signal);
    const lines = [
      `Generated with ${r.model.provider}/${r.model.id} in ${(res.ms / 1000).toFixed(1)} s.`,
      `Estimated cost: ${formatEstimate(res.estimate, 'en')}.`,
      'Files:',
      ...res.paths.map((p) => `- ${p}`),
      ...(res.warnings.length ? ['Notes:', ...res.warnings.map((w) => `- ${w}`)] : []),
    ];
    return {
      ok: true,
      content: lines.join('\n'),
      summary: `${res.paths.length} archivo(s) · ${formatEstimate(res.estimate)}`,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, content: `Generation failed: ${msg}`, summary: 'falló' };
  }
}

// ---------------------------------------------------------------- Fase 4D: generate_avatar

/** The avatar request a tool call stands for (paths resolved inside the project). */
export function avatarRequest(
  a: Record<string, unknown>,
  root: string | undefined,
): AvatarRequest | { error: string } {
  const provider = (text(a, 'provider') || 'local') as AvatarProvider;
  const req: AvatarRequest = { provider };
  try {
    if (text(a, 'text')) req.text = text(a, 'text');
    for (const [k, field] of [
      ['audio', 'audioPath'],
      ['image', 'imagePath'],
    ] as const) {
      if (!text(a, k)) continue;
      if (!root) return { error: 'Open a project folder to use files of the project.' };
      req[field] = projectPath(root, text(a, k));
    }
  } catch (e) {
    return {
      error: (e instanceof Error ? e.message : String(e)).replace('The picture', 'The file'),
    };
  }
  if (text(a, 'voice')) req.voice = text(a, 'voice');
  if (text(a, 'aspect')) req.aspect = text(a, 'aspect') as AvatarRequest['aspect'];
  if (text(a, 'look')) req.look = text(a, 'look') as AvatarRequest['look'];
  const issue = avatarIssue(req);
  return issue ? { error: issue } : req;
}

async function avatarPreview(
  media: MediaService,
  a: Record<string, unknown>,
  root: string | undefined,
): Promise<SystemPreview> {
  const req = avatarRequest(a, root);
  if ('error' in req) return { risk: 'medium', warning: req.error, action: 'generar un avatar' };
  const st = (await media.avatar?.status())?.find((s) => s.provider === req.provider);
  const issue = !media.avatar ? 'Los avatares no están disponibles.' : avatarIssue(req, st);
  const info = AVATAR_INFO[req.provider];
  return {
    risk: 'medium',
    action: `generar un avatar que habla con ${info.label}`,
    warning: issue ?? avatarCostText(req.provider),
    command: req.text ?? `(audio) ${req.audioPath}`,
  };
}

async function runAvatarTool(
  media: MediaService,
  a: Record<string, unknown>,
  root: string | undefined,
  signal: AbortSignal,
  callId: string,
): Promise<{ ok: boolean; content: string; summary: string }> {
  if (!media.avatar)
    return { ok: false, content: 'Avatars are not available.', summary: 'no disponible' };
  const req = avatarRequest(a, root);
  if ('error' in req) return { ok: false, content: req.error, summary: 'no aplica' };
  try {
    const r = await media.avatar.generate(
      `agent:${callId}`,
      req,
      media.outDir(root),
      undefined,
      signal,
    );
    return {
      ok: true,
      content: [
        `Talking avatar made with ${req.provider} in ${(r.ms / 1000).toFixed(1)} s: ${r.seconds.toFixed(1)} s of video.`,
        `File: ${r.path}`,
        ...(r.warnings.length ? ['Notes:', ...r.warnings.map((w) => `- ${w}`)] : []),
        'Use video_add_media with this path to put it on the Video Studio timeline.',
      ].join('\n'),
      summary: `avatar de ${r.seconds.toFixed(1)} s`,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, content: `Avatar failed: ${msg}`, summary: 'falló' };
  }
}
