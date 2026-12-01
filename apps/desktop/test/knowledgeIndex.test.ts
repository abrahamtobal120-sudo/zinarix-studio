/**
 * 0A.2: the project index in the background (watcher → only the changed files are read and
 * embedded again) and the embedding model that ships with the app (all-MiniLM-L6-v2 run with
 * ONNX Runtime, no Ollama, no key, no internet).
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { OmniCore } from '@omni/core';
import { Knowledge } from '../src/main/knowledge.js';
import { loadEmbedder } from '../src/main/knowledge/embedWorker.js';
import {
  BUILTIN_EMBED_REF,
  ProcessEmbedder,
  hasBuiltinModel,
  type LocalEmbedder,
} from '../src/main/knowledge/localEmbed.js';
import {
  EMBED_MODEL_FILE,
  basicTokens,
  codeWords,
  encode,
  parseVocab,
  wordPiece,
} from '../src/main/knowledge/wordpiece.js';
import { Workspace } from '../src/main/workspace.js';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const ortDir = join(appRoot, 'node_modules/onnxruntime-web/dist');
const built = join(appRoot, 'dist/bgremove');
// The model: next to the built worker, or in the build's cache.
const modelDir = [built, join(appRoot, 'node_modules/.cache/zinarix-models')].find((d) =>
  existsSync(join(d, EMBED_MODEL_FILE)),
);

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'zx-kindex-'));
  dirs.push(d);
  return d;
}

/** A local embedder that counts what it is asked to embed. */
function fakeLocal(): LocalEmbedder & { texts: string[] } {
  const texts: string[] = [];
  return {
    ref: BUILTIN_EMBED_REF,
    texts,
    available: () => true,
    async embed(t) {
      texts.push(...t);
      return t.map((s) => [s.length % 7, 1, s.includes('token') ? 1 : 0]);
    },
  };
}

function coreWith(embeddings?: string, cloud: string[] = []): OmniCore {
  return {
    config: { roles: embeddings ? { embeddings } : {} },
    async embed(texts: string[]) {
      cloud.push(...texts);
      return { vectors: texts.map(() => [1, 0, 0]) };
    },
  } as unknown as OmniCore;
}

const file = (name: string, n = 40) =>
  Array.from({ length: n }, (_, i) => `export function ${name}${i}() { return ${i}; }`).join('\n');

async function project(): Promise<string> {
  const root = await tmp();
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'src', 'a.ts'), file('alpha'));
  // Long enough for several chunks: an edit at its end leaves the others as they were.
  await writeFile(join(root, 'src', 'b.ts'), file('beta', 300));
  await writeFile(join(root, 'src', 'c.ts'), file('gamma'));
  await writeFile(join(root, 'dist', 'a.js'), file('built'));
  await writeFile(join(root, '.env'), 'SECRET_TOKEN=abc');
  await writeFile(join(root, '.gitignore'), 'dist/\n');
  return root;
}

const tick = () => new Promise((r) => setTimeout(r, 30));

describe('BERT tokenizer of the built-in model', () => {
  const vocab = parseVocab(
    [
      '[PAD]',
      '[UNK]',
      '[CLS]',
      '[SEP]',
      'refresh',
      '##ing',
      'token',
      'auth',
      '(',
      ')',
      'a',
      '##b',
    ].join('\n'),
  );

  it('splits code identifiers into words', () => {
    expect(codeWords('refreshToken get_user HTTPServer')).toBe(
      'refresh Token get user HTTP Server',
    );
  });

  it('lower-cases, strips accents and splits punctuation', () => {
    expect(basicTokens('Canción(Auth)  x')).toEqual(['cancion', '(', 'auth', ')', 'x']);
  });

  it('cuts words into the longest pieces of the vocabulary', () => {
    expect(wordPiece('refreshing', vocab)).toEqual([4, 5]);
    expect(wordPiece('ab', vocab)).toEqual([10, 11]);
    expect(wordPiece('zzz', vocab)).toEqual([vocab.unk]);
  });

  it('wraps in [CLS] … [SEP] and respects the length', () => {
    expect(encode('refreshToken(auth)', vocab)).toEqual([2, 4, 6, 8, 7, 9, 3]);
    const long = encode('token '.repeat(500), vocab, 16);
    expect(long).toHaveLength(16);
    expect(long[0]).toBe(vocab.cls);
    expect(long.at(-1)).toBe(vocab.sep);
  });
});

describe('project index in the background', () => {
  it('indexes once, then a changed file is the only one read and embedded again', async () => {
    const root = await project();
    const local = fakeLocal();
    const k = new Knowledge(await tmp(), coreWith(), local);
    const ws = new Workspace(root);

    expect(k.activeEmbedModel()).toBe(BUILTIN_EMBED_REF);
    await k.watchCode(ws);
    const first = k.codeStatus(root);
    // a.ts, b.ts, c.ts and .gitignore: not dist/ (ignored) nor .env (secret).
    expect(first.files).toBe(4);
    expect(first.model).toBe(BUILTIN_EMBED_REF);
    expect(first.embedded).toBe(first.chunks);
    expect(local.texts.some((t) => t.includes('built') || t.includes('SECRET'))).toBe(false);
    const before = local.texts.length;

    await tick();
    await writeFile(
      join(root, 'src', 'b.ts'),
      `${file('beta', 300)}\nexport const tokenRefresh = 1;`,
    );
    await k.codeChanged(ws, ['src/b.ts']);
    const after = k.codeStatus(root);
    expect(after.reindexed).toEqual(['src/b.ts']);
    expect(after.embedded).toBe(after.chunks);
    // Only the edited end of b.ts is embedded again; its other chunks keep their vectors.
    const again = local.texts.slice(before);
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((t) => t.startsWith('src/b.ts') || t.includes('beta'))).toBe(true);
    expect(after.reused).toBeGreaterThan(0);

    // The new text is found at once.
    const hit = await k.codeSearch(ws, 'tokenRefresh', 3);
    expect(hit.semantic).toBe(true);
    expect(hit.hits[0]?.source).toBe('src/b.ts');
  });

  it('follows new, deleted and ignored files without a full re-scan', async () => {
    const root = await project();
    const local = fakeLocal();
    const k = new Knowledge(await tmp(), coreWith(), local);
    const ws = new Workspace(root);
    await k.watchCode(ws);

    await writeFile(join(root, 'src', 'd.ts'), file('delta'));
    await writeFile(join(root, 'dist', 'b.js'), file('built2'));
    await writeFile(join(root, '.env.local'), 'TOKEN=1');
    await unlink(join(root, 'src', 'c.ts'));
    await k.codeChanged(ws, ['src/d.ts', 'dist/b.js', '.env.local', 'src/c.ts']);
    const st = k.codeStatus(root);
    expect(st.reindexed).toEqual(['src/d.ts']);
    expect(st.files).toBe(4); // a, b, d, .gitignore
    const search = await k.codeSearch(ws, 'gamma0', 10);
    expect(search.hits.some((h) => h.source === 'src/c.ts')).toBe(false);
    expect(local.texts.some((t) => t.includes('built2') || t.includes('TOKEN=1'))).toBe(false);

    // A whole folder deleted at once: what was under it leaves the index.
    await rm(join(root, 'src'), { recursive: true });
    await k.codeChanged(ws, ['src']);
    expect(k.codeStatus(root).files).toBe(1);
  });

  it('with a provider model chosen, the background never embeds (that may be billed)', async () => {
    const root = await project();
    const cloud: string[] = [];
    const k = new Knowledge(
      await tmp(),
      coreWith('openai/text-embedding-3-small', cloud),
      fakeLocal(),
    );
    const ws = new Workspace(root);
    expect(k.activeEmbedModel()).toBe('openai/text-embedding-3-small');
    await k.watchCode(ws);
    await writeFile(join(root, 'src', 'a.ts'), `${file('alpha')}\n// more`);
    await k.codeChanged(ws, ['src/a.ts']);
    expect(cloud).toHaveLength(0);
    expect(k.codeStatus(root).embedded).toBe(0);
    // The search embeds, as before.
    await k.codeSearch(ws, 'alpha', 3, new AbortController().signal);
    expect(cloud.length).toBeGreaterThan(0);
  });

  it('without the built-in model and no model chosen it searches by words (BM25)', async () => {
    const root = await project();
    const none: LocalEmbedder = { ...fakeLocal(), available: () => false };
    const k = new Knowledge(await tmp(), coreWith(), none);
    expect(k.activeEmbedModel()).toBeUndefined();
    const r = await k.codeSearch(new Workspace(root), 'beta3', 3, new AbortController().signal);
    expect(r.semantic).toBe(false);
    expect(r.hits[0]?.source).toBe('src/b.ts');
  });

  it('the folder watcher reaches the index on its own', async () => {
    const root = await project();
    const local = fakeLocal();
    const k = new Knowledge(await tmp(), coreWith(), local);
    const ws = new Workspace(root);
    ws.watch((paths) => void k.codeChanged(ws, paths));
    try {
      await k.watchCode(ws);
      await tick();
      await writeFile(join(root, 'src', 'a.ts'), `${file('alpha')}\nexport const watched = 1;`);
      // The first full scan read every file; wait for the watcher's own update.
      const only = () => {
        const st = k.codeStatus(root);
        return !st.busy && st.reindexed.length === 1 && st.reindexed[0] === 'src/a.ts';
      };
      for (let i = 0; i < 100 && !only(); i++) await new Promise((r) => setTimeout(r, 50));
      expect(k.codeStatus(root).reindexed).toEqual(['src/a.ts']);
      const hits = (await k.codeSearch(ws, 'watched', 5)).hits;
      expect(hits.some((h) => h.source === 'src/a.ts' && h.text.includes('watched'))).toBe(true);
    } finally {
      ws.dispose();
    }
  });
});

describe.skipIf(!modelDir)('the built-in model (all-MiniLM-L6-v2)', () => {
  it('puts a question next to the code that answers it', async () => {
    const embed = await loadEmbedder(modelDir!, ortDir);
    const [q, auth, chat, mail] = await embed([
      'where are auth tokens refreshed',
      'async function renewSession(user) { const token = await oauth.refresh(user.refreshToken); return token; }',
      'export function ChatInput() { return <textarea placeholder="Message" />; }',
      'function sendEmail(to, subject, body) { smtp.send({ to, subject, body }); }',
    ]);
    const cos = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    expect(q!.length).toBe(384);
    expect(cos(q!, q!)).toBeCloseTo(1, 4);
    expect(cos(q!, auth!)).toBeGreaterThan(cos(q!, chat!) + 0.2);
    expect(cos(q!, auth!)).toBeGreaterThan(cos(q!, mail!) + 0.2);
  }, 60_000);
});

describe.skipIf(!hasBuiltinModel(built))('semantic search with the built worker', () => {
  it('finds the file by meaning, with no words in common, in its own process', async () => {
    const root = await tmp();
    await mkdir(join(root, 'src'));
    await writeFile(
      join(root, 'src', 'session.ts'),
      'export async function renewSession(user) {\n  const t = await oauth.refresh(user.refreshToken);\n  return t;\n}\n',
    );
    await writeFile(
      join(root, 'src', 'invoice.ts'),
      'export function invoiceTotal(lines) {\n  return lines.reduce((s, l) => s + l.price * l.qty, 0);\n}\n',
    );
    await writeFile(
      join(root, 'src', 'theme.ts'),
      'export const colors = { primary: "#3355ff", background: "#101010" };\n',
    );
    const local = new ProcessEmbedder(built, process.execPath, {});
    try {
      const k = new Knowledge(await tmp(), coreWith(), local);
      const ws = new Workspace(root);
      await k.watchCode(ws);
      expect(k.codeStatus(root).embedded).toBe(k.codeStatus(root).chunks);
      const r = await k.codeSearch(ws, 'how much does the customer pay in all', 3);
      expect(r.semantic).toBe(true);
      expect(r.hits[0]?.source).toBe('src/invoice.ts');
    } finally {
      local.dispose();
    }
  }, 120_000);
});
