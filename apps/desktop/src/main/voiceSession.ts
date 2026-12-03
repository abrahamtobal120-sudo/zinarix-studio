/**
 * 3.2a: talking with the agent by voice ("Hablar" in the chat box).
 *
 * Three engines, the same session for the renderer:
 * - OpenAI Realtime (WebSocket, PCM16 24 kHz both ways, server-side voice detection);
 * - Gemini Live (WebSocket BidiGenerateContent, PCM16 16 kHz in, 24 kHz out);
 * - the fallback with no voice account: a voice detector here, whisper.cpp (or the dictation
 *   provider) to transcribe, the chat's own model / agent to answer and the system voice
 *   (main/media/localVoice.ts) to speak.
 *
 * The voice models do not edit the project themselves: they get one tool, ask_agent, that
 * hands the request to the chat's agent (the renderer sends it in the chat and gives back the
 * final answer), and they say the result.
 *
 * 3.2b: while the chat's agent works, the session tells the progress aloud and asks the
 * approvals with the system voice, for every engine (the voice models wait on ask_agent then);
 * what the user says meanwhile goes to a voice detector here and the dictation engine: "sí",
 * "no" or "siempre" answer the approval (only with the choices its card offers, the rule of
 * approvalPolicy) and "para" stops the agent. Speaking over any answer or narration cuts it.
 *
 * The renderer opens the microphone only while the session is on, and main drops every chunk
 * that arrives when the session does not take audio (or does not exist). Sessions end when the
 * user stops them, on an error, after VOICE_IDLE_MS with nobody speaking, after VOICE_MAX_MS,
 * and when their window closes or reloads.
 */
import type { OmniCore } from '@omni/core';
import { applyAuth, joinUrl } from '@omni/providers';
import { encodeWav } from '../shared/dictation.js';
import {
  acceptsAudio,
  AGENT_ANSWER_MAX,
  ASK_AGENT_TOOL,
  bytesFromPcm,
  pcmFromBytes,
  pcmToFloat,
  pickVoiceBackend,
  resamplePcm,
  speakable,
  Vad,
  VOICE_CONNECT_MS,
  VOICE_IDLE_MS,
  VOICE_IN_RATE,
  VOICE_MAX_MS,
  VOICE_OFF,
  VOICE_OUT_RATE,
  voiceInstructions,
  voiceLive,
  voiceReduce,
  type VoiceBackendId,
  type VoiceBackendInfo,
  type VoiceBackendPref,
  type VoiceEvent,
  type VoiceServerEvent,
  type VoiceSnapshot,
} from '../shared/voiceSession.js';
import {
  approvalHint,
  decisionText,
  isEcho,
  parseSpokenAnswer,
  resolveSpokenApproval,
  retryText,
  type VoiceDecision,
} from '../shared/voiceNarration.js';
import type { Dictation } from './transcribe.js';

type Core = Pick<OmniCore, 'connectedProviders' | 'providerConfig'>;

export const OPENAI_REALTIME_MODEL = 'gpt-realtime';
export const GEMINI_LIVE_MODEL = 'gemini-3.1-flash-live-preview';
/** Catalog id of Gemini (AI Studio). */
const GEMINI = 'google-gemini';

export interface VoiceDeps {
  core: Core;
  localOnly: () => boolean;
  dictation: Pick<Dictation, 'engines' | 'transcribe' | 'abort'>;
  /** The system voice: text → WAV bytes. */
  speak: (text: string, signal: AbortSignal) => Promise<Uint8Array>;
  /** Whether the system voice works on this PC. */
  canSpeak: () => Promise<boolean>;
  prefs: () => { backend: VoiceBackendPref; openaiModel?: string; geminiModel?: string };
  /** The project's names for whisper (3.1b), read for each utterance. */
  terms?: (owner: number) => Promise<string[]>;
  /** Tests swap it for a fake server. */
  WebSocket?: typeof WebSocket;
}

export interface VoiceStartOpts {
  lang?: 'es' | 'en';
  backend?: VoiceBackendPref;
}

type Sink = (e: VoiceServerEvent) => void;

const b64 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

/** One engine of a session. */
interface Backend {
  open(): Promise<void>;
  /** 16 kHz PCM16 from the microphone (while listening, hearing or speaking). */
  audio(pcm: Int16Array): void;
  /** 3.2b: the user spoke over the answer (it was already flushed in the renderer). */
  interrupt?(): void;
  /** The chat's agent answered the ask with this id. */
  answer(id: string, text: string): void;
  close(): void;
}

/** What a backend may do with its session. */
interface Host {
  readonly lang: 'es' | 'en';
  readonly state: VoiceSnapshot['state'];
  dispatch(e: VoiceEvent): void;
  emit(e: VoiceServerEvent): void;
  /** Hands text to the chat's agent; returns the id answer() will get. */
  ask(text: string, id?: string): string;
  fail(message: string): void;
  /** Audio sent to the renderer for this answer (ms), to know when it should have ended. */
  played(ms: number): void;
  notice(text: string): void;
}

function wsUrl(base: string, path: string): URL {
  const u = new URL(base);
  const url = new URL(path.startsWith('/') ? u.origin + path : joinUrl(base, path));
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  return url;
}

async function textOf(data: unknown): Promise<string> {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (ArrayBuffer.isView(data))
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  if (typeof Blob !== 'undefined' && data instanceof Blob) return await data.text();
  return '';
}

/** Opens a WebSocket and waits for it (or fails after VOICE_CONNECT_MS). */
function connect(
  WS: typeof WebSocket,
  url: URL,
  headers: Record<string, string>,
  onMessage: (raw: string) => void,
  onClose: (why: string) => void,
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    // Node's WebSocket (undici) takes headers; the key never goes in the URL unless the
    // provider authenticates that way.
    const ws = new (WS as unknown as new (u: string, o: unknown) => WebSocket)(url.toString(), {
      headers,
    });
    ws.binaryType = 'arraybuffer';
    let opened = false;
    const timer = setTimeout(() => {
      if (opened) return;
      try {
        ws.close();
      } catch {
        /* closing */
      }
      reject(new Error('No se pudo conectar: tardó demasiado.'));
    }, VOICE_CONNECT_MS);
    ws.onopen = () => {
      opened = true;
      clearTimeout(timer);
      resolve(ws);
    };
    ws.onmessage = (ev) => {
      void textOf(ev.data).then((t) => t && onMessage(t));
    };
    ws.onerror = () => {
      if (!opened) {
        clearTimeout(timer);
        reject(new Error('No se pudo conectar con el modelo de voz.'));
      }
    };
    ws.onclose = (ev) => {
      clearTimeout(timer);
      if (!opened)
        reject(new Error(`No se pudo conectar (${ev.code}${ev.reason ? `: ${ev.reason}` : ''}).`));
      else onClose(ev.reason || `código ${ev.code}`);
    };
  });
}

const parse = (raw: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const requestOf = (args: unknown): string => {
  const o = typeof args === 'string' ? parse(args) : (args as Record<string, unknown> | null);
  const r = o?.request;
  return typeof r === 'string' ? r.trim() : '';
};

/* ---------- OpenAI Realtime ---------- */

class OpenAIRealtime implements Backend {
  private ws: WebSocket | null = null;
  private closed = false;
  private said = '';
  private calls = new Set<string>();
  private pendingCalls = 0;
  private audioMs = 0;
  /** 3.2b: the answer being said (to cut it) and the answers cut by the user. */
  private responseId = '';
  private itemId = '';
  private speakStart = 0;
  private cancelled = new Set<string>();

  constructor(
    private readonly h: Host,
    private readonly deps: VoiceDeps,
    private readonly model: string,
  ) {}

  async open(): Promise<void> {
    const cfg = await this.deps.core.providerConfig('openai');
    const url = wsUrl(cfg.baseUrl, 'realtime');
    url.searchParams.set('model', this.model);
    const headers: Record<string, string> = { ...cfg.extraHeaders };
    applyAuth(cfg, url, headers);
    this.ws = await connect(
      this.deps.WebSocket ?? WebSocket,
      url,
      headers,
      (raw) => this.onMessage(raw),
      (why) => !this.closed && this.h.fail(`OpenAI cerró la conexión: ${why}`),
    );
    this.send({
      type: 'session.update',
      session: {
        type: 'realtime',
        model: this.model,
        instructions: voiceInstructions(this.h.lang),
        output_modalities: ['audio'],
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: VOICE_OUT_RATE },
            transcription: { model: 'whisper-1', language: this.h.lang },
            // 3.2b: speaking over the answer cuts it (the server stops it; we truncate it).
            turn_detection: {
              type: 'server_vad',
              silence_duration_ms: 700,
              interrupt_response: true,
            },
          },
          output: { format: { type: 'audio/pcm', rate: VOICE_OUT_RATE }, voice: 'marin' },
        },
        tools: [{ type: 'function', ...ASK_AGENT_TOOL }],
        tool_choice: 'auto',
      },
    });
  }

  private send(o: unknown) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  audio(pcm: Int16Array): void {
    this.send({
      type: 'input_audio_buffer.append',
      audio: b64(bytesFromPcm(resamplePcm(pcm, VOICE_IN_RATE, VOICE_OUT_RATE))),
    });
  }

  private onMessage(raw: string) {
    const m = parse(raw);
    if (!m || this.closed) return;
    const type = String(m.type ?? '');
    // 3.2b: the rest of an answer the user cut is not played nor said.
    const rid =
      typeof m.response_id === 'string'
        ? m.response_id
        : typeof (m.response as { id?: unknown } | undefined)?.id === 'string'
          ? (m.response as { id: string }).id
          : '';
    if (rid && this.cancelled.has(rid) && type !== 'response.created') return;
    switch (type) {
      case 'error': {
        const err = m.error as { message?: string; code?: string } | undefined;
        // Cancelling an answer that had already ended is not a failure.
        if (err?.code === 'response_cancel_not_active') return;
        this.h.fail(`OpenAI: ${err?.message ?? 'error'}`);
        return;
      }
      case 'input_audio_buffer.speech_started':
        this.h.dispatch({ type: 'speechStart' });
        return;
      case 'input_audio_buffer.speech_stopped':
        this.h.dispatch({ type: 'speechEnd' });
        return;
      case 'conversation.item.input_audio_transcription.completed': {
        const t = typeof m.transcript === 'string' ? m.transcript.trim() : '';
        if (t) this.h.emit({ type: 'caption', who: 'user', text: t, final: true });
        return;
      }
      case 'response.created':
        this.said = '';
        this.audioMs = 0;
        this.responseId = rid;
        this.itemId = '';
        return;
      case 'response.output_audio.delta':
      case 'response.audio.delta': {
        if (typeof m.delta !== 'string') return;
        const data = unb64(m.delta);
        if (this.h.state !== 'speaking') this.h.dispatch({ type: 'replyStart' });
        if (this.h.state !== 'speaking') return;
        if (typeof m.item_id === 'string' && m.item_id !== this.itemId) {
          this.itemId = m.item_id;
          this.speakStart = Date.now();
          this.audioMs = 0;
        }
        const ms = (data.byteLength / 2 / VOICE_OUT_RATE) * 1000;
        this.audioMs += ms;
        this.h.played(ms);
        this.h.emit({ type: 'pcm', data, rate: VOICE_OUT_RATE });
        return;
      }
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta':
        if (typeof m.delta === 'string') {
          this.said += m.delta;
          this.h.emit({ type: 'caption', who: 'assistant', text: this.said, final: false });
        }
        return;
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
        if (typeof m.transcript === 'string') this.said = m.transcript;
        if (this.said.trim())
          this.h.emit({ type: 'caption', who: 'assistant', text: this.said.trim(), final: true });
        return;
      case 'response.function_call_arguments.done':
        this.call(m.call_id, m.name, m.arguments);
        return;
      case 'response.done': {
        const out = ((m.response as { output?: unknown[] } | undefined)?.output ?? []) as {
          type?: string;
          call_id?: string;
          name?: string;
          arguments?: string;
        }[];
        for (const o of out)
          if (o.type === 'function_call') this.call(o.call_id, o.name, o.arguments);
        if (this.pendingCalls === 0) this.h.dispatch({ type: 'replyDone' });
        return;
      }
      default:
        return;
    }
  }

  /** 3.2b: the model's memory keeps only what was heard of the answer. */
  interrupt(): void {
    if (this.responseId) this.cancelled.add(this.responseId);
    if (this.itemId)
      this.send({
        type: 'conversation.item.truncate',
        item_id: this.itemId,
        content_index: 0,
        audio_end_ms: Math.round(Math.max(0, Math.min(this.audioMs, Date.now() - this.speakStart))),
      });
    this.itemId = '';
    this.said = '';
  }

  private call(id: unknown, name: unknown, args: unknown) {
    if (typeof id !== 'string' || this.calls.has(id)) return;
    this.calls.add(id);
    if (name !== ASK_AGENT_TOOL.name) {
      this.reply(id, 'Herramienta desconocida.');
      return;
    }
    const text = requestOf(args);
    if (!text) {
      this.reply(id, 'Falta el pedido (request).');
      return;
    }
    this.pendingCalls++;
    this.h.ask(text, id);
  }

  private reply(id: string, output: string) {
    this.send({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: id, output },
    });
    this.send({ type: 'response.create' });
  }

  answer(id: string, text: string): void {
    if (!this.calls.has(id)) return;
    this.pendingCalls = Math.max(0, this.pendingCalls - 1);
    this.reply(id, text.slice(0, AGENT_ANSWER_MAX) || '(sin respuesta)');
  }

  close(): void {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
    this.ws = null;
  }
}

/* ---------- Gemini Live ---------- */

class GeminiLive implements Backend {
  private ws: WebSocket | null = null;
  private closed = false;
  private heard = '';
  private said = '';
  private ready: (() => void) | null = null;
  private calls = new Map<string, string>();
  /** 3.2b: the user cut the answer; the end of that turn changes nothing. */
  private cut = false;

  constructor(
    private readonly h: Host,
    private readonly deps: VoiceDeps,
    private readonly model: string,
  ) {}

  async open(): Promise<void> {
    const cfg = await this.deps.core.providerConfig(GEMINI);
    const url = wsUrl(
      cfg.baseUrl,
      '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    );
    const headers: Record<string, string> = { ...cfg.extraHeaders };
    applyAuth(cfg, url, headers);
    this.ws = await connect(
      this.deps.WebSocket ?? WebSocket,
      url,
      headers,
      (raw) => this.onMessage(raw),
      (why) => !this.closed && this.h.fail(`Gemini cerró la conexión: ${why}`),
    );
    const setup = new Promise<void>((resolve, reject) => {
      this.ready = resolve;
      setTimeout(
        () => reject(new Error('Gemini no respondió a la configuración.')),
        VOICE_CONNECT_MS,
      );
    });
    this.send({
      setup: {
        model: this.model.startsWith('models/') ? this.model : `models/${this.model}`,
        generationConfig: { responseModalities: ['AUDIO'] },
        systemInstruction: { parts: [{ text: voiceInstructions(this.h.lang) }] },
        tools: [
          {
            functionDeclarations: [
              {
                name: ASK_AGENT_TOOL.name,
                description: ASK_AGENT_TOOL.description,
                parameters: ASK_AGENT_TOOL.parameters,
              },
            ],
          },
        ],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    });
    await setup;
  }

  private send(o: unknown) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o));
  }

  audio(pcm: Int16Array): void {
    this.send({
      realtimeInput: {
        audio: { data: b64(bytesFromPcm(pcm)), mimeType: `audio/pcm;rate=${VOICE_IN_RATE}` },
      },
    });
  }

  private onMessage(raw: string) {
    const m = parse(raw);
    if (!m || this.closed) return;
    if ('setupComplete' in m) {
      this.ready?.();
      this.ready = null;
      return;
    }
    const err = m.error as { message?: string } | undefined;
    if (err) {
      this.h.fail(`Gemini: ${err.message ?? 'error'}`);
      return;
    }
    const tc = m.toolCall as
      { functionCalls?: { id?: string; name?: string; args?: unknown }[] } | undefined;
    for (const fc of tc?.functionCalls ?? []) {
      const id = fc.id ?? `fc-${this.calls.size + 1}`;
      if (fc.name !== ASK_AGENT_TOOL.name) {
        this.respond(id, fc.name ?? '', 'Herramienta desconocida.');
        continue;
      }
      const text = requestOf(fc.args);
      if (!text) {
        this.respond(id, fc.name, 'Falta el pedido (request).');
        continue;
      }
      this.calls.set(id, fc.name);
      this.h.ask(text, id);
    }
    const sc = m.serverContent as
      | {
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] };
          turnComplete?: boolean;
          interrupted?: boolean;
        }
      | undefined;
    if (!sc) return;
    // 3.2b: Gemini heard the user over its answer and stopped it.
    if (sc.interrupted) {
      if (this.h.state === 'speaking') this.h.dispatch({ type: 'speechStart' });
      this.said = '';
      this.cut = true;
    }
    const heard = sc.inputTranscription?.text;
    if (heard) {
      if (this.h.state === 'listening') this.h.dispatch({ type: 'speechStart' });
      this.heard += heard;
      this.h.emit({ type: 'caption', who: 'user', text: this.heard.trim(), final: false });
    }
    for (const p of sc.modelTurn?.parts ?? []) {
      const d = p.inlineData;
      if (!d?.data || !d.mimeType?.startsWith('audio/pcm')) continue;
      if (this.heard.trim()) {
        this.h.emit({ type: 'caption', who: 'user', text: this.heard.trim(), final: true });
        this.heard = '';
      }
      if (this.h.state !== 'speaking') this.h.dispatch({ type: 'replyStart' });
      if (this.h.state !== 'speaking') continue;
      const rate = Number(/rate=(\d+)/.exec(d.mimeType)?.[1] ?? VOICE_OUT_RATE);
      const data = unb64(d.data);
      this.h.played((data.byteLength / 2 / rate) * 1000);
      this.h.emit({ type: 'pcm', data, rate });
    }
    const said = sc.outputTranscription?.text;
    if (said) {
      this.said += said;
      this.h.emit({ type: 'caption', who: 'assistant', text: this.said.trim(), final: false });
    }
    if (sc.turnComplete && this.cut) {
      // The cut answer ends; the user is still being heard.
      this.cut = false;
      this.said = '';
      return;
    }
    if (sc.turnComplete) {
      if (this.heard.trim())
        this.h.emit({ type: 'caption', who: 'user', text: this.heard.trim(), final: true });
      if (this.said.trim())
        this.h.emit({ type: 'caption', who: 'assistant', text: this.said.trim(), final: true });
      this.heard = this.said = '';
      if (this.h.state === 'hearing') this.h.dispatch({ type: 'speechEnd' });
      this.h.dispatch({ type: 'replyDone' });
    }
  }

  private respond(id: string, name: string, result: string) {
    this.send({ toolResponse: { functionResponses: [{ id, name, response: { result } }] } });
  }

  answer(id: string, text: string): void {
    const name = this.calls.get(id);
    if (!name) return;
    this.calls.delete(id);
    this.respond(id, name, text.slice(0, AGENT_ANSWER_MAX) || '(sin respuesta)');
  }

  close(): void {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
    this.ws = null;
  }
}

/* ---------- whisper + the chat's model + the system voice ---------- */

class LocalVoice implements Backend {
  private readonly vad = new Vad();
  private readonly ac = new AbortController();
  private asked: string | null = null;
  private seq = 0;

  constructor(
    private readonly h: Host,
    private readonly deps: VoiceDeps,
    private readonly owner: number,
    private readonly sid: string,
  ) {}

  async open(): Promise<void> {
    const localOnly = this.deps.localOnly();
    const stt = (await this.deps.dictation.engines()).filter(
      (e) => e.ready && !(localOnly && e.cloud),
    );
    if (!stt.length)
      throw new Error(
        localOnly
          ? 'Para hablar en modo 100 % local hace falta whisper.cpp en este equipo.'
          : 'Para hablar sin OpenAI ni Gemini hace falta whisper.cpp (gratis) o conectar OpenAI o Groq para transcribir.',
      );
    if (!(await this.deps.canSpeak()))
      throw new Error('Este equipo no tiene voz del sistema para leer las respuestas.');
  }

  audio(pcm: Int16Array): void {
    // 3.2b: while the answer plays, only a clear voice cuts it (not the speakers' echo).
    this.vad.strict = this.h.state === 'speaking';
    for (const e of this.vad.feed(pcm)) {
      if (e.type === 'start') this.h.dispatch({ type: 'speechStart' });
      else void this.utterance(e.pcm);
    }
  }

  private async utterance(pcm: Int16Array) {
    if (this.h.state !== 'hearing') return;
    this.h.dispatch({ type: 'speechEnd' });
    const id = `${this.sid}-u${++this.seq}`;
    try {
      const terms = await (this.deps.terms?.(this.owner) ?? Promise.resolve([])).catch(() => []);
      if (this.ac.signal.aborted) return;
      const r = await this.deps.dictation.transcribe(
        id,
        encodeWav(pcmToFloat(pcm), VOICE_IN_RATE),
        {
          lang: this.h.lang,
          terms,
        },
      );
      if (this.ac.signal.aborted || (this.h.state as string) !== 'thinking') return;
      const text = r.text.trim();
      if (!text) {
        this.h.dispatch({ type: 'nothing' });
        return;
      }
      this.h.emit({ type: 'caption', who: 'user', text, final: true });
      this.asked = this.h.ask(text);
    } catch (e) {
      if (!this.ac.signal.aborted) this.h.fail(e instanceof Error ? e.message : String(e));
    }
  }

  answer(id: string, text: string): void {
    if (id !== this.asked) return;
    this.asked = null;
    void this.say(text);
  }

  private async say(text: string) {
    const words = speakable(text, this.h.lang);
    if (!words) {
      this.h.dispatch({ type: 'replyDone' });
      return;
    }
    try {
      const wav = await this.deps.speak(words, this.ac.signal);
      if (this.ac.signal.aborted || (this.h.state as string) !== 'thinking') return;
      this.h.dispatch({ type: 'replyStart' });
      // RIFF header (44 bytes), 16-bit mono at the rate in bytes 24..27.
      const rate =
        wav.byteLength > 28 ? new DataView(wav.buffer, wav.byteOffset).getUint32(24, true) : 22050;
      const ms = rate ? ((wav.byteLength - 44) / 2 / rate) * 1000 : 0;
      this.h.played(ms);
      this.h.emit({ type: 'caption', who: 'assistant', text: words, final: true });
      this.h.emit({ type: 'wav', data: wav });
      this.h.dispatch({ type: 'replyDone' });
    } catch (e) {
      if (this.ac.signal.aborted) return;
      this.h.notice(`La voz del sistema falló: ${e instanceof Error ? e.message : String(e)}`);
      this.h.dispatch({ type: 'replyDone' });
    }
  }

  close(): void {
    this.ac.abort();
    for (let i = 1; i <= this.seq; i++) this.deps.dictation.abort(`${this.sid}-u${i}`);
    this.vad.reset();
  }
}

/* ---------- sessions ---------- */

class Session implements Host {
  snap: VoiceSnapshot = VOICE_OFF;
  backend: Backend | null = null;
  backendId: VoiceBackendId | null = null;
  label = '';
  private idle: ReturnType<typeof setTimeout> | null = null;
  private max: ReturnType<typeof setTimeout> | null = null;
  private playEnd: ReturnType<typeof setTimeout> | null = null;
  /** When the audio sent for the current answer should end playing. */
  private audioUntil = 0;
  private asks = 0;
  /* 3.2b: what is said while the agent works (progress, approvals) and what is heard then. */
  private readonly side = new Vad();
  private sideSeq = 0;
  private readonly sideAc = new AbortController();
  private aside: AbortController | null = null;
  private asideNext: string | null = null;
  /** The narration plays until then (the side detector is strict meanwhile). */
  private asideUntil = 0;
  /** The last thing said aside: what comes back through the microphone is not an answer. */
  private lastSaid = '';
  private pending: { id: string; choices: VoiceDecision[]; tries: number } | null = null;
  /** A dictation engine can hear "sí" / "para" (else approvals are done on the screen). */
  canHear = false;

  constructor(
    readonly key: string,
    readonly owner: number,
    readonly lang: 'es' | 'en',
    private readonly sink: Sink,
    private readonly onEnd: (s: Session) => void,
    private readonly deps: VoiceDeps,
  ) {}

  get state() {
    return this.snap.state;
  }

  emit(e: VoiceServerEvent): void {
    try {
      this.sink(e);
    } catch {
      /* window gone */
    }
  }

  dispatch(e: VoiceEvent): void {
    const prev = this.snap;
    const next = voiceReduce(prev, e);
    if (next === prev) return;
    this.snap = next;
    this.emit({
      type: 'state',
      snapshot: next,
      ...(this.backendId ? { backend: this.backendId, label: this.label } : {}),
    });
    this.timers(prev);
    // 3.2b: the user spoke over the answer: it stops playing and the engine forgets the rest.
    if (prev.state === 'speaking' && next.state === 'hearing') {
      this.emit({ type: 'flush' });
      this.backend?.interrupt?.();
    }
    const side = (x: VoiceSnapshot['state']) => x === 'working' || x === 'confirming';
    if (side(prev.state) && !side(next.state)) {
      this.side.reset();
      this.pending = null;
    }
    if (!voiceLive(next.state)) this.end();
  }

  /* ---------- 3.2b: progress, approvals and "para" while the agent works ---------- */

  /** Audio while the agent works or waits for an approval. */
  sideAudio(pcm: Int16Array): void {
    const talking = Date.now() < this.asideUntil || this.aside !== null;
    this.side.strict = talking;
    for (const e of this.side.feed(pcm)) {
      if (e.type === 'start') {
        // Speaking cuts the narration (or the question) at once.
        if (talking) this.cutAside();
      } else void this.sideUtterance(e.pcm);
    }
  }

  private async sideUtterance(pcm: Int16Array) {
    if (!this.canHear) return;
    const id = `${this.key}-s${++this.sideSeq}`;
    let text = '';
    try {
      const r = await this.deps.dictation.transcribe(
        id,
        encodeWav(pcmToFloat(pcm), VOICE_IN_RATE),
        { lang: this.lang },
      );
      text = r.text.trim();
    } catch {
      return;
    }
    if (this.sideAc.signal.aborted || !text) return;
    const st = this.state;
    if (st !== 'working' && st !== 'confirming') return;
    // The app's own voice coming back through the microphone.
    if (isEcho(text, this.lastSaid)) return;
    this.emit({ type: 'caption', who: 'user', text, final: true });
    const p = this.pending;
    if (st === 'confirming' && p) {
      const r = resolveSpokenApproval(text, p.choices);
      if (r.kind === 'decision') {
        this.pending = null;
        this.emit({ type: 'decision', id: p.id, decision: r.decision });
        this.dispatch({ type: 'decided' });
        this.say(decisionText(r.decision, this.lang));
      } else if (r.kind === 'stop') {
        this.emit({ type: 'stopAgent' });
        this.say(decisionText('stop', this.lang));
      } else if (++p.tries >= 3) {
        this.say(approvalHint(p.choices, false, this.lang));
      } else this.say(retryText(r.reason, p.choices, this.lang));
      return;
    }
    // While it works, only "para" means something (the rest waits for the answer).
    if (parseSpokenAnswer(text) === 'stop') {
      this.emit({ type: 'stopAgent' });
      this.say(decisionText('stop', this.lang));
    }
  }

  /** Says something with the system voice while the agent works (the newest one waits). */
  say(text: string): void {
    if (!text.trim() || !voiceLive(this.state)) return;
    if (this.aside) {
      this.asideNext = text;
      return;
    }
    const ac = new AbortController();
    this.aside = ac;
    void this.deps
      .speak(text, ac.signal)
      .then((wav) => {
        if (ac.signal.aborted || !voiceLive(this.state)) return;
        this.lastSaid = text;
        const rate =
          wav.byteLength > 28
            ? new DataView(wav.buffer, wav.byteOffset).getUint32(24, true)
            : 22050;
        const ms = rate ? ((wav.byteLength - 44) / 2 / rate) * 1000 : 0;
        this.asideUntil = Math.max(this.asideUntil, Date.now()) + ms + 300;
        this.emit({ type: 'caption', who: 'assistant', text, final: true });
        this.emit({ type: 'wav', data: wav });
      })
      .catch(() => undefined)
      .finally(() => {
        if (this.aside !== ac) return;
        this.aside = null;
        const next = this.asideNext;
        this.asideNext = null;
        if (next && !ac.signal.aborted) this.say(next);
      });
  }

  /** Stops what is being said aside (the user spoke, or it is no longer true). */
  private cutAside() {
    this.aside?.abort();
    this.aside = null;
    this.asideNext = null;
    if (this.asideUntil > Date.now()) this.emit({ type: 'flush' });
    this.asideUntil = 0;
  }

  /** The agent's progress, said while it works (not while an approval waits). */
  narrate(text: string): boolean {
    if (this.state !== 'working') return false;
    this.say(text);
    return true;
  }

  /** The agent asks for an approval: said aloud, answered by voice or on the screen. */
  approval(id: string, question: string, choices: VoiceDecision[]): boolean {
    if (this.state !== 'working') return false;
    this.pending = { id, choices, tries: 0 };
    this.dispatch({ type: 'approval' });
    this.cutAside();
    this.say(`${question} ${approvalHint(choices, this.canHear, this.lang)}`.trim());
    return true;
  }

  /** The approval was answered on the screen (or the agent stopped). */
  approvalDone(id: string): void {
    if (this.pending?.id !== id) return;
    this.pending = null;
    this.cutAside();
    this.dispatch({ type: 'decided' });
  }

  private timers(prev: VoiceSnapshot) {
    const s = this.snap;
    // Nobody speaking for a long while: the session ends by itself.
    if (s.state !== prev.state) {
      if (this.idle) clearTimeout(this.idle);
      this.idle =
        s.state === 'listening'
          ? setTimeout(() => {
              this.notice('La conversación por voz terminó porque nadie habló en 5 minutos.');
              this.dispatch({ type: 'stop' });
            }, VOICE_IDLE_MS)
          : null;
    }
    if (s.state === 'speaking' && prev.state !== 'speaking') this.audioUntil = Date.now();
    // The renderer says when it finished playing; if it never does, the answer ends anyway.
    if (s.state === 'speaking' && s.replyDone && !s.played && !this.playEnd)
      this.playEnd = setTimeout(
        () => {
          this.playEnd = null;
          this.dispatch({ type: 'played' });
        },
        Math.max(0, this.audioUntil - Date.now()) + 5000,
      );
    if (s.state !== 'speaking' && this.playEnd) {
      clearTimeout(this.playEnd);
      this.playEnd = null;
    }
  }

  played(ms: number): void {
    this.audioUntil = Math.max(this.audioUntil, Date.now()) + ms;
  }

  ask(text: string, id?: string): string {
    const askId = id ?? `ask-${++this.asks}`;
    this.dispatch({ type: 'ask' });
    this.emit({ type: 'ask', id: askId, text });
    return askId;
  }

  answer(id: string, text: string): void {
    if (this.state !== 'working') return;
    this.dispatch({ type: 'answered' });
    this.backend?.answer(id, text);
  }

  fail(message: string): void {
    this.dispatch({ type: 'error', message });
  }

  notice(text: string): void {
    this.emit({ type: 'caption', who: 'assistant', text, final: true });
  }

  begin(): void {
    this.dispatch({ type: 'start' });
    this.max = setTimeout(() => {
      this.notice('La conversación por voz terminó: llegó al máximo de 30 minutos.');
      this.dispatch({ type: 'stop' });
    }, VOICE_MAX_MS);
  }

  private end() {
    for (const t of [this.idle, this.max, this.playEnd]) if (t) clearTimeout(t);
    this.idle = this.max = this.playEnd = null;
    this.sideAc.abort();
    this.aside?.abort();
    this.aside = null;
    this.asideNext = null;
    this.pending = null;
    for (let i = 1; i <= this.sideSeq; i++) this.deps.dictation.abort(`${this.key}-s${i}`);
    this.emit({ type: 'flush' });
    this.backend?.close();
    this.backend = null;
    this.onEnd(this);
  }
}

export class VoiceSessions {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly deps: VoiceDeps) {}

  async backends(): Promise<VoiceBackendInfo[]> {
    const localOnly = this.deps.localOnly();
    const connected = new Set((await this.deps.core.connectedProviders()).map((p) => p.id));
    const stt = await this.deps.dictation.engines();
    const sttOk = stt.some((e) => e.ready && !(localOnly && e.cloud));
    const speaks = await this.deps.canSpeak().catch(() => false);
    const cloud = (id: VoiceBackendId, provider: string, label: string) => ({
      id,
      label,
      cloud: true,
      ready: connected.has(provider) && !localOnly,
      note: localOnly
        ? 'Modo 100 % local: tu voz no se manda a ningún proveedor.'
        : connected.has(provider)
          ? 'Tu voz va al proveedor mientras la conversación está encendida (se cobra por minuto).'
          : 'Conecta este proveedor en Modelos para usarlo.',
    });
    return [
      cloud('openai', 'openai', 'OpenAI Realtime'),
      cloud('gemini', GEMINI, 'Gemini Live'),
      {
        id: 'local',
        label: 'Local: whisper y la voz del sistema',
        cloud: !stt.some((e) => e.ready && !e.cloud),
        ready: sttOk && speaks,
        note: !sttOk
          ? (stt[0]?.note ?? 'Falta whisper.cpp.')
          : !speaks
            ? 'Este equipo no tiene voz del sistema.'
            : 'Gratis con whisper.cpp: tu voz no sale del equipo.',
      },
    ];
  }

  /** The session of this window and chat, if any. */
  state(key: string): VoiceSnapshot {
    return this.sessions.get(key)?.snap ?? VOICE_OFF;
  }

  async start(
    key: string,
    owner: number,
    sink: Sink,
    opts: VoiceStartOpts = {},
  ): Promise<{ backend: VoiceBackendId; label: string }> {
    this.stop(key);
    const lang = opts.lang === 'en' ? 'en' : 'es';
    const s = new Session(
      key,
      owner,
      lang,
      sink,
      (x) => {
        if (this.sessions.get(x.key) === x) this.sessions.delete(x.key);
      },
      this.deps,
    );
    this.sessions.set(key, s);
    s.begin();
    try {
      const list = await this.backends();
      const pref = opts.backend ?? this.deps.prefs().backend ?? 'auto';
      const b = pickVoiceBackend(list, pref, this.deps.localOnly());
      if (!b) {
        const want = pref !== 'auto' ? list.find((x) => x.id === pref) : null;
        throw new Error(
          want
            ? `${want.label} no está disponible: ${want.note}`
            : this.deps.localOnly()
              ? `Para hablar en modo 100 % local hace falta whisper.cpp y la voz del sistema. ${list.find((x) => x.id === 'local')?.note ?? ''}`.trim()
              : 'Para hablar con el agente conecta OpenAI o Gemini en Modelos, o instala whisper.cpp (gratis).',
        );
      }
      const p = this.deps.prefs();
      const backend: Backend =
        b.id === 'openai'
          ? new OpenAIRealtime(s, this.deps, p.openaiModel || OPENAI_REALTIME_MODEL)
          : b.id === 'gemini'
            ? new GeminiLive(s, this.deps, p.geminiModel || GEMINI_LIVE_MODEL)
            : new LocalVoice(s, this.deps, owner, key);
      s.backend = backend;
      s.backendId = b.id;
      s.label = b.label;
      // 3.2b: approvals and "para" are heard with the dictation engine (whisper, or the
      // provider; never the cloud in 100 % local mode).
      const localOnly = this.deps.localOnly();
      s.canHear = (await this.deps.dictation.engines().catch(() => [])).some(
        (e) => e.ready && !(localOnly && e.cloud),
      );
      await backend.open();
      if (this.sessions.get(key) !== s || s.state !== 'connecting') {
        backend.close();
        throw new Error('Cancelado.');
      }
      s.dispatch({ type: 'ready' });
      return { backend: b.id, label: b.label };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (this.sessions.get(key) === s) s.fail(message);
      throw new Error(message);
    }
  }

  /**
   * Microphone audio (16 kHz PCM16). Dropped unless that session takes audio now (acceptsAudio):
   * to the engine while listening or speaking, to the side detector while the agent works.
   */
  audio(key: string, bytes: Uint8Array): boolean {
    const s = this.sessions.get(key);
    if (!s?.backend || !acceptsAudio(s.state)) return false;
    if (s.state === 'working' || s.state === 'confirming') s.sideAudio(pcmFromBytes(bytes));
    else s.backend.audio(pcmFromBytes(bytes));
    return true;
  }

  /** 3.2b: the agent's progress, said aloud while it works. */
  narrate(key: string, text: string): boolean {
    return this.sessions.get(key)?.narrate(text) ?? false;
  }

  /** 3.2b: an approval of the agent, asked aloud; `choices` are the card's (approvalChoices). */
  approval(key: string, id: string, question: string, choices: VoiceDecision[]): boolean {
    return this.sessions.get(key)?.approval(id, question, choices) ?? false;
  }

  /** 3.2b: the approval was answered on the screen, or it went away. */
  approvalDone(key: string, id: string): void {
    this.sessions.get(key)?.approvalDone(id);
  }

  /** The renderer finished playing the answer. */
  played(key: string): void {
    this.sessions.get(key)?.dispatch({ type: 'played' });
  }

  answer(key: string, id: string, text: string): void {
    this.sessions.get(key)?.answer(id, text);
  }

  stop(key: string): void {
    this.sessions.get(key)?.dispatch({ type: 'stop' });
  }

  /** Every session of a window (it closed or reloaded). */
  stopOwner(owner: number): void {
    for (const s of [...this.sessions.values()])
      if (s.owner === owner) s.dispatch({ type: 'stop' });
  }

  get active(): number {
    return this.sessions.size;
  }
}
