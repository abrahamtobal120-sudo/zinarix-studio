import { OmniError, setLocale } from '@omni/shared';
import type {
  CatalogEntry,
  ChatChunk,
  ChatMessage,
  ChatRequest,
  ContentPart,
  ModelInfo,
} from '@omni/shared';
import { createLogger, redactWithReport } from '@omni/security';
import type { Logger } from '@omni/security';
import { getAdapter, isAdapterImplemented } from '@omni/providers';
import type { ConnectionTest, FetchLike, ProviderConfig } from '@omni/providers';
import {
  assertSecureTransport,
  baseUrlOverrideIssue,
  configIssues,
  isLocalProvider,
  loadCatalog,
  resolveBaseUrl,
  resolveParams,
} from './catalog.js';
import type { LoadedCatalog } from './catalog.js';
import { loadConfig, saveConfig } from './config.js';
import type { OmniConfig, Role } from './config.js';
import { openDb } from './db.js';
import type { Db } from './db.js';
import { History } from './history.js';
import { ModelService } from './models.js';
import { ensureHome, omniPaths } from './paths.js';
import type { OmniPaths } from './paths.js';
import {
  audit,
  cacheRates,
  computeCost,
  estimateInputTokens,
  estimateTokens,
  periodStart,
  recordUsage,
  spend,
} from './usage.js';
import type { Price } from './usage.js';
import { EnvStore, FileVault, KeychainStore, Vault } from './vault.js';
import {
  autoReasonText,
  chooseModel,
  diffAutoRules,
  isAutoModel,
  normalizeAutoRules,
} from './autoRouter.js';
import type { AutoBudget, AutoCandidate, AutoDecision, AutoRules, AutoTask } from './autoRouter.js';

/**
 * Providers without `supports.fim` in the catalog whose completions endpoint is still worth
 * one try per model: Ollama accepts a suffix only for models with an insert template.
 */
const FIM_PROBE_PROVIDERS = new Set(['ollama']);
/** HTTP answers that mean "this model or endpoint has no fill-in-the-middle". */
const FIM_REFUSED_STATUS = new Set([400, 404, 405, 422, 501]);

/** How long a local provider (Ollama, LM Studio…) may take to start answering. */
export const LOCAL_TIMEOUT_MS = 10 * 60_000;

export interface OmniOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
  askPassword?: () => Promise<string>;
  logger?: Logger;
  timeoutMs?: number;
}

export interface ModelRef {
  provider: string;
  model: string;
}

/** Events yielded by OmniCore.stream: normalized provider chunks plus core metadata. */
export type OmniEvent =
  | ChatChunk
  | { type: 'start'; provider: string; model: string }
  | { type: 'notice'; message: string; kind: 'redaction' | 'fallback' | 'budget' | 'auto' }
  | {
      type: 'cost';
      usd: number | null;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    };

export interface StreamRequest extends Omit<ChatRequest, 'model'> {
  /** "provider/model"; defaults to the role assignment or the default model. */
  model?: string;
  role?: Role;
  project?: string;
  /** Disable the configured fallback chain for this call. */
  noFallback?: boolean;
}

/** One "Auto" decision as it was logged (newest first in OmniCore.autoLog). */
export interface AutoLogEntry {
  ts: number;
  ref: string;
  role: string;
  kind: AutoDecision['kind'];
  tier: AutoDecision['tier'];
  why: string[];
  candidates: number;
  reason: string;
}

/** What "Auto" needs to know about a request: its last user message, pictures and size. */
export function autoTaskOf(req: Pick<ChatRequest, 'messages' | 'tools'>): AutoTask {
  const last = [...req.messages].reverse().find((m) => m.role === 'user');
  let text = '';
  let images = 0;
  if (last && last.role === 'user') {
    if (typeof last.content === 'string') text = last.content;
    else
      for (const p of last.content) {
        if (p.type === 'text') text += p.text;
        else if (p.type === 'image') images++;
      }
  }
  return {
    text,
    images,
    needTools: Boolean(req.tools?.length),
    contextTokens: estimateInputTokens(req.messages, req.tools),
  };
}

export function parseModelRef(spec: string): ModelRef {
  const i = spec.indexOf('/');
  if (i <= 0 || i === spec.length - 1)
    throw new OmniError('config', `expected <provider>/<model>, got "${spec}"`);
  return { provider: spec.slice(0, i), model: spec.slice(i + 1) };
}

/**
 * The editor-independent AI core shared by the desktop app, the web server and the CLI.
 * It owns configuration, the catalog, the key vault, model discovery, routing with
 * fallback, budgets, secret redaction, usage accounting and history.
 */
export class OmniCore {
  readonly paths: OmniPaths;
  config: OmniConfig;
  catalog: LoadedCatalog;
  readonly db: Db;
  readonly vault: Vault;
  readonly models: ModelService;
  readonly history: History;
  readonly logger: Logger;
  private readonly fetchImpl?: FetchLike;
  private readonly timeoutMs?: number;

  private constructor(opts: OmniOptions) {
    const env = opts.env ?? process.env;
    this.paths = omniPaths(opts.home);
    ensureHome(this.paths);
    this.config = loadConfig(this.paths.config);
    if (this.config.locale) setLocale(this.config.locale);
    this.catalog = loadCatalog(this.paths, this.config);
    this.logger =
      opts.logger ??
      createLogger({
        file: this.paths.logFile,
        level: env.OMNI_DEBUG ? 'debug' : 'info',
        stderr: env.OMNI_DEBUG === '1',
      });
    for (const issue of this.catalog.rejected)
      this.logger.warn('config.json entry ignored', { issue });
    this.db = openDb(this.paths.db);
    this.vault = new Vault(
      new EnvStore(this.catalog.providers, env),
      new KeychainStore(env.OMNI_KEYCHAIN_SERVICE ?? 'omnicode', env),
      new FileVault(this.paths.vault, opts.askPassword ?? (async () => ''), env),
    );
    this.models = new ModelService(this.db, () => this.config.modelCacheTtlHours * 3600_000);
    this.history = new History(this.db);
    this.fetchImpl = opts.fetch;
    this.timeoutMs = opts.timeoutMs;
  }

  static open(opts: OmniOptions = {}): OmniCore {
    return new OmniCore(opts);
  }

  close(): void {
    this.db.close();
  }

  saveConfig(next: OmniConfig = this.config): void {
    const issues = configIssues(next, this.catalog.catalog);
    if (issues.length) throw new OmniError('config', issues.join('; '));
    this.config = next;
    saveConfig(this.paths.config, next);
    this.catalog = loadCatalog(this.paths, next);
  }

  // ---------------- Providers ----------------

  providers(): CatalogEntry[] {
    return [...this.catalog.providers.values()];
  }

  provider(id: string): CatalogEntry {
    const p = this.catalog.providers.get(id);
    if (!p) throw new OmniError('config', `unknown provider "${id}"`);
    return p;
  }

  needsKey(entry: CatalogEntry): boolean {
    return entry.auth.type !== 'none' && !entry.auth.optional;
  }

  /** Providers usable right now: a key is available, or it is keyless and was added by the user. */
  async connectedProviders(): Promise<{ id: string; store: string }[]> {
    const withKeys = await this.vault.list();
    const out = new Map(
      withKeys
        .filter((k) => this.catalog.providers.has(k.id))
        .map((k) => [k.id, k.store as string]),
    );
    for (const id of Object.keys(this.config.providers)) {
      const entry = this.catalog.providers.get(id);
      if (entry && !this.needsKey(entry) && !out.has(id)) out.set(id, 'none');
    }
    return [...out].map(([id, store]) => ({ id, store }));
  }

  async providerConfig(id: string): Promise<ProviderConfig> {
    const entry = this.provider(id);
    const userCfg = this.config.providers[id];
    // A baseUrl override of a signed provider must not send its key to another domain.
    const signed = this.catalog.catalog.providers.some((p) => p.id === id);
    const overrideIssue =
      signed && userCfg?.baseUrl ? baseUrlOverrideIssue(entry, userCfg.baseUrl) : undefined;
    if (overrideIssue)
      throw new OmniError('config', `providers.${id}.baseUrl: ${overrideIssue}`, {
        provider: id,
        retryable: false,
      });
    const baseUrl = resolveBaseUrl(entry, userCfg?.params ?? {}, userCfg?.baseUrl);
    if (this.config.privacy.localOnly && !isLocalProvider(entry, baseUrl)) {
      throw new OmniError('privacy', `${entry.name} is a cloud provider`);
    }
    if (!isAdapterImplemented(entry.adapter)) {
      throw new OmniError(
        'unsupported',
        `${entry.name} uses the "${entry.adapter}" adapter, planned for Phase 3`,
      );
    }
    // Keyless providers (Ollama, local servers) must not prompt for the file vault's master
    // password; an optional key is still read from there if the user stored it in the file.
    const key = await this.vault.get(id, {
      unlockFile: this.needsKey(entry) || userCfg?.keyStore === 'file',
    });
    if (!key && this.needsKey(entry)) {
      throw new OmniError('auth', `no API key for ${id}: run \`omni auth add ${id}\``, {
        provider: id,
        retryable: false,
      });
    }
    if (key || Object.keys(userCfg?.headers ?? {}).length) assertSecureTransport(id, baseUrl);
    return {
      entry,
      baseUrl,
      params: resolveParams(entry, userCfg?.params ?? {}),
      apiKey: key?.secret,
      extraHeaders: userCfg?.headers,
      fetch: this.fetchImpl,
      logger: this.logger,
      // A model running on this computer may take minutes to load and read the prompt
      // before its first token: the 60 s that suit a cloud API would cut every request.
      timeoutMs: this.timeoutMs ?? (entry.category === 'local' ? LOCAL_TIMEOUT_MS : undefined),
    };
  }

  async testConnection(id: string): Promise<ConnectionTest> {
    const cfg = await this.providerConfig(id);
    const result = await getAdapter(cfg.entry.adapter).testConnection(cfg);
    audit(this.db, 'test_connection', { provider: id, detail: { ok: result.ok } });
    return result;
  }

  // ---------------- Routing ----------------

  resolveModel(spec?: string, role: Role = 'chat'): ModelRef {
    const chosen = spec ?? this.config.roles[role] ?? this.config.defaultModel;
    if (!chosen)
      throw new OmniError('config', 'no model selected: use `omni use <provider>/<model>` or -m');
    if (isAutoModel(chosen))
      throw new OmniError('config', '"auto" is chosen per request (routeAuto), not resolved alone');
    return parseModelRef(chosen);
  }

  // ---------------- Auto (Fase 1.5a) ----------------

  /** Connected models "Auto" may pick, cached a few minutes (listing asks every provider). */
  private autoPool?: { at: number; list: AutoCandidate[] };

  async autoCandidates(fresh = false): Promise<AutoCandidate[]> {
    if (!fresh && this.autoPool && Date.now() - this.autoPool.at < 5 * 60_000)
      return this.autoPool.list;
    const list: AutoCandidate[] = [];
    for (const p of await this.connectedProviders().catch(() => [])) {
      try {
        const cfg = await this.providerConfig(p.id);
        const local =
          cfg.entry.category === 'local' ||
          (!cfg.apiKey && isLocalProvider(cfg.entry, cfg.baseUrl));
        const cli = cfg.entry.adapter === 'cli-agent';
        const listed = await this.models.list({ ...cfg, maxRetries: 0, timeoutMs: 8000 });
        // Not answering now and never listed before (a local runtime that is off): skip it.
        if (listed.error && !listed.cached) continue;
        const models: ModelInfo[] = listed.models;
        const rows = models.length
          ? models
              .filter((m) => m.kind === 'chat')
              .map((m) => ({
                id: m.id,
                inputPrice: m.inputPrice,
                outputPrice: m.outputPrice,
                context: m.context,
                tools: m.capabilities.tools,
                vision: m.capabilities.vision,
              }))
          : cfg.entry.fallbackModels.map((m) => ({
              id: m.id,
              inputPrice: m.inputPrice ?? null,
              outputPrice: m.outputPrice ?? null,
              context: m.context ?? null,
              tools: m.tools ?? null,
              vision: m.vision ?? null,
            }));
        for (const m of rows) {
          const price = this.price({ provider: p.id, model: m.id });
          list.push({
            ref: `${p.id}/${m.id}`,
            inputPrice: price?.input ?? m.inputPrice,
            outputPrice: price?.output ?? m.outputPrice,
            context: m.context,
            tools: m.tools,
            vision: m.vision,
            ...(local ? { local: true } : {}),
            ...(cli ? { cli: true } : {}),
          });
        }
      } catch {
        // provider not usable now (no key, blocked by the 100 % local profile…): left out
      }
    }
    this.autoPool = { at: Date.now(), list };
    return list;
  }

  /** Budget state for "Auto": tight at 80 %, blocked when used up with hardStop. */
  autoBudget(): AutoBudget {
    const tightProviders: string[] = [];
    const blocked: string[] = [];
    let tight = false;
    for (const [key, b] of Object.entries(this.config.budgets)) {
      for (const period of ['daily', 'monthly'] as const) {
        const limit = b[period];
        if (!limit) continue;
        const used = spend(
          this.db,
          periodStart(period === 'daily' ? 'day' : 'month'),
          key === '*' ? undefined : key,
        );
        if (used < limit * 0.8) continue;
        if (key === '*') tight = true;
        else if (used >= limit && b.hardStop) blocked.push(key);
        else tightProviders.push(key);
      }
    }
    return { tight, tightProviders, blocked };
  }

  /**
   * "Auto": classifies the request, picks a connected model for it (price tier, capabilities,
   * budget) and logs why (audit event "auto_route", read back with autoLog). The configured
   * non-auto model of the role, if any, is the fallback when nothing fits.
   */
  async routeAuto(task: AutoTask, role: Role = 'chat'): Promise<AutoDecision & { reason: string }> {
    const { reason, ...d } = await this.autoPreview(task, role);
    const { provider, model } = parseModelRef(d.ref);
    audit(this.db, 'auto_route', {
      provider,
      model,
      detail: {
        role,
        kind: d.kind,
        tier: d.tier,
        why: d.why,
        candidates: d.candidates,
        alternates: d.alternates,
        reason,
      },
    });
    this.logger.info('auto route', { ref: d.ref, kind: d.kind, why: d.why });
    return { ...d, reason };
  }

  /** Fase 1.5b: the rules of "Auto", complete (the config keeps only what differs). */
  autoRules(): AutoRules {
    return normalizeAutoRules(this.config.autoRules as Partial<AutoRules> | undefined);
  }

  /** Saves the rules of "Auto" (only the changes from the defaults; null = defaults). */
  setAutoRules(rules: Partial<AutoRules> | null): AutoRules {
    const full = normalizeAutoRules(rules);
    const diff = diffAutoRules(full);
    const { autoRules: _old, ...rest } = this.config;
    this.saveConfig(Object.keys(diff).length ? { ...rest, autoRules: diff } : rest);
    return full;
  }

  /**
   * What "Auto" would pick for a task now, with its reasons, without logging it (the rules
   * screen tries a request with it). `rules` tries unsaved rules.
   */
  async autoPreview(
    task: AutoTask,
    role: Role = 'chat',
    rules?: Partial<AutoRules>,
  ): Promise<AutoDecision & { reason: string }> {
    const configured = [this.config.roles[role], this.config.defaultModel].find(
      (m): m is string => Boolean(m) && !isAutoModel(m),
    );
    let d: AutoDecision;
    try {
      d = chooseModel(task, await this.autoCandidates(), {
        budget: this.autoBudget(),
        rules: rules ? normalizeAutoRules(rules) : this.autoRules(),
        ...(configured ? { fallback: configured } : {}),
      });
    } catch (e) {
      throw new OmniError('config', (e as Error).message, { retryable: false });
    }
    return { ...d, reason: autoReasonText(d, this.config.locale ?? 'es') };
  }

  /** The latest "Auto" decisions with their reasons, newest first. */
  autoLog(limit = 50): AutoLogEntry[] {
    const rows = this.db
      .prepare(
        "SELECT ts, provider, model, detail_json FROM audit WHERE event = 'auto_route' ORDER BY id DESC LIMIT ?",
      )
      .all(limit) as {
      ts: number;
      provider: string;
      model: string;
      detail_json: string | null;
    }[];
    return rows.map((r) => {
      const d = (r.detail_json ? JSON.parse(r.detail_json) : {}) as Partial<AutoLogEntry>;
      return {
        ts: r.ts,
        ref: `${r.provider}/${r.model}`,
        role: d.role ?? 'chat',
        kind: d.kind ?? 'question',
        tier: d.tier ?? 'cheap',
        why: d.why ?? [],
        candidates: d.candidates ?? 0,
        reason: d.reason ?? '',
      };
    });
  }

  price(ref: ModelRef): Price | undefined {
    const override = this.config.prices[`${ref.provider}/${ref.model}`];
    if (override) return override;
    const info = this.models.find(ref.provider, ref.model);
    const cat = this.catalog.providers
      .get(ref.provider)
      ?.fallbackModels.find((m) => m.id === ref.model);
    const input = info?.inputPrice ?? cat?.inputPrice;
    const output = info?.outputPrice ?? cat?.outputPrice;
    if (input == null || output == null) return undefined;
    return {
      input,
      output,
      ...(cat?.cachedInputPrice != null ? { cachedInput: cat.cachedInputPrice } : {}),
      ...(cat?.cacheWritePrice != null ? { cacheWrite: cat.cacheWritePrice } : {}),
    };
  }

  private cost(
    ref: ModelRef,
    usage: {
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      cacheWriteTokens: number;
    },
  ): number | null {
    const adapter = this.catalog.providers.get(ref.provider)?.adapter ?? 'openai-compatible';
    return computeCost(this.price(ref), usage.inputTokens, usage.outputTokens, usage.cachedTokens, {
      cacheWrite: usage.cacheWriteTokens,
      rates: cacheRates(adapter, ref.model),
    });
  }

  /** Budgets (provider-specific and "*") that apply to a provider. */
  private budgetsFor(provider: string) {
    return [provider, '*']
      .map((key) => ({ key, b: this.config.budgets[key] }))
      .filter((x) => x.b && (x.b.daily || x.b.monthly));
  }

  /**
   * Throws when a hard budget is exhausted; returns warnings at >= 80 %.
   *
   * `unpriced` names a cloud model whose price is unknown. Its spend would be recorded as
   * nothing, so a budget could never stop it: with hardStop the request is refused (the
   * user can add the price under `prices` in config.json or turn hardStop off); without
   * hardStop it only warns. Local providers are free and never count as unpriced.
   */
  checkBudget(provider: string, unpriced?: string): string[] {
    const notices: string[] = [];
    if (unpriced) {
      for (const { key, b } of this.budgetsFor(provider)) {
        const msg = `${unpriced} has no known price, so the "${key}" budget cannot track it; add it under "prices" in config.json`;
        if (b!.hardStop)
          throw new OmniError('budget', `${msg} or disable hardStop`, { retryable: false });
        notices.push(msg);
      }
    }
    for (const key of [provider, '*']) {
      const b = this.config.budgets[key];
      if (!b) continue;
      for (const period of ['daily', 'monthly'] as const) {
        const limit = b[period];
        if (!limit) continue;
        const used = spend(
          this.db,
          periodStart(period === 'daily' ? 'day' : 'month'),
          key === '*' ? undefined : provider,
        );
        const pct = Math.round((used / limit) * 100);
        if (used >= limit && b.hardStop) {
          throw new OmniError('budget', `${key} ${period}: $${used.toFixed(4)} / $${limit}`, {
            retryable: false,
          });
        }
        if (pct >= 80) notices.push(`${key} ${period}: ${pct}% ($${used.toFixed(4)} / $${limit})`);
      }
    }
    return notices;
  }

  // ---------------- Chat ----------------

  private redactMessages(messages: ChatMessage[]): { messages: ChatMessage[]; count: number } {
    if (!this.config.privacy.redactSecrets) return { messages, count: 0 };
    let count = 0;
    const scrub = (s: string) => {
      const r = redactWithReport(s);
      count += r.count;
      return r.text;
    };
    const out = messages.map((m): ChatMessage => {
      switch (m.role) {
        case 'system':
          return { ...m, content: scrub(m.content) };
        case 'user':
          return {
            ...m,
            content:
              typeof m.content === 'string'
                ? scrub(m.content)
                : m.content.map((p): ContentPart =>
                    p.type === 'text' ? { ...p, text: scrub(p.text) } : p,
                  ),
          };
        case 'tool':
          return { ...m, content: scrub(m.content) };
        case 'assistant':
          return m;
      }
    });
    return { messages: out, count };
  }

  /**
   * Streams a chat completion with redaction, budgets, fallback chain and usage accounting.
   * Fallback only happens before the first token, so output is never duplicated.
   */
  async *stream(req: StreamRequest, signal: AbortSignal): AsyncGenerator<OmniEvent> {
    const role = req.role ?? 'chat';
    const spec = req.model ?? this.config.roles[role] ?? this.config.defaultModel;
    let primary: ModelRef;
    let alternates: string[] = [];
    if (isAutoModel(spec)) {
      // Fase 1.5a: "Auto" picks the model for this request and says why.
      const d = await this.routeAuto(autoTaskOf(req), role);
      yield { type: 'notice', kind: 'auto', message: d.reason };
      primary = parseModelRef(d.ref);
      alternates = d.alternates;
    } else primary = this.resolveModel(req.model, role);
    const chain = [primary];
    if (!req.noFallback) {
      for (const f of [...alternates, ...this.config.fallbacks]) {
        const ref = parseModelRef(f);
        if (!chain.some((c) => c.provider === ref.provider && c.model === ref.model))
          chain.push(ref);
      }
    }

    const { messages, count } = this.redactMessages(req.messages);
    if (count > 0) yield { type: 'notice', kind: 'redaction', message: String(count) };

    let lastError: unknown;
    for (let i = 0; i < chain.length; i++) {
      const ref = chain[i]!;
      let emitted = false;
      const started = Date.now();
      let usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 };
      let gotUsage = false;
      // Characters streamed (text, reasoning, tool arguments): the output estimate when a
      // response is cut before the provider reports usage.
      let outChars = 0;
      let recorded = false;
      /**
       * Records what a failed, cancelled or abandoned attempt consumed: the provider bills
       * the tokens it processed, so budgets must see them. Uses the usage seen so far and
       * estimates what is missing from the request and the streamed text.
       */
      const recordCut = (code: string, status?: number) => {
        recorded = true;
        const u = { ...usage };
        if (outChars > 0 || gotUsage) {
          if (!gotUsage) u.inputTokens = estimateInputTokens(messages, req.tools);
          u.outputTokens = Math.max(u.outputTokens, estimateTokens(outChars));
        }
        const spent = u.inputTokens > 0 || u.outputTokens > 0;
        // Cancelled before the provider produced anything: nothing to bill.
        if (code === 'aborted' && !spent) return;
        recordUsage(this.db, {
          ...ref,
          role,
          project: req.project,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          cachedTokens: u.cachedTokens,
          costUsd: spent ? this.cost(ref, u) : null,
          latencyMs: Date.now() - started,
          ok: false,
        });
        audit(this.db, code === 'aborted' ? 'chat_cancelled' : 'chat_error', {
          provider: ref.provider,
          model: ref.model,
          detail: {
            code,
            status,
            inputTokens: u.inputTokens,
            outputTokens: u.outputTokens,
            estimated: !gotUsage || u.outputTokens !== usage.outputTokens,
          },
        });
      };
      try {
        const cfg = await this.providerConfig(ref.provider);
        const adapter = getAdapter(cfg.entry.adapter);
        let unpriced: string | undefined;
        // Local servers are free: catalog "local" entries, or keyless endpoints on loopback.
        // A keyed endpoint on loopback may be a proxy to a paid cloud, so it still counts.
        // CLI agents bill the user's own subscription, outside Varen's per-token prices.
        const free =
          cfg.entry.category === 'local' ||
          cfg.entry.category === 'cli' ||
          (!cfg.apiKey && isLocalProvider(cfg.entry, cfg.baseUrl));
        if (this.budgetsFor(ref.provider).length && !free) {
          // Prices come from the model cache: warm it before deciding the model is unpriced.
          if (
            !this.price(ref) &&
            cfg.entry.supports.listModels &&
            !this.models.cached(ref.provider)
          )
            await this.models
              .list({ ...cfg, maxRetries: 0, timeoutMs: 5000 })
              .catch(() => undefined);
          if (!this.price(ref)) unpriced = `${ref.provider}/${ref.model}`;
        }
        for (const n of this.checkBudget(ref.provider, unpriced))
          yield { type: 'notice', kind: 'budget', message: n };
        yield { type: 'start', provider: ref.provider, model: ref.model };
        const chatReq: ChatRequest = {
          model: ref.model,
          messages,
          tools: req.tools,
          maxTokens: req.maxTokens,
          temperature: req.temperature,
          ...(req.topP !== undefined ? { topP: req.topP } : {}),
          reasoning: req.reasoning,
          jsonMode: req.jsonMode,
          ...(req.jsonSchema ? { jsonSchema: req.jsonSchema } : {}),
          cwd: req.cwd,
          ...(req.readOnly ? { readOnly: true } : {}),
          ...(req.access ? { access: req.access } : {}),
          ...(req.noTools ? { noTools: true } : {}),
        };
        for await (const chunk of adapter.chat(cfg, chatReq, signal)) {
          if (chunk.type === 'usage') {
            gotUsage = true;
            usage = {
              inputTokens: chunk.inputTokens,
              outputTokens: chunk.outputTokens,
              cachedTokens: chunk.cachedTokens ?? 0,
              cacheWriteTokens: chunk.cacheWriteTokens ?? 0,
            };
          }
          if (chunk.type === 'text' || chunk.type === 'reasoning') outChars += chunk.delta.length;
          if (chunk.type === 'tool_call') outChars += chunk.argsDelta.length + chunk.name.length;
          if (chunk.type === 'text' || chunk.type === 'tool_call' || chunk.type === 'reasoning')
            emitted = true;
          yield chunk;
        }
        const latencyMs = Date.now() - started;
        // Prices come from the model cache; warm it once (after the answer, so no added latency).
        if (
          !this.price(ref) &&
          cfg.entry.supports.listModels &&
          !this.models.cached(ref.provider)
        ) {
          await this.models.list({ ...cfg, maxRetries: 0, timeoutMs: 5000 }).catch(() => undefined);
        }
        const usd = this.cost(ref, usage);
        recorded = true;
        recordUsage(this.db, {
          ...ref,
          role,
          project: req.project,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cachedTokens: usage.cachedTokens,
          costUsd: usd,
          latencyMs,
        });
        audit(this.db, 'chat', {
          provider: ref.provider,
          model: ref.model,
          detail: {
            role,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            costUsd: usd,
            redactions: count,
            tools: req.tools?.map((t) => t.name),
          },
        });
        yield {
          type: 'cost',
          usd,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          latencyMs,
        };
        return;
      } catch (e) {
        lastError = e;
        const err =
          e instanceof OmniError
            ? e
            : e instanceof Error && e.name === 'TimeoutError'
              ? new OmniError('timeout', e.message, { provider: ref.provider })
              : signal.aborted || (e instanceof Error && e.name === 'AbortError')
                ? new OmniError('aborted', 'aborted', { retryable: false })
                : new OmniError('unknown', e instanceof Error ? e.message : String(e));
        // Tokens consumed before the failure or cancel are billed too: count them for budgets.
        if (!recorded) recordCut(signal.aborted ? 'aborted' : err.code, err.status);
        const next = chain[i + 1];
        if (emitted || !next || !err.retryable || signal.aborted) throw err;
        yield {
          type: 'notice',
          kind: 'fallback',
          message: `${ref.provider}/${ref.model} → ${next.provider}/${next.model} (${err.code})`,
        };
      } finally {
        // The consumer stopped iterating mid-stream (break / return()): no error reaches the
        // catch, but the provider still billed what it streamed.
        if (!recorded) recordCut('aborted');
      }
    }
    throw lastError;
  }

  /**
   * Embedding vectors with the model of the "embeddings" role (or `model`). undefined when
   * no embedding model is configured or its provider cannot embed (callers fall back to
   * lexical search). Inputs are redacted like chat messages.
   */
  async embed(
    input: string[],
    signal: AbortSignal,
    model?: string,
  ): Promise<{ model: string; vectors: number[][] } | undefined> {
    const spec = model ?? this.config.roles.embeddings;
    if (!spec || !input.length) return undefined;
    const ref = parseModelRef(spec);
    const cfg = await this.providerConfig(ref.provider);
    const adapter = getAdapter(cfg.entry.adapter);
    if (!adapter.embed) return undefined;
    const safe = this.config.privacy.redactSecrets
      ? input.map((t) => redactWithReport(t).text)
      : input;
    const vectors = await adapter.embed(cfg, { model: ref.model, input: safe }, signal);
    return { model: `${ref.provider}/${ref.model}`, vectors };
  }

  /** provider/model pairs whose completions endpoint refused a fill-in-the-middle request. */
  private readonly fimRefused = new Set<string>();

  /**
   * Fill-in-the-middle completion (editor ghost text) through the provider's native
   * completions endpoint: no chat template, so it answers faster and with fewer tokens than
   * a chat request. Returns undefined when the model of the "inline" role cannot do it, so
   * the caller falls back to chat:
   * - cloud providers only when the catalog declares `supports.fim`;
   * - Ollama is tried once per model (only models with an insert template accept it);
   * - a model whose endpoint refuses the request is remembered until restart.
   * Budgets, redaction and usage accounting apply like in chat (tokens are estimated: these
   * endpoints are read without their usage block).
   */
  async fim(
    req: { prefix: string; suffix: string; maxTokens?: number; model?: string; project?: string },
    signal: AbortSignal,
  ): Promise<{ text: string; provider: string; model: string } | undefined> {
    const ref = this.resolveModel(req.model, 'inline');
    const key = `${ref.provider}/${ref.model}`;
    if (this.fimRefused.has(key)) return undefined;
    const entry = this.catalog.providers.get(ref.provider);
    if (!entry || !(entry.supports.fim || FIM_PROBE_PROVIDERS.has(entry.id))) return undefined;
    if (!isAdapterImplemented(entry.adapter)) return undefined;
    const adapter = getAdapter(entry.adapter);
    if (!adapter.complete) return undefined;
    const cfg = await this.providerConfig(ref.provider);
    const free =
      cfg.entry.category === 'local' || (!cfg.apiKey && isLocalProvider(cfg.entry, cfg.baseUrl));
    const unpriced =
      !free && this.budgetsFor(ref.provider).length && !this.price(ref) ? key : undefined;
    this.checkBudget(ref.provider, unpriced);
    const scrub = (s: string) => (this.config.privacy.redactSecrets ? redactWithReport(s).text : s);
    const prefix = scrub(req.prefix);
    const suffix = scrub(req.suffix);
    const started = Date.now();
    const record = (text: string, ok: boolean) => {
      const usage = {
        inputTokens: estimateTokens(prefix.length + suffix.length),
        outputTokens: estimateTokens(text.length),
        cachedTokens: 0,
        cacheWriteTokens: 0,
      };
      recordUsage(this.db, {
        ...ref,
        role: 'inline',
        project: req.project,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: 0,
        costUsd: this.cost(ref, usage),
        latencyMs: Date.now() - started,
        ...(ok ? {} : { ok: false }),
      });
    };
    try {
      const text = await adapter.complete(
        { ...cfg, maxRetries: 0 },
        { model: ref.model, prefix, suffix, maxTokens: req.maxTokens },
        signal,
      );
      record(text, true);
      return { text, provider: ref.provider, model: ref.model };
    } catch (e) {
      if (signal.aborted) throw e;
      // "This model / endpoint cannot do it": remember and let the caller use chat instead.
      const status = e instanceof OmniError ? e.status : undefined;
      if (status !== undefined && FIM_REFUSED_STATUS.has(status)) {
        this.fimRefused.add(key);
        return undefined;
      }
      // The provider processed (and bills) the prompt of a request that failed later.
      if (status !== undefined && status >= 500) record('', false);
      throw e;
    }
  }

  /** Collects a full response (used by `omni ask --json`, compare, tests). */
  async complete(req: StreamRequest, signal: AbortSignal): Promise<CompletedChat> {
    const out: CompletedChat = {
      text: '',
      reasoning: '',
      toolCalls: [],
      provider: '',
      model: '',
      stopReason: '',
      usd: null,
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
      notices: [],
    };
    const calls = new Map<string, { id: string; name: string; arguments: string }>();
    for await (const ev of this.stream(req, signal)) {
      switch (ev.type) {
        case 'start':
          out.provider = ev.provider;
          out.model = ev.model;
          break;
        case 'text':
          out.text += ev.delta;
          break;
        case 'reasoning':
          out.reasoning += ev.delta;
          break;
        case 'tool_call': {
          const c = calls.get(ev.id) ?? { id: ev.id, name: ev.name, arguments: '' };
          c.arguments += ev.argsDelta;
          calls.set(ev.id, c);
          break;
        }
        case 'done':
          out.stopReason = ev.stopReason;
          break;
        case 'cost':
          out.usd = ev.usd;
          out.inputTokens = ev.inputTokens;
          out.outputTokens = ev.outputTokens;
          out.latencyMs = ev.latencyMs;
          break;
        case 'notice':
          out.notices.push(`${ev.kind}: ${ev.message}`);
          break;
      }
    }
    out.toolCalls = [...calls.values()];
    return out;
  }

  /** Deletes every key, the history, caches and usage. Config (without keys) is kept. */
  async wipe(): Promise<void> {
    await this.vault.wipe();
    this.db.exec(
      'DELETE FROM messages; DELETE FROM conversations; DELETE FROM model_cache; DELETE FROM usage; DELETE FROM audit;',
    );
  }
}

export interface CompletedChat {
  text: string;
  reasoning: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  provider: string;
  model: string;
  stopReason: string;
  usd: number | null;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  notices: string[];
}
