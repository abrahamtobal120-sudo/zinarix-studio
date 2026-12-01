/**
 * 2.6: search in every past chat. Words go through the SQLite full-text index of the history
 * (packages/core: messages_fts, kept in step by triggers). Meaning uses the embedding model that
 * ships with the app (0A.2), on this PC only: past chats are private, so they are never sent to
 * a provider to be embedded. The embeddings are made in the background, newest messages first,
 * and kept in the same database; a copy lives in memory for the search.
 */
import type { History, HistoryFilter, MessageHit } from '@omni/core';
import type { ConversationView } from '../shared/api.js';
import {
  blendHits,
  capPerConversation,
  embeddingParts,
  hasSearch,
  meaningCut,
  meaningSnippet,
  rangeBounds,
  type HistoryFacets,
  type HistoryHitView,
  type HistorySearchRequest,
  type HistorySearchResult,
} from '../shared/chatHistorySearch.js';
import { cosine } from './knowledgeText.js';
import type { LocalEmbedder } from './knowledge/localEmbed.js';

/** Messages embedded per batch (the worker does ~64 parts in a few seconds). */
const BATCH = 24;
/** Pause between batches, so the background work never holds the CPU. */
const BATCH_GAP_MS = 400;
/** How often the background looks for new messages. */
const POLL_MS = 90_000;
/** First look after the app starts (the window and the chats load first). */
const FIRST_MS = 20_000;

const view = (c: MessageHit['conversation']): ConversationView => ({
  ...c,
  messageCount: c.messageCount ?? 0,
});

export interface ChatHistorySearchOptions {
  /** ms before the first background pass (tests: 0 = only when asked). */
  firstDelayMs?: number;
  pollMs?: number;
}

export class ChatHistorySearch {
  /** In-memory copy of the embeddings: `${messageId}:${part}` → vector. */
  private readonly vecs = new Map<string, { messageId: number; vec: Float32Array }>();
  private lastRow = 0;
  private running?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  /** Messages the model could not embed (not tried again in this run of the app). */
  private readonly failed = new Set<number>();

  constructor(
    private readonly history: History,
    private readonly embedder: LocalEmbedder | undefined,
    private readonly opts: ChatHistorySearchOptions = {},
  ) {}

  /** Search by meaning is possible here (the built-in model is installed). */
  meaningAvailable(): boolean {
    return Boolean(this.embedder?.available());
  }

  private get model(): string {
    return this.embedder?.ref ?? '';
  }

  /** Starts the background embedding (first pass after a while, then every few minutes). */
  start(): void {
    const first = this.opts.firstDelayMs ?? FIRST_MS;
    const every = this.opts.pollMs ?? POLL_MS;
    const tick = (ms: number): void => {
      if (this.stopped || ms <= 0) return;
      this.timer = setTimeout(() => {
        void this.indexPending().finally(() => tick(every));
      }, ms);
      this.timer.unref?.();
    };
    tick(first);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /**
   * Embeds the messages that have no embedding yet, newest first, in small batches. One run at
   * a time; `max` caps how many messages this call does (undefined: all).
   */
  indexPending(max?: number): Promise<void> {
    if (!this.meaningAvailable()) return Promise.resolve();
    this.running ??= this.embedLoop(max).finally(() => (this.running = undefined));
    return this.running;
  }

  private async embedLoop(max?: number): Promise<void> {
    let done = 0;
    while (!this.stopped && (max === undefined || done < max)) {
      const want = Math.min(BATCH, max === undefined ? BATCH : max - done);
      const batch = this.history
        .unembedded(this.model, want + this.failed.size)
        .filter((m) => !this.failed.has(m.id))
        .slice(0, want);
      if (!batch.length) return;
      const parts = batch.flatMap((m) =>
        embeddingParts(m.text).map((text, part) => ({ messageId: m.id, part, text })),
      );
      let vecs: number[][];
      try {
        vecs = await this.embedder!.embed(parts.map((p) => p.text));
      } catch {
        // The model failed on this batch: those messages stay without meaning (words still work).
        for (const m of batch) this.failed.add(m.id);
        return;
      }
      if (vecs.length !== parts.length) {
        for (const m of batch) this.failed.add(m.id);
        return;
      }
      this.history.saveVectors(
        this.model,
        parts.map((p, i) => ({
          messageId: p.messageId,
          part: p.part,
          vec: Float32Array.from(vecs[i]!),
        })),
      );
      // A message whose text gave no part is marked done with an empty one.
      for (const m of batch)
        if (!parts.some((p) => p.messageId === m.id))
          this.history.saveVectors(this.model, [
            { messageId: m.id, part: 0, vec: new Float32Array(0) },
          ]);
      done += batch.length;
      if (batch.length < want) return;
      await new Promise((r) => setTimeout(r, BATCH_GAP_MS));
    }
  }

  /** Brings the in-memory copy up to date with what is saved. */
  private loadVectors(): void {
    for (;;) {
      const rows = this.history.vectors(this.model, this.lastRow);
      if (!rows.length) return;
      for (const r of rows) {
        this.lastRow = Math.max(this.lastRow, r.row);
        if (r.vec.length) this.vecs.set(`${r.messageId}:${r.part}`, r);
      }
    }
  }

  progress(): { embedded: number; total: number } {
    if (!this.meaningAvailable()) return { embedded: 0, total: 0 };
    return this.history.embeddingProgress(this.model);
  }

  facets(): HistoryFacets {
    // Opening the search is a good moment to catch up (in the background).
    void this.indexPending();
    return {
      ...this.history.facets(),
      meaning: { available: this.meaningAvailable(), ...this.progress() },
    };
  }

  /** Messages closest in meaning to the query: best first, with the part that matched. */
  private async byMeaning(
    query: string,
    limit: number,
  ): Promise<{ messageId: number; part: number; score: number }[]> {
    const [q] = await this.embedder!.embed([query]);
    if (!q) return [];
    this.loadVectors();
    const best = new Map<number, { part: number; score: number }>();
    for (const [key, v] of this.vecs) {
      if (v.vec.length !== q.length) continue;
      const score = cosine(q, v.vec);
      const had = best.get(v.messageId);
      if (!had || score > had.score)
        best.set(v.messageId, { part: Number(key.split(':')[1]), score });
    }
    const cut = meaningCut([...best.values()].map((b) => b.score));
    if (cut === null) return [];
    return [...best.entries()]
      .map(([messageId, b]) => ({ messageId, ...b }))
      .filter((b) => b.score >= cut)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async search(req: HistorySearchRequest, now = Date.now()): Promise<HistorySearchResult> {
    const filter: HistoryFilter = {
      ...(req.project ? { project: req.project } : {}),
      ...(req.model ? { model: req.model } : {}),
      ...rangeBounds(req.range, req.from, req.to, now),
    };
    const query = req.query.trim();
    const mode = req.mode ?? 'all';
    const available = this.meaningAvailable();
    const meaning = { available, used: false, ...this.progress() };
    const withMessages = (list: MessageHit['conversation'][]) =>
      list.filter((c) => (c.messageCount ?? 0) > 0).map(view);
    if (!query) {
      return {
        hits: [],
        conversations: hasSearch(req) ? withMessages(this.history.listFiltered(filter)) : [],
        meaning,
      };
    }
    const text =
      mode === 'meaning'
        ? []
        : (() => {
            const all = this.history.searchMessages(query, filter, 120);
            // No message has every word: the ones with some of them.
            return all.length ? all : this.history.searchMessages(query, filter, 60, true);
          })();
    let near: { messageId: number; part: number; score: number }[] = [];
    if (mode !== 'text' && available) {
      try {
        near = await this.byMeaning(query, 120);
        meaning.used = true;
      } catch {
        // The model did not answer: words only this time.
      }
    }
    const order = blendHits(text, near);
    const textById = new Map(text.map((h) => [h.messageId, h]));
    const missing = order.filter((o) => !textById.has(o.messageId)).map((o) => o.messageId);
    const nearById = new Map(near.map((n) => [n.messageId, n]));
    const meaningById = new Map(
      this.history.messageHits(missing, filter, 6000).map((h) => {
        const part = nearById.get(h.messageId)?.part ?? 0;
        const parts = embeddingParts(h.snippet);
        return [
          h.messageId,
          { ...h, snippet: meaningSnippet(parts[part] ?? parts[0] ?? '', query) },
        ];
      }),
    );
    const hits: HistoryHitView[] = order.flatMap((o) => {
      const h = textById.get(o.messageId) ?? meaningById.get(o.messageId);
      if (!h) return []; // filtered out, or deleted since it was embedded
      return [
        {
          conversation: view(h.conversation),
          messageId: h.messageId,
          role: h.role,
          ts: h.ts,
          model: h.model,
          snippet: h.snippet,
          position: h.position,
          via: o.via,
        },
      ];
    });
    return {
      hits: capPerConversation(hits, 3, 60),
      conversations: withMessages(this.history.searchTitles(query, filter)),
      meaning,
    };
  }
}
