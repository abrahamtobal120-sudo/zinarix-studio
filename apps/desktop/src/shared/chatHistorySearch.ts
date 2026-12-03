/**
 * 2.6: search in every past chat. The pure part (shared by main, the window and the tests):
 * the request and its filters, the date ranges, how a message is cut for embeddings, how the
 * hits by words and by meaning are blended, and the snippet with its matched words.
 */
import type { ConversationView } from './api.js';

/** How the search looks: by words and meaning together, only words, or only meaning. */
export type HistorySearchMode = 'all' | 'text' | 'meaning';
export type HistoryRange = 'any' | 'day' | 'week' | 'month' | 'year' | 'custom';

export const HISTORY_RANGES: readonly HistoryRange[] = [
  'any',
  'day',
  'week',
  'month',
  'year',
  'custom',
];

export interface HistorySearchRequest {
  query: string;
  /** Folder of the conversations ('' or missing: every folder). */
  project?: string;
  /** provider/model that answered ('' or missing: any). */
  model?: string;
  range?: HistoryRange;
  /** Only with range 'custom': YYYY-MM-DD, local days, both included. */
  from?: string;
  to?: string;
  mode?: HistorySearchMode;
}

/** One message found, ready to show. */
export interface HistoryHitView {
  conversation: ConversationView;
  messageId: number;
  role: 'user' | 'assistant';
  ts: number;
  model: string | null;
  /** Text around the match; `HIT_OPEN`…`HIT_CLOSE` mark the matched words. */
  snippet: string;
  /** Position among the user / assistant messages of its conversation ("Retomar desde aquí"). */
  position: number;
  /** Found by its words, by meaning, or both. */
  via: 'text' | 'meaning' | 'both';
}

export interface HistorySearchResult {
  /** Messages found (only when there are words to look for). */
  hits: HistoryHitView[];
  /** Conversations that pass the filters, or whose title has the words. */
  conversations: ConversationView[];
  /** Search by meaning: whether it ran, and how much of the history has embeddings. */
  meaning: { available: boolean; used: boolean; embedded: number; total: number };
}

export interface HistoryFacets {
  models: { model: string; count: number }[];
  projects: { project: string; count: number }[];
  meaning: { available: boolean; embedded: number; total: number };
}

export const HIT_OPEN = '\u0002';
export const HIT_CLOSE = '\u0003';

const DAY = 86_400_000;

/** Local midnight of a YYYY-MM-DD (undefined when it is not a real date). */
function dayStart(iso: string | undefined): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d.getTime() : undefined;
}

/** The time window of a range (ms); a missing end means "no limit". */
export function rangeBounds(
  range: HistoryRange | undefined,
  from?: string,
  to?: string,
  now = Date.now(),
): { from?: number; to?: number } {
  switch (range) {
    case 'day':
      return { from: now - DAY };
    case 'week':
      return { from: now - 7 * DAY };
    case 'month':
      return { from: now - 30 * DAY };
    case 'year':
      return { from: now - 365 * DAY };
    case 'custom': {
      let a = dayStart(from);
      let b = dayStart(to);
      if (a !== undefined && b !== undefined && a > b) [a, b] = [b, a];
      return {
        ...(a !== undefined ? { from: a } : {}),
        // The whole last day counts.
        ...(b !== undefined ? { to: b + DAY - 1 } : {}),
      };
    }
    default:
      return {};
  }
}

/** True when the request asks for anything (words or a filter). */
export function hasSearch(r: HistorySearchRequest): boolean {
  return Boolean(
    r.query.trim() ||
    r.project ||
    r.model ||
    (r.range && r.range !== 'any' && (r.range !== 'custom' || r.from || r.to)),
  );
}

/**
 * Parts of a message that get an embedding: the built-in model reads ~256 word pieces, so a
 * long answer is cut at paragraph or sentence ends into a few parts (the first ones matter
 * most: a long code dump past them is not worth embedding).
 */
export function embeddingParts(text: string, max = 700, parts = 4): string[] {
  const clean = text
    .replace(/```[\s\S]*?```/g, (code) => (code.length > 400 ? `${code.slice(0, 400)}…` : code))
    .replace(/\s+/g, ' ')
    .trim();
  const out: string[] = [];
  let rest = clean;
  while (rest && out.length < parts) {
    if (rest.length <= max) {
      out.push(rest);
      break;
    }
    const window = rest.slice(0, max);
    const cut = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('? '),
      window.lastIndexOf('! '),
    );
    const end = cut > max * 0.5 ? cut + 1 : Math.max(window.lastIndexOf(' '), max * 0.5);
    out.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return out;
}

/** Similarity below this is never a hit by meaning. */
export const MEANING_MIN = 0.35;
/** How far a message must stand above the typical one (the median) to be a hit. */
export const MEANING_GAP = 0.2;
/** Hits kept below the best one: at most this much less similar. */
export const MEANING_WINDOW = 0.2;

/**
 * The similarity a message needs to be a hit by meaning for this query, or null when nothing
 * stands out. The built-in model is an English one: for text it does not understand (most
 * Spanish phrasing) every message scores about the same (~0.4), and calling those "similar"
 * would only add noise. A real match stands clearly above the rest of the history.
 * `scores`: the best similarity of each message.
 */
export function meaningCut(scores: readonly number[]): number | null {
  if (!scores.length) return null;
  const sorted = [...scores].sort((a, b) => a - b);
  const best = sorted.at(-1)!;
  const median = sorted[Math.floor((sorted.length - 1) / 2)]!;
  // Every hit (not only the best) must stand out from the typical message.
  const cut = Math.max(MEANING_MIN, best - MEANING_WINDOW, median + MEANING_GAP);
  return best >= cut ? cut : null;
}

interface Ranked {
  messageId: number;
}

/**
 * Blends the hits by words and by meaning (reciprocal rank fusion): a message found both ways
 * goes first. Each list is best first. Returns the ids with how they were found.
 */
export function blendHits(
  text: readonly Ranked[],
  meaning: readonly Ranked[],
  k = 60,
): { messageId: number; via: HistoryHitView['via'] }[] {
  const score = new Map<number, { s: number; t: boolean; m: boolean }>();
  text.forEach((h, i) => {
    const e = score.get(h.messageId) ?? { s: 0, t: false, m: false };
    e.s += 1 / (k + i);
    e.t = true;
    score.set(h.messageId, e);
  });
  meaning.forEach((h, i) => {
    const e = score.get(h.messageId) ?? { s: 0, t: false, m: false };
    e.s += 1 / (k + i);
    e.m = true;
    score.set(h.messageId, e);
  });
  return [...score.entries()]
    .sort((a, b) => b[1].s - a[1].s)
    .map(([messageId, e]) => ({
      messageId,
      via: e.t && e.m ? 'both' : e.t ? 'text' : 'meaning',
    }));
}

/** At most `per` hits of one conversation, so one long chat does not fill the list. */
export function capPerConversation<T extends { conversation: { id: string } }>(
  hits: readonly T[],
  per = 3,
  limit = 60,
): T[] {
  const n = new Map<string, number>();
  const out: T[] = [];
  for (const h of hits) {
    const c = n.get(h.conversation.id) ?? 0;
    if (c >= per) continue;
    n.set(h.conversation.id, c + 1);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Snippet for a hit by meaning: the part of the text that matched, cut to `max` characters at
 * a word, with the query's words marked when they appear.
 */
export function meaningSnippet(part: string, query: string, max = 220): string {
  let s = part.replace(/\s+/g, ' ').trim();
  if (s.length > max) {
    const cut = s.lastIndexOf(' ', max);
    s = `${s.slice(0, cut > max * 0.6 ? cut : max)}…`;
  }
  return markWords(s, query);
}

const fold = (w: string): string => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Marks the words of `text` that start with a word of `query` (accents and case ignored). */
export function markWords(text: string, query: string): string {
  const words = query
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .map(fold);
  if (!words.length) return text;
  return text.replace(/[\p{L}\p{N}]+/gu, (w) =>
    words.some((q) => fold(w).startsWith(q)) ? `${HIT_OPEN}${w}${HIT_CLOSE}` : w,
  );
}

/** A snippet as pieces to draw, the matched ones with `hit`. */
export function snippetParts(snippet: string): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  const re = new RegExp(`${HIT_OPEN}([^${HIT_CLOSE}]*)${HIT_CLOSE}`, 'g');
  let at = 0;
  for (const m of snippet.matchAll(re)) {
    if (m.index > at) out.push({ text: snippet.slice(at, m.index), hit: false });
    if (m[1]) out.push({ text: m[1], hit: true });
    at = m.index + m[0].length;
  }
  if (at < snippet.length) out.push({ text: snippet.slice(at), hit: false });
  // Stray markers (a snippet cut in the middle of a mark) never reach the screen.
  return out
    .map((p) => ({ ...p, text: p.text.replaceAll(HIT_OPEN, '').replaceAll(HIT_CLOSE, '') }))
    .filter((p) => p.text);
}
