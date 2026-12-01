import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import {
  applyTidy,
  choices,
  normalize,
  parseTidy,
  similar,
  stillValid,
  tidyDue,
  tidyPrompt,
  tidyRules,
  transient,
  type TidyMemory,
} from '../src/shared/memoryTidy.js';
import { Knowledge } from '../src/main/knowledge.js';
import { MemoryTidy } from '../src/main/memoryTidy.js';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);

/** Sample memories like the ones a user collects over months. */
function samples(): TidyMemory[] {
  const g = (id: string, text: string, daysAgo: number): TidyMemory => ({
    id,
    text,
    scope: 'global',
    created: NOW - daysAgo * DAY,
  });
  const p = (id: string, text: string, daysAgo: number, project = '/proj/tienda'): TidyMemory => ({
    id,
    text,
    scope: 'project',
    project,
    created: NOW - daysAgo * DAY,
  });
  return [
    g('dup1', 'Responde siempre en español.', 90),
    g('dup2', 'responde siempre en Español', 10),
    g('sim1', 'El usuario prefiere commits cortos en inglés con prefijo feat/fix.', 60),
    g('sim2', 'Prefiere commits cortos en inglés con prefijo feat/fix y sin emojis.', 5),
    g('pm-old', 'Usa npm para instalar dependencias.', 120),
    g('pm-new', 'Usa pnpm, no npm, en todos los proyectos.', 3),
    g('tmp-old', 'Por ahora no toques la carpeta legacy/.', 45),
    g('tmp-new', 'Esta semana estoy de vacaciones, respuestas breves.', 2),
    g('keep', 'Mi zona horaria es America/Mexico_City.', 200),
    // Related to "keep" but not close enough for the rules: only a model would merge them.
    g('tz2', 'Mi zona horaria es la de Ciudad de México.', 15),
    p('proj-tabs', 'En este proyecto se indenta con tabs.', 30),
    p('proj-spaces', 'Indentación con 2 espacios en este proyecto.', 4),
    p('gone', 'La base de datos de pruebas es SQLite.', 50, '/proj/borrado'),
    // Same text as a global one, but another scope: not a duplicate.
    p('dup-proj', 'Responde siempre en español.', 20),
  ];
}

const exists = (folder: string) => folder !== '/proj/borrado';

describe('memoryTidy: reading memories', () => {
  it('normalizes, compares and spots choices and temporary wording', () => {
    expect(normalize('  Responde SIEMPRE en Español. ')).toBe('responde siempre en espanol');
    expect(similar('Prefiere commits cortos en inglés', 'Commits cortos en inglés, prefiere')).toBe(
      true,
    );
    expect(similar('Usa pnpm', 'Usa npm')).toBe(false);
    expect(similar('Le gustan los tests con vitest', 'La base de datos es Postgres 16')).toBe(
      false,
    );

    expect(choices('Usa pnpm, no npm, en todos los proyectos.').get('package-manager')).toBe(
      'pnpm',
    );
    expect(choices('Nunca uses yarn; usa bun.').get('package-manager')).toBe('bun');
    expect(choices('npm o yarn, me da igual').has('package-manager')).toBe(false);
    expect(choices('Responde en inglés').get('answer-language')).toBe('en');
    // "inglés" in a commit rule is not the answer language.
    expect(choices('Commits en inglés').has('answer-language')).toBe(false);
    expect(choices('Indenta con 4 espacios').get('indent-size')).toBe('4');
    expect(choices('Las pruebas van con vitest').get('test-runner')).toBe('vitest');

    expect(transient('Por ahora no toques legacy')).toBe(true);
    expect(transient('For now, skip the e2e tests')).toBe(true);
    expect(transient('Mi zona horaria es America/Mexico_City')).toBe(false);
  });
});

describe('memoryTidy: rules', () => {
  it('finds repeated, similar, contradictory, stale and orphan memories', () => {
    const props = tidyRules(samples(), { now: NOW, exists });
    const by = (id: string) => props.find((p) => p.items.some((i) => i.id === id));

    const dup = by('dup1')!;
    expect(dup).toMatchObject({
      kind: 'merge',
      reason: 'duplicate',
      keep: 'dup2',
      source: 'rules',
    });
    expect(dup.items.map((i) => i.id).sort()).toEqual(['dup1', 'dup2']);

    const sim = by('sim1')!;
    expect(sim).toMatchObject({ kind: 'merge', reason: 'similar', keep: 'sim2' });
    // The fuller text wins.
    expect(sim.text).toContain('sin emojis');

    expect(by('pm-old')).toMatchObject({
      kind: 'remove',
      reason: 'contradiction',
      detail: 'pm-new',
    });
    expect(by('pm-new')).toBeUndefined();

    // Old and temporary: removed; temporary but recent: kept.
    expect(by('tmp-old')).toMatchObject({ kind: 'remove', reason: 'stale' });
    expect(by('tmp-new')).toBeUndefined();

    // tabs vs spaces in the same project: the newer (spaces) wins.
    expect(by('proj-tabs')).toMatchObject({ reason: 'contradiction', detail: 'proj-spaces' });

    expect(by('gone')).toMatchObject({
      kind: 'remove',
      reason: 'missing-project',
      detail: '/proj/borrado',
    });

    // A project memory never merges with a global one.
    expect(by('dup-proj')).toBeUndefined();
    expect(by('keep')).toBeUndefined();

    // Each memory is in one proposal at most, and ids are stable fingerprints.
    const ids = props.flatMap((p) => p.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(tidyRules(samples(), { now: NOW, exists }).map((p) => p.id)).toEqual(
      props.map((p) => p.id),
    );
  });

  it('proposes nothing for a tidy list', () => {
    const ok: TidyMemory[] = [
      { id: 'a', text: 'Usa pnpm.', scope: 'global', created: NOW },
      { id: 'b', text: 'Responde en español.', scope: 'global', created: NOW },
      { id: 'c', text: 'Mi editor es Zinarix.', scope: 'global', created: NOW },
    ];
    expect(tidyRules(ok, { now: NOW })).toEqual([]);
  });
});

describe('memoryTidy: applying', () => {
  it('turns approved proposals into removals and rewrites, skipping stale ones', () => {
    const items = samples();
    const props = tidyRules(items, { now: NOW, exists });
    const dup = props.find((p) => p.reason === 'duplicate')!;
    const sim = props.find((p) => p.reason === 'similar')!;
    const gone = props.find((p) => p.reason === 'missing-project')!;

    const r = applyTidy(items, [dup, sim, gone], {
      [sim.id]: 'Commits cortos en inglés (feat/fix), sin emojis.',
    });
    expect(r.applied).toEqual([dup.id, sim.id, gone.id]);
    expect(r.remove.sort()).toEqual(['dup1', 'gone', 'sim1']);
    // dup2 stays with the better written text of dup1; sim2 gets the user's text.
    expect(r.update).toEqual([
      { id: 'dup2', text: 'Responde siempre en español.' },
      { id: 'sim2', text: 'Commits cortos en inglés (feat/fix), sin emojis.' },
    ]);

    // The memory changed after the proposal: skipped, and dropped by stillValid.
    const changed = items.map((m) => (m.id === 'dup1' ? { ...m, text: 'Responde en inglés.' } : m));
    expect(applyTidy(changed, [dup]).skipped).toEqual([dup.id]);
    expect(stillValid(props, changed).some((p) => p.id === dup.id)).toBe(false);
  });

  it('checks what a model proposes', () => {
    const items = samples();
    const skip = new Set(['dup1', 'dup2']);
    const prompt = tidyPrompt(items, skip, 'es')!;
    expect(prompt.system).toContain('JSON');
    expect(prompt.user).toContain('keep | global');
    expect(prompt.user).not.toContain('dup1');

    const answer =
      'Aquí va:\n```json\n' +
      JSON.stringify({
        changes: [
          { kind: 'merge', ids: ['keep', 'tz2'], text: 'Zona horaria: CDMX.', reason: 'x' },
          // Mixed scopes: dropped.
          { kind: 'merge', ids: ['keep', 'proj-tabs'], text: 'x', reason: 'x' },
          // Already in a rule proposal: dropped.
          { kind: 'remove', ids: ['dup1'], reason: 'x' },
          // Unknown id: dropped.
          { kind: 'remove', ids: ['nope'], reason: 'x' },
          {
            kind: 'rewrite',
            ids: ['pm-new'],
            text: 'Usa pnpm en todos los proyectos.',
            reason: 'más clara',
          },
          // Same text: dropped.
          {
            kind: 'rewrite',
            ids: ['sim1'],
            text: 'el usuario prefiere commits cortos en ingles con prefijo feat fix',
            reason: 'x',
          },
          { kind: 'explode', ids: ['gone'] },
          // What a 1.5B model really proposed: unrelated memories merged, and a rewrite into
          // something else. Both dropped.
          { kind: 'merge', ids: ['keep', 'sim2'], text: 'Zona horaria y commits.', reason: 'x' },
          { kind: 'rewrite', ids: ['proj-spaces'], text: 'Usa Docker para todo.', reason: 'x' },
        ],
      }) +
      '\n```';
    const out = parseTidy(answer, items, skip);
    expect(out.map((p) => [p.kind, p.items.map((i) => i.id)])).toEqual([
      ['merge', ['keep', 'tz2']],
      ['rewrite', ['pm-new']],
    ]);
    expect(out[0]).toMatchObject({ keep: 'tz2', source: 'ai', reason: 'ai' });
    expect(out[1]!.detail).toBe('más clara');
    expect(parseTidy('no JSON here', items, skip)).toEqual([]);
  });

  it('runs at night or when closing, at most once every 20 hours', () => {
    const at = (h: number) => new Date(2026, 10, 30, h, 15).getTime();
    expect(tidyDue(at(3), undefined)).toBe(true);
    expect(tidyDue(at(14), undefined)).toBe(false);
    expect(tidyDue(at(14), undefined, true)).toBe(true);
    expect(tidyDue(at(3), at(3) - 2 * 3_600_000, true)).toBe(false);
    expect(tidyDue(at(3), at(3) - 21 * 3_600_000)).toBe(true);
  });
});

describe('MemoryTidy with real memories on disk', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  });

  async function setup() {
    const dir = await mkdtemp(join(tmpdir(), 'zx-tidy-'));
    dirs.push(dir);
    const items = samples();
    // Two project memories of a folder that does exist on disk.
    const project = await mkdtemp(join(tmpdir(), 'zx-tidy-proj-'));
    dirs.push(project);
    const mems = items.map((m) => (m.project === '/proj/tienda' ? { ...m, project } : m));
    await writeFile(join(dir, 'memories.json'), JSON.stringify({ version: 1, items: mems }));
    const knowledge = new Knowledge(dir, {} as OmniCore);
    return { dir, knowledge };
  }

  it('closing runs the rules, approving changes the memories, dismissing remembers', async () => {
    const { dir, knowledge } = await setup();
    let notified = 0;
    let asked = 0;
    const tidy = new MemoryTidy(dir, knowledge, {
      exists: (f) => existsSync(f),
      now: () => NOW,
      ask: async () => {
        asked++;
        return null;
      },
    });
    tidy.onChange = (_s, fresh) => (notified += fresh);

    expect(tidy.state()).toMatchObject({ auto: true, running: false, proposals: [] });
    tidy.closing();
    // Closing never calls a model.
    expect(asked).toBe(0);
    const s = tidy.state();
    expect(s.lastRun).toBe(NOW);
    const reasons = s.proposals.map((p) => p.reason).sort();
    expect(reasons).toEqual([
      'contradiction',
      'contradiction',
      'duplicate',
      'missing-project',
      'similar',
      'stale',
    ]);
    expect(notified).toBe(6);
    // Saved for the next start.
    const file = JSON.parse(await readFile(join(dir, 'memory-tidy.json'), 'utf8'));
    expect(file.proposals).toHaveLength(6);
    // Closing again the same day does nothing.
    tidy.closing();
    expect(notified).toBe(6);

    // Nothing changed yet: all memories still there.
    expect(knowledge.memories(undefined, true)).toHaveLength(14);

    const dup = s.proposals.find((p) => p.reason === 'duplicate')!;
    const stale = s.proposals.find((p) => p.reason === 'stale')!;
    const gone = s.proposals.find((p) => p.reason === 'missing-project')!;
    const r = await tidy.apply([dup.id, stale.id]);
    expect(r).toMatchObject({ applied: 2, skipped: 0, removed: 2 });
    const ids = knowledge.memories(undefined, true).map((m) => m.id);
    expect(ids).not.toContain('dup1');
    expect(ids).not.toContain('tmp-old');
    expect(ids).toContain('dup2');
    const disk = JSON.parse(await readFile(join(dir, 'memories.json'), 'utf8'));
    expect(disk.items).toHaveLength(12);

    tidy.dismiss([gone.id]);
    expect(tidy.state().proposals.map((p) => p.id)).not.toContain(gone.id);
    // A later run does not bring a dismissed proposal back.
    await tidy.run(true);
    expect(tidy.state().proposals.map((p) => p.id)).not.toContain(gone.id);
    expect(asked).toBe(1);

    // Editing a memory by hand voids its pending proposal.
    const sim = tidy.state().proposals.find((p) => p.reason === 'similar')!;
    await knowledge.updateMemory('sim1', 'Commits en español.');
    expect(tidy.state().proposals.map((p) => p.id)).not.toContain(sim.id);
  });

  it('asks a model for what the rules miss, and keeps the rules when it fails', async () => {
    const { dir, knowledge } = await setup();
    const seen: string[] = [];
    let fail = false;
    const tidy = new MemoryTidy(dir, knowledge, {
      exists: (f) => existsSync(f),
      now: () => NOW,
      ask: async (req, manual) => {
        seen.push(`${manual}`);
        if (fail) throw new Error('model offline');
        expect(req.user).toContain('Mi zona horaria');
        // What the rules decided stays out: memories in a proposal and the winners.
        expect(req.user).not.toContain('pm-new');
        expect(req.user).not.toContain('proj-spaces');
        expect(req.user).not.toContain('dup1');
        return {
          text: JSON.stringify({
            changes: [
              {
                kind: 'rewrite',
                ids: ['keep'],
                text: 'Zona horaria: America/Mexico_City (CDMX).',
                reason: 'más completa',
              },
            ],
          }),
          model: 'ollama/qwen2.5:3b',
        };
      },
    });
    const s = await tidy.run(false);
    expect(seen).toEqual(['false']);
    expect(s.lastModel).toBe('ollama/qwen2.5:3b');
    const ai = s.proposals.find((p) => p.source === 'ai')!;
    expect(ai).toMatchObject({
      kind: 'rewrite',
      text: 'Zona horaria: America/Mexico_City (CDMX).',
    });

    // The user edits the text before approving.
    await tidy.apply([ai.id], { [ai.id]: 'Zona horaria: CDMX.' });
    expect(knowledge.memories(undefined, true).find((m) => m.id === 'keep')!.text).toBe(
      'Zona horaria: CDMX.',
    );

    fail = true;
    const after = await tidy.run(true);
    expect(after.error).toBe('model offline');
    expect(after.proposals.length).toBeGreaterThan(0);
    expect(after.lastModel).toBeUndefined();

    tidy.setAuto(false);
    expect(tidy.state().auto).toBe(false);
  });
});
