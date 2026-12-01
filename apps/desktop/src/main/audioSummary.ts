/**
 * 3.3: "Escuchar el resumen" of a chat, a background task or the whole day. Gathers what was
 * done (history and tasks), asks a cheap or local model for a short spoken summary (or writes a
 * plain one without a model), and turns it into an audio file with the free system voice or a
 * paid voice (the speech models of generate_speech). The file is saved next to the other
 * generated media (`<project>/media/generated`, or the app data folder).
 *
 * Everything outside is injected, so the test drives it with fakes and the real system voice.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  SYSTEM_VOICE,
  audioMime,
  audioSummaryFileName,
  dayStart,
  digestConversation,
  digestTask,
  isSystemVoice,
  plainSummary,
  spokenText,
  summaryRequest,
  taskOnDay,
  wavSeconds,
  type AudioSummaryResult,
  type AudioSummarySource,
  type AudioVoiceChoice,
  type ConversationDigest,
  type DayDigest,
  type DigestMessage,
  type SummaryLang,
  type TaskDigest,
} from '../shared/audioSummary.js';
import type { TaskView } from '../shared/tasks.js';

interface ConvRow {
  id: string;
  title: string;
  project: string | null;
  updatedAt: number;
}

export interface AudioSummaryDeps {
  history: {
    get(id: string): { conversation: ConvRow; messages: DigestMessage[] } | undefined;
    listFiltered(filter: { from?: number; to?: number }, limit?: number): ConvRow[];
  };
  tasks: () => TaskView[];
  /** The model that writes the text ('' = none) and whether it runs on this computer. */
  pickModel: () => Promise<{ model: string; local: boolean }>;
  /** An AI call without tools. */
  complete: (req: {
    model: string;
    system: string;
    user: string;
    local: boolean;
    signal?: AbortSignal;
  }) => Promise<{ text: string; model?: string; cost?: number }>;
  /** The free voice of this computer: WAV bytes. */
  speak: (text: string, voice: string | undefined, signal?: AbortSignal) => Promise<Uint8Array>;
  /** A paid voice (generate_speech's models): saves the file and returns its path and cost. */
  generateSpeech?: (
    text: string,
    voice: AudioVoiceChoice,
    folder: string | undefined,
    signal?: AbortSignal,
  ) => Promise<{ path: string; usd: number }>;
  /** Where the audio goes (`<project>/media/generated` or the app data folder). */
  outDir: (folder: string | undefined) => string;
  localOnly: () => boolean;
  lang: () => SummaryLang;
  now?: () => number;
}

export interface AudioSummaryRequest {
  source: AudioSummarySource;
  voice?: AudioVoiceChoice;
  /** The window's project folder: where the file is saved. */
  folder?: string;
  signal?: AbortSignal;
  /** Progress for the dialog: 'gather' → 'write' → 'voice'. */
  onStage?: (stage: 'gather' | 'write' | 'voice') => void;
}

const DAY_CHATS = 30;

export class AudioSummaryService {
  constructor(private readonly d: AudioSummaryDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private chat(id: string, since = 0): ConversationDigest | undefined {
    const c = this.d.history.get(id);
    return c ? digestConversation(c.conversation, c.messages, since) : undefined;
  }

  /** The data of what to summarise, and its title. */
  gather(source: AudioSummarySource): {
    kind: AudioSummarySource['kind'];
    title: string;
    digest: ConversationDigest | TaskDigest | DayDigest;
    empty: boolean;
  } {
    const es = this.d.lang() === 'es';
    if (source.kind === 'chat') {
      const c = this.chat(source.conversationId);
      if (!c)
        throw new Error(
          es ? 'No encontré ese chat en el historial.' : 'That chat is not in the history.',
        );
      return { kind: 'chat', title: c.title, digest: c, empty: !c.turns };
    }
    if (source.kind === 'task') {
      const t = this.d.tasks().find((x) => x.id === source.taskId);
      if (!t) throw new Error(es ? 'No encontré esa tarea.' : 'That task was not found.');
      const chat = t.conversationId ? this.chat(t.conversationId) : undefined;
      return { kind: 'task', title: t.title, digest: digestTask(t, chat), empty: false };
    }
    const day = dayStart(this.now());
    const taskConvs = new Set<string>();
    const tasks = this.d
      .tasks()
      .filter((t) => taskOnDay(t, day))
      .sort((a, b) => (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt))
      .map((t) => {
        if (t.conversationId) taskConvs.add(t.conversationId);
        return digestTask(t, t.conversationId ? this.chat(t.conversationId, day) : undefined);
      });
    const chats = this.d.history
      .listFiltered({ from: day, to: day + 86_400_000 }, DAY_CHATS + taskConvs.size)
      .filter((c) => !taskConvs.has(c.id))
      .slice(0, DAY_CHATS)
      .flatMap((c) => this.chat(c.id, day) ?? [])
      .filter((c) => c.turns > 0);
    const digest: DayDigest = { day, chats, tasks };
    return {
      kind: 'day',
      title: es ? 'Resumen del día' : "Today's summary",
      digest,
      empty: !chats.length && !tasks.length,
    };
  }

  /** Writes the summary and turns it into audio. */
  async make(req: AudioSummaryRequest): Promise<AudioSummaryResult> {
    const lang = this.d.lang();
    const es = lang === 'es';
    const voice = req.voice ?? SYSTEM_VOICE;
    const system = isSystemVoice(voice);
    // 100 % local: nothing leaves the computer, so only the system voice.
    if (!system && this.d.localOnly())
      throw new Error(
        es
          ? 'Modo 100 % local: solo se puede usar la voz del sistema.'
          : '100 % local mode: only the system voice can be used.',
      );
    if (!system && !this.d.generateSpeech)
      throw new Error(es ? 'Esa voz no está disponible.' : 'That voice is not available.');

    req.onStage?.('gather');
    const g = this.gather(req.source);

    // The text: a model when there is one (and something to say), else the plain summary.
    req.onStage?.('write');
    let text = '';
    let writer = '';
    let writerNote: AudioSummaryResult['writerNote'];
    let usd = 0;
    if (!g.empty) {
      const pick = await this.d.pickModel().catch(() => ({ model: '', local: false }));
      if (!pick.model) writerNote = 'no-model';
      else {
        try {
          const ask = summaryRequest(g.kind, g.digest, lang);
          const r = await this.d.complete({
            model: pick.model,
            local: pick.local,
            ...ask,
            signal: req.signal,
          });
          text = spokenText(r.text, lang);
          writer = r.model ?? pick.model;
          usd += r.cost ?? 0;
          if (!text) writerNote = 'failed';
        } catch (e) {
          if (req.signal?.aborted) throw e;
          writerNote = 'failed';
        }
      }
    }
    if (!text) {
      text = spokenText(plainSummary(g.kind, g.digest, lang), lang);
      writer = '';
    }

    // The voice.
    req.onStage?.('voice');
    const at = new Date(this.now());
    let path: string;
    let bytes: Uint8Array;
    if (system) {
      bytes = await this.d.speak(text, voice.voice, req.signal);
      const dir = this.d.outDir(req.folder);
      await mkdir(dir, { recursive: true });
      // Never over an earlier summary (two in the same second get -2, -3…): 'wx' fails if it exists.
      const name = audioSummaryFileName(g.kind, g.title, at, 'wav');
      for (let n = 1; ; n++) {
        path = join(dir, n === 1 ? name : name.replace(/\.wav$/, `-${n}.wav`));
        try {
          await writeFile(path, bytes, { flag: 'wx' });
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n >= 50) throw e;
        }
      }
    } else {
      const r = await this.d.generateSpeech!(text, voice, req.folder, req.signal);
      path = r.path;
      usd += r.usd;
      bytes = new Uint8Array(await readFile(path));
    }
    const ext = extname(path).slice(1) || 'wav';
    return {
      path,
      text,
      title: g.title,
      writer,
      ...(writerNote ? { writerNote } : {}),
      voice,
      usd,
      seconds: ext === 'wav' ? wavSeconds(bytes) : null,
      bytes,
      mime: audioMime(ext),
    };
  }
}
