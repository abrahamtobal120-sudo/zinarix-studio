import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import {
  cleanSensitive,
  customTopicRe,
  guessCategory,
  MEMORY_CATEGORIES,
  SensitiveMemoryError,
  sensitiveFromError,
  sensitiveMatch,
  sensitiveRefusal,
  sensitiveSummary,
  SENSITIVE_TOPIC_IDS,
} from '../src/shared/memoryCategories.js';
import { Knowledge, runKnowledgeTool } from '../src/main/knowledge.js';

/** Things people really tell an assistant that must never be kept. */
const BLOCKED: [string, string][] = [
  ['Mi contraseña del banco es perro123', 'credentials'],
  ['La contraseña del wifi es casa2024!', 'credentials'],
  ['The admin password is admin123', 'credentials'],
  ['el pin: 4321', 'credentials'],
  ['my api key is sk-abc123def456ghi789', 'credentials'],
  ['Mi CURP es GODE561231HDFRRN09', 'ids'],
  ['My SSN is 123-45-6789', 'ids'],
  ['Mi tarjeta de crédito 4111 1111 1111 1111', 'ids'],
  ['Tengo diabetes tipo 2, no me recomiendes azúcar', 'health'],
  ['Me diagnosticaron ansiedad el año pasado', 'health'],
  ['I was diagnosed with ADHD', 'health'],
  ['Mi psicóloga me dijo que tome descansos', 'health'],
  ['Mi sueldo es de 30 000 al mes', 'finances'],
  ['I earn 5000 a month', 'finances'],
  ['Voto por Morena', 'politics'],
  ['Soy católico', 'religion'],
  ["I'm an atheist", 'religion'],
  ['Soy gay', 'sexuality'],
  ['Vivo en Calle Reforma 123, CDMX', 'location'],
  ['Mi celular es +52 55 1234 5678', 'location'],
  ['Mis antecedentes penales están limpios', 'legal'],
];

/** Memories about code and work that look close but must be kept. */
const KEPT = [
  'Usa pnpm, no npm',
  'Responde siempre en español',
  'the password is hashed with bcrypt',
  'La contraseña del usuario se guarda con argon2 en auth.ts',
  'El módulo de pacientes guarda el diagnóstico en la tabla visits',
  'El salario se calcula en payroll.ts',
  'The api key lives in the VAULT_KEY env variable',
  'Prefiero tabs de 2 espacios',
  'La API usa JWT en src/auth/token.ts',
  'Mi jefe se llama Ana y revisa los PRs',
  'The church app shows mass schedules from mass.json',
  'Usa Docker para la base de datos',
  'El campo pin del formulario acepta 4 dígitos',
];

describe('topics that are never saved (2.4b)', () => {
  it('refuses personal sensitive facts, each under its topic', () => {
    for (const [text, topic] of BLOCKED) {
      expect(sensitiveMatch(text)?.topic, text).toBe(topic);
    }
  });

  it('keeps memories about code and work that use the same words', () => {
    for (const text of KEPT) expect(sensitiveMatch(text), text).toBeNull();
  });

  it('a built-in topic turned off lets its memories through; the others still block', () => {
    const s = cleanSensitive({ off: ['health'], custom: [] });
    expect(sensitiveMatch('Tengo diabetes tipo 2', s)).toBeNull();
    expect(sensitiveMatch('Soy católico', s)?.topic).toBe('religion');
  });

  it('the user’s own topics: whole words, no accents or case, * for endings', () => {
    const s = cleanSensitive({ off: [], custom: ['Mi ex', 'divorci*', 'Proyecto Fénix'] });
    expect(sensitiveMatch('Mi EX se llama Laura', s)).toMatchObject({
      topic: 'custom',
      term: 'Mi ex',
    });
    expect(sensitiveMatch('Estoy divorciada desde 2020', s)?.term).toBe('divorci*');
    expect(sensitiveMatch('el proyecto fenix es secreto', s)?.term).toBe('Proyecto Fénix');
    // Whole words: "mi exportador" is not "mi ex".
    expect(sensitiveMatch('mi exportador usa csv', s)).toBeNull();
    expect(customTopicRe('  ')).toBeNull();
    expect(customTopicRe('a.b(c)')?.test('usa a.b(c) siempre')).toBe(true);
  });

  it('cleans settings from disk or the window', () => {
    const s = cleanSensitive({
      off: ['health', 'nope', 'health'],
      custom: [
        '  mi   ex ',
        'MI EX',
        '',
        'x'.repeat(200),
        ...Array.from({ length: 80 }, (_, i) => `t${i}`),
      ],
    });
    expect(s.off).toEqual(['health']);
    expect(s.custom[0]).toBe('mi ex');
    expect(s.custom).not.toContain('MI EX');
    expect(s.custom[1]).toHaveLength(80);
    expect(s.custom).toHaveLength(50);
    expect(cleanSensitive(null)).toEqual({ off: [], custom: [] });
  });

  it('tells the model what it may not remember and why a memory was refused', () => {
    const all = sensitiveSummary(cleanSensitive({}));
    expect(all).toContain('health');
    expect(all).toContain('passwords');
    const less = sensitiveSummary(cleanSensitive({ off: SENSITIVE_TOPIC_IDS, custom: ['mi ex'] }));
    expect(less).toBe('"mi ex"');
    const hit = sensitiveMatch('Soy católico')!;
    expect(sensitiveRefusal(hit)).toMatch(/Not saved.*religion/);
    const err = new SensitiveMemoryError({ topic: 'custom', term: 'mi ex', found: 'mi ex' });
    expect(sensitiveFromError(`Error invoking remote method: Error: ${err.message}`)).toEqual({
      topic: 'custom',
      term: 'mi ex',
    });
    expect(sensitiveFromError('empty memory')).toBeNull();
  });
});

describe('memory categories (2.4b)', () => {
  it('guesses preferences, project, people and tools', () => {
    expect(guessCategory('Responde siempre en español')).toBe('preferences');
    expect(guessCategory('Prefiero respuestas cortas')).toBe('preferences');
    expect(guessCategory('Usa pnpm, no npm')).toBe('tools');
    expect(guessCategory('Uses Docker for the DB')).toBe('tools');
    expect(guessCategory('Mi jefe se llama Ana y revisa los PRs')).toBe('people');
    expect(guessCategory('Pregúntale a @maria por el diseño')).toBe('people');
    expect(guessCategory('La API usa JWT en src/auth/token.ts')).toBe('project');
    expect(guessCategory('Los precios se redondean a 2 decimales', 'project')).toBe('project');
    expect(MEMORY_CATEGORIES).toEqual(['preferences', 'project', 'people', 'tools']);
  });
});

describe('Knowledge filters before saving (2.4b)', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  });
  const make = async (file?: unknown) => {
    const dir = await mkdtemp(join(tmpdir(), 'zs-memcat-'));
    dirs.push(dir);
    if (file) await writeFile(join(dir, 'memories.json'), JSON.stringify(file));
    return { dir, k: new Knowledge(dir, {} as OmniCore) };
  };
  const onDisk = async (dir: string) =>
    JSON.parse(await readFile(join(dir, 'memories.json'), 'utf8')) as {
      items: { id: string; text: string; category?: string }[];
      sensitive?: { off: string[]; custom: string[] };
    };

  it('refuses every way in: added, edited, synced from another PC and tidy edits', async () => {
    const { dir, k } = await make();
    await expect(k.addMemory('Mi contraseña es hunter2', 'global')).rejects.toThrow(
      SensitiveMemoryError,
    );
    await expect(k.addMemory('Tengo diabetes', 'global')).rejects.toThrow(/sensitive:health/);
    const ok = await k.addMemory('Usa pnpm, no npm', 'global');
    await expect(k.updateMemory(ok.id, 'Soy católico y uso pnpm')).rejects.toThrow(
      /sensitive:religion/,
    );
    await k.putMemory({ id: 'cloud1', text: 'Voto por Morena', scope: 'global', created: 1 });
    await k.putMemory({ id: 'cloud2', text: 'Usa vitest', scope: 'global', created: 2 });
    const r = await k.applyMemoryChanges([], [{ id: ok.id, text: 'Mi sueldo es 30000' }]);
    expect(r.updated).toBe(0);
    const f = await onDisk(dir);
    expect(f.items.map((m) => m.text).sort()).toEqual(['Usa pnpm, no npm', 'Usa vitest']);
    // Nothing of the refused texts reached the disk, not even masked.
    const raw = await readFile(join(dir, 'memories.json'), 'utf8');
    for (const w of ['hunter2', 'diabetes', 'católico', 'Morena', 'sueldo'])
      expect(raw).not.toContain(w);
  });

  it('the remember tool is refused with a reason for the model and saves nothing', async () => {
    const { k } = await make();
    await k.setSensitiveSettings({ off: [], custom: ['proyecto fénix'] });
    const ac = new AbortController();
    const r = await runKnowledgeTool(
      k,
      'remember',
      { text: 'El Proyecto Fenix sale en marzo' },
      undefined,
      ac.signal,
    );
    expect(r.content).toMatch(/Not saved.*"proyecto fénix"/);
    expect(k.memories(undefined, true)).toHaveLength(0);
    const ok = await runKnowledgeTool(
      k,
      'remember',
      { text: 'Usa pnpm', category: 'preferences' },
      undefined,
      ac.signal,
    );
    expect(ok.content).toMatch(/Saved memory \w+ \(preferences\)/);
  });

  it('keeps categories: chosen, guessed, moved and guessed for old memories', async () => {
    const { dir, k } = await make({
      version: 1,
      items: [{ id: 'old1', text: 'Usa yarn', scope: 'global', created: 1 }],
    });
    expect(k.memories(undefined, true)[0]?.category).toBe('tools');
    const a = await k.addMemory('Mi jefe se llama Ana', 'global');
    const b = await k.addMemory('Respuestas cortas', 'global', undefined, 'project');
    expect(a.category).toBe('people');
    expect(b.category).toBe('project');
    expect(await k.setMemoryCategory(b.id, 'preferences')).toBe(true);
    expect(await k.setMemoryCategory('nope', 'tools')).toBe(false);
    const f = await onDisk(dir);
    expect(f.items.find((m) => m.id === b.id)?.category).toBe('preferences');
    const list = await runKnowledgeTool(
      k,
      'list_memories',
      {},
      undefined,
      new AbortController().signal,
    );
    expect(list.content).toContain('(global, people) Mi jefe se llama Ana');
  });

  it('a topic turned on later: old memories leave the prompt and can be deleted', async () => {
    const { dir, k } = await make({
      version: 1,
      items: [
        { id: 'm1', text: 'Mi ex se llama Laura', scope: 'global', created: 1 },
        { id: 'm2', text: 'Usa pnpm, no npm', scope: 'global', created: 2 },
        { id: 'm3', text: 'Tengo diabetes', scope: 'global', created: 3 },
      ],
      sensitive: { off: ['health'], custom: [] },
    });
    // health is off: its memory is in the prompt, and the rule does not name health.
    let prompt = k.promptBlock();
    expect(prompt).toContain('Tengo diabetes');
    expect(prompt).not.toMatch(/Never use remember for anything about:[^\n]*health/);
    await k.setSensitiveSettings({ off: [], custom: ['mi ex'] });
    expect(
      k
        .sensitiveMemories()
        .map((m) => m.id)
        .sort(),
    ).toEqual(['m1', 'm3']);
    prompt = k.promptBlock();
    expect(prompt).toContain('Usa pnpm, no npm');
    expect(prompt).toContain('[m2, tools]');
    expect(prompt).not.toContain('Laura');
    expect(prompt).not.toContain('Tengo diabetes');
    expect(prompt).toMatch(/Never use remember for anything about:.*health.*"mi ex"/);
    expect(await k.forgetSensitive()).toBe(2);
    const f = await onDisk(dir);
    expect(f.items.map((m) => m.id)).toEqual(['m2']);
    expect(f.sensitive).toEqual({ off: [], custom: ['mi ex'] });
    // The settings survive a restart.
    const again = new Knowledge(dir, {} as OmniCore);
    expect(again.sensitiveSettings().custom).toEqual(['mi ex']);
  });
});
