/**
 * 4.1c: elicitation and sampling of MCP servers.
 *
 * The servers' requests wait here until a window answers them (the first one wins; the others
 * close their dialog). Sampling needs the user's permission (once, or always for that server)
 * and is paid from a daily budget per server; local models are free and in 100 % local mode
 * the only ones allowed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ChatMessage, ContentPart } from '@omni/shared';
import {
  budgetDay,
  parseElicitSchema,
  parseSampling,
  pickSamplingModel,
  samplingStopReason,
  samplingView,
  validateElicit,
  type McpAskAnswer,
  type McpAskView,
  type McpSamplingStatus,
  type SamplingCandidate,
  type SamplingRequest,
} from '../shared/mcpAsk.js';

/** A JSON-RPC error the connection sends back to the server as is. */
export class McpRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface McpAskDeps {
  /** Models that may answer a sampling request. */
  candidates(): Promise<SamplingCandidate[]>;
  /** One AI call without tools. */
  complete(req: {
    model: string;
    messages: ChatMessage[];
    maxTokens: number;
    temperature?: number;
    signal: AbortSignal;
  }): Promise<{ text: string; model: string; usd: number; stop: string }>;
  localOnly(): boolean;
  /** Sampling settings: the model to use ('' = choose), daily budget (US$), token cap. */
  settings(): { model: string; budget: number; maxTokens: number };
}

/** Who asks: the connection id and, for a project's server, its project. */
export interface AskOrigin {
  /** Grant / budget key ("global:name" or "project:name@root"). */
  key: string;
  /** The server's name for the user. */
  server: string;
}

/** How long a question waits for the user before it is cancelled. */
const ASK_TIMEOUT = 10 * 60_000;
const SAMPLE_TIMEOUT = 5 * 60_000;

interface Pending {
  view: McpAskView;
  answer: (a: McpAskAnswer | null) => void;
}

interface Saved {
  always: string[];
  spend: Record<string, { day: string; usd: number }>;
}

export class McpAsks {
  private readonly pend = new Map<string, Pending>();
  private readonly askListeners = new Set<(v: McpAskView) => void>();
  private readonly doneListeners = new Set<(id: string, how: 'answered' | 'cancelled') => void>();
  private readonly noticeListeners = new Set<(server: string, text: string) => void>();
  private saved: Saved;
  private readonly file: string;

  constructor(
    dir: string,
    private readonly deps: McpAskDeps,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.file = join(dir, 'mcp-sampling.json');
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Saved>;
      this.saved = {
        always: Array.isArray(j.always) ? j.always.filter((x) => typeof x === 'string') : [],
        spend: j.spend && typeof j.spend === 'object' ? j.spend : {},
      };
    } catch {
      this.saved = { always: [], spend: {} };
    }
  }

  onAsk(fn: (v: McpAskView) => void): () => void {
    this.askListeners.add(fn);
    return () => this.askListeners.delete(fn);
  }
  onDone(fn: (id: string, how: 'answered' | 'cancelled') => void): () => void {
    this.doneListeners.add(fn);
    return () => this.doneListeners.delete(fn);
  }
  /** Something the user should know (a sampling refused for the budget, a failed call). */
  onNotice(fn: (server: string, text: string) => void): () => void {
    this.noticeListeners.add(fn);
    return () => this.noticeListeners.delete(fn);
  }
  private notice(server: string, text: string): void {
    for (const fn of this.noticeListeners) fn(server, text);
  }

  /** The questions still waiting (a window opened later shows them too). */
  pending(): McpAskView[] {
    return [...this.pend.values()].map((p) => p.view);
  }

  /** A window answers. False when the question is gone (another window answered it). */
  respond(id: string, answer: McpAskAnswer): boolean {
    const p = this.pend.get(id);
    if (!p || p.view.kind !== answer.kind) return false;
    p.answer(answer);
    return true;
  }

  /** Shows a question and waits for the answer (null = cancelled, timed out or gone). */
  private ask(view: McpAskView, signal?: AbortSignal): Promise<McpAskAnswer | null> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve(null);
      const finish = (a: McpAskAnswer | null, how: 'answered' | 'cancelled') => {
        if (!this.pend.delete(view.id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        for (const fn of this.doneListeners) fn(view.id, how);
        resolve(a);
      };
      const onAbort = () => finish(null, 'cancelled');
      this.pend.set(view.id, { view, answer: (a) => finish(a, a ? 'answered' : 'cancelled') });
      const timer = setTimeout(() => finish(null, 'cancelled'), ASK_TIMEOUT);
      signal?.addEventListener('abort', onAbort, { once: true });
      for (const fn of this.askListeners) fn(view);
    });
  }

  // ------------------------------------------------------------ elicitation

  /** elicitation/create → { action, content? } */
  async elicit(
    from: AskOrigin,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<{ action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }> {
    const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
    if (p.mode !== undefined && p.mode !== 'form')
      throw new McpRpcError(-32602, `Elicitation mode "${String(p.mode)}" is not supported`);
    const message = typeof p.message === 'string' ? p.message.slice(0, 4000) : '';
    const parsed = parseElicitSchema(p.requestedSchema);
    if ('error' in parsed)
      throw new McpRpcError(-32602, `Invalid requestedSchema: ${parsed.error}`);
    const answer = await this.ask(
      {
        id: randomUUID(),
        kind: 'elicit',
        server: from.server,
        message,
        fields: parsed.fields,
        at: this.now().getTime(),
      },
      signal,
    );
    if (!answer || answer.kind !== 'elicit') return { action: 'cancel' };
    if (answer.action !== 'accept')
      return { action: answer.action === 'decline' ? 'decline' : 'cancel' };
    // Checked again here: the renderer is not trusted to have done it.
    const v = validateElicit(parsed.fields, answer.content);
    if (Object.keys(v.errors).length) return { action: 'cancel' };
    return { action: 'accept', content: v.content };
  }

  // ------------------------------------------------------------ sampling

  private spentToday(key: string): number {
    const s = this.saved.spend[key];
    return s && s.day === budgetDay(this.now()) ? s.usd : 0;
  }

  private save(): void {
    try {
      writeFileSync(this.file, JSON.stringify(this.saved, null, 2), 'utf8');
    } catch {
      // not saved: the grant / spend lives until the app closes
    }
  }

  status(key: string): McpSamplingStatus {
    return {
      always: this.saved.always.includes(key),
      spent: this.spentToday(key),
      budget: this.deps.settings().budget,
    };
  }

  /** Settings → MCP: stop allowing a server's sampling without asking. */
  revoke(key: string): void {
    this.saved.always = this.saved.always.filter((k) => k !== key);
    this.save();
  }

  /** sampling/createMessage → { role, content, model, stopReason } */
  async sample(
    from: AskOrigin,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<{
    role: 'assistant';
    content: { type: 'text'; text: string };
    model: string;
    stopReason: string;
  }> {
    const req = parseSampling(params);
    if ('error' in req) throw new McpRpcError(-32602, `Invalid sampling request: ${req.error}`);
    const settings = this.deps.settings();
    const localOnly = this.deps.localOnly();
    const all = await this.deps.candidates().catch(() => [] as SamplingCandidate[]);
    const allowed = all.filter((c) => !c.cli && (!localOnly || c.local));
    let model = pickSamplingModel(req, allowed, { preferred: settings.model, localOnly });
    if (!model) {
      this.notice(from.server, 'none');
      throw new McpRpcError(-1, 'No AI model is available to answer');
    }
    const isLocal = (ref: string) => allowed.some((c) => c.ref === ref && c.local);
    const budget = settings.budget;
    const overBudget = () => this.spentToday(from.key) >= budget;
    if (!isLocal(model) && overBudget()) {
      // A local model still answers for free; else the server is told no.
      const local = pickSamplingModel(
        req,
        allowed.filter((c) => c.local),
        { localOnly: true },
      );
      if (!local) {
        this.notice(from.server, 'budget');
        throw new McpRpcError(-1, 'The sampling budget for today is used up');
      }
      model = local;
    }
    if (!this.saved.always.includes(from.key)) {
      // Over budget only the free (local) models are offered.
      const offered = allowed
        .filter((c) => !overBudget() || c.local)
        .slice(0, 60)
        .map((c) => ({ ref: c.ref, local: Boolean(c.local) }));
      const answer = await this.ask(
        {
          id: randomUUID(),
          kind: 'sampling',
          server: from.server,
          ...(req.system ? { system: req.system.slice(0, 4000) } : {}),
          messages: samplingView(req),
          maxTokens: Math.min(req.maxTokens, settings.maxTokens),
          model,
          models: offered,
          hints: req.hints,
          spent: this.spentToday(from.key),
          budget,
          localOnly,
          at: this.now().getTime(),
        },
        signal,
      );
      if (!answer || answer.kind !== 'sampling' || answer.allow === 'no')
        throw new McpRpcError(-1, 'User rejected sampling request');
      // Only a model the dialog offered (a window cannot slip in another one).
      if (answer.model && offered.some((c) => c.ref === answer.model)) model = answer.model;
      if (!isLocal(model) && overBudget())
        throw new McpRpcError(-1, 'The sampling budget for today is used up');
      if (answer.allow === 'always' && !this.saved.always.includes(from.key)) {
        this.saved.always.push(from.key);
        this.save();
      }
    }
    const r = await this.deps
      .complete({
        model,
        messages: toCoreMessages(req),
        maxTokens: Math.max(1, Math.min(req.maxTokens, settings.maxTokens)),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        signal: AbortSignal.any([AbortSignal.timeout(SAMPLE_TIMEOUT), ...(signal ? [signal] : [])]),
      })
      .catch((e: unknown) => {
        throw new McpRpcError(
          -1,
          `The model failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      });
    if (r.usd > 0) {
      const day = budgetDay(this.now());
      const s = this.saved.spend[from.key];
      this.saved.spend[from.key] = { day, usd: (s?.day === day ? s.usd : 0) + r.usd };
      this.save();
    }
    let text = r.text;
    let stopReason = samplingStopReason(r.stop);
    for (const s of req.stop ?? []) {
      const i = text.indexOf(s);
      if (i >= 0) {
        text = text.slice(0, i);
        stopReason = 'stopSequence';
      }
    }
    return {
      role: 'assistant',
      content: { type: 'text', text },
      model: r.model || model,
      stopReason,
    };
  }
}

/** The request as core messages (audio is named: the core does not take it here). */
export function toCoreMessages(req: SamplingRequest): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (req.system) out.push({ role: 'system', content: req.system });
  for (const m of req.messages) {
    const note = m.audio ? `[${m.audio} audio clip(s) not included]` : '';
    if (m.role === 'assistant') {
      const text = m.parts
        .map((p) => (p.type === 'text' ? p.text : '[image]'))
        .concat(note ? [note] : [])
        .join('\n');
      out.push({ role: 'assistant', content: text });
      continue;
    }
    const parts: ContentPart[] = m.parts.map((p) =>
      p.type === 'text' ? p : { type: 'image', mediaType: p.mediaType, data: p.data },
    );
    if (note) parts.push({ type: 'text', text: note });
    out.push({
      role: 'user',
      content: parts.every((p) => p.type === 'text')
        ? parts.map((p) => (p as { text: string }).text).join('\n')
        : parts,
    });
  }
  return out;
}
