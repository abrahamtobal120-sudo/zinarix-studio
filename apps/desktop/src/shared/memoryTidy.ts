/**
 * 2.4a: memories that tidy themselves. Pure part: finds repeated, near-repeated, contradictory
 * and stale memories and turns them into proposals the user approves in a list (nothing
 * changes by itself). Main runs it at night or when the app closes (`main/memoryTidy.ts`),
 * optionally with a model that finds what the rules cannot (`tidyPrompt` / `parseTidy`).
 */

export interface TidyMemory {
  id: string;
  text: string;
  scope: 'global' | 'project';
  project?: string;
  created: number;
}

export type TidyKind = 'merge' | 'remove' | 'rewrite';
export type TidyReason =
  'duplicate' | 'similar' | 'contradiction' | 'stale' | 'missing-project' | 'ai';

export interface TidyProposal {
  /** Fingerprint: the same change always gets the same id (so a dismissed one stays dismissed). */
  id: string;
  kind: TidyKind;
  /** The memories it touches, with their text when proposed (a changed one voids the proposal). */
  items: { id: string; text: string }[];
  /** merge: the memory that stays (with `text`); the others are removed. */
  keep?: string;
  /** merge / rewrite: the resulting text. */
  text?: string;
  reason: TidyReason;
  /** contradiction: the newer memory that wins; ai: the model's reason. */
  detail?: string;
  source: 'rules' | 'ai';
}

export const TIDY_MAX_TEXT = 600;
/** A memory with "for now" wording is proposed for removal after this long. */
export const STALE_AFTER = 30 * 86_400_000;
/** Automatic runs at most this often. */
export const TIDY_EVERY = 20 * 3_600_000;

// ---------------------------------------------------------------- text

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .replace(/(^|\s)\.+|\.+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP = new Set(
  (
    'a al algo como con de del el en es esa ese esta este la las le lo los me mi mis o para ' +
    'pero por que se si siempre su sus te tu un una uno y ya usuario user the a an and are as ' +
    'at be by for from has i in is it its me my of on or that the this to with always prefers ' +
    'prefiere prefer usar use uses usa quiere wants want'
  ).split(' '),
);

/** Meaningful words of a memory (no stop words). */
export function words(text: string): Set<string> {
  return new Set(
    normalize(text)
      .split(' ')
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  const all = a.size + b.size - both;
  return all ? both / all : 0;
}

/** Share of the smaller set that is in the larger one. */
function containment(a: Set<string>, b: Set<string>): number {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (!small.size) return 0;
  let n = 0;
  for (const w of small) if (big.has(w)) n++;
  return n / small.size;
}

/** True when two memories say the same thing in other words (by their words). */
export function similar(a: string, b: string): boolean {
  const wa = words(a);
  const wb = words(b);
  if (Math.min(wa.size, wb.size) < 3) return false;
  if (jaccard(wa, wb) >= 0.75) return true;
  return Math.min(wa.size, wb.size) >= 4 && containment(wa, wb) >= 0.9;
}

// ---------------------------------------------------------------- contradictions

/** Exclusive choices: two memories picking different options of one family contradict. */
const FAMILIES: { family: string; when?: RegExp; options: [string, RegExp][] }[] = [
  {
    family: 'package-manager',
    options: [
      ['npm', /\bnpm\b/],
      ['pnpm', /\bpnpm\b/],
      ['yarn', /\byarn\b/],
      ['bun', /\bbun\b/],
    ],
  },
  {
    family: 'indent-kind',
    when: /\b(indent|indenta|sangr|tab|tabs|tabuladores?|espacios|spaces)\b/,
    options: [
      ['tabs', /\b(tabs|tabuladores?|tabulaciones)\b/],
      ['spaces', /\b(espacios|spaces)\b/],
    ],
  },
  {
    family: 'indent-size',
    options: [
      ['2', /\b(2|dos|two) (espacios|spaces)\b/],
      ['4', /\b(4|cuatro|four) (espacios|spaces)\b/],
    ],
  },
  {
    family: 'quotes',
    options: [
      ['single', /\b(comillas simples|single quotes?)\b/],
      ['double', /\b(comillas dobles|double quotes?)\b/],
    ],
  },
  {
    family: 'answer-language',
    when: /\b(responde|respondeme|contesta|habla|hablame|escribe|idioma|answer|reply|respond|speak|language|write)\b/,
    options: [
      ['es', /\b(espanol|spanish|castellano)\b/],
      ['en', /\b(ingles|english)\b/],
      ['pt', /\b(portugues|portuguese)\b/],
    ],
  },
  {
    family: 'test-runner',
    when: /\b(test|tests|prueba|pruebas|testing)\b/,
    options: [
      ['vitest', /\bvitest\b/],
      ['jest', /\bjest\b/],
      ['mocha', /\bmocha\b/],
    ],
  },
];

/** Words that say the option is NOT wanted: "no uses npm", "never yarn", "en vez de npm". */
const NEGATED =
  /\b(no|nunca|never|not|dont|don t|avoid|evita|evitar|instead of|en vez de|en lugar de|sin)\s+(\S+\s+){0,2}$/;

/** family → option a memory picks (only when it names exactly one option, not negated). */
export function choices(text: string): Map<string, string> {
  const n = normalize(text);
  const out = new Map<string, string>();
  for (const f of FAMILIES) {
    if (f.when && !f.when.test(n)) continue;
    const picked: string[] = [];
    for (const [opt, re] of f.options) {
      const m = re.exec(n);
      if (m && !NEGATED.test(n.slice(0, m.index))) picked.push(opt);
    }
    if (picked.length === 1) out.set(f.family, picked[0]!);
  }
  return out;
}

// ---------------------------------------------------------------- stale

const TRANSIENT =
  /\b(por ahora|de momento|por el momento|temporalmente|hoy|esta semana|este mes|mientras tanto|hasta (el|que|manana)|for now|for the moment|temporarily|today|this week|this month|until|right now|currently)\b/;

/** True when the memory says it is temporary ("por ahora", "this week"…). */
export function transient(text: string): boolean {
  return TRANSIENT.test(normalize(text));
}

// ---------------------------------------------------------------- proposals

/** Short stable hash (FNV-1a, base36). */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function fingerprint(p: Omit<TidyProposal, 'id'>): string {
  const items = p.items
    .map((i) => `${i.id}:${i.text}`)
    .sort()
    .join('|');
  return `${p.kind}-${hash(`${p.kind}\n${items}\n${p.keep ?? ''}\n${p.text ?? ''}`)}`;
}

function make(p: Omit<TidyProposal, 'id'>): TidyProposal {
  return { id: fingerprint(p), ...p };
}

const groupKey = (m: TidyMemory) => (m.scope === 'project' ? `p:${m.project ?? ''}` : 'g');

export interface TidyRulesOptions {
  now?: number;
  /** False for a project folder that no longer exists. */
  exists?: (folder: string) => boolean;
}

/**
 * The proposals the rules find, without any model. Each memory is in one proposal at most;
 * the order says which wins: missing project, stale, contradiction, duplicate, similar.
 */
export function tidyRules(items: readonly TidyMemory[], o: TidyRulesOptions = {}): TidyProposal[] {
  const now = o.now ?? Date.now();
  const used = new Set<string>();
  const out: TidyProposal[] = [];
  const ref = (m: TidyMemory) => ({ id: m.id, text: m.text });

  // Project memories of a folder that is gone.
  if (o.exists)
    for (const m of items)
      if (m.scope === 'project' && m.project && !o.exists(m.project)) {
        out.push(
          make({
            kind: 'remove',
            items: [ref(m)],
            reason: 'missing-project',
            detail: m.project,
            source: 'rules',
          }),
        );
        used.add(m.id);
      }

  // "For now" memories that are old.
  for (const m of items)
    if (!used.has(m.id) && now - m.created > STALE_AFTER && transient(m.text)) {
      out.push(make({ kind: 'remove', items: [ref(m)], reason: 'stale', source: 'rules' }));
      used.add(m.id);
    }

  const groups = new Map<string, TidyMemory[]>();
  for (const m of items) {
    if (used.has(m.id)) continue;
    const k = groupKey(m);
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }

  for (const list of groups.values()) {
    // Newest first: the newest choice of a family wins.
    const sorted = [...list].sort((a, b) => b.created - a.created);
    const picks = new Map<string, Map<string, string>>(sorted.map((m) => [m.id, choices(m.text)]));
    for (let i = 0; i < sorted.length; i++) {
      const newer = sorted[i]!;
      if (used.has(newer.id)) continue;
      for (const [family, opt] of picks.get(newer.id)!) {
        for (const older of sorted.slice(i + 1)) {
          if (used.has(older.id)) continue;
          const theirs = picks.get(older.id)!.get(family);
          if (theirs && theirs !== opt) {
            out.push(
              make({
                kind: 'remove',
                items: [ref(older)],
                reason: 'contradiction',
                detail: newer.id,
                source: 'rules',
              }),
            );
            used.add(older.id);
          }
        }
      }
    }

    // Repeated and near-repeated: clusters, merged into the newest (with the fullest text).
    const left = sorted.filter((m) => !used.has(m.id));
    const taken = new Set<string>();
    for (let i = 0; i < left.length; i++) {
      const a = left[i]!;
      if (taken.has(a.id)) continue;
      const cluster = [a];
      let exact = true;
      for (const b of left.slice(i + 1)) {
        if (taken.has(b.id)) continue;
        const same = normalize(a.text) === normalize(b.text);
        if (same || cluster.some((c) => similar(c.text, b.text))) {
          cluster.push(b);
          if (!same) exact = false;
        }
      }
      if (cluster.length < 2) continue;
      for (const c of cluster) taken.add(c.id);
      const keep = cluster[0]!; // newest
      // Same words: the best written (capital letter, final stop), else the newest.
      const tidy = (t: string) => (/^\p{Lu}/u.test(t) ? 2 : 0) + (/[.!?]$/.test(t) ? 1 : 0);
      const text = exact
        ? [...cluster].sort((x, y) => tidy(y.text) - tidy(x.text) || y.created - x.created)[0]!.text
        : [...cluster].sort(
            (x, y) => words(y.text).size - words(x.text).size || y.created - x.created,
          )[0]!.text;
      out.push(
        make({
          kind: 'merge',
          items: cluster.map(ref),
          keep: keep.id,
          text,
          reason: exact ? 'duplicate' : 'similar',
          source: 'rules',
        }),
      );
      for (const c of cluster) used.add(c.id);
    }
  }
  return out;
}

// ---------------------------------------------------------------- with a model

/** Prompt for a model that tidies what the rules could not. `skip`: ids already in a proposal. */
export function tidyPrompt(
  items: readonly TidyMemory[],
  skip: ReadonlySet<string>,
  lang: 'es' | 'en' = 'es',
): { system: string; user: string } | null {
  const left = items.filter((m) => !skip.has(m.id));
  if (left.length < 2) return null;
  const system =
    'You tidy a list of memories an assistant keeps about its user (preferences and facts). ' +
    'Find memories that say the same thing (merge them into one sentence), memories that ' +
    'contradict a newer one (remove the older), memories that are clearly outdated (remove), ' +
    'and memories that are unclear (rewrite them shorter). Only merge memories with the same ' +
    'scope. Do not invent facts; keep every detail a merge combines. Be conservative: when ' +
    'unsure, propose nothing. Never put secrets in the text. ' +
    `Write "text" and "reason" in ${lang === 'en' ? 'English' : 'Spanish'}. ` +
    'Answer ONLY with JSON: {"changes":[{"kind":"merge","ids":["a","b"],"text":"...","reason":"..."},' +
    '{"kind":"remove","ids":["c"],"reason":"..."},{"kind":"rewrite","ids":["d"],"text":"...","reason":"..."}]}. ' +
    'An empty list is fine.';
  const user =
    'Memories (id, scope, date, text), newest first:\n' +
    [...left]
      .sort((a, b) => b.created - a.created)
      .slice(0, 120)
      .map(
        (m) =>
          `- ${m.id} | ${m.scope === 'project' ? `project ${m.project?.split(/[\\/]/).pop() ?? ''}` : 'global'} | ` +
          `${new Date(m.created).toISOString().slice(0, 10)} | ${m.text}`,
      )
      .join('\n');
  return { system, user };
}

/** First JSON object in a model answer (it may come in a ```json block or with words around). */
function jsonIn(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The model's changes as proposals, checked: known ids, not already proposed, one scope per
 * merge, merged memories that share words, a rewrite that keeps the meaning's words and text of
 * a sane length. Anything else is dropped.
 */
export function parseTidy(
  answer: string,
  items: readonly TidyMemory[],
  skip: ReadonlySet<string>,
): TidyProposal[] {
  const raw = jsonIn(answer) as { changes?: unknown } | null;
  if (!raw || !Array.isArray(raw.changes)) return [];
  const byId = new Map(items.map((m) => [m.id, m]));
  const used = new Set(skip);
  const out: TidyProposal[] = [];
  for (const c of raw.changes.slice(0, 40) as Record<string, unknown>[]) {
    if (!c || typeof c !== 'object') continue;
    const kind = c.kind;
    const ids = Array.isArray(c.ids) ? [...new Set(c.ids.map(String))] : [];
    const mems = ids.map((id) => byId.get(id));
    if (!ids.length || mems.some((m) => !m || used.has(m.id))) continue;
    const list = mems as TidyMemory[];
    const text = typeof c.text === 'string' ? c.text.replace(/\s+/g, ' ').trim() : '';
    const reason =
      typeof c.reason === 'string' ? c.reason.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const ref = list.map((m) => ({ id: m.id, text: m.text }));
    if (kind === 'merge') {
      if (list.length < 2 || !text || text.length > TIDY_MAX_TEXT) continue;
      if (new Set(list.map(groupKey)).size !== 1) continue;
      // Small models merge unrelated memories: each one must share words with another.
      const ws = list.map((m) => words(m.text));
      if (!ws.every((w, i) => ws.some((o, j) => j !== i && jaccard(w, o) >= 0.15))) continue;
      const keep = [...list].sort((a, b) => b.created - a.created)[0]!;
      out.push(
        make({ kind, items: ref, keep: keep.id, text, reason: 'ai', detail: reason, source: 'ai' }),
      );
    } else if (kind === 'remove') {
      // One proposal per memory, so each can be approved on its own.
      for (const r of ref)
        out.push(make({ kind, items: [r], reason: 'ai', detail: reason, source: 'ai' }));
    } else if (kind === 'rewrite') {
      if (list.length !== 1 || !text || text.length > TIDY_MAX_TEXT) continue;
      if (normalize(text) === normalize(list[0]!.text)) continue;
      // A rewrite says the same thing shorter or clearer, not something else.
      if (containment(words(text), words(list[0]!.text)) < 0.3) continue;
      out.push(make({ kind, items: ref, text, reason: 'ai', detail: reason, source: 'ai' }));
    } else continue;
    for (const m of list) used.add(m.id);
  }
  return out;
}

// ---------------------------------------------------------------- applying

export interface TidyChanges {
  remove: string[];
  update: { id: string; text: string }[];
  /** Proposals not applied: a memory changed or went away since, or another proposal took it. */
  skipped: string[];
  applied: string[];
}

/**
 * What approving `accepted` does to the memories. `edits`: proposal id → the text the user
 * wrote instead (merge / rewrite). A proposal whose memories changed since is skipped.
 */
export function applyTidy(
  items: readonly TidyMemory[],
  accepted: readonly TidyProposal[],
  edits: Readonly<Record<string, string>> = {},
): TidyChanges {
  const now = new Map(items.map((m) => [m.id, m.text]));
  const touched = new Set<string>();
  const out: TidyChanges = { remove: [], update: [], skipped: [], applied: [] };
  for (const p of accepted) {
    const fresh = p.items.every((i) => now.get(i.id) === i.text && !touched.has(i.id));
    const text = (edits[p.id] ?? p.text ?? '').replace(/\s+/g, ' ').trim().slice(0, TIDY_MAX_TEXT);
    if (!fresh || (p.kind !== 'remove' && !text)) {
      out.skipped.push(p.id);
      continue;
    }
    for (const i of p.items) touched.add(i.id);
    if (p.kind === 'remove') out.remove.push(...p.items.map((i) => i.id));
    else if (p.kind === 'rewrite') out.update.push({ id: p.items[0]!.id, text });
    else {
      const keep = p.keep && p.items.some((i) => i.id === p.keep) ? p.keep : p.items[0]!.id;
      if (text !== now.get(keep)) out.update.push({ id: keep, text });
      out.remove.push(...p.items.filter((i) => i.id !== keep).map((i) => i.id));
    }
    out.applied.push(p.id);
  }
  return out;
}

/** Proposals still valid for these memories (each memory unchanged and present). */
export function stillValid(
  proposals: readonly TidyProposal[],
  items: readonly TidyMemory[],
): TidyProposal[] {
  const now = new Map(items.map((m) => [m.id, m.text]));
  return proposals.filter((p) => p.items.every((i) => now.get(i.id) === i.text));
}

/**
 * True when an automatic run is due: none in the last `TIDY_EVERY`, and either it is night
 * (1–5 h, local time) or the app is closing.
 */
export function tidyDue(now: number, lastRun: number | undefined, closing = false): boolean {
  if (lastRun && now - lastRun < TIDY_EVERY) return false;
  if (closing) return true;
  const h = new Date(now).getHours();
  return h >= 1 && h < 5;
}
