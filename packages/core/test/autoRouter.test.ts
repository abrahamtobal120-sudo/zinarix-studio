import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTO_MODEL,
  DEFAULT_AUTO_RULES,
  OmniConfig,
  OmniCore,
  autoReasonText,
  autoTaskOf,
  blendedPrice,
  chooseModel,
  classifyTask,
  diffAutoRules,
  isAutoModel,
  normalizeAutoRules,
  recordUsage,
  suggestAutoRules,
} from '@omni/core';
import type { AutoBenchRow, AutoCandidate, AutoRules, OmniEvent } from '@omni/core';
import type { CatalogEntry } from '@omni/shared';
import { json, mockServer, openAiStream, sse } from '../../../tests/helpers/mock-server.js';

// ---------------- Pure parts ----------------

describe('classifyTask', () => {
  it('a short question with no change words', () => {
    expect(classifyTask({ text: '¿Qué hace la función suma?' })).toEqual({
      kind: 'question',
      why: ['short'],
    });
    expect(classifyTask({ text: 'What is a closure in JS?' }).kind).toBe('question');
    // "prueba" alone is not a change: asking what a test is stays a question.
    expect(classifyTask({ text: '¿qué es una prueba unitaria?' }).kind).toBe('question');
  });

  it('an edit: change words, code, a file name or a longer request', () => {
    expect(classifyTask({ text: 'Arregla el error de suma()' })).toEqual({
      kind: 'edit',
      why: ['keyword:arregla'],
    });
    expect(classifyTask({ text: 'add a retry to fetchUser' }).why).toEqual(['keyword:add']);
    expect(classifyTask({ text: '¿por qué falla src/app.ts?' })).toEqual({
      kind: 'edit',
      why: ['files:1'],
    });
    expect(classifyTask({ text: 'mira esto\n```js\nlet a = 1\n```' }).why).toContain('code');
    expect(classifyTask({ text: 'x'.repeat(600) })).toEqual({ kind: 'edit', why: ['length:600'] });
    // A word inside another word does not count ("address" is not "add").
    expect(classifyTask({ text: 'what is my address?' }).kind).toBe('question');
  });

  it('a big refactor: refactor words, or a long request about many files', () => {
    expect(classifyTask({ text: 'Refactoriza el módulo de pagos' })).toEqual({
      kind: 'refactor',
      why: ['keyword:refactoriza'],
    });
    expect(classifyTask({ text: 'migrate the whole codebase to ESM' }).kind).toBe('refactor');
    const long = `Cambia a.ts, b.ts, c.ts y d.ts: ${'detalle '.repeat(250)}`;
    const c = classifyTask({ text: long });
    expect(c.kind).toBe('refactor');
    expect(c.why).toEqual([`long:${long.length}`, 'files:4']);
  });

  it('vision whenever the request has pictures', () => {
    expect(classifyTask({ text: 'refactoriza esto', images: 2 })).toEqual({
      kind: 'vision',
      why: ['images:2'],
    });
  });
});

const C = (
  ref: string,
  price: number | null,
  over: Partial<AutoCandidate> = {},
): AutoCandidate => ({
  ref,
  inputPrice: price,
  outputPrice: price === null ? null : price * 4,
  context: 128_000,
  tools: true,
  vision: false,
  ...over,
});

const POOL: AutoCandidate[] = [
  C('cheap/mini', 0.15),
  C('mid/medium', 1),
  C('big/sonnet', 3, { vision: true }),
  C('big/opus', 15, { vision: true }),
];

describe('chooseModel', () => {
  it('picks by tier: question → cheapest, edit → middle, refactor → strongest', () => {
    const q = chooseModel({ text: '¿qué es esto?' }, POOL);
    expect(q).toMatchObject({ ref: 'cheap/mini', kind: 'question', tier: 'cheap', candidates: 4 });
    expect(q.alternates).toEqual(['mid/medium', 'big/sonnet']);
    expect(chooseModel({ text: 'arregla suma()' }, POOL)).toMatchObject({
      ref: 'big/sonnet',
      tier: 'mid',
    });
    expect(chooseModel({ text: 'refactor the auth module' }, POOL)).toMatchObject({
      ref: 'big/opus',
      tier: 'strong',
      alternates: ['big/sonnet', 'mid/medium'],
    });
  });

  it('vision needs a model that sees; none → error, or the fallback', () => {
    const d = chooseModel({ text: '¿qué ves?', images: 1 }, POOL);
    expect(d).toMatchObject({ kind: 'vision', candidates: 2 });
    expect(['big/sonnet', 'big/opus']).toContain(d.ref);
    const blind = POOL.map((c) => ({ ...c, vision: false }));
    expect(() => chooseModel({ text: 'mira', images: 1 }, blind)).toThrow(/images/);
    expect(chooseModel({ text: 'mira', images: 1 }, blind, { fallback: 'x/y' })).toMatchObject({
      ref: 'x/y',
      why: ['images:1', 'fallback'],
      candidates: 0,
    });
  });

  it('tools, context, CLI agents, non-chat models and unknown prices are filtered', () => {
    const pool = [
      C('cli/claude-code', 0, { cli: true }),
      C('a/no-tools', 0.01, { tools: false }),
      C('a/small-ctx', 0.02, { context: 8_000 }),
      C('a/gpt-audio', 0.03),
      C('a/unpriced', null),
      C('a/ok', 0.5),
    ];
    const d = chooseModel({ text: 'hola', needTools: true, contextTokens: 20_000 }, pool);
    expect(d).toMatchObject({ ref: 'a/ok', candidates: 1 });
    // Only unpriced models left: used, and said so.
    const u = chooseModel({ text: 'hola' }, [C('a/unpriced', null)]);
    expect(u).toMatchObject({ ref: 'a/unpriced', why: ['short', 'unpriced'] });
  });

  it('a local model is free: the cheapest tier takes it', () => {
    const d = chooseModel({ text: 'hola' }, [...POOL, C('ollama/llama3', null, { local: true })]);
    expect(d.ref).toBe('ollama/llama3');
    expect(blendedPrice(C('ollama/x', null, { local: true }))).toBe(0);
    expect(blendedPrice(C('a/b', 1))).toBe((3 * 1 + 4) / 4);
  });

  it('budget: tight → one tier cheaper; provider at 80 % avoided; used up → never', () => {
    expect(
      chooseModel({ text: 'refactor everything' }, POOL, { budget: { tight: true } }),
    ).toMatchObject({ tier: 'mid', ref: 'big/sonnet', why: ['keyword:refactor', 'budget:tight'] });
    const p = chooseModel({ text: 'refactor it' }, POOL, { budget: { tightProviders: ['big'] } });
    expect(p).toMatchObject({ ref: 'mid/medium', why: ['keyword:refactor', 'budget:provider'] });
    const b = chooseModel({ text: 'refactor it' }, POOL, { budget: { blocked: ['big'] } });
    expect(b.ref).toBe('mid/medium');
    expect(b.why).toEqual(['keyword:refactor']);
    // Every provider tight: still works with what there is.
    const all = chooseModel({ text: 'hola' }, POOL, {
      budget: { tightProviders: ['cheap', 'mid', 'big'] },
    });
    expect(all.ref).toBe('cheap/mini');
  });

  it('the reason reads in both languages', () => {
    const d = chooseModel({ text: 'arregla suma()' }, POOL, { budget: { tight: false } });
    expect(autoReasonText(d, 'es')).toBe(
      'Auto → big/sonnet · edición (dice «arregla») · uno intermedio de 4 que sirven',
    );
    expect(autoReasonText(d, 'en')).toBe(
      'Auto → big/sonnet · edit (says "arregla") · a mid-range one of 4 that fit',
    );
  });

  it('isAutoModel and autoTaskOf', () => {
    expect(isAutoModel(AUTO_MODEL)).toBe(true);
    expect(isAutoModel(' Auto ')).toBe(true);
    expect(isAutoModel('openai/auto')).toBe(false);
    expect(isAutoModel(undefined)).toBe(false);
    const t = autoTaskOf({
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'viejo' },
        { role: 'assistant', content: 'ok' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '¿qué ves?' },
            { type: 'image', mediaType: 'image/png', data: 'AAAA' },
          ],
        },
      ],
      tools: [{ name: 'read_file', description: 'r', parameters: { type: 'object' } }],
    });
    expect(t).toMatchObject({ text: '¿qué ves?', images: 1, needTools: true });
    expect(t.contextTokens).toBeGreaterThan(0);
  });
});

// ---------------- OmniCore: real routing through stream ----------------

let home: string;
let core: OmniCore | undefined;
let close: (() => Promise<void>) | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'omni-auto-'));
});
afterEach(async () => {
  core?.close();
  core = undefined;
  await close?.();
  close = undefined;
});

const provider = (id: string, baseUrl: string, models: CatalogEntry['fallbackModels']) =>
  ({
    id,
    name: id,
    adapter: 'openai-compatible',
    baseUrl,
    baseUrlParams: [],
    auth: { type: 'bearer', header: 'Authorization' },
    envVars: [`${id.toUpperCase()}_KEY`],
    region: 'global',
    category: 'custom',
    modelsEndpoint: '/models',
    supports: {
      listModels: true,
      streaming: true,
      tools: true,
      vision: true,
      jsonMode: true,
      embeddings: false,
      fim: false,
    },
    fallbackModels: models,
    status: 'active',
    verifiedAt: null,
  }) as CatalogEntry;

/** A provider that lists its models and answers with the model it was asked for. */
async function fakeProvider(ids: string[], fail: string[] = []) {
  const srv = await mockServer((req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models'))
      return json(res, 200, { data: ids.map((id) => ({ id, object: 'model' })) });
    const model = (JSON.parse(req.body) as { model: string }).model;
    if (fail.includes(model)) return json(res, 503, { error: 'down' });
    sse(res, openAiStream(`soy ${model}`));
  });
  return srv;
}

function open(cfg: Partial<OmniConfig>, env: NodeJS.ProcessEnv): OmniCore {
  writeFileSync(join(home, 'config.json'), JSON.stringify(OmniConfig.parse(cfg)));
  core = OmniCore.open({ home, env: { ...env, OMNI_NO_KEYCHAIN: '1' } });
  return core;
}

async function ask(c: OmniCore, text: string, extra: { images?: boolean; tools?: boolean } = {}) {
  const events: OmniEvent[] = [];
  for await (const ev of c.stream(
    {
      model: 'auto',
      messages: [
        {
          role: 'user',
          content: extra.images
            ? [
                { type: 'text', text },
                { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
              ]
            : text,
        },
      ],
      ...(extra.tools
        ? { tools: [{ name: 'read_file', description: 'r', parameters: { type: 'object' } }] }
        : {}),
    },
    new AbortController().signal,
  ))
    events.push(ev);
  const start = events.findLast((e) => e.type === 'start') as Extract<OmniEvent, { type: 'start' }>;
  const notice = events.find((e) => e.type === 'notice' && e.kind === 'auto') as
    Extract<OmniEvent, { type: 'notice' }> | undefined;
  const text_ = events
    .filter((e): e is Extract<OmniEvent, { type: 'text' }> => e.type === 'text')
    .map((e) => e.delta)
    .join('');
  return { ref: `${start.provider}/${start.model}`, notice: notice?.message, text: text_, events };
}

describe('OmniCore auto routing', () => {
  async function setup(over: Partial<OmniConfig> = {}, fail: string[] = []) {
    const a = await fakeProvider(['mini', 'pro'], fail);
    const b = await fakeProvider(['vision-mid', 'max'], fail);
    close = async () => {
      await a.close();
      await b.close();
    };
    return open(
      {
        locale: 'es',
        customProviders: [
          provider('alfa', a.url, [
            { id: 'mini', inputPrice: 0.1, outputPrice: 0.4, context: 128_000, tools: true },
            { id: 'pro', inputPrice: 1, outputPrice: 4, context: 128_000, tools: true },
          ]),
          provider('beta', b.url, [
            {
              id: 'vision-mid',
              inputPrice: 3,
              outputPrice: 15,
              context: 200_000,
              tools: true,
              vision: true,
            },
            { id: 'max', inputPrice: 15, outputPrice: 75, context: 200_000, tools: true },
          ]),
        ],
        ...over,
      },
      { ALFA_KEY: 'alfa-key-1234567890', BETA_KEY: 'beta-key-1234567890' },
    );
  }

  it('routes each kind of request to a connected model, says why and logs it', async () => {
    const c = await setup();
    const q = await ask(c, '¿Qué es un closure?');
    expect(q.ref).toBe('alfa/mini');
    expect(q.text).toBe('soy mini');
    expect(q.notice).toBe(
      'Auto → alfa/mini · pregunta corta (corta y sin cambios) · el más barato de 4 que sirven',
    );

    const e = await ask(c, 'Arregla el error en suma.js', { tools: true });
    expect(e.ref).toBe('beta/vision-mid');

    const r = await ask(c, 'Refactoriza todo el proyecto a TypeScript', { tools: true });
    expect(r.ref).toBe('beta/max');
    expect(r.notice).toContain('refactor grande');

    const v = await ask(c, '¿Qué hay en esta captura?', { images: true });
    expect(v.ref).toBe('beta/vision-mid');
    expect(v.notice).toContain('imagen (visión)');

    // The log keeps every decision with its reasons, newest first.
    const log = c.autoLog();
    expect(log.map((l) => [l.ref, l.kind, l.tier])).toEqual([
      ['beta/vision-mid', 'vision', 'mid'],
      ['beta/max', 'refactor', 'strong'],
      ['beta/vision-mid', 'edit', 'mid'],
      ['alfa/mini', 'question', 'cheap'],
    ]);
    expect(log[1]!.why).toEqual(['keyword:refactoriza']);
    expect(log[1]!.reason).toBe(r.notice);
    // Usage is recorded under the real model, never "auto".
    const models = c.db.prepare('SELECT DISTINCT model FROM usage ORDER BY model').all();
    expect(models).toEqual([{ model: 'max' }, { model: 'mini' }, { model: 'vision-mid' }]);
  });

  it('a tight budget picks one tier cheaper; a used-up provider is never picked', async () => {
    const c = await setup({
      budgets: { '*': { monthly: 1, hardStop: false }, beta: { daily: 0.5, hardStop: true } },
    });
    recordUsage(c.db, {
      provider: 'beta',
      model: 'max',
      role: 'chat',
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0.9,
      latencyMs: 1,
    });
    expect(c.autoBudget()).toEqual({ tight: true, tightProviders: [], blocked: ['beta'] });
    const r = await ask(c, 'refactor the whole codebase', { tools: true });
    // strong → mid (budget), and beta is out: alfa/pro is the middle of what is left.
    expect(r.ref).toBe('alfa/pro');
    expect(r.notice).toContain('presupuesto al 80 %');
  });

  it('if the chosen model fails before answering, the next fitting one answers', async () => {
    const c = await setup({}, ['mini']);
    const q = await ask(c, '¿hola?');
    expect(q.ref).toBe('alfa/pro');
    expect(q.text).toBe('soy pro');
    expect(q.events).toContainEqual(
      expect.objectContaining({
        type: 'notice',
        kind: 'fallback',
        message: 'alfa/mini → alfa/pro (server)',
      }),
    );
  });

  it('nothing connected: a clear error, or the configured model as fallback', async () => {
    open({ locale: 'es' }, {});
    await expect(ask(core!, 'hola')).rejects.toThrow(/no connected model/);
    core!.close();
    home = mkdtempSync(join(tmpdir(), 'omni-auto-'));
    const c = await setup({ defaultModel: 'alfa/pro' });
    // Images, and no model of alfa/beta "sees" except vision-mid: blocked by its budget.
    c.saveConfig({ ...c.config, budgets: { beta: { daily: 0.01, hardStop: true } } });
    recordUsage(c.db, {
      provider: 'beta',
      model: 'vision-mid',
      role: 'chat',
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 1,
      latencyMs: 1,
    });
    const v = await ask(c, '¿qué ves?', { images: true });
    expect(v.ref).toBe('alfa/pro');
    expect(v.notice).toContain('se usó el predeterminado');
    expect(() => c.resolveModel('auto')).toThrow(/per request/);
  });
  it('a provider that does not answer now (a local runtime that is off) is never picked', async () => {
    const c = await setup();
    const off = {
      ...provider('apagado', 'http://127.0.0.1:9/v1', [{ id: 'gratis', context: 128_000 }]),
      auth: { type: 'none' as const },
      category: 'local' as const,
      envVars: [],
    };
    c.saveConfig({
      ...c.config,
      customProviders: [...c.config.customProviders, off],
      providers: { ...c.config.providers, apagado: { params: {}, headers: {} } },
    });
    expect((await c.connectedProviders()).map((p) => p.id)).toContain('apagado');
    const refs = (await c.autoCandidates(true)).map((x) => x.ref);
    expect(refs).not.toContain('apagado/gratis');
    expect(refs).toContain('alfa/mini');
    expect((await ask(c, '¿hola?')).ref).toBe('alfa/mini');
  });
});

// ---------------- Fase 1.5b: editable rules and calibration ----------------

const rules = (over: Partial<AutoRules>): AutoRules => normalizeAutoRules(over);

describe('Auto rules (1.5b)', () => {
  it('normalize fills the defaults and drops bad values; diff keeps only the changes', () => {
    expect(normalizeAutoRules(null)).toEqual(DEFAULT_AUTO_RULES);
    const r = normalizeAutoRules({
      tiers: { question: 'mid', edit: 'huge' as never } as AutoRules['tiers'],
      pins: { refactor: 'big/opus', edit: 'no-slash' },
      refactorWords: ['  Optimiza ', 'optimiza', 'x', 42 as never],
      shortPrompt: 5,
      longPrompt: 10,
      local: 'sometimes' as never,
      exclude: ['openai', 'groq/llama-3', 'BAD NAME'],
    });
    expect(r.tiers).toEqual({ question: 'mid', edit: 'mid', refactor: 'strong', vision: 'mid' });
    expect(r.pins).toEqual({ refactor: 'big/opus' });
    expect(r.refactorWords).toEqual(['optimiza']);
    // Clamped, and a long request is always longer than a short one.
    expect(r.shortPrompt).toBe(20);
    expect(r.longPrompt).toBe(50);
    expect(r.local).toBe('free');
    expect(r.exclude).toEqual(['openai', 'groq/llama-3']);
    expect(diffAutoRules(normalizeAutoRules(null))).toEqual({});
    expect(diffAutoRules(rules({ local: 'last', pins: { edit: 'a/b' } }))).toEqual({
      local: 'last',
      pins: { edit: 'a/b' },
    });
  });

  it('classification uses the extra words and the sizes of the rules', () => {
    const r = rules({ refactorWords: ['moderniza'], editWords: ['optimiza'], shortPrompt: 30 });
    expect(classifyTask({ text: 'Moderniza el módulo de pagos' }, r)).toEqual({
      kind: 'refactor',
      why: ['keyword:moderniza'],
    });
    expect(classifyTask({ text: 'optimiza la consulta' }).kind).toBe('question');
    expect(classifyTask({ text: 'optimiza la consulta' }, r).why).toEqual(['keyword:optimiza']);
    // 40 characters: a question by default, an edit with shortPrompt 30.
    const q = '¿cómo se llama la variable del total aq?';
    expect(classifyTask({ text: q }).kind).toBe('question');
    expect(classifyTask({ text: q }, r)).toEqual({ kind: 'edit', why: [`length:${q.length}`] });
    // Words with regex characters are matched literally.
    expect(classifyTask({ text: 'pasa a c++.' }, rules({ refactorWords: ['a c++'] })).kind).toBe(
      'refactor',
    );
    expect(classifyTask({ text: 'usa (x) aquí' }, rules({ editWords: ['(y)'] })).kind).toBe(
      'question',
    );
    expect(classifyTask({ text: 'cambia a.ts y b.ts' }, rules({ refactorFiles: 2 })).kind).toBe(
      'edit',
    );
    const two = `Cambia a.ts y b.ts ${'x'.repeat(1600)}`;
    expect(classifyTask({ text: two }, rules({ refactorFiles: 2 })).kind).toBe('refactor');
  });

  it('tiers, pins, exclusions, local models and the budget follow the rules', () => {
    // Questions to the middle tier.
    const q = chooseModel({ text: '¿qué es esto?' }, POOL, {
      rules: rules({ tiers: { ...DEFAULT_AUTO_RULES.tiers, question: 'mid' } }),
    });
    expect(q).toMatchObject({ ref: 'big/sonnet', tier: 'mid' });
    expect(q.why).toContain('rule:tier:mid');
    expect(autoReasonText(q)).toContain('las reglas piden «uno intermedio»');

    // A pinned model wins when connected and fitting; else the tier decides.
    const pinned = chooseModel({ text: 'arregla suma()' }, POOL, {
      rules: rules({ pins: { edit: 'cheap/mini' } }),
    });
    expect(pinned).toMatchObject({ ref: 'cheap/mini', alternates: ['big/sonnet', 'mid/medium'] });
    expect(autoReasonText(pinned)).toBe(
      'Auto → cheap/mini · edición (dice «arregla»; modelo fijo de las reglas)',
    );
    const missing = chooseModel({ text: 'arregla suma()' }, POOL, {
      rules: rules({ pins: { edit: 'gone/model' } }),
    });
    expect(missing.ref).toBe('big/sonnet');
    expect(missing.why).toContain('rule:pin-missing');
    // A pin that cannot see pictures does not take a vision request.
    const seeing = chooseModel({ text: 'mira', images: 1 }, POOL, {
      rules: rules({ pins: { vision: 'cheap/mini' } }),
    });
    expect(seeing.ref).toBe(chooseModel({ text: 'mira', images: 1 }, POOL).ref);
    expect(seeing.why).toContain('rule:pin-missing');

    // Excluded providers and models are never picked.
    const ex = chooseModel({ text: 'refactor the auth module' }, POOL, {
      rules: rules({ exclude: ['big/opus'] }),
    });
    expect(ex.ref).toBe('big/sonnet');
    expect(ex.why).toContain('rule:exclude:1');
    expect(
      chooseModel({ text: 'refactor it' }, POOL, { rules: rules({ exclude: ['big'] }) }).ref,
    ).toBe('mid/medium');

    // Local models: free (default), only when nothing else, or never.
    const pool = [...POOL, C('ollama/qwen', null, { local: true })];
    expect(chooseModel({ text: '¿qué es esto?' }, pool).ref).toBe('ollama/qwen');
    const last = chooseModel({ text: '¿qué es esto?' }, pool, { rules: rules({ local: 'last' }) });
    expect(last.ref).toBe('cheap/mini');
    expect(last.why).toContain('rule:local-last');
    const onlyLocal = [C('ollama/qwen', null, { local: true })];
    expect(chooseModel({ text: 'hola' }, onlyLocal, { rules: rules({ local: 'last' }) }).ref).toBe(
      'ollama/qwen',
    );
    expect(() =>
      chooseModel({ text: 'hola' }, onlyLocal, { rules: rules({ local: 'never' }) }),
    ).toThrow(/no connected model/);

    // The budget step can be turned off.
    const tight = { tight: true };
    expect(chooseModel({ text: 'refactor it' }, POOL, { budget: tight }).ref).toBe('big/sonnet');
    expect(
      chooseModel({ text: 'refactor it' }, POOL, {
        budget: tight,
        rules: rules({ budgetDownshift: false }),
      }).ref,
    ).toBe('big/opus');
  });
});

describe('suggestAutoRules (calibration with the bench)', () => {
  const row = (
    task: string,
    kind: AutoBenchRow['kind'],
    autoPass: boolean,
    fixedPass: boolean,
    autoUsd: number | null = 0.01,
    fixedUsd: number | null = 0.05,
  ): AutoBenchRow => ({
    task,
    kind,
    autoRef: 'cheap/mini',
    autoPass,
    autoUsd,
    fixedPass,
    fixedUsd,
  });

  it('raises the tier of a kind where Auto loses; pins the fixed model at the top', () => {
    const cal = suggestAutoRules(
      [
        row('01', 'question', false, true),
        row('02', 'question', true, true),
        row('03', 'refactor', false, true),
        row('04', 'refactor', false, true),
        row('05', 'refactor', true, true),
      ],
      DEFAULT_AUTO_RULES,
      'big/opus',
    );
    expect(cal.changed).toBe(true);
    expect(cal.rules.tiers.question).toBe('mid');
    expect(cal.rules.pins.refactor).toBe('big/opus');
    expect(cal.suggestions.map((s) => [s.kind, s.change])).toEqual([
      ['question', 'raise'],
      ['refactor', 'pin'],
    ]);
    expect(cal.suggestions[0]!.reason).toBe(
      'pregunta corta: Auto falló 1 que big/opus resolvió (Auto 1/2, big/opus 2/2): subir a «uno intermedio»',
    );
    const q = cal.byKind.find((k) => k.kind === 'question')!;
    expect(q).toMatchObject({
      runs: 2,
      autoPassed: 1,
      fixedPassed: 2,
      lost: 1,
      won: 0,
      autoUsd: 0.02,
      fixedUsd: 0.1,
    });
    expect(q.picked).toEqual({ 'cheap/mini': 2 });
    expect(diffAutoRules(cal.rules)).toEqual({
      tiers: { question: 'mid', edit: 'mid', refactor: 'strong', vision: 'mid' },
      pins: { refactor: 'big/opus' },
    });
  });

  it('lowers a tier when the cheaper fixed model does as well; keeps working rules', () => {
    const cal = suggestAutoRules(
      [
        row('01', 'edit', true, true, 0.5, 0.05),
        row('02', 'edit', true, true, 0.5, 0.05),
        row('03', 'question', true, true),
        row('04', 'question', true, false),
      ],
      DEFAULT_AUTO_RULES,
      'cheap/mini',
      'en',
    );
    expect(cal.suggestions.map((s) => [s.kind, s.change, s.to])).toEqual([
      ['question', 'keep', undefined],
      ['edit', 'lower', 'cheap'],
    ]);
    expect(cal.suggestions[1]!.reason).toContain('solved as much for $0.1 vs $1');
    // An unknown cost never lowers a tier; one run is too few to change anything.
    const few = suggestAutoRules(
      [
        row('01', 'edit', true, true, null, 0.01),
        row('02', 'edit', true, true, null, 0.01),
        row('03', 'refactor', false, true),
      ],
      DEFAULT_AUTO_RULES,
      'x/y',
    );
    expect(few.changed).toBe(false);
    expect(few.suggestions[1]!.reason).toMatch(/solo 1 corrida/);
  });
});

describe('OmniCore auto rules (1.5b)', () => {
  it('saves only the changes, routes and previews with them, and previews log nothing', async () => {
    const a = await fakeProvider(['mini', 'pro']);
    close = a.close;
    const env = { ALFA_KEY: 'alfa-key-1234567890' };
    const c = open(
      {
        locale: 'es',
        customProviders: [
          provider('alfa', a.url, [
            { id: 'mini', inputPrice: 0.1, outputPrice: 0.4, context: 128_000, tools: true },
            { id: 'pro', inputPrice: 1, outputPrice: 4, context: 128_000, tools: true },
          ]),
        ],
      },
      env,
    );
    expect(c.autoRules()).toEqual(DEFAULT_AUTO_RULES);
    expect((await ask(c, '¿Qué es un closure?')).ref).toBe('alfa/mini');

    const saved = c.setAutoRules({ ...DEFAULT_AUTO_RULES, pins: { question: 'alfa/pro' } });
    expect(saved.pins).toEqual({ question: 'alfa/pro' });
    // The config file keeps only what differs from the defaults…
    const file = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')) as OmniConfig;
    expect(file.autoRules).toEqual({ pins: { question: 'alfa/pro' } });
    // …and a new core reads it back.
    c.close();
    const c2 = OmniCore.open({ home, env: { ...env, OMNI_NO_KEYCHAIN: '1' } });
    core = c2;
    expect(c2.autoRules().pins).toEqual({ question: 'alfa/pro' });
    const q = await ask(c2, '¿Qué es un closure?');
    expect(q.ref).toBe('alfa/pro');
    expect(q.notice).toBe(
      'Auto → alfa/pro · pregunta corta (corta y sin cambios; modelo fijo de las reglas)',
    );

    // A preview with unsaved rules: nothing logged, nothing saved.
    const before = c2.autoLog().length;
    const p = await c2.autoPreview({ text: '¿Qué es un closure?' }, 'chat', { local: 'free' });
    expect(p.ref).toBe('alfa/mini');
    expect(c2.autoLog().length).toBe(before);
    expect(c2.autoRules().pins).toEqual({ question: 'alfa/pro' });

    // Back to the defaults: the key leaves the config.
    expect(c2.setAutoRules(null)).toEqual(DEFAULT_AUTO_RULES);
    expect(c2.config.autoRules).toBeUndefined();
  });
});
