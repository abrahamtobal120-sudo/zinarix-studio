/**
 * 3.1a: dictation. Turns a short recording from the chat box (16 kHz mono WAV made in the
 * renderer) into text with whisper.cpp on this machine (free, nothing leaves the PC) or with
 * the speech-to-text API of a connected provider (OpenAI whisper-1, Groq whisper-large-v3-turbo).
 *
 * Reuses the video editor's engines (main/video/transcribe.ts): the same whisper.cpp finder,
 * the same providers. The WAV needs no FFmpeg: whisper.cpp reads it as is and providers take it.
 * In 100 % local mode providers are never used. The audio lives in a temp folder only while
 * whisper.cpp reads it.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OmniCore } from '@omni/core';
import { applyAuth, errorFromResponse, joinUrl } from '@omni/providers';
import {
  cleanDictation,
  dictationPrompt,
  DICTATION_MAX_BYTES,
  DICTATION_MIN_SECONDS,
  dictationLang,
  parseWav,
  pickDictationEngine,
  projectTerms,
  SILENCE_PEAK,
  wavPeak,
  type DictationEngine,
  type DictationEngineId,
  type DictationResult,
} from '../shared/dictation.js';
import type { RepoMap, RepoMapSource } from './knowledge/repoMap.js';
import { CLOUD, findWhisper, runText } from './video/transcribe.js';

type Core = Pick<OmniCore, 'connectedProviders' | 'providerConfig'>;

export interface DictationDeps {
  core: Core;
  dataDir: string;
  localOnly: () => boolean;
  /** Tests swap these (no whisper.cpp on the test machine). */
  whisper?: () => { bin: string | null; model: string | null };
  run?: typeof runText;
  fetch?: typeof fetch;
}

const lastLine = (s: string) =>
  s.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' · ').slice(0, 300);

export class Dictation {
  private readonly runs = new Map<string, AbortController>();

  constructor(private readonly deps: DictationDeps) {}

  private whisper() {
    return (this.deps.whisper ?? (() => findWhisper(this.deps.dataDir)))();
  }

  async engines(): Promise<DictationEngine[]> {
    const w = this.whisper();
    const localOnly = this.deps.localOnly();
    const connected = new Set((await this.deps.core.connectedProviders()).map((p) => p.id));
    const folder = join(this.deps.dataDir, 'whisper');
    return [
      {
        id: 'local',
        label: 'whisper.cpp (en este equipo)',
        ready: !!(w.bin && w.model),
        cloud: false,
        note: !w.bin
          ? `No se encontró whisper-cli. Ponlo en ${folder} o en el PATH.`
          : !w.model
            ? `Falta un modelo ggml-*.bin en ${folder}.`
            : 'Gratis; el audio no sale de tu equipo.',
      },
      ...(['openai', 'groq'] as const).map((id) => ({
        id,
        label: CLOUD[id].label,
        ready: connected.has(id) && !localOnly,
        cloud: true,
        note: localOnly
          ? 'Modo 100 % local: el audio no se sube a ningún proveedor.'
          : connected.has(id)
            ? 'El audio se sube al proveedor para transcribirlo.'
            : 'Conecta este proveedor en Modelos para usarlo.',
      })),
    ];
  }

  abort(requestId: string): void {
    this.runs.get(requestId)?.abort();
  }

  async transcribe(
    requestId: string,
    wav: Uint8Array,
    opts: { engine?: DictationEngineId | 'auto'; lang?: string; terms?: string[] } = {},
  ): Promise<DictationResult> {
    if (wav.byteLength > DICTATION_MAX_BYTES) throw new Error('El dictado es demasiado largo.');
    const info = parseWav(wav);
    if (info.seconds < DICTATION_MIN_SECONDS)
      return { text: '', engine: '', seconds: info.seconds };
    // Silence is never sent anywhere (whisper makes up text on it).
    if (wavPeak(wav) < SILENCE_PEAK) return { text: '', engine: '', seconds: info.seconds };
    const engines = await this.engines();
    const engine = pickDictationEngine(engines, opts.engine ?? 'auto', this.deps.localOnly());
    if (!engine) {
      const why = engines[0]!.note;
      throw new Error(
        this.deps.localOnly()
          ? `Para dictar en modo 100 % local hace falta whisper.cpp. ${why}`
          : `Para dictar hace falta whisper.cpp (gratis) o conectar OpenAI o Groq en Modelos. ${why}`,
      );
    }
    const lang = dictationLang(opts.lang);
    // 3.1b: the project's names as a hint, so whisper writes them like in the code.
    const terms = opts.terms ?? [];
    const prompt = dictationPrompt(terms, opts.lang);
    const ac = new AbortController();
    this.runs.get(requestId)?.abort();
    this.runs.set(requestId, ac);
    try {
      const raw =
        engine.id === 'local'
          ? await this.local(wav, info.seconds, lang, prompt, ac.signal)
          : await this.cloud(wav, engine.id, info.seconds, lang, prompt, ac.signal);
      return {
        text: cleanDictation(raw),
        engine: engine.id === 'local' ? 'whisper.cpp' : `${engine.id}/${CLOUD[engine.id].model}`,
        seconds: info.seconds,
        terms: prompt ? terms.length : 0,
      };
    } finally {
      if (this.runs.get(requestId) === ac) this.runs.delete(requestId);
    }
  }

  private async local(
    wav: Uint8Array,
    seconds: number,
    lang: string | undefined,
    prompt: string,
    signal: AbortSignal,
  ): Promise<string> {
    const w = this.whisper();
    if (!w.bin || !w.model) throw new Error('whisper.cpp no está listo en este equipo.');
    const dir = await mkdtemp(join(tmpdir(), 'zinarix-dict-'));
    try {
      const file = join(dir, 'dictado.wav');
      await writeFile(file, wav);
      const base = join(dir, 'out');
      const r = await (this.deps.run ?? runText)(
        w.bin,
        [
          '-m',
          w.model,
          '-f',
          file,
          '-l',
          lang ?? 'auto',
          ...(prompt ? ['--prompt', prompt] : []),
          '-nt',
          '-np',
          '-otxt',
          '-of',
          base,
        ],
        Math.max(60_000, seconds * 10_000),
        signal,
      );
      if (signal.aborted) throw new Error('Cancelado.');
      if (r.code !== 0)
        throw new Error(`whisper.cpp falló: ${lastLine(r.err) || `código ${r.code}`}`);
      if (existsSync(`${base}.txt`)) return await readFile(`${base}.txt`, 'utf8');
      return r.out;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async cloud(
    wav: Uint8Array,
    engine: 'openai' | 'groq',
    seconds: number,
    lang: string | undefined,
    prompt: string,
    signal: AbortSignal,
  ): Promise<string> {
    const cfg = await this.deps.core.providerConfig(engine);
    const url = new URL(joinUrl(cfg.baseUrl, '/audio/transcriptions'));
    const headers: Record<string, string> = { ...cfg.extraHeaders };
    applyAuth(cfg, url, headers);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'dictado.wav');
    form.append('model', CLOUD[engine].model);
    form.append('response_format', 'json');
    if (lang) form.append('language', lang);
    if (prompt) form.append('prompt', prompt);
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, Math.max(60_000, seconds * 2000));
    try {
      const res = await (this.deps.fetch ?? fetch)(url, {
        method: 'POST',
        headers,
        body: form,
        signal: ac.signal,
      });
      if (!res.ok) throw await errorFromResponse(res, engine);
      const body = (await res.json()) as { text?: unknown };
      return typeof body.text === 'string' ? body.text : '';
    } catch (e) {
      if (ac.signal.aborted) throw new Error(signal.aborted ? 'Cancelado.' : 'Tardó demasiado.');
      throw e;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
}

/**
 * 3.1b: the words of the project to hint (repo map symbols and file names, the file being
 * edited first, then the words the renderer sent). The repo map is shared with the agent and
 * cached; a first parse that takes longer than waitMs is not waited for (the hint then has only
 * what is ready, and the parse finishes for the next dictation).
 */
export async function projectHints(
  repoMap: Pick<RepoMap, 'refresh' | 'files'>,
  src: RepoMapSource | null,
  opts: { focus?: string; words?: string[]; waitMs?: number } = {},
): Promise<string[]> {
  if (src) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      repoMap.refresh(src).catch(() => undefined),
      new Promise<void>((r) => {
        timer = setTimeout(r, opts.waitMs ?? 1500);
      }),
    ]);
    clearTimeout(timer);
  }
  return projectTerms(src ? repoMap.files(src.root) : [], {
    focus: opts.focus,
    words: opts.words,
  });
}
