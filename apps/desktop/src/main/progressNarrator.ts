import type { ChatEventView } from '../shared/api';

/**
 * "Avance de la IA": while an answer works (tools, commands, CLI agents' "▸ Bash …" lines), a
 * cheap model reads the last steps every few seconds and writes one plain sentence of what is
 * being done, shown in the chat instead of making the user read the raw commands.
 *
 * Pure apart from the timer: the model call, the model choice and the output are injected.
 */
export interface NarratorDeps {
  /** What the user asked (the goal the steps work toward). */
  goal: string;
  lang: 'es' | 'en';
  /** "provider/model" of a cheap (or local) model; '' = none, the narrator stays quiet. */
  pickModel: () => Promise<string>;
  complete: (req: {
    model: string;
    system: string;
    user: string;
    signal: AbortSignal;
  }) => Promise<string>;
  /** A new progress note. */
  emit: (text: string) => void;
  /** Time between notes (ms). */
  everyMs?: number;
  /** First note no sooner than this (ms): short answers never pay for one. */
  firstMs?: number;
  /** At most this many notes per answer. */
  maxNotes?: number;
}

const MAX_STEPS = 40;
const STEP_CHARS = 140;

/** The interesting argument of a tool call, short ("npm test", "src/app.ts"…). */
function argOf(args: Record<string, unknown>): string {
  for (const k of [
    'command',
    'path',
    'file_path',
    'query',
    'pattern',
    'url',
    'description',
    'task',
  ])
    if (typeof args[k] === 'string' && args[k]) return args[k] as string;
  return '';
}

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? one.slice(0, n - 1) + '…' : one;
};

/** The note as the model wrote it, made one short clean line ('' = nothing usable). */
export function cleanNote(text: string): string {
  let s = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s>*#-]+/, '')
    .trim();
  s =
    s
      .split(/\n+/)
      .find((l) => l.trim())
      ?.trim() ?? '';
  s = s.replace(/^["'«“]+|["'»”]+$/g, '').trim();
  return clip(s, 240);
}

export function narratorPrompt(
  lang: 'es' | 'en',
  goal: string,
  steps: readonly string[],
  said: string,
  last: string,
): { system: string; user: string } {
  const system =
    lang === 'en'
      ? 'You watch an AI assistant work on a task and tell the user, in ONE short sentence (max 25 words), what it has done so far and what it is doing now. Plain words for a non-programmer: no commands, no file paths unless key, no code. Do not invent results. Answer only the sentence.'
      : 'Observas a un asistente de IA que trabaja en una tarea y le cuentas al usuario, en UNA frase corta (máximo 25 palabras), qué lleva hecho y qué está haciendo ahora. Palabras sencillas para alguien que no programa: sin comandos, sin rutas de archivos salvo que importen, sin código. No inventes resultados. Responde solo la frase, en español.';
  const user =
    (lang === 'en' ? 'Task: ' : 'Tarea: ') +
    clip(goal, 600) +
    '\n\n' +
    (lang === 'en' ? 'Last steps:\n' : 'Últimos pasos:\n') +
    steps.map((s) => '- ' + s).join('\n') +
    (said ? (lang === 'en' ? '\n\nWhat the AI said: ' : '\n\nLo que dijo la IA: ') + said : '') +
    (last
      ? (lang === 'en'
          ? '\n\nPrevious note (do not repeat it): '
          : '\n\nAvance anterior (no lo repitas): ') + last
      : '');
  return { system, user };
}

export class ProgressNarrator {
  private steps: string[] = [];
  /** Steps seen since the last note. */
  private fresh = 0;
  private said = '';
  private partial = '';
  private last = '';
  private notes = 0;
  private failures = 0;
  private busy = false;
  private model: string | null = null;
  private readonly started = Date.now();
  private readonly ctrl = new AbortController();
  private timer: ReturnType<typeof setInterval> | null;

  constructor(private readonly d: NarratorDeps) {
    this.timer = setInterval(() => void this.tick(), d.everyMs ?? 20_000);
    this.timer.unref?.();
  }

  /** Every event of the answer passes here. */
  observe(ev: ChatEventView): void {
    switch (ev.type) {
      case 'tool_call': {
        const a = argOf(ev.args);
        this.step(ev.name + (a ? ' ' + a : ''));
        break;
      }
      case 'tool_result':
        if (!ev.ok) this.step((this.d.lang === 'en' ? '(failed) ' : '(falló) ') + ev.summary);
        break;
      case 'reasoning': {
        // CLI agents (Claude Code, Codex) send their tool use as "▸ Bash …" reasoning lines.
        const lines = (this.partial + ev.delta).split('\n');
        this.partial = lines.pop() ?? '';
        for (const l of lines) if (l.startsWith('▸')) this.step(l.slice(1));
        break;
      }
      case 'text':
        this.said = (this.said + ev.delta).slice(-400);
        break;
      case 'done':
      case 'error':
        this.stop();
        break;
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ctrl.abort();
  }

  private step(s: string) {
    const line = clip(s, STEP_CHARS);
    if (!line) return;
    this.steps.push(line);
    if (this.steps.length > MAX_STEPS) this.steps.shift();
    this.fresh++;
  }

  /** One round of the timer: a note when there is something new to tell. Exposed for tests. */
  async tick(): Promise<void> {
    if (!this.timer || this.busy || !this.fresh) return;
    if (Date.now() - this.started < (this.d.firstMs ?? 15_000)) return;
    if (this.notes >= (this.d.maxNotes ?? 30) || this.failures >= 2) return this.stop();
    this.busy = true;
    try {
      this.model ??= await this.d.pickModel().catch(() => '');
      if (!this.model) return this.stop();
      const { system, user } = narratorPrompt(
        this.d.lang,
        this.d.goal,
        this.steps.slice(-12),
        clip(this.said, 300),
        this.last,
      );
      this.fresh = 0;
      const note = cleanNote(
        await this.d.complete({ model: this.model, system, user, signal: this.ctrl.signal }),
      );
      if (!this.timer || !note || note === this.last) return;
      this.last = note;
      this.notes++;
      this.d.emit(note);
    } catch {
      this.failures++;
    } finally {
      this.busy = false;
    }
  }
}
