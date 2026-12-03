/**
 * 3.2b: during a voice conversation the agent tells its progress aloud ("ya cambié 3 archivos,
 * ¿corro las pruebas?"), an approval can be answered by saying "sí" and speaking cuts the
 * voice. The pure part: what was done so far, what is said about it, the question of an
 * approval and how a spoken answer becomes a decision of the approval card.
 *
 * The decision never goes around the approval rules: the choices of a call are the ones the
 * card offers (approvalChoices, from approvalPolicy: "siempre" only where it is allowed), and
 * an answer that is not one of them is asked again.
 */

export type VoiceDecision = 'approve' | 'always' | 'deny';
type Lang = 'es' | 'en';

/** One step of the agent as the chat has it (a tool call). */
export interface VoiceStep {
  id: string;
  name: string;
  status: 'running' | 'approval' | 'ok' | 'error';
  args: Record<string, unknown>;
}

const READS = new Set([
  'read_file',
  'read_many_files',
  'read_system_file',
  'list_dir',
  'list_files',
  'glob',
  'notebook_read',
]);
const SEARCHES = new Set(['search', 'semantic_search', 'web_search', 'web_fetch', 'docs_search']);
const CHANGES = new Set([
  'edit_file',
  'write_file',
  'apply_patch',
  'rename_symbol',
  'notebook_edit',
  'delete_file',
]);

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const base = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? p;

/** The files an apply_patch text touches (both formats), enough to count them. */
function patchFiles(patch: string): string[] {
  const out = new Set<string>();
  for (const m of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm))
    out.add(m[1]!.trim());
  for (const m of patch.matchAll(/^\+\+\+ (?:b\/)?(.+)$/gm))
    if (m[1]!.trim() !== '/dev/null') out.add(m[1]!.trim());
  return [...out];
}

function pathsOf(s: VoiceStep): string[] {
  if (s.name === 'apply_patch') return patchFiles(str(s.args.patch));
  if (s.name === 'read_many_files' && Array.isArray(s.args.paths))
    return s.args.paths.filter((p): p is string => typeof p === 'string');
  const p = str(s.args.path) || str(s.args.file);
  return p ? [p] : [];
}

/** A command as it is said: its first words, no paths or flags. */
export function commandWords(cmd: string): string {
  const words = cmd
    .trim()
    .split(/&&|\|\||;|\|/)[0]!
    .trim()
    .split(/\s+/)
    .filter((w) => w && !w.startsWith('-') && !/[\\/]/.test(w) && !w.includes('='));
  return words.slice(0, 3).join(' ');
}

export interface VoiceProgress {
  read: number;
  changed: number;
  searched: number;
  commands: string[];
  other: number;
  failed: number;
}

/** What the agent finished so far (steps that ended; the running one does not count). */
export function progressOf(steps: VoiceStep[]): VoiceProgress {
  const read = new Set<string>();
  const changed = new Set<string>();
  const p: VoiceProgress = { read: 0, changed: 0, searched: 0, commands: [], other: 0, failed: 0 };
  for (const s of steps) {
    if (s.status === 'error') p.failed++;
    if (s.status !== 'ok') continue;
    if (CHANGES.has(s.name)) for (const f of pathsOf(s)) changed.add(f);
    else if (READS.has(s.name)) {
      const ps = pathsOf(s);
      for (const f of ps.length ? ps : [`#${s.id}`]) read.add(f);
    } else if (SEARCHES.has(s.name)) p.searched++;
    else if (s.name === 'run_command') p.commands.push(commandWords(str(s.args.command)));
    else if (s.name !== 'todo_write') p.other++;
  }
  p.read = read.size;
  p.changed = changed.size;
  return p;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const join = (parts: string[], lang: Lang) =>
  parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} ${lang === 'es' ? 'y' : 'and'} ${parts.at(-1)}`;

/** The progress as a sentence ("Ya leí 4 archivos y cambié 2."), or '' when nothing was done. */
export function sayProgress(p: VoiceProgress, lang: Lang = 'es'): string {
  const es = lang === 'es';
  const parts: string[] = [];
  if (p.read)
    parts.push(
      es
        ? `leí ${plural(p.read, 'archivo', 'archivos')}`
        : `read ${plural(p.read, 'file', 'files')}`,
    );
  if (p.searched) parts.push(es ? 'busqué en el proyecto' : 'searched the project');
  if (p.changed)
    parts.push(
      es
        ? `cambié ${plural(p.changed, 'archivo', 'archivos')}`
        : `changed ${plural(p.changed, 'file', 'files')}`,
    );
  const cmds = [...new Set(p.commands.filter(Boolean))];
  if (cmds.length === 1) parts.push(es ? `corrí ${cmds[0]}` : `ran ${cmds[0]}`);
  else if (cmds.length > 1)
    parts.push(es ? `corrí ${cmds.length} comandos` : `ran ${cmds.length} commands`);
  if (!parts.length) return '';
  const s = join(parts, lang);
  return es ? `Ya ${s}.` : `I ${s}.`;
}

/**
 * Says the progress while the agent works: only when something new was finished and not more
 * often than every `gapMs` (a long task is not narrated step by step).
 */
export class ProgressNarrator {
  private said = '';
  private at: number;

  /** `start`: when the agent began (the first progress is said a while after it). */
  constructor(
    private readonly lang: Lang = 'es',
    private readonly gapMs = 8000,
    start = Date.now(),
  ) {
    this.at = start;
  }

  /** What to say now, or null. */
  next(steps: VoiceStep[], now = Date.now()): string | null {
    if (now - this.at < this.gapMs) return null;
    const text = sayProgress(progressOf(steps), this.lang);
    if (!text || text === this.said) return null;
    this.said = text;
    this.at = now;
    return text;
  }

  /** The progress not said yet ('' when it was already said): leads an approval question. */
  unsaid(steps: VoiceStep[]): string {
    const text = sayProgress(progressOf(steps), this.lang);
    return text === this.said ? '' : text;
  }

  /** Something was said that already included the progress (an approval question). */
  mark(steps: VoiceStep[], now = Date.now()): void {
    this.said = sayProgress(progressOf(steps), this.lang);
    this.at = now;
  }
}

/** What the agent wants to do, as a question ("¿Corro npm test?"). */
export function actionQuestion(step: VoiceStep, lang: Lang = 'es'): string {
  const es = lang === 'es';
  const files = pathsOf(step).map(base);
  const what =
    files.length === 1
      ? files[0]!
      : files.length
        ? plural(files.length, 'archivo', 'archivos')
        : '';
  const whatEn =
    files.length === 1 ? files[0]! : files.length ? plural(files.length, 'file', 'files') : '';
  switch (step.name) {
    case 'run_command': {
      const c = commandWords(str(step.args.command)) || (es ? 'un comando' : 'a command');
      if (/\b(test|tests|vitest|jest|pytest|mocha)\b/.test(c))
        return es ? `¿Corro las pruebas (${c})?` : `Shall I run the tests (${c})?`;
      return es ? `¿Corro ${c}?` : `Shall I run ${c}?`;
    }
    case 'edit_file':
    case 'apply_patch':
    case 'rename_symbol':
    case 'notebook_edit':
      return es ? `¿Cambio ${what || 'el archivo'}?` : `Shall I change ${whatEn || 'the file'}?`;
    case 'write_file':
      return es ? `¿Escribo ${what || 'el archivo'}?` : `Shall I write ${whatEn || 'the file'}?`;
    case 'delete_file':
      return es ? `¿Borro ${what || 'el archivo'}?` : `Shall I delete ${whatEn || 'the file'}?`;
    default: {
      const tool = step.name.replace(/_/g, ' ');
      return es ? `¿Uso la herramienta ${tool}?` : `Shall I use the ${tool} tool?`;
    }
  }
}

/** The whole question of an approval: the progress, then what it wants to do. */
export function approvalQuestion(step: VoiceStep, steps: VoiceStep[], lang: Lang = 'es'): string {
  const done = sayProgress(progressOf(steps.filter((s) => s.id !== step.id)), lang);
  return [done, actionQuestion(step, lang)].filter(Boolean).join(' ');
}

/** How to answer, after the question (or that it has to be done on the screen). */
export function approvalHint(
  choices: VoiceDecision[],
  canHear: boolean,
  lang: Lang = 'es',
): string {
  const es = lang === 'es';
  if (!canHear || !choices.length)
    return es ? 'Apruébalo o recházalo en la pantalla.' : 'Approve or reject it on the screen.';
  return choices.includes('always')
    ? es
      ? 'Di sí, no o siempre.'
      : 'Say yes, no or always.'
    : es
      ? 'Di sí o no.'
      : 'Say yes or no.';
}

/* ---------- what the user says ---------- */

export type SpokenAnswer = VoiceDecision | 'stop';

/** Lower case, no accents, no punctuation, single spaces. */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALWAYS = [
  /\bsiempre\b/,
  /\bno (me )?(vuelvas|preguntes) (a preguntar|mas)\b/,
  /\balways\b/,
  /\bdon t ask (me )?again\b/,
];
const STOP = [
  /^(para|parale|detente|detenlo|deten|alto|basta|cancela todo|stop|halt|cancel everything)( (ya|todo|el agente|please|now))?$/,
];
const NO = [
  /^(no|nel|nop|nope|negativo|nah)\b/,
  /\b(mejor no|no lo (hagas|corras|cambies|borres)|rechaza(lo)?|cancela(lo)?|no gracias|todavia no|aun no)\b/,
  /\b(reject|deny|don t|do not|cancel it)\b/,
];
const YES = [
  /^(si|sip|simon|claro|dale|adelante|hazlo|ok|okay|okey|va|orale|sale|de acuerdo|correcto|aprobado|apruebalo|procede|sigue|yes|yeah|yep|sure|go ahead|do it|approve|approved|alright|all right)\b/,
  /\b(si por favor|claro que si|esta bien|por supuesto|go ahead|yes please|sounds good)\b/,
];

/**
 * What a transcript says about an approval: yes, no, always, stop the agent, or null when it
 * is not clear (it is asked again; nothing is approved on a guess).
 */
export function parseSpokenAnswer(text: string): SpokenAnswer | null {
  const t = normalizeSpeech(text);
  if (!t) return null;
  // Long sentences are not answers (the user is saying something else, or it is an echo).
  if (t.split(' ').length > 8) return null;
  if (STOP.some((r) => r.test(t))) return 'stop';
  if (ALWAYS.some((r) => r.test(t)))
    return /^(no|never|nunca)\b/.test(t) && !/vuelvas|preguntes|ask/.test(t) ? 'deny' : 'always';
  if (NO.some((r) => r.test(t))) return 'deny';
  if (YES.some((r) => r.test(t))) return 'approve';
  return null;
}

export type ApprovalResolution =
  | { kind: 'decision'; decision: VoiceDecision }
  | { kind: 'stop' }
  /** Not understood, or "siempre" where the card does not offer it: asked again. */
  | { kind: 'retry'; reason: 'unclear' | 'noAlways' };

/** A spoken answer against the choices of the approval card (approvalPolicy's rule). */
export function resolveSpokenApproval(
  text: string,
  choices: readonly VoiceDecision[],
): ApprovalResolution {
  const a = parseSpokenAnswer(text);
  if (a === 'stop') return { kind: 'stop' };
  if (!a) return { kind: 'retry', reason: 'unclear' };
  if (!choices.includes(a))
    return { kind: 'retry', reason: a === 'always' ? 'noAlways' : 'unclear' };
  return { kind: 'decision', decision: a };
}

/** What is said back when the answer was not taken. */
export function retryText(
  reason: 'unclear' | 'noAlways',
  choices: VoiceDecision[],
  lang: Lang = 'es',
): string {
  const es = lang === 'es';
  if (reason === 'noAlways')
    return es
      ? 'Esto se aprueba una vez cada vez. Di sí o no.'
      : 'This one is approved one time each time. Say yes or no.';
  return `${es ? 'No te entendí.' : "I didn't get that."} ${approvalHint(choices, true, lang)}`;
}

/** What is said after a decision taken by voice. */
export function decisionText(d: VoiceDecision | 'stop', lang: Lang = 'es'): string {
  const es = lang === 'es';
  switch (d) {
    case 'approve':
      return es ? 'Va.' : 'OK.';
    case 'always':
      return es ? 'Va, ya no te pregunto por esto.' : "OK, I won't ask again for this.";
    case 'deny':
      return es ? 'No lo hago.' : "I won't do it.";
    case 'stop':
      return es ? 'Detengo al agente.' : 'Stopping the agent.';
  }
}

/**
 * Whether what was heard is the app's own voice coming back through the microphone (the
 * speakers are close to it): every word of it is in what was just said.
 */
export function isEcho(heard: string, said: string): boolean {
  const h = normalizeSpeech(heard).split(' ').filter(Boolean);
  if (h.length < 2) return false;
  const s = new Set(normalizeSpeech(said).split(' ').filter(Boolean));
  return h.filter((w) => s.has(w)).length / h.length >= 0.8;
}
