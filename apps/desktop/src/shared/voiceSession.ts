/**
 * 3.2a: talking with the agent by voice. The pure part, shared by main (main/voiceSession.ts)
 * and the renderer (the "Hablar" button of the chat): the state machine of a session, which
 * engine to use, the voice activity detector of the local fallback and the text that is read
 * aloud.
 *
 * Privacy rule: the microphone is open only while the session is on (the user pressed the
 * button and has not ended it). Audio is used only while the session listens, speaks (3.2b:
 * speaking cuts the voice), the agent works (to hear "para") or an approval waits for a spoken
 * "sí"; while connecting or thinking it is dropped.
 */

/** The engines: a voice model end to end, or whisper + the chat's model + the system voice. */
export type VoiceBackendId = 'openai' | 'gemini' | 'local';
export type VoiceBackendPref = VoiceBackendId | 'auto';

export interface VoiceBackendInfo {
  id: VoiceBackendId;
  label: string;
  ready: boolean;
  /** The audio leaves the PC (to the provider). */
  cloud: boolean;
  note: string;
}

export type VoiceState =
  /** No session: the microphone is closed. */
  | 'off'
  /** The button was pressed: opening the microphone and the connection. */
  | 'connecting'
  /** Waiting for the user to speak. */
  | 'listening'
  /** The user is speaking. */
  | 'hearing'
  /** The user finished: transcribing / the model is preparing its answer. */
  | 'thinking'
  /** The chat's agent is working on what was asked. */
  | 'working'
  /** The answer is being played. */
  | 'speaking'
  /** 3.2b: the agent waits for an approval; a spoken "sí" / "no" answers it. */
  | 'confirming'
  /** Something failed: the session ended and the microphone is closed. */
  | 'error';

export type VoiceEvent =
  | { type: 'start' }
  | { type: 'ready' }
  | { type: 'speechStart' }
  | { type: 'speechEnd' }
  /** Nothing usable was heard (silence, an empty transcript). */
  | { type: 'nothing' }
  | { type: 'ask' }
  | { type: 'answered' }
  | { type: 'replyStart' }
  /** The engine sent all of its answer (the renderer may still be playing it). */
  | { type: 'replyDone' }
  /** The renderer finished playing everything it got. */
  | { type: 'played' }
  /** 3.2b: the agent asks for an approval while it works. */
  | { type: 'approval' }
  /** 3.2b: the approval was answered (by voice or on the screen). */
  | { type: 'decided' }
  | { type: 'error'; message: string }
  | { type: 'stop' };

export interface VoiceSnapshot {
  state: VoiceState;
  /** While speaking: the engine already sent the whole answer. */
  replyDone: boolean;
  /** While speaking: the renderer already played everything it got. */
  played: boolean;
  error?: string;
  /** Answers given in this session. */
  replies: number;
  /** 3.2b: answers cut by the user speaking over them. */
  interrupted: number;
}

export const VOICE_OFF: VoiceSnapshot = {
  state: 'off',
  replyDone: false,
  played: false,
  replies: 0,
  interrupted: 0,
};

const LIVE: readonly VoiceState[] = [
  'connecting',
  'listening',
  'hearing',
  'thinking',
  'working',
  'speaking',
  'confirming',
];

/** Whether a session is on (the button is active): only then may the microphone be open. */
export const voiceLive = (s: VoiceState): boolean => LIVE.includes(s);

/**
 * Whether audio from the microphone is used now: while listening, while the answer plays (3.2b:
 * speaking over it cuts it), while the agent works (to hear "para") and while an approval
 * waits for "sí". Never while connecting or thinking, nor without a session.
 */
export const acceptsAudio = (s: VoiceState): boolean =>
  s === 'listening' || s === 'hearing' || s === 'speaking' || s === 'working' || s === 'confirming';

const done = (s: VoiceSnapshot): VoiceSnapshot =>
  s.replyDone && s.played
    ? { ...s, state: 'listening', replyDone: false, played: false, replies: s.replies + 1 }
    : s;

/**
 * The state machine. Events that make no sense in the current state are ignored (the same
 * snapshot comes back), so a late message from the engine can never reopen a closed session.
 */
export function voiceReduce(s: VoiceSnapshot, e: VoiceEvent): VoiceSnapshot {
  if (e.type === 'stop') return VOICE_OFF;
  if (e.type === 'error')
    return voiceLive(s.state) || s.state === 'off'
      ? { ...VOICE_OFF, state: 'error', error: e.message }
      : s;
  if (e.type === 'start')
    return s.state === 'off' || s.state === 'error' ? { ...VOICE_OFF, state: 'connecting' } : s;
  switch (s.state) {
    case 'connecting':
      return e.type === 'ready' ? { ...s, state: 'listening' } : s;
    case 'listening':
      if (e.type === 'speechStart') return { ...s, state: 'hearing' };
      // A voice model may answer without a speech event first (it heard the end itself).
      if (e.type === 'speechEnd') return { ...s, state: 'thinking' };
      if (e.type === 'replyStart')
        return { ...s, state: 'speaking', replyDone: false, played: false };
      if (e.type === 'ask') return { ...s, state: 'working' };
      return s;
    case 'hearing':
      if (e.type === 'speechEnd') return { ...s, state: 'thinking' };
      if (e.type === 'nothing') return { ...s, state: 'listening' };
      // A voice model may decide the user finished and call the agent right away.
      if (e.type === 'ask') return { ...s, state: 'working' };
      if (e.type === 'replyStart')
        return { ...s, state: 'speaking', replyDone: false, played: false };
      return s;
    case 'thinking':
      if (e.type === 'nothing') return { ...s, state: 'listening' };
      if (e.type === 'ask') return { ...s, state: 'working' };
      if (e.type === 'replyStart')
        return { ...s, state: 'speaking', replyDone: false, played: false };
      // An answer with no audio at all (only a tool call, or text): back to listening.
      if (e.type === 'replyDone') return { ...s, state: 'listening' };
      return s;
    case 'working':
      if (e.type === 'answered') return { ...s, state: 'thinking' };
      if (e.type === 'approval') return { ...s, state: 'confirming' };
      return s;
    case 'confirming':
      if (e.type === 'decided') return { ...s, state: 'working' };
      // The agent ended while waiting (stopped, or answered on the screen then finished).
      if (e.type === 'answered') return { ...s, state: 'thinking' };
      return s;
    case 'speaking':
      // 3.2b: the user speaks over the answer: it is cut and what they say is heard.
      if (e.type === 'speechStart')
        return {
          ...s,
          state: 'hearing',
          replyDone: false,
          played: false,
          interrupted: s.interrupted + 1,
        };
      if (e.type === 'replyDone') return done({ ...s, replyDone: true });
      if (e.type === 'played') return done({ ...s, played: true });
      // A voice model may call the agent in the middle of its answer.
      if (e.type === 'ask') return { ...s, state: 'working', replyDone: false, played: false };
      return s;
    default:
      return s;
  }
}

/**
 * Which engine: the preferred one when it is ready, else OpenAI Realtime, Gemini Live, and
 * the local fallback last. In 100 % local mode only the local one.
 */
export function pickVoiceBackend(
  list: VoiceBackendInfo[],
  pref: VoiceBackendPref,
  localOnly: boolean,
): VoiceBackendInfo | null {
  const ok = list.filter((b) => b.ready && (!localOnly || !b.cloud));
  if (pref !== 'auto') return ok.find((b) => b.id === pref) ?? null;
  for (const id of ['openai', 'gemini', 'local'] as const) {
    const b = ok.find((x) => x.id === id);
    if (b) return b;
  }
  return null;
}

/* ---------- audio ---------- */

/** What the renderer sends: 16 kHz mono 16-bit PCM, little endian. */
export const VOICE_IN_RATE = 16_000;
/** What voice models answer with (OpenAI Realtime and Gemini Live): 24 kHz PCM16. */
export const VOICE_OUT_RATE = 24_000;
/** Largest chunk accepted from the renderer (1 s). */
export const VOICE_CHUNK_MAX_BYTES = VOICE_IN_RATE * 2;

export function pcmFromBytes(b: Uint8Array): Int16Array {
  const n = b.byteLength >> 1;
  const out = new Int16Array(n);
  const v = new DataView(b.buffer, b.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = v.getInt16(i * 2, true);
  return out;
}

export function bytesFromPcm(p: Int16Array): Uint8Array {
  const out = new Uint8Array(p.length * 2);
  const v = new DataView(out.buffer);
  for (let i = 0; i < p.length; i++) v.setInt16(i * 2, p[i]!, true);
  return out;
}

export function floatToPcm(f: Float32Array): Int16Array {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const x = Math.max(-1, Math.min(1, f[i]!));
    out[i] = x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff);
  }
  return out;
}

export function pcmToFloat(p: Int16Array): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) out[i] = p[i]! / 0x8000;
  return out;
}

/** Linear resampling of PCM16 (16 → 24 kHz for OpenAI Realtime). */
export function resamplePcm(p: Int16Array, from: number, to: number): Int16Array {
  if (from === to || !p.length) return p;
  const n = Math.max(1, Math.round((p.length * to) / from));
  const out = new Int16Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const a = Math.floor(x);
    const b = Math.min(p.length - 1, a + 1);
    const t = x - a;
    out[i] = Math.round(p[Math.min(a, p.length - 1)]! * (1 - t) + p[b]! * t);
  }
  return out;
}

/** Root mean square of PCM16 as 0…1. */
export function pcmRms(p: Int16Array, from = 0, to = p.length): number {
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) {
    const x = p[i]! / 0x8000;
    sum += x * x;
  }
  return Math.sqrt(sum / (to - from));
}

/* ---------- voice activity (local fallback) ---------- */

export interface VadOptions {
  rate?: number;
  /** Frame length in ms. */
  frameMs?: number;
  /** Lowest level that counts as voice, whatever the background noise. */
  minLevel?: number;
  /** Voice = this many times the background noise. */
  ratio?: number;
  /** Frames of voice in a row before speech starts. */
  startFrames?: number;
  /** Silence after speech that ends the utterance. */
  endMs?: number;
  /** Audio kept from before the start (the first syllable). */
  preMs?: number;
  /** Longest utterance; it is cut there. */
  maxMs?: number;
  /** 3.2b: while the app's own voice plays (strict), voice must be this loud… */
  bargeLevel?: number;
  /** …in this many of the last `bargeWindow` frames (speech has short dips between
   * syllables): the echo of the speakers and a knock do not cut the answer. */
  bargeFrames?: number;
  bargeWindow?: number;
}

export type VadEvent = { type: 'start' } | { type: 'end'; pcm: Int16Array; seconds: number };

/**
 * A small energy detector with an adaptive noise floor: enough to cut what the user says into
 * utterances for whisper (voice models do this on their side).
 */
export class Vad {
  private readonly o: Required<VadOptions>;
  private readonly frame: number;
  private noise = 0.003;
  private run = 0;
  /** 3.2b: whether each of the last frames was loud (strict mode). */
  private hits: boolean[] = [];
  private quiet = 0;
  private speaking = false;
  private pending: number[] = [];
  private pre: Int16Array[] = [];
  private cur: Int16Array[] = [];
  private curLen = 0;

  constructor(opts: VadOptions = {}) {
    this.o = {
      rate: VOICE_IN_RATE,
      frameMs: 20,
      minLevel: 0.015,
      ratio: 3,
      startFrames: 3,
      endMs: 800,
      preMs: 300,
      maxMs: 30_000,
      bargeLevel: 0.04,
      bargeFrames: 10,
      bargeWindow: 15,
      ...opts,
    };
    this.frame = Math.round((this.o.rate * this.o.frameMs) / 1000);
  }

  /** 3.2b: the app is speaking: only a clear, longer voice starts speech (barge-in). */
  strict = false;

  get active(): boolean {
    return this.speaking;
  }

  reset(): void {
    this.run = this.quiet = this.curLen = 0;
    this.hits = [];
    this.speaking = false;
    this.pending = [];
    this.pre = [];
    this.cur = [];
  }

  feed(chunk: Int16Array): VadEvent[] {
    const out: VadEvent[] = [];
    for (const x of chunk) this.pending.push(x);
    while (this.pending.length >= this.frame) {
      const f = Int16Array.from(this.pending.splice(0, this.frame));
      const e = this.step(f);
      if (e) out.push(e);
    }
    return out;
  }

  private step(f: Int16Array): VadEvent | null {
    const lvl = pcmRms(f);
    const loud =
      lvl >
      Math.max(
        this.strict && !this.speaking ? this.o.bargeLevel : this.o.minLevel,
        this.noise * this.o.ratio,
      );
    const startFrames = this.strict ? this.o.bargeWindow : this.o.startFrames;
    const preFrames = Math.ceil(this.o.preMs / this.o.frameMs);
    if (!this.speaking) {
      // The noise floor follows the background (slowly up, quickly down).
      if (!loud && !this.strict)
        this.noise =
          lvl < this.noise ? lvl * 0.5 + this.noise * 0.5 : this.noise * 0.95 + lvl * 0.05;
      this.pre.push(f);
      if (this.pre.length > preFrames + startFrames) this.pre.shift();
      this.run = loud ? this.run + 1 : 0;
      this.hits.push(loud);
      if (this.hits.length > this.o.bargeWindow) this.hits.shift();
      const starts = this.strict
        ? loud && this.hits.filter(Boolean).length >= this.o.bargeFrames
        : this.run >= startFrames;
      if (starts) {
        this.hits = [];
        this.speaking = true;
        this.quiet = 0;
        this.cur = this.pre;
        this.curLen = this.pre.reduce((n, x) => n + x.length, 0);
        this.pre = [];
        return { type: 'start' };
      }
      return null;
    }
    this.cur.push(f);
    this.curLen += f.length;
    this.quiet = loud ? 0 : this.quiet + this.o.frameMs;
    const ms = (this.curLen / this.o.rate) * 1000;
    if (this.quiet >= this.o.endMs || ms >= this.o.maxMs) {
      const pcm = new Int16Array(this.curLen);
      let at = 0;
      for (const x of this.cur) {
        pcm.set(x, at);
        at += x.length;
      }
      this.speaking = false;
      this.run = 0;
      this.hits = [];
      this.cur = [];
      this.curLen = 0;
      return { type: 'end', pcm, seconds: pcm.length / this.o.rate };
    }
    return null;
  }
}

/* ---------- what is said ---------- */

/** Longest answer read aloud by the system voice (the rest stays in the chat). */
export const SPEAK_MAX_CHARS = 600;

/**
 * The agent's answer as something to say: no Markdown, no code (it stays in the chat), short,
 * cut at the end of a sentence.
 */
export function speakable(text: string, lang: 'es' | 'en' = 'es', max = SPEAK_MAX_CHARS): string {
  const code = lang === 'es' ? ' (el código está en el chat) ' : ' (the code is in the chat) ';
  let t = text
    .replace(/```[\s\S]*?(```|$)/g, code)
    .replace(/<tool_call>[\s\S]*?(<\/tool_call>|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, lang === 'es' ? 'un enlace' : 'a link')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/(\*\*|__|\*|_|~~)(\S[\s\S]*?\S|\S)\1/g, '$2')
    .replace(/[ \t]*\n+[ \t]*/g, '. ')
    .replace(/\s+/g, ' ')
    .replace(/(\.\s*){2,}/g, '. ')
    .replace(/([:;,!?])\s*\./g, '$1')
    .replace(/^[\s.]+/, '')
    .trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  t = (end > max * 0.4 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…').trim();
  return `${t} ${lang === 'es' ? 'El resto está en el chat.' : 'The rest is in the chat.'}`;
}

/** Longest agent answer handed back to a voice model (it summarises it aloud). */
export const AGENT_ANSWER_MAX = 6000;

/** The tool a voice model uses to hand work to the chat's agent. */
export const ASK_AGENT_TOOL = {
  name: 'ask_agent',
  description:
    "Hand a request to the Zinarix Studio agent of this chat: it can read and edit the open project, run commands and answer about the code. Use it for anything about the project, files, code, commands or tasks; do not guess. Returns the agent's final answer.",
  parameters: {
    type: 'object',
    properties: {
      request: {
        type: 'string',
        description: 'What the user asked, complete and in their words (in their language).',
      },
    },
    required: ['request'],
  },
} as const;

/** Instructions of the voice model. */
export function voiceInstructions(lang: 'es' | 'en' = 'es'): string {
  return lang === 'es'
    ? [
        'Eres la voz de Zinarix AI, el asistente de Zinarix Studio (un editor de código). Hablas con la persona por voz.',
        'Contesta en español, corto y natural, como en una conversación: una a tres frases, sin Markdown, sin listas y sin leer código.',
        'Para todo lo que tenga que ver con el proyecto abierto, el código, archivos, comandos o tareas, llama a ask_agent con el pedido completo; no inventes nada del proyecto.',
        'Mientras ask_agent trabaja no hables. Cuando responda, cuenta el resultado en pocas frases y di que el detalle está en el chat.',
      ].join('\n')
    : [
        'You are the voice of Zinarix AI, the assistant of Zinarix Studio (a code editor). You talk with the person by voice.',
        'Answer in English, short and natural, like a conversation: one to three sentences, no Markdown, no lists, never read code aloud.',
        'For anything about the open project, the code, files, commands or tasks, call ask_agent with the full request; never make up anything about the project.',
        'While ask_agent works, stay quiet. When it answers, tell the result in a few sentences and say the details are in the chat.',
      ].join('\n');
}

/** Ends a session left on with nobody speaking (the microphone is not left open forever). */
export const VOICE_IDLE_MS = 5 * 60_000;
/** Longest session. */
export const VOICE_MAX_MS = 30 * 60_000;
/** Longest wait for the connection to a voice model. */
export const VOICE_CONNECT_MS = 15_000;

/** What main tells the renderer during a session. */
export type VoiceServerEvent =
  | { type: 'state'; snapshot: VoiceSnapshot; backend?: VoiceBackendId; label?: string }
  /** PCM16 24 kHz mono from a voice model. */
  | { type: 'pcm'; data: Uint8Array; rate: number }
  /** A whole WAV (the system voice). */
  | { type: 'wav'; data: Uint8Array }
  /** Text of what was heard / said (live captions). */
  | { type: 'caption'; who: 'user' | 'assistant'; text: string; final: boolean }
  /** The chat's agent has to do this; answer with voice.answer(id, text). */
  | { type: 'ask'; id: string; text: string }
  /** Stop playing what is queued (the session ended, or the user spoke over it). */
  | { type: 'flush' }
  /** 3.2b: an approval answered by voice; the renderer applies it on the card. */
  | { type: 'decision'; id: string; decision: 'approve' | 'always' | 'deny' }
  /** 3.2b: the user said "para": stop the chat's agent. */
  | { type: 'stopAgent' };
