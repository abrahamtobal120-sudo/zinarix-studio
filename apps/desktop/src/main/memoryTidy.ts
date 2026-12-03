import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { MemoryTidyState } from '../shared/api.js';
import {
  applyTidy,
  parseTidy,
  stillValid,
  tidyDue,
  tidyPrompt,
  tidyRules,
} from '../shared/memoryTidy.js';
import type { TidyMemory, TidyProposal } from '../shared/memoryTidy.js';

/** What MemoryTidy needs from Knowledge. */
export interface TidyKnowledge {
  memories(project?: string, all?: boolean): TidyMemory[];
  applyMemoryChanges(
    remove: readonly string[],
    update: readonly { id: string; text: string }[],
  ): Promise<{ removed: number; updated: number }>;
}

/**
 * A model call that looks for what the rules miss. `manual`: the user pressed the button
 * (any model may be used); automatic runs only use a model on this PC (free, nothing sent).
 * Returns null when there is no model for that case.
 */
export type TidyAsk = (
  req: { system: string; user: string; signal: AbortSignal },
  manual: boolean,
) => Promise<{ text: string; model?: string; cost?: number } | null>;

interface TidyFile {
  version: 1;
  auto: boolean;
  lastRun?: number;
  lastModel?: string;
  lastCost?: number;
  proposals: TidyProposal[];
  /** Fingerprints of proposals the user said no to: never proposed again. */
  dismissed: string[];
}

const MAX_DISMISSED = 1000;
/** How often the night check runs. */
const CHECK_EVERY = 30 * 60_000;

/**
 * 2.4a: tidies the memories at night or when the app closes and keeps the proposals until the
 * user approves or dismisses them (Settings › Memories). Nothing changes without approval.
 */
export class MemoryTidy {
  private data?: TidyFile;
  private running?: Promise<MemoryTidyState>;
  private timer?: NodeJS.Timeout;
  private abort?: AbortController;
  private lastError?: string;
  /** Told when the state changes; `fresh` counts proposals new since the last run. */
  onChange?: (state: MemoryTidyState, fresh: number) => void;

  constructor(
    private readonly dir: string,
    private readonly knowledge: TidyKnowledge,
    private readonly opts: {
      exists: (folder: string) => boolean;
      ask?: TidyAsk;
      lang?: () => 'es' | 'en';
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  private file(): TidyFile {
    if (this.data) return this.data;
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, 'memory-tidy.json'), 'utf8')) as TidyFile;
      this.data = {
        version: 1,
        auto: raw.auto !== false,
        ...(typeof raw.lastRun === 'number' ? { lastRun: raw.lastRun } : {}),
        ...(typeof raw.lastModel === 'string' ? { lastModel: raw.lastModel } : {}),
        ...(typeof raw.lastCost === 'number' ? { lastCost: raw.lastCost } : {}),
        proposals: Array.isArray(raw.proposals) ? raw.proposals : [],
        dismissed: Array.isArray(raw.dismissed) ? raw.dismissed.map(String) : [],
      };
    } catch {
      this.data = { version: 1, auto: true, proposals: [], dismissed: [] };
    }
    return this.data;
  }

  /** Written synchronously and atomically: it also runs while the app is closing. */
  private save(): void {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, 'memory-tidy.json');
    writeFileSync(`${path}.tmp`, JSON.stringify(this.file(), null, 1));
    renameSync(`${path}.tmp`, path);
  }

  state(): MemoryTidyState {
    const f = this.file();
    // Drop proposals whose memories changed or went away meanwhile.
    const valid = stillValid(f.proposals, this.knowledge.memories(undefined, true));
    if (valid.length !== f.proposals.length) {
      f.proposals = valid;
      this.save();
    }
    return {
      auto: f.auto,
      running: !!this.running,
      ...(f.lastRun ? { lastRun: f.lastRun } : {}),
      ...(f.lastModel ? { lastModel: f.lastModel } : {}),
      ...(f.lastCost ? { lastCost: f.lastCost } : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
      proposals: f.proposals,
    };
  }

  private notify(fresh = 0): void {
    this.onChange?.(this.state(), fresh);
  }

  /** Puts the new proposals in the list (keeping older valid ones), minus the dismissed. */
  private store(found: TidyProposal[], model?: string, cost?: number): number {
    const f = this.file();
    const items = this.knowledge.memories(undefined, true);
    const dismissed = new Set(f.dismissed);
    const known = new Set(f.proposals.map((p) => p.id));
    const kept = stillValid(f.proposals, items);
    const taken = new Set(kept.flatMap((p) => p.items.map((i) => i.id)));
    let fresh = 0;
    for (const p of found) {
      if (dismissed.has(p.id) || known.has(p.id)) continue;
      // A memory already in a pending proposal is not proposed twice.
      if (p.items.some((i) => taken.has(i.id))) continue;
      kept.push(p);
      for (const i of p.items) taken.add(i.id);
      fresh++;
    }
    f.proposals = kept;
    f.lastRun = this.now();
    if (model) f.lastModel = model;
    else delete f.lastModel;
    if (cost) f.lastCost = cost;
    else delete f.lastCost;
    this.save();
    return fresh;
  }

  /** The rules only, synchronously: what runs while the app closes (no model, no waiting). */
  runRules(): number {
    const items = this.knowledge.memories(undefined, true);
    const fresh = this.store(tidyRules(items, { now: this.now(), exists: this.opts.exists }));
    this.notify(fresh);
    return fresh;
  }

  /**
   * A full run: the rules and then, when there is one, a model for what they miss.
   * `manual`: the user asked (any model); else only a model on this PC.
   */
  run(manual = false): Promise<MemoryTidyState> {
    if (this.running) return this.running;
    this.running = (async () => {
      this.lastError = undefined;
      this.abort = new AbortController();
      this.notify();
      try {
        const items = this.knowledge.memories(undefined, true);
        const found = tidyRules(items, { now: this.now(), exists: this.opts.exists });
        let model: string | undefined;
        let cost: number | undefined;
        const pending = this.file().proposals.flatMap((p) => p.items.map((i) => i.id));
        // The model does not see what the rules already decided: the memories in a proposal
        // and the newer ones that won a contradiction.
        const winners = found.flatMap((p) =>
          p.reason === 'contradiction' && p.detail ? [p.detail] : [],
        );
        const skip = new Set([
          ...found.flatMap((p) => p.items.map((i) => i.id)),
          ...pending,
          ...winners,
        ]);
        const prompt = this.opts.ask ? tidyPrompt(items, skip, this.opts.lang?.() ?? 'es') : null;
        if (prompt && this.opts.ask) {
          try {
            const r = await this.opts.ask(
              {
                ...prompt,
                signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(5 * 60_000)]),
              },
              manual,
            );
            if (r) {
              found.push(...parseTidy(r.text, items, skip));
              model = r.model;
              cost = r.cost;
            }
          } catch (e) {
            // The rules' proposals still count; the error is shown next to them.
            this.lastError = e instanceof Error ? e.message : String(e);
          }
        }
        const fresh = this.store(found, model, cost);
        this.running = undefined;
        this.notify(fresh);
        return this.state();
      } finally {
        this.running = undefined;
        this.abort = undefined;
      }
    })();
    return this.running;
  }

  /** Approves proposals (with the text the user edited, by proposal id). */
  async apply(
    ids: readonly string[],
    edits: Readonly<Record<string, string>> = {},
  ): Promise<{ applied: number; skipped: number; removed: number; updated: number }> {
    const f = this.file();
    const want = new Set(ids);
    const accepted = f.proposals.filter((p) => want.has(p.id));
    const changes = applyTidy(this.knowledge.memories(undefined, true), accepted, edits);
    const r = await this.knowledge.applyMemoryChanges(changes.remove, changes.update);
    const done = new Set([...changes.applied, ...changes.skipped]);
    f.proposals = f.proposals.filter((p) => !done.has(p.id));
    this.save();
    this.notify();
    return { applied: changes.applied.length, skipped: changes.skipped.length, ...r };
  }

  /** Says no to proposals: they leave the list and are not proposed again. */
  dismiss(ids: readonly string[]): void {
    const f = this.file();
    const want = new Set(ids);
    for (const p of f.proposals) if (want.has(p.id)) f.dismissed.push(p.id);
    f.dismissed = [...new Set(f.dismissed)].slice(-MAX_DISMISSED);
    f.proposals = f.proposals.filter((p) => !want.has(p.id));
    this.save();
    this.notify();
  }

  setAuto(on: boolean): void {
    this.file().auto = on;
    this.save();
    this.notify();
  }

  /** Starts the night check (every 30 min: runs when it is night and none ran today). */
  start(): void {
    if (this.timer) return;
    const tick = () => {
      if (!this.file().auto || this.running) return;
      if (!this.knowledge.memories(undefined, true).length) return;
      if (tidyDue(this.now(), this.file().lastRun)) void this.run(false).catch(() => {});
    };
    this.timer = setInterval(tick, CHECK_EVERY);
    this.timer.unref?.();
    tick();
  }

  /** The app is closing: a quick rules-only run when one is due, then stop. */
  closing(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    try {
      const f = this.file();
      if (
        f.auto &&
        this.knowledge.memories(undefined, true).length > 0 &&
        tidyDue(this.now(), f.lastRun, true)
      )
        this.runRules();
    } catch (e) {
      console.error('[memoryTidy]', e);
    }
  }
}
