/**
 * Fase 1.5a: the "Auto" model. Classifies a request (short question, edit, big refactor,
 * vision) and picks one of the connected models for it, by price tier, capabilities and
 * budget. Pure: OmniCore gathers the candidates and the budget state, and records every
 * decision with its reasons (audit event "auto_route").
 * Fase 1.5b: the rules are editable (AutoRules, `autoRules` in the config) and
 * suggestAutoRules turns a bench comparison (evals/compare-auto.mjs) into rule changes.
 */

/** The model spec that means "let Zinarix choose". */
export const AUTO_MODEL = 'auto';

export function isAutoModel(spec: string | null | undefined): boolean {
  return typeof spec === 'string' && spec.trim().toLowerCase() === AUTO_MODEL;
}

export type AutoTaskKind = 'question' | 'edit' | 'refactor' | 'vision';
export type AutoTier = 'cheap' | 'mid' | 'strong';

export interface AutoTask {
  /** What the user asked (the last user message). */
  text: string;
  /** Pictures attached to it. */
  images?: number;
  /** The request carries tools (agent mode): the model must be able to call them. */
  needTools?: boolean;
  /** Estimated tokens of the whole request: the model's context must hold them. */
  contextTokens?: number;
}

export interface AutoClassification {
  kind: AutoTaskKind;
  /** Reason codes, e.g. "images:2", "keyword:refactor", "long:2400", "short". */
  why: string[];
}

export const AUTO_KINDS: readonly AutoTaskKind[] = ['question', 'edit', 'refactor', 'vision'];
export const AUTO_TIERS: readonly AutoTier[] = ['cheap', 'mid', 'strong'];

/**
 * How Auto treats local models (Ollama, LM Studio…): "free" weighs them as price 0 (so short
 * questions go to them), "last" only when no cloud model fits, "never" leaves them out.
 */
export type AutoLocal = 'free' | 'last' | 'never';
export const AUTO_LOCAL: readonly AutoLocal[] = ['free', 'last', 'never'];

/** The editable rules of Auto (Fase 1.5b). Missing fields take DEFAULT_AUTO_RULES. */
export interface AutoRules {
  /** Price tier per kind of task. */
  tiers: Record<AutoTaskKind, AutoTier>;
  /** A fixed model per kind, used whenever it is connected and fits the request. */
  pins: Partial<Record<AutoTaskKind, string>>;
  /** Words added to the built-in ones that mark a big refactor / an edit. */
  refactorWords: string[];
  editWords: string[];
  /** Up to this many characters, with no change words, a request is a short question. */
  shortPrompt: number;
  /** From this many characters a request counts as long (a refactor with another sign). */
  longPrompt: number;
  /** Mentioning this many files (with another sign) makes a refactor. */
  refactorFiles: number;
  local: AutoLocal;
  /** Never picked: "provider" or "provider/model". */
  exclude: string[];
  /** The overall budget at 80 % moves one tier cheaper. */
  budgetDownshift: boolean;
}

export const DEFAULT_AUTO_RULES: Readonly<AutoRules> = Object.freeze({
  tiers: Object.freeze({ question: 'cheap', edit: 'mid', refactor: 'strong', vision: 'mid' }),
  pins: Object.freeze({}),
  refactorWords: [],
  editWords: [],
  shortPrompt: 400,
  longPrompt: 1500,
  refactorFiles: 4,
  local: 'free',
  exclude: [],
  budgetDownshift: true,
}) as AutoRules;

const intIn = (v: unknown, min: number, max: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : dflt;

const wordList = (v: unknown) =>
  Array.isArray(v)
    ? [
        ...new Set(
          v
            .filter((w): w is string => typeof w === 'string')
            .map((w) => w.trim().toLowerCase())
            .filter((w) => w.length > 1 && w.length <= 60),
        ),
      ].slice(0, 100)
    : [];

const MODEL_REF_RE = /^[a-z0-9][a-z0-9-]*\/\S+$/;
const EXCLUDE_RE = /^[a-z0-9][a-z0-9-]*(?:\/\S+)?$/;

/** Complete rules from a partial (or broken) object: bad values fall back to the defaults. */
export function normalizeAutoRules(raw?: Partial<AutoRules> | null): AutoRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<AutoRules>;
  const d = DEFAULT_AUTO_RULES;
  const tiers = { ...d.tiers };
  const pins: Partial<Record<AutoTaskKind, string>> = {};
  for (const k of AUTO_KINDS) {
    const tier = r.tiers?.[k];
    if (tier && AUTO_TIERS.includes(tier)) tiers[k] = tier;
    const pin = typeof r.pins?.[k] === 'string' ? r.pins[k].trim() : '';
    if (pin && MODEL_REF_RE.test(pin)) pins[k] = pin;
  }
  const shortPrompt = intIn(r.shortPrompt, 20, 20_000, d.shortPrompt);
  return {
    tiers,
    pins,
    refactorWords: wordList(r.refactorWords),
    editWords: wordList(r.editWords),
    shortPrompt,
    longPrompt: Math.max(shortPrompt + 1, intIn(r.longPrompt, 50, 100_000, d.longPrompt)),
    refactorFiles: intIn(r.refactorFiles, 2, 100, d.refactorFiles),
    local: r.local && AUTO_LOCAL.includes(r.local) ? r.local : d.local,
    exclude: [
      ...new Set(
        (Array.isArray(r.exclude) ? r.exclude : [])
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter((x) => EXCLUDE_RE.test(x)),
      ),
    ].slice(0, 100),
    budgetDownshift: typeof r.budgetDownshift === 'boolean' ? r.budgetDownshift : d.budgetDownshift,
  };
}

/** Only what differs from the defaults (what the config stores). */
export function diffAutoRules(rules: AutoRules): Partial<AutoRules> {
  const d = DEFAULT_AUTO_RULES;
  const out: Partial<AutoRules> = {};
  if (AUTO_KINDS.some((k) => rules.tiers[k] !== d.tiers[k])) out.tiers = { ...rules.tiers };
  if (Object.keys(rules.pins).length) out.pins = { ...rules.pins };
  if (rules.refactorWords.length) out.refactorWords = [...rules.refactorWords];
  if (rules.editWords.length) out.editWords = [...rules.editWords];
  if (rules.shortPrompt !== d.shortPrompt) out.shortPrompt = rules.shortPrompt;
  if (rules.longPrompt !== d.longPrompt) out.longPrompt = rules.longPrompt;
  if (rules.refactorFiles !== d.refactorFiles) out.refactorFiles = rules.refactorFiles;
  if (rules.local !== d.local) out.local = rules.local;
  if (rules.exclude.length) out.exclude = [...rules.exclude];
  if (rules.budgetDownshift !== d.budgetDownshift) out.budgetDownshift = rules.budgetDownshift;
  return out;
}

/** Words that mean a change across many files. */
const REFACTOR_WORDS = [
  'refactor',
  'refactoriza',
  'refactorizar',
  'refactorización',
  'reestructura',
  'restructure',
  'migra',
  'migrar',
  'migrate',
  'migration',
  'migración',
  'reescribe',
  'reescribir',
  'rewrite',
  'arquitectura',
  'architecture',
  'todo el proyecto',
  'todo el código',
  'todos los archivos',
  'en todo el repo',
  'whole project',
  'whole codebase',
  'entire codebase',
  'every file',
  'all files',
  'across the',
];

/** Words that ask for a change (to code or files). */
const EDIT_WORDS = [
  'arregla',
  'corrige',
  'cambia',
  'agrega',
  'añade',
  'implementa',
  'crea',
  'escribe',
  'edita',
  'quita',
  'elimina',
  'borra',
  'renombra',
  'actualiza',
  'mueve',
  'convierte',
  'genera',
  'haz que',
  'fix',
  'add',
  'change',
  'implement',
  'create',
  'write',
  'edit',
  'remove',
  'delete',
  'rename',
  'update',
  'move',
  'convert',
  'generate',
  'make it',
  'bug',
];

const FILE_RE =
  /\b[\w./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|cs|cpp|c|h|rb|php|swift|vue|svelte|css|scss|html|json|ya?ml|toml|md|sql|sh)\b/gi;

const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function wordHit(text: string, list: readonly string[]): string | undefined {
  return list.find((w) =>
    w.includes(' ')
      ? text.includes(w)
      : new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escapeRe(w)}(?:[^\\p{L}\\p{N}_]|$)`, 'u').test(text),
  );
}

/** The kind of task a request is, with the reasons (the rules' words and sizes). */
export function classifyTask(
  task: AutoTask,
  rules: Readonly<AutoRules> = DEFAULT_AUTO_RULES,
): AutoClassification {
  const text = task.text.toLowerCase();
  const why: string[] = [];
  if ((task.images ?? 0) > 0) return { kind: 'vision', why: [`images:${task.images}`] };
  const files = new Set(text.match(FILE_RE) ?? []).size;
  const refactor = wordHit(text, rules.refactorWords) ?? wordHit(text, REFACTOR_WORDS);
  if (refactor) why.push(`keyword:${refactor}`);
  if (text.length > rules.longPrompt) why.push(`long:${text.length}`);
  if (files >= rules.refactorFiles) why.push(`files:${files}`);
  if (refactor || why.length >= 2) return { kind: 'refactor', why };
  const edit = wordHit(text, rules.editWords) ?? wordHit(text, EDIT_WORDS);
  const code = text.includes('```');
  if (edit || code || files > 0 || text.length > rules.shortPrompt) {
    const w: string[] = [];
    if (edit) w.push(`keyword:${edit}`);
    if (code) w.push('code');
    if (files > 0) w.push(`files:${files}`);
    if (text.length > rules.longPrompt) w.push(`long:${text.length}`);
    else if (!w.length) w.push(`length:${text.length}`);
    return { kind: 'edit', why: w };
  }
  return { kind: 'question', why: ['short'] };
}

/** A model Auto may pick. */
export interface AutoCandidate {
  /** "provider/model". */
  ref: string;
  /** US$ per 1M tokens; null = unknown. */
  inputPrice: number | null;
  outputPrice: number | null;
  context: number | null;
  tools: boolean | null;
  vision: boolean | null;
  /** Runs on this computer (free). */
  local?: boolean;
  /** A CLI agent (Claude Code, Codex…): it works on its own, so Auto never picks it. */
  cli?: boolean;
}

export interface AutoBudget {
  /** The overall budget ("*") is at 80 % or more: one tier cheaper. */
  tight?: boolean;
  /** Providers whose own budget is at 80 % or more: used only when nothing else fits. */
  tightProviders?: readonly string[];
  /** Providers whose budget is used up with hardStop: never picked. */
  blocked?: readonly string[];
}

export interface AutoDecision {
  /** The chosen "provider/model". */
  ref: string;
  kind: AutoTaskKind;
  tier: AutoTier;
  /** Reason codes: the classification's, then the choice's ("budget:tight", "fallback"…). */
  why: string[];
  /** How many connected models fit the task. */
  candidates: number;
  /** Next best models that also fit (tried if the chosen one fails before answering). */
  alternates: string[];
}

/** Models that are not for chatting (audio, images, search…), whatever their kind says. */
const NOT_CHAT =
  /(?:^|[-_/.])(?:audio|realtime|tts|transcribe|whisper|image|dall-e|embed|embedding|moderation|search|guard|rerank)(?:[-_/.]|$)/i;

const providerOf = (ref: string) => ref.slice(0, ref.indexOf('/'));

/** US$ per 1M tokens of a typical request (3 parts read, 1 part written). Local = 0. */
export function blendedPrice(c: AutoCandidate): number | null {
  if (c.local) return 0;
  if (c.inputPrice === null) return null;
  return (3 * c.inputPrice + (c.outputPrice ?? c.inputPrice)) / 4;
}

function cheaper(t: AutoTier): AutoTier {
  return t === 'strong' ? 'mid' : 'cheap';
}

/**
 * Picks the model for a task. Fit = not a CLI agent, a chat model, tools when the request has
 * them, vision for pictures, a context that holds the request, a known price (or local), and
 * a provider whose budget is not used up. Then by tier: cheap = the lowest price, strong = the
 * highest, mid = the upper middle of the distinct prices. A tight budget moves one tier down.
 * Throws when nothing fits and there is no `fallback`.
 */
export function chooseModel(
  task: AutoTask,
  candidates: readonly AutoCandidate[],
  opts: { budget?: AutoBudget; fallback?: string; rules?: Readonly<AutoRules> } = {},
): AutoDecision {
  const rules = opts.rules ?? DEFAULT_AUTO_RULES;
  const cls = classifyTask(task, rules);
  const why = [...cls.why];
  let tier = rules.tiers[cls.kind];
  if (tier !== DEFAULT_AUTO_RULES.tiers[cls.kind]) why.push(`rule:tier:${tier}`);
  if (opts.budget?.tight && rules.budgetDownshift) {
    const down = cheaper(tier);
    if (down !== tier) why.push('budget:tight');
    tier = down;
  }
  const blocked = new Set(opts.budget?.blocked ?? []);
  const need = (task.contextTokens ?? 0) * 1.25;
  const seen = new Set<string>();
  const excluded = (c: AutoCandidate) =>
    rules.exclude.some((x) => x === c.ref || x === providerOf(c.ref)) ||
    (c.local === true && rules.local === 'never');
  let dropped = 0;
  let fit = candidates.filter((c) => {
    if (seen.has(c.ref)) return false;
    seen.add(c.ref);
    if (c.cli || blocked.has(providerOf(c.ref))) return false;
    if (NOT_CHAT.test(c.ref.slice(c.ref.indexOf('/') + 1))) return false;
    if (task.needTools && c.tools === false) return false;
    if (cls.kind === 'vision' && c.vision !== true) return false;
    if (need && c.context !== null && c.context < need) return false;
    if (excluded(c)) {
      dropped++;
      return false;
    }
    return true;
  });
  if (dropped) why.push(`rule:exclude:${dropped}`);
  // Every model that fits, before the preferences below: a pinned model only has to be here.
  const usable = fit;
  if (rules.local === 'last') {
    const cloud = fit.filter((c) => !c.local);
    if (cloud.length && cloud.length < fit.length) {
      fit = cloud;
      why.push('rule:local-last');
    }
  }
  // A model of unknown price cannot be weighed (nor tracked by budgets): only if nothing else.
  const priced = fit.filter((c) => blendedPrice(c) !== null);
  if (priced.length) fit = priced;
  else if (fit.length) why.push('unpriced');
  const tight = new Set(opts.budget?.tightProviders ?? []);
  const roomy = fit.filter((c) => !tight.has(providerOf(c.ref)));
  if (tight.size && roomy.length && roomy.length < fit.length) {
    fit = roomy;
    why.push('budget:provider');
  }
  if (!fit.length) {
    if (!opts.fallback)
      throw new Error(
        cls.kind === 'vision'
          ? 'Auto: no connected model can see images'
          : 'Auto: no connected model fits this request',
      );
    return {
      ref: opts.fallback,
      kind: cls.kind,
      tier,
      why: [...why, 'fallback'],
      candidates: 0,
      alternates: [],
    };
  }
  // Cheapest first; same price: tools known, then a bigger context, then the name.
  const price = (c: AutoCandidate) => blendedPrice(c) ?? 0;
  const sorted = [...fit].sort(
    (a, b) =>
      price(a) - price(b) ||
      Number(b.tools === true) - Number(a.tools === true) ||
      (b.context ?? 0) - (a.context ?? 0) ||
      a.ref.localeCompare(b.ref),
  );
  let order: AutoCandidate[];
  if (tier === 'cheap') order = sorted;
  else if (tier === 'strong') {
    // Strongest first; within one price, the same tie-breaks as above.
    const prices = [...new Set(sorted.map(price))].reverse();
    order = prices.flatMap((p) => sorted.filter((c) => price(c) === p));
  } else {
    const prices = [...new Set(sorted.map(price))];
    const mid = prices[Math.ceil((prices.length - 1) / 2)]!;
    // Nearest price to the middle first (ties: the pricier one, a safer edit).
    order = [...sorted].sort(
      (a, b) =>
        Math.abs(price(a) - mid) - Math.abs(price(b) - mid) ||
        price(b) - price(a) ||
        sorted.indexOf(a) - sorted.indexOf(b),
    );
  }
  const pin = rules.pins[cls.kind];
  if (pin) {
    // A pinned model wins whenever it is connected and fits the request; else the tier decides.
    if (usable.some((c) => c.ref === pin)) {
      why.push('rule:pin');
      return {
        ref: pin,
        kind: cls.kind,
        tier,
        why,
        candidates: fit.length,
        alternates: order
          .filter((c) => c.ref !== pin)
          .slice(0, 2)
          .map((c) => c.ref),
      };
    }
    why.push('rule:pin-missing');
  }
  return {
    ref: order[0]!.ref,
    kind: cls.kind,
    tier,
    why,
    candidates: fit.length,
    alternates: order.slice(1, 3).map((c) => c.ref),
  };
}

const KIND_TEXT: Record<'es' | 'en', Record<AutoTaskKind, string>> = {
  es: {
    question: 'pregunta corta',
    edit: 'edición',
    refactor: 'refactor grande',
    vision: 'imagen (visión)',
  },
  en: {
    question: 'short question',
    edit: 'edit',
    refactor: 'big refactor',
    vision: 'image (vision)',
  },
};
const TIER_TEXT: Record<'es' | 'en', Record<AutoTier, string>> = {
  es: { cheap: 'el más barato', mid: 'uno intermedio', strong: 'el más capaz' },
  en: { cheap: 'the cheapest', mid: 'a mid-range one', strong: 'the most capable' },
};

function whyText(code: string, lang: 'es' | 'en'): string | undefined {
  const i = code.indexOf(':');
  const k = i < 0 ? code : code.slice(0, i);
  const v = i < 0 ? '' : code.slice(i + 1);
  const es = lang === 'es';
  switch (k) {
    case 'images':
      return es ? `${v} imagen(es)` : `${v} image(s)`;
    case 'keyword':
      return es ? `dice «${v}»` : `says "${v}"`;
    case 'long':
      return es ? `pedido largo (${v} caracteres)` : `long request (${v} characters)`;
    case 'length':
      return es ? `${v} caracteres` : `${v} characters`;
    case 'files':
      return es ? `menciona ${v} archivo(s)` : `mentions ${v} file(s)`;
    case 'code':
      return es ? 'trae código' : 'has code';
    case 'short':
      return es ? 'corta y sin cambios' : 'short, no changes asked';
    case 'budget':
      return v === 'tight'
        ? es
          ? 'presupuesto al 80 % o más: un nivel más barato'
          : 'budget at 80 % or more: one tier cheaper'
        : es
          ? 'se evitó un proveedor con su presupuesto al 80 %'
          : 'skipped a provider at 80 % of its budget';
    case 'unpriced':
      return es ? 'ningún modelo con precio conocido' : 'no model with a known price';
    case 'rule': {
      const j = v.indexOf(':');
      const r = j < 0 ? v : v.slice(0, j);
      const x = j < 0 ? '' : v.slice(j + 1);
      if (r === 'pin') return es ? 'modelo fijo de las reglas' : 'pinned by the rules';
      if (r === 'pin-missing')
        return es
          ? 'el modelo fijo de las reglas no está conectado o no sirve'
          : 'the pinned model is not connected or does not fit';
      if (r === 'tier')
        return es
          ? `las reglas piden «${TIER_TEXT.es[x as AutoTier] ?? x}»`
          : `the rules ask for "${TIER_TEXT.en[x as AutoTier] ?? x}"`;
      if (r === 'exclude')
        return es
          ? `${x} modelo(s) excluido(s) por las reglas`
          : `${x} model(s) excluded by the rules`;
      if (r === 'local-last')
        return es ? 'locales solo si no hay otro' : 'local models only when nothing else fits';
      return undefined;
    }
    case 'fallback':
      return es
        ? 'ningún modelo conectado sirve: se usó el predeterminado'
        : 'no connected model fits: used the default one';
    default:
      return undefined;
  }
}

/** One line for the chat and the log: "Auto → openai/gpt-x · edición (dice «arregla») · …". */
export function autoReasonText(d: AutoDecision, lang: 'es' | 'en' = 'es'): string {
  const reasons = d.why.map((c) => whyText(c, lang)).filter(Boolean);
  const kind = KIND_TEXT[lang][d.kind];
  const tier = TIER_TEXT[lang][d.tier];
  const pool =
    d.candidates > 0 && !d.why.includes('rule:pin')
      ? lang === 'es'
        ? `${tier} de ${d.candidates} que sirven`
        : `${tier} of ${d.candidates} that fit`
      : '';
  return `Auto → ${d.ref} · ${kind}${reasons.length ? ` (${reasons.join('; ')})` : ''}${pool ? ` · ${pool}` : ''}`;
}

// ---------------- Calibration with the bench (Fase 1.5b) ----------------

/** One bench task run by Auto and by a fixed model (evals/compare-auto.mjs). */
export interface AutoBenchRow {
  task: string;
  /** How Auto classified the task's prompt. */
  kind: AutoTaskKind;
  /** The model Auto picked (null when it did not run). */
  autoRef: string | null;
  autoPass: boolean;
  autoUsd: number | null;
  fixedPass: boolean;
  fixedUsd: number | null;
}

export interface AutoKindStats {
  kind: AutoTaskKind;
  tier: AutoTier;
  runs: number;
  autoPassed: number;
  fixedPassed: number;
  /** Solved by the fixed model, not by Auto. */
  lost: number;
  /** Solved by Auto, not by the fixed model. */
  won: number;
  autoUsd: number | null;
  fixedUsd: number | null;
  /** The models Auto picked, with how many runs each. */
  picked: Record<string, number>;
}

export interface AutoSuggestion {
  kind: AutoTaskKind;
  change: 'raise' | 'lower' | 'pin' | 'keep';
  from: AutoTier;
  to?: AutoTier;
  pin?: string;
  /** Why, in the user's language. */
  reason: string;
}

export interface AutoCalibration {
  byKind: AutoKindStats[];
  suggestions: AutoSuggestion[];
  /** The current rules with the suggestions applied. */
  rules: AutoRules;
  changed: boolean;
}

/** Fewer runs of a kind than this: too little to change its rule. */
export const CALIBRATE_MIN_RUNS = 2;

const usdSum = (xs: (number | null)[]) =>
  xs.some((x) => x === null)
    ? null
    : Math.round(xs.reduce<number>((n, x) => n + (x ?? 0), 0) * 10000) / 10000;

const higher = (t: AutoTier): AutoTier => (t === 'cheap' ? 'mid' : 'strong');

/**
 * Rule changes from a bench comparison, per kind of task:
 * - Auto loses tasks the fixed model solves (net 25 % of the runs or more): one tier stronger,
 *   or, already at the strongest, pin the fixed model.
 * - Auto loses nothing but the fixed model solves as many for under 80 % of the cost: one tier
 *   cheaper (Auto paid for nothing).
 * - Else, or with fewer than CALIBRATE_MIN_RUNS runs: keep.
 */
export function suggestAutoRules(
  rows: readonly AutoBenchRow[],
  current: Readonly<AutoRules>,
  fixedRef: string,
  lang: 'es' | 'en' = 'es',
): AutoCalibration {
  const es = lang === 'es';
  const rules = normalizeAutoRules(current);
  const byKind: AutoKindStats[] = [];
  const suggestions: AutoSuggestion[] = [];
  for (const kind of AUTO_KINDS) {
    const group = rows.filter((r) => r.kind === kind);
    if (!group.length) continue;
    const tier = rules.tiers[kind];
    const picked: Record<string, number> = {};
    for (const r of group) if (r.autoRef) picked[r.autoRef] = (picked[r.autoRef] ?? 0) + 1;
    const s: AutoKindStats = {
      kind,
      tier,
      runs: group.length,
      autoPassed: group.filter((r) => r.autoPass).length,
      fixedPassed: group.filter((r) => r.fixedPass).length,
      lost: group.filter((r) => r.fixedPass && !r.autoPass).length,
      won: group.filter((r) => r.autoPass && !r.fixedPass).length,
      autoUsd: usdSum(group.map((r) => r.autoUsd)),
      fixedUsd: usdSum(group.map((r) => r.fixedUsd)),
      picked,
    };
    byKind.push(s);
    const k = KIND_TEXT[lang][kind];
    const score = `Auto ${s.autoPassed}/${s.runs}, ${fixedRef} ${s.fixedPassed}/${s.runs}`;
    if (s.runs < CALIBRATE_MIN_RUNS) {
      suggestions.push({
        kind,
        change: 'keep',
        from: tier,
        reason: es
          ? `${k}: solo ${s.runs} corrida(s), muy pocas para cambiar la regla (${score})`
          : `${k}: only ${s.runs} run(s), too few to change the rule (${score})`,
      });
      continue;
    }
    const net = s.lost - s.won;
    if (net > 0 && net / s.runs >= 0.25) {
      if (tier !== 'strong') {
        const to = higher(tier);
        rules.tiers[kind] = to;
        delete rules.pins[kind];
        suggestions.push({
          kind,
          change: 'raise',
          from: tier,
          to,
          reason: es
            ? `${k}: Auto falló ${s.lost} que ${fixedRef} resolvió (${score}): subir a «${TIER_TEXT.es[to]}»`
            : `${k}: Auto failed ${s.lost} that ${fixedRef} solved (${score}): move up to "${TIER_TEXT.en[to]}"`,
        });
      } else {
        rules.pins[kind] = fixedRef;
        suggestions.push({
          kind,
          change: 'pin',
          from: tier,
          pin: fixedRef,
          reason: es
            ? `${k}: ni el más capaz igualó a ${fixedRef} (${score}): fijar ${fixedRef}`
            : `${k}: not even the strongest matched ${fixedRef} (${score}): pin ${fixedRef}`,
        });
      }
      continue;
    }
    if (
      s.lost === 0 &&
      s.fixedPassed >= s.autoPassed &&
      tier !== 'cheap' &&
      s.autoUsd !== null &&
      s.fixedUsd !== null &&
      s.autoUsd > 0 &&
      s.fixedUsd < s.autoUsd * 0.8
    ) {
      const to = cheaper(tier);
      rules.tiers[kind] = to;
      suggestions.push({
        kind,
        change: 'lower',
        from: tier,
        to,
        reason: es
          ? `${k}: ${fixedRef} resolvió lo mismo por $${s.fixedUsd} contra $${s.autoUsd} (${score}): bajar a «${TIER_TEXT.es[to]}»`
          : `${k}: ${fixedRef} solved as much for $${s.fixedUsd} vs $${s.autoUsd} (${score}): move down to "${TIER_TEXT.en[to]}"`,
      });
      continue;
    }
    suggestions.push({
      kind,
      change: 'keep',
      from: tier,
      reason: es ? `${k}: la regla funciona (${score})` : `${k}: the rule works (${score})`,
    });
  }
  return { byKind, suggestions, rules, changed: suggestions.some((s) => s.change !== 'keep') };
}
