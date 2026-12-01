// Fase 2.6: search in every past chat. The SQLite index of the history (packages/core: the
// messages_fts table kept by triggers, the embeddings table and the filters), the search by
// meaning with a fake embedding model, the blend of both, and the position of each message that
// "Retomar desde aquí" opens the chat at.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { History, ftsQuery, migrate, openDb, type Db } from '@omni/core';
import {
  HIT_CLOSE,
  HIT_OPEN,
  blendHits,
  capPerConversation,
  embeddingParts,
  hasSearch,
  markWords,
  meaningCut,
  meaningSnippet,
  rangeBounds,
  snippetParts,
} from '../src/shared/chatHistorySearch';
import { ChatHistorySearch } from '../src/main/chatHistorySearch';
import type { LocalEmbedder } from '../src/main/knowledge/localEmbed';

const DAY = 86_400_000;
const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) d.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fresh(): { db: Db; h: History; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'zs-chs-'));
  dirs.push(dir);
  const file = join(dir, 'omni.db');
  const db = openDb(file);
  dbs.push(db);
  return { db, h: new History(db), file };
}

/** Moves the times of the messages of a conversation back by `days` (the clock is not mocked). */
function age(db: Db, cid: string, days: number): void {
  db.prepare('UPDATE messages SET ts = ts - ? WHERE conversation_id = ?').run(days * DAY, cid);
  db.prepare(
    'UPDATE conversations SET created_at = created_at - ?, updated_at = updated_at - ? WHERE id = ?',
  ).run(days * DAY, days * DAY, cid);
}

/**
 * A fake embedding model that knows a few synonyms: words of the same group land on the same
 * dimension, so "coche" is close to "auto" by meaning without sharing a letter.
 */
const GROUPS: string[][] = [
  ['coche', 'auto', 'vehiculo', 'carro'],
  ['pagar', 'cobro', 'factura', 'stripe', 'tarjeta'],
  ['login', 'sesion', 'contrasena', 'autenticacion', 'oauth'],
  ['perro', 'gato', 'mascota'],
  ['docker', 'contenedor', 'imagen'],
];
const fold = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function fakeVec(text: string): number[] {
  const v = new Array<number>(GROUPS.length + 8).fill(0);
  for (const w of text
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(fold)) {
    const g = GROUPS.findIndex((grp) => grp.some((x) => w.startsWith(x)));
    if (g >= 0) v[g]! += 1;
    else v[GROUPS.length + (w.length % 8)]! += 0.05;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
class FakeEmbedder implements LocalEmbedder {
  readonly ref = 'zinarix/fake-minilm';
  calls: string[][] = [];
  fail = false;
  constructor(private readonly on = true) {}
  available() {
    return this.on;
  }
  embed(texts: string[]) {
    this.calls.push(texts);
    if (this.fail) return Promise.reject(new Error('worker crashed'));
    return Promise.resolve(texts.map(fakeVec));
  }
}

/** A small history: three projects, two models, chats of different ages. */
function seed(h: History, db: Db) {
  const a = h.create('Pagos con Stripe', 'openai/gpt-5', 'C:/tienda');
  h.append(a.id, { role: 'user', content: '¿Cómo cobro con tarjeta en la tienda?' });
  h.append(
    a.id,
    { role: 'assistant', content: 'Usa Stripe Checkout y un webhook.' },
    'openai/gpt-5',
  );
  h.append(a.id, { role: 'user', content: 'Y la migración de la tabla de pedidos?' });
  h.append(
    a.id,
    {
      role: 'assistant',
      // Saved as text parts (as older chats were): the index reads those too.
      content: [{ type: 'text', text: 'Agrega la columna con una migración.' }],
    } as never,
    'openai/gpt-5',
  );
  const b = h.create('Login', 'anthropic/claude-x', 'C:/api');
  h.append(b.id, { role: 'user', content: 'El login falla con OAuth' });
  h.append(b.id, { role: 'assistant', content: 'Revisa el redirect URI.' }, 'anthropic/claude-x');
  // A tool result is not a message of the chat: it is not searched.
  h.append(b.id, { role: 'tool', content: 'migración tool output', toolCallId: 't1' } as never);
  const c = h.create('Mi coche', 'openai/gpt-5', 'C:/tienda');
  h.append(c.id, { role: 'user', content: 'Quiero vender mi auto usado' });
  h.append(
    c.id,
    { role: 'assistant', content: 'Publica fotos claras del vehículo.' },
    'openai/gpt-5',
  );
  age(db, c.id, 40);
  return { a, b, c };
}

describe('pure part', () => {
  it('turns what the user typed into a safe FTS query', () => {
    expect(ftsQuery('migración tabla')).toBe('"migración"* "tabla"*');
    expect(ftsQuery('a OR b')).toBe('"a"* "OR"* "b"*');
    expect(ftsQuery('"; DROP TABLE x; --')).toBe('"DROP"* "TABLE"* "x"*');
    expect(ftsQuery('foo bar', true)).toBe('"foo"* OR "bar"*');
    expect(ftsQuery('  ¿?¡! ')).toBe('');
  });

  it('date ranges', () => {
    const now = new Date(2026, 10, 30, 15).getTime();
    expect(rangeBounds('any', undefined, undefined, now)).toEqual({});
    expect(rangeBounds('week', undefined, undefined, now)).toEqual({ from: now - 7 * DAY });
    const c = rangeBounds('custom', '2026-11-20', '2026-11-10', now);
    expect(c.from).toBe(new Date(2026, 10, 10).getTime());
    expect(c.to).toBe(new Date(2026, 10, 21).getTime() - 1); // the whole last day, swapped
    expect(rangeBounds('custom', '2026-02-31', '', now)).toEqual({}); // not a real day
    expect(hasSearch({ query: '' })).toBe(false);
    expect(hasSearch({ query: '', range: 'custom' })).toBe(false);
    expect(hasSearch({ query: '', range: 'custom', from: '2026-01-01' })).toBe(true);
    expect(hasSearch({ query: ' x ' })).toBe(true);
  });

  it('cuts long messages into a few parts for the embeddings', () => {
    expect(embeddingParts('Hola.')).toEqual(['Hola.']);
    const long = Array.from({ length: 80 }, (_, i) => `Frase número ${i} del texto largo.`).join(
      ' ',
    );
    const parts = embeddingParts(long);
    expect(parts).toHaveLength(4);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(700);
    expect(parts[0]!.endsWith('.')).toBe(true);
    // A long code block is shortened, not embedded whole.
    const code = `Mira:\n\`\`\`ts\n${'x'.repeat(5000)}\n\`\`\`\nListo.`;
    expect(embeddingParts(code).join(' ').length).toBeLessThan(800);
  });

  it('blends both rankings and keeps a few hits per chat', () => {
    const b = blendHits([{ messageId: 1 }, { messageId: 2 }], [{ messageId: 3 }, { messageId: 2 }]);
    expect(b[0]).toEqual({ messageId: 2, via: 'both' });
    expect(b.map((x) => x.via)).toEqual(['both', 'text', 'meaning']);
    const hits = [1, 2, 3, 4, 5].map((n) => ({ n, conversation: { id: n < 5 ? 'a' : 'b' } }));
    expect(capPerConversation(hits, 3).map((x) => x.n)).toEqual([1, 2, 3, 5]);
  });

  it('meaning hits must stand out from the rest of the history', () => {
    // Scores of the built-in model measured on a real history (scripts/chat-history-search-smoke).
    // "vehicle selling": two messages about a car stand far above the rest.
    const car = meaningCut([0.66, 0.46, 0.18, 0.14, 0.1, 0.09, 0.06, 0.04, -0.03]);
    expect(car).toBeCloseTo(0.46);
    // "pagos con tarjeta": Spanish the model does not understand, everything ~0.4: no hit.
    expect(meaningCut([0.44, 0.44, 0.44, 0.42, 0.39, 0.23, 0.2, 0.03, -0.02])).toBeNull();
    // "login": one clear match.
    expect(meaningCut([0.5, 0.23, 0.12, 0.11, 0.1, 0.05, 0.03, 0.02, 0.01])).toBeCloseTo(0.35);
    expect(meaningCut([0.3, 0.01, 0])).toBeNull(); // too weak
    // "cuerpo crudo" on the smoke's history: the real match (0.62) over a crowd at ~0.4–0.46
    // (median 0.38); the crowd stays out.
    const crowd = [0.62, 0.46, 0.45, 0.45, ...Array<number>(40).fill(0.38), 0.3, 0.2];
    expect(meaningCut(crowd)).toBeCloseTo(0.58);
    expect(meaningCut([])).toBeNull();
  });

  it('marks the matched words and splits snippets safely', () => {
    expect(markWords('La Migración de datos', 'migracion')).toBe(
      `La ${HIT_OPEN}Migración${HIT_CLOSE} de datos`,
    );
    expect(snippetParts(`a ${HIT_OPEN}b${HIT_CLOSE} c`)).toEqual([
      { text: 'a ', hit: false },
      { text: 'b', hit: true },
      { text: ' c', hit: false },
    ]);
    // A mark cut in half never shows its control character.
    expect(
      snippetParts(`x ${HIT_OPEN}y`)
        .map((p) => p.text)
        .join(''),
    ).toBe('x y');
    expect(meaningSnippet('palabra '.repeat(100), 'palabra').length).toBeLessThan(300);
  });
});

describe('index of the history (packages/core)', () => {
  it('finds words in every chat, without accents and by prefix, with the position', () => {
    const { h, db } = fresh();
    const { a, b } = seed(h, db);
    const hits = h.searchMessages('migracion');
    expect(hits.map((x) => x.conversation.id)).toEqual([a.id, a.id]); // not the tool result
    const byPos = Object.fromEntries(hits.map((x) => [x.position, x]));
    expect(byPos[2]!.role).toBe('user');
    expect(byPos[3]!.role).toBe('assistant');
    expect(byPos[3]!.snippet).toContain(`${HIT_OPEN}migración${HIT_CLOSE}`);
    // The position is the index among the user / assistant messages the chat window loads.
    const shown = h.get(a.id)!.messages.filter((m) => m.role !== 'tool' && m.role !== 'system');
    expect(shown[byPos[2]!.position]!.message.content).toContain('migración');
    expect(h.searchMessages('oaut').map((x) => x.conversation.id)).toEqual([b.id]);
    expect(h.searchMessages('webhook stripe')).toHaveLength(1); // every word, in any order
    expect(h.searchMessages('webhook pedidos')).toHaveLength(0);
    expect(h.searchMessages('webhook pedidos', {}, 60, true)).toHaveLength(2); // any word
    // FTS syntax typed by the user is just words.
    expect(() => h.searchMessages('NEAR( "x OR * )')).not.toThrow();
  });

  it('filters by project, model and date', () => {
    const { h, db } = fresh();
    const { a, c } = seed(h, db);
    expect(h.searchMessages('auto').map((x) => x.conversation.id)).toEqual([c.id]);
    expect(h.searchMessages('auto', { project: 'C:/api' })).toHaveLength(0);
    expect(h.searchMessages('auto', { project: 'C:/tienda' })).toHaveLength(1);
    expect(h.searchMessages('auto', { from: Date.now() - 30 * DAY })).toHaveLength(0);
    expect(h.searchMessages('auto', { to: Date.now() - 30 * DAY })).toHaveLength(1);
    expect(h.searchMessages('stripe', { model: 'anthropic/claude-x' })).toHaveLength(0);
    expect(h.searchMessages('stripe', { model: 'openai/gpt-5' })).toHaveLength(1);
    expect(
      h
        .listFiltered({ model: 'openai/gpt-5' })
        .map((x) => x.id)
        .sort(),
    ).toEqual([a.id, c.id].sort());
    expect(h.listFiltered({ from: Date.now() - 7 * DAY }).map((x) => x.id)).not.toContain(c.id);
    expect(h.searchTitles('stripe pagos').map((x) => x.id)).toEqual([a.id]);
    const f = h.facets();
    expect(f.models.map((m) => [m.model, m.count])).toEqual([
      ['openai/gpt-5', 2],
      ['anthropic/claude-x', 1],
    ]);
    expect(f.projects.map((p) => p.project).sort()).toEqual(['C:/api', 'C:/tienda']);
  });

  it('stays in step: rewind, delete, cloud import and clear', () => {
    const { h, db } = fresh();
    const { a, b } = seed(h, db);
    h.saveVectors('m', [
      {
        messageId: h.searchMessages('webhook')[0]!.messageId,
        part: 0,
        vec: new Float32Array([1, 0]),
      },
    ]);
    // "Rewind here" on the second question drops it and its answer.
    h.truncateAtUser(a.id, 1);
    expect(h.searchMessages('migracion')).toHaveLength(0);
    expect(h.searchMessages('webhook')).toHaveLength(1);
    // Deleting a conversation (cascade) takes its text and its embeddings out.
    h.delete(a.id);
    expect(h.searchMessages('webhook')).toHaveLength(0);
    expect(h.vectors('m')).toHaveLength(0);
    // A conversation that comes from another PC is searchable at once (and replaced cleanly).
    const msgs = h.get(b.id)!.messages;
    h.importConversation(
      { id: b.id, title: 'Login', createdAt: 1, updatedAt: 2, model: null, project: 'C:/api' },
      [
        ...msgs,
        {
          message: { role: 'user', content: 'Ahora con passkeys' },
          model: null,
          ts: 3,
          display: null,
        },
      ],
    );
    expect(h.searchMessages('passkeys')).toHaveLength(1);
    expect(h.searchMessages('login')).toHaveLength(1);
    h.clear();
    expect(h.searchMessages('login')).toHaveLength(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number }).n).toBe(0);
  });

  it('an existing history is indexed when the app updates (migration 4 fills the index)', () => {
    const { h, db, file } = fresh();
    seed(h, db);
    // Back to schema 3, as a database of the previous version (with its chats) would be.
    db.exec(`DROP TRIGGER messages_fts_insert; DROP TRIGGER messages_fts_delete;
      DROP TABLE messages_fts; DROP TABLE message_vectors; UPDATE schema_version SET version = 3;`);
    db.close();
    dbs.splice(dbs.indexOf(db), 1);
    const old = new DatabaseSync(file);
    expect(migrate(old)).toBe(4);
    old.close();
    const again = openDb(file);
    dbs.push(again);
    const h2 = new History(again);
    expect(h2.searchMessages('migracion')).toHaveLength(2);
    expect(h2.searchMessages('vehiculo')).toHaveLength(1);
    expect(h2.searchMessages('tool')).toHaveLength(0); // tool results were left out
  });
});

describe('ChatHistorySearch (words + meaning)', () => {
  it('embeds the history in the background, newest first, and finds by meaning', async () => {
    const { h, db } = fresh();
    const { c } = seed(h, db);
    const emb = new FakeEmbedder();
    const s = new ChatHistorySearch(h, emb);
    expect(s.progress()).toEqual({ embedded: 0, total: 8 });
    await s.indexPending();
    expect(s.progress()).toEqual({ embedded: 8, total: 8 });
    await s.indexPending(); // nothing left: the model is not called again
    expect(emb.calls).toHaveLength(1);

    // "carro" is in no message: only the meaning finds the chat about the car.
    const r = await s.search({ query: 'carro' });
    expect(r.meaning).toMatchObject({ available: true, used: true, embedded: 8, total: 8 });
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits.every((x) => x.conversation.id === c.id && x.via === 'meaning')).toBe(true);
    expect(r.hits[0]!.snippet.length).toBeGreaterThan(5);
    const words = await s.search({ query: 'carro', mode: 'text' });
    expect(words.hits).toHaveLength(0);
    expect(words.meaning.used).toBe(false);

    // Found both ways goes first and says so.
    const both = await s.search({ query: 'stripe' });
    expect(both.hits[0]!.via).toBe('both');
    expect(both.hits[0]!.snippet).toContain(HIT_OPEN);
    expect(both.conversations.map((x) => x.title)).toEqual(['Pagos con Stripe']);

    // Filters apply to what the meaning finds too.
    expect((await s.search({ query: 'carro', range: 'week' })).hits).toHaveLength(0);
    expect((await s.search({ query: 'carro', project: 'C:/api' })).hits).toHaveLength(0);
    expect((await s.search({ query: 'carro', model: 'openai/gpt-5' })).hits.length).toBeGreaterThan(
      0,
    );
    expect((await s.search({ query: 'carro', mode: 'meaning' })).hits.length).toBeGreaterThan(0);
  });

  it('new messages get their embedding; deleted ones never come back', async () => {
    const { h, db } = fresh();
    const { b } = seed(h, db);
    const s = new ChatHistorySearch(h, new FakeEmbedder());
    await s.indexPending();
    const d = h.create('Mascotas', 'openai/gpt-5', 'C:/casa');
    h.append(d.id, { role: 'user', content: 'Mi perro no come' });
    expect(s.progress().embedded).toBe(8);
    await s.indexPending();
    expect(s.progress()).toEqual({ embedded: 9, total: 9 });
    expect((await s.search({ query: 'gato' })).hits.map((x) => x.conversation.id)).toEqual([d.id]);
    h.delete(d.id);
    expect((await s.search({ query: 'gato' })).hits).toHaveLength(0);
    // Login chat by meaning ("sesión" ≈ login / OAuth).
    expect((await s.search({ query: 'sesión' })).hits[0]!.conversation.id).toBe(b.id);
  });

  it('without the model, or when it fails, words still work', async () => {
    const { h, db } = fresh();
    seed(h, db);
    const off = new ChatHistorySearch(h, new FakeEmbedder(false));
    await off.indexPending();
    const r = await off.search({ query: 'stripe' });
    expect(r.meaning).toEqual({ available: false, used: false, embedded: 0, total: 0 });
    expect(r.hits.map((x) => x.via)).toEqual(['text']);
    expect(off.facets().meaning.available).toBe(false);

    const emb = new FakeEmbedder();
    emb.fail = true;
    const broken = new ChatHistorySearch(h, emb);
    await broken.indexPending();
    expect(broken.progress().embedded).toBe(0);
    const w = await broken.search({ query: 'stripe' });
    expect(w.meaning.used).toBe(false);
    expect(w.hits.length).toBe(1);
    // The same messages are not retried in a loop.
    const calls = emb.calls.length;
    await broken.indexPending();
    expect(emb.calls.length).toBe(calls);
  });

  it('filters without words list the chats; nothing asked lists nothing', async () => {
    const { h, db } = fresh();
    const { a, b, c } = seed(h, db);
    const s = new ChatHistorySearch(h, undefined);
    expect((await s.search({ query: '' })).conversations).toEqual([]);
    const m = await s.search({ query: '', model: 'anthropic/claude-x' });
    expect(m.conversations.map((x) => x.id)).toEqual([b.id]);
    expect(m.hits).toEqual([]);
    const old = await s.search({
      query: '',
      range: 'custom',
      to: new Date(Date.now() - 35 * DAY).toISOString().slice(0, 10),
    });
    expect(old.conversations.map((x) => x.id)).toEqual([c.id]);
    const proj = await s.search({ query: '', project: 'C:/tienda' });
    expect(proj.conversations.map((x) => x.id).sort()).toEqual([a.id, c.id].sort());
    // Empty chats (no message) are not offered.
    h.create('Vacío', undefined, 'C:/tienda');
    expect((await s.search({ query: '', project: 'C:/tienda' })).conversations).toHaveLength(2);
  });

  it('at most three hits of one chat', async () => {
    const { h } = fresh();
    const a = h.create('Largo', 'openai/gpt-5', 'C:/x');
    for (let i = 0; i < 8; i++) h.append(a.id, { role: 'user', content: `docker paso ${i}` });
    const b = h.create('Otro', 'openai/gpt-5', 'C:/x');
    h.append(b.id, { role: 'user', content: 'docker en otro chat' });
    const r = await new ChatHistorySearch(h, undefined).search({ query: 'docker' });
    expect(r.hits.filter((x) => x.conversation.id === a.id)).toHaveLength(3);
    expect(r.hits.some((x) => x.conversation.id === b.id)).toBe(true);
  });
});
