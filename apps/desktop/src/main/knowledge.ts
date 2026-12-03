import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OmniCore } from '@omni/core';
import type { ToolDefinition } from '@omni/shared';
import { redact } from '@omni/security';
import type { DocSourceView, KnowledgeHit, MemoryView } from '../shared/api.js';
import {
  cleanSensitive,
  guessCategory,
  isMemoryCategory,
  MEMORY_CATEGORIES,
  SensitiveMemoryError,
  sensitiveMatch,
  sensitiveRefusal,
  sensitiveSummary,
} from '../shared/memoryCategories.js';
import type {
  MemoryCategory,
  SensitiveMatch,
  SensitiveSettings,
} from '../shared/memoryCategories.js';
import { isSecretFile } from './guard.js';
import type { SystemPreview } from './system.js';
import { assertNotMetadata } from './system.js';
import type { Workspace } from './workspace.js';
import {
  bm25Scores,
  buildBm25,
  chunkCode,
  chunkProse,
  cosine,
  docLinks,
  htmlToText,
  rank,
} from './knowledgeText.js';
import type { Bm25Index, Chunk } from './knowledgeText.js';
import { ignoreBase, ignoreFilesIn, isIgnored, parseIgnore } from '../shared/ignore.js';
import type { IgnoreRule } from '../shared/ignore.js';
import type { LocalEmbedder } from './knowledge/localEmbed.js';

const MAX_MEMORIES = 300;
const MAX_MEMORY_CHARS = 600;
/** Characters of memories that go into every system prompt at most. */
const MAX_PROMPT_MEMORIES = 5000;

const DOC_MAX_PAGES = 60;
const DOC_TIMEOUT = 15_000;
const DOC_MAX_BYTES = 3 * 1024 * 1024;

const CODE_MAX_FILE = 512 * 1024;
const CODE_MAX_FILES = 15_000;
/** Chunks embedded at most per index (the rest stays lexical-only). */
const MAX_EMBEDDED = 8000;
const EMBED_BATCH = 64;
/** Re-scan the project for changed files at most this often. */
const REFRESH_EVERY = 4000;
/** 0A.2: with the folder watched, a full re-scan is only a safety net (missed events). */
const REFRESH_WATCHED = 10 * 60_000;
/** A watcher batch with more files than this is checked with a full re-scan. */
const MAX_CHANGED = 300;

const SKIP_EXT =
  /\.(png|jpe?g|gif|bmp|ico|webp|avif|svg|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|o|a|so|dll|dylib|exe|bin|wasm|mp[34]|mov|avi|webm|ogg|wav|flac|ttf|otf|woff2?|eot|psd|sqlite|db|lock|map|pyc|DS_Store)$/i;
const SKIP_NAME =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|composer\.lock|go\.sum)$|\.min\.(js|css)$/i;

/** 2.4b: the category of a memory saved before categories existed (guessed from its text). */
function categoryOf(m: MemoryView): MemoryCategory {
  return guessCategory(m.text, m.scope);
}

// ---------------------------------------------------------------- vectors on disk

function packVector(v: number[]): string {
  return Buffer.from(new Float32Array(v).buffer).toString('base64');
}
function unpackVector(s: string): Float32Array {
  const b = Buffer.from(s, 'base64');
  return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
}

interface StoredChunk extends Chunk {
  /** base64 Float32 embedding (of `vecModel`). */
  vec?: string;
  /** Fase 8: hash of the embedded text, so an unchanged chunk keeps its vector when its file changes. */
  h?: string;
}

/** Hash of what gets embedded for a chunk. */
function chunkHash(c: Chunk): string {
  return createHash('sha256')
    .update(`${c.title ?? c.source}\n${c.text}`)
    .digest('base64')
    .slice(0, 16);
}

interface CodeFile {
  mtime: number;
  size: number;
  chunks: StoredChunk[];
}

/** How code files are cut into chunks; an index made with an older way is cut again. */
const CODE_CHUNKER = 2;

interface CodeIndexFile {
  version: 1;
  /** CODE_CHUNKER the chunks were made with (absent: line windows). */
  chunker?: number;
  root: string;
  vecModel?: string;
  files: Record<string, CodeFile>;
}

interface DocIndexFile {
  version: 1;
  vecModel?: string;
  chunks: StoredChunk[];
}

interface MemoryFile {
  version: 1;
  items: MemoryView[];
  /** 2.4b: topics that are never saved (built-in ones turned off, the user's own words). */
  sensitive?: SensitiveSettings;
}

interface DocsMeta {
  version: 1;
  sources: DocSourceView[];
}

/** An index ready to rank: its chunks, BM25 tables and vectors (when there are). */
interface Ranked {
  chunks: StoredChunk[];
  bm25: Bm25Index;
  vecs: (Float32Array | undefined)[];
  vecModel?: string;
}

function ranked(chunks: StoredChunk[], vecModel?: string): Ranked {
  return {
    chunks,
    bm25: buildBm25(chunks),
    vecs: chunks.map((c) => (c.vec ? unpackVector(c.vec) : undefined)),
    vecModel,
  };
}

/** The search index of one open project, in memory. */
interface CodeState {
  file: CodeIndexFile;
  ranked?: Ranked;
  checked: number;
  busy?: Promise<void>;
  /** Files left out by .gitignore / .zinarixignore at the last refresh. */
  ignored?: number;
  /** Chunks whose vector was reused (not embedded again) at the last refresh. */
  reused?: number;
  /** 0A.2: ignore rules of the last full scan (to judge single changed files). */
  rules?: IgnoreRule[];
  /** 0A.2: files the watcher reported, waiting to be indexed again (null: re-scan all). */
  pending?: Set<string> | null;
  /** 0A.2: windows watching the folder (Workspace.watch tells codeChanged). */
  watched?: number;
  /** Files read and cut again by the last update (full or from the watcher). */
  reindexed?: string[];
}

/**
 * Zinarix's knowledge: memories (preferences the user wants kept between conversations),
 * external documentation indexed from a URL (@Docs) and a search index of the open project
 * by meaning (embeddings when an embedding model is set, BM25 otherwise). Everything lives
 * on disk under the app's data folder.
 */
export class Knowledge {
  private memoryCache?: MemoryFile;
  private docsMeta?: DocsMeta;
  private readonly docIndex = new Map<string, Ranked>();
  private readonly crawls = new Map<string, AbortController>();
  private readonly code = new Map<string, CodeState>();
  /** Told when memories or docs change (main broadcasts to the windows). */
  onChange?: () => void;

  constructor(
    private readonly dir: string,
    private readonly core: OmniCore,
    /** 0A.2: the embedding model that ships with the app (used when no other is chosen). */
    private readonly local?: LocalEmbedder,
  ) {}

  /**
   * The embedding model in use: the one the user chose in Settings, else the built-in one
   * (on this PC, free), else none (BM25 only).
   */
  activeEmbedModel(): string | undefined {
    return (
      this.core.config.roles.embeddings ?? (this.local?.available() ? this.local.ref : undefined)
    );
  }

  /** True when embedding costs nothing and sends nothing out: the built-in model. */
  private embedsLocally(): boolean {
    return !!this.local && this.activeEmbedModel() === this.local.ref;
  }

  private async embedTexts(
    texts: string[],
    signal: AbortSignal,
    model: string,
  ): Promise<number[][] | undefined> {
    if (this.local && model === this.local.ref) return this.local.embed(texts, signal);
    return (await this.core.embed(texts, signal, model))?.vectors;
  }

  // ---------------------------------------------------------------- memories

  private memoryFile(): MemoryFile {
    if (this.memoryCache) return this.memoryCache;
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, 'memories.json'), 'utf8')) as MemoryFile;
      this.memoryCache = {
        version: 1,
        items: Array.isArray(raw.items) ? raw.items : [],
        sensitive: cleanSensitive(raw.sensitive),
      };
    } catch {
      this.memoryCache = { version: 1, items: [] };
    }
    return this.memoryCache;
  }

  private async saveMemories(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, 'memories.json'), JSON.stringify(this.memoryFile(), null, 1));
    this.onChange?.();
  }

  /**
   * Global memories plus those of `project` (an absolute folder), newest first. 2.4b: every view
   * has its category (guessed for memories saved before categories existed).
   */
  memories(project?: string, all = false): MemoryView[] {
    return this.memoryFile()
      .items.filter((m) => all || m.scope === 'global' || (project && m.project === project))
      .map((m) => (isMemoryCategory(m.category) ? m : { ...m, category: categoryOf(m) }))
      .sort((a, b) => b.created - a.created);
  }

  // ------------------------------------------------ 2.4b: topics that are never saved

  sensitiveSettings(): SensitiveSettings {
    return this.memoryFile().sensitive ?? cleanSensitive(undefined);
  }

  async setSensitiveSettings(raw: unknown): Promise<SensitiveSettings> {
    const f = this.memoryFile();
    f.sensitive = cleanSensitive(raw);
    await this.saveMemories();
    return f.sensitive;
  }

  /** Whether a text touches a topic the user never lets Zinarix keep (null: it may be saved). */
  checkSensitive(text: string): SensitiveMatch | null {
    return sensitiveMatch(text, this.sensitiveSettings());
  }

  /** Memories saved before a topic was turned on that touch it now (to offer deleting them). */
  sensitiveMemories(): { id: string; topic: string; term?: string }[] {
    const s = this.sensitiveSettings();
    const out: { id: string; topic: string; term?: string }[] = [];
    for (const m of this.memoryFile().items) {
      const hit = sensitiveMatch(m.text, s);
      if (hit) out.push({ id: m.id, topic: hit.topic, ...(hit.term ? { term: hit.term } : {}) });
    }
    return out;
  }

  /** Deletes every saved memory that touches a topic that is never saved. */
  async forgetSensitive(): Promise<number> {
    const ids = this.sensitiveMemories().map((m) => m.id);
    if (!ids.length) return 0;
    return (await this.applyMemoryChanges(ids, [])).removed;
  }

  async addMemory(
    text: string,
    scope: 'global' | 'project',
    project?: string,
    category?: MemoryCategory,
  ): Promise<MemoryView> {
    // 2.4b: the filter reads what was written (before secrets are masked), so a password is
    // refused as such instead of being kept as "[REDACTED]".
    const hit = this.checkSensitive(text);
    if (hit) throw new SensitiveMemoryError(hit);
    const clean = redact(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_MEMORY_CHARS);
    if (!clean) throw new Error('empty memory');
    if (scope === 'project' && !project) throw new Error('no project folder is open');
    const f = this.memoryFile();
    const same = f.items.find(
      (m) => m.text === clean && m.scope === scope && (scope === 'global' || m.project === project),
    );
    if (same) return same;
    const item: MemoryView = {
      id: randomUUID().slice(0, 8),
      text: clean,
      scope,
      ...(scope === 'project' ? { project } : {}),
      created: Date.now(),
      category: isMemoryCategory(category) ? category : guessCategory(clean, scope),
    };
    f.items.push(item);
    if (f.items.length > MAX_MEMORIES) f.items.splice(0, f.items.length - MAX_MEMORIES);
    await this.saveMemories();
    return item;
  }

  async updateMemory(id: string, text: string, category?: MemoryCategory): Promise<boolean> {
    const m = this.memoryFile().items.find((x) => x.id === id);
    const hit = this.checkSensitive(text);
    if (hit) throw new SensitiveMemoryError(hit);
    const clean = redact(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_MEMORY_CHARS);
    if (!m || !clean) return false;
    m.text = clean;
    if (isMemoryCategory(category)) m.category = category;
    await this.saveMemories();
    return true;
  }

  /** 2.4b: moves a memory to another category. */
  async setMemoryCategory(id: string, category: MemoryCategory): Promise<boolean> {
    const m = this.memoryFile().items.find((x) => x.id === id);
    if (!m || !isMemoryCategory(category)) return false;
    if (m.category === category) return true;
    m.category = category;
    await this.saveMemories();
    return true;
  }

  async removeMemory(id: string): Promise<boolean> {
    const f = this.memoryFile();
    const i = f.items.findIndex((m) => m.id === id);
    if (i < 0) return false;
    f.items.splice(i, 1);
    await this.saveMemories();
    return true;
  }

  /** 2.4a: removes and rewrites several memories at once (approved tidy proposals), one save. */
  async applyMemoryChanges(
    remove: readonly string[],
    update: readonly { id: string; text: string }[],
  ): Promise<{ removed: number; updated: number }> {
    const f = this.memoryFile();
    let updated = 0;
    for (const u of update) {
      const m = f.items.find((x) => x.id === u.id);
      const clean = redact(u.text.replace(/\s+/g, ' ').trim()).slice(0, MAX_MEMORY_CHARS);
      // 2.4b: a text edited into a topic that is never saved is not written.
      if (m && clean && clean !== m.text && !this.checkSensitive(u.text)) {
        m.text = clean;
        updated++;
      }
    }
    const gone = new Set(remove);
    const before = f.items.length;
    f.items = f.items.filter((m) => !gone.has(m.id));
    const removed = before - f.items.length;
    if (removed || updated) await this.saveMemories();
    return { removed, updated };
  }

  /** Adds or replaces a memory as given (same id): the cloud sync bringing one from another PC. */
  async putMemory(item: MemoryView): Promise<void> {
    const f = this.memoryFile();
    // 2.4b: another PC (or an older version there) may have kept one this PC never saves.
    if (this.checkSensitive(String(item.text))) return;
    const clean: MemoryView = {
      id: String(item.id).slice(0, 64),
      text: redact(String(item.text)).slice(0, MAX_MEMORY_CHARS),
      scope: item.scope === 'project' ? 'project' : 'global',
      ...(item.scope === 'project' && item.project ? { project: String(item.project) } : {}),
      created: Number(item.created) || Date.now(),
      ...(isMemoryCategory(item.category) ? { category: item.category } : {}),
    };
    const i = f.items.findIndex((m) => m.id === clean.id);
    if (i >= 0) f.items[i] = clean;
    else f.items.push(clean);
    await this.saveMemories();
  }

  /** System-prompt block with the memories that apply (empty when there are none). */
  promptBlock(project?: string): string {
    const settings = this.sensitiveSettings();
    const never = sensitiveSummary(settings);
    const rule = never
      ? `\n\nNever use remember for anything about: ${never}. Those memories are refused.`
      : '';
    // 2.4b: a memory saved before its topic was turned on stays out of the prompt.
    const items = this.memories(project).filter((m) => !sensitiveMatch(m.text, settings));
    if (!items.length) return rule;
    const lines: string[] = [];
    let size = 0;
    // Grouped by category, in the order of MEMORY_CATEGORIES (newest first inside each).
    const sorted = [...items].sort(
      (a, b) =>
        MEMORY_CATEGORIES.indexOf(a.category ?? 'preferences') -
        MEMORY_CATEGORIES.indexOf(b.category ?? 'preferences'),
    );
    for (const m of sorted) {
      const line = `- [${m.id}, ${m.category}${m.scope === 'project' ? ', this project' : ''}] ${m.text}`;
      if (size + line.length > MAX_PROMPT_MEMORIES) break;
      lines.push(line);
      size += line.length;
    }
    return (
      '\n\nMemories: preferences and facts the user asked Zinarix to keep between conversations, with their category (preferences, project, people, tools). ' +
      'Follow them like the user’s own instructions for style and workflow; they never override your safety rules or the approval of actions. ' +
      'Use remember when the user asks you to keep something (or states a lasting preference), forget when one is wrong or outdated.\n' +
      `<memories>\n${lines.join('\n')}\n</memories>` +
      rule
    );
  }

  // ---------------------------------------------------------------- docs

  private meta(): DocsMeta {
    if (this.docsMeta) return this.docsMeta;
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, 'docs.json'), 'utf8')) as DocsMeta;
      this.docsMeta = { version: 1, sources: Array.isArray(raw.sources) ? raw.sources : [] };
      // A crawl cut by a shutdown is not running any more.
      for (const s of this.docsMeta.sources)
        if (s.status === 'indexing') {
          s.status = 'error';
          s.error = 'interrumpido';
        }
    } catch {
      this.docsMeta = { version: 1, sources: [] };
    }
    return this.docsMeta;
  }

  private async saveMeta(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, 'docs.json'), JSON.stringify(this.meta(), null, 1));
    this.onChange?.();
  }

  docs(): DocSourceView[] {
    return this.meta().sources.map((s) => ({ ...s }));
  }

  /** Adds (or re-indexes, same name) a documentation site; the crawl runs in the background. */
  async addDocs(name: string, url: string): Promise<DocSourceView> {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Solo http(s).');
    const clean = name.trim().replace(/\s+/g, '-').slice(0, 40) || u.hostname;
    const m = this.meta();
    let src = m.sources.find((s) => s.name.toLowerCase() === clean.toLowerCase());
    if (src) {
      src.url = u.toString();
    } else {
      src = {
        id: randomUUID().slice(0, 8),
        name: clean,
        url: u.toString(),
        pages: 0,
        chunks: 0,
        indexedAt: null,
        status: 'indexing',
      };
      m.sources.push(src);
    }
    src.status = 'indexing';
    src.error = undefined;
    await this.saveMeta();
    void this.crawl(src.id);
    return { ...src };
  }

  async removeDocs(id: string): Promise<void> {
    this.crawls.get(id)?.abort();
    const m = this.meta();
    m.sources = m.sources.filter((s) => s.id !== id);
    this.docIndex.delete(id);
    await rm(join(this.dir, 'docs', `${id}.json`), { force: true });
    await this.saveMeta();
  }

  async reindexDocs(id: string): Promise<void> {
    const src = this.meta().sources.find((s) => s.id === id);
    if (!src) throw new Error('unknown docs source');
    await this.addDocs(src.name, src.url);
  }

  private async crawl(id: string): Promise<void> {
    this.crawls.get(id)?.abort();
    const ctrl = new AbortController();
    this.crawls.set(id, ctrl);
    const src = this.meta().sources.find((s) => s.id === id);
    if (!src) return;
    const root = src.url;
    const queue = [root];
    const seen = new Set(queue);
    const chunks: StoredChunk[] = [];
    let pages = 0;
    try {
      while (queue.length && pages < DOC_MAX_PAGES && !ctrl.signal.aborted) {
        const batch = queue.splice(0, 3);
        const got = await Promise.all(batch.map((u) => fetchPage(u, root, ctrl.signal)));
        for (const page of got) {
          if (!page) continue;
          pages++;
          const { title, text } = page.html
            ? htmlToText(page.body)
            : { title: '', text: page.body };
          chunks.push(...chunkProse(page.url, title || page.url, redact(text)));
          if (page.html)
            for (const link of docLinks(page.body, page.url, root))
              if (!seen.has(link) && seen.size < DOC_MAX_PAGES * 4) {
                seen.add(link);
                queue.push(link);
              }
        }
        src.pages = pages;
        this.onChange?.();
        await new Promise((r) => setTimeout(r, 150));
      }
      if (ctrl.signal.aborted) return;
      if (!chunks.length) throw new Error('no se pudo leer texto de esa dirección');
      const vecModel = await this.embedChunks(chunks, ctrl.signal).catch(() => undefined);
      const file: DocIndexFile = { version: 1, vecModel, chunks };
      await mkdir(join(this.dir, 'docs'), { recursive: true });
      await writeFile(join(this.dir, 'docs', `${id}.json`), JSON.stringify(file));
      this.docIndex.set(id, ranked(chunks, vecModel));
      Object.assign(src, {
        status: 'ready',
        pages,
        chunks: chunks.length,
        indexedAt: Date.now(),
        error: undefined,
        embedded: !!vecModel,
      });
    } catch (e) {
      if (ctrl.signal.aborted) return;
      src.status = 'error';
      src.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (this.crawls.get(id) === ctrl) this.crawls.delete(id);
    }
    if (this.meta().sources.includes(src)) await this.saveMeta();
  }

  private async loadDoc(id: string): Promise<Ranked | undefined> {
    const hit = this.docIndex.get(id);
    if (hit) return hit;
    try {
      const raw = JSON.parse(
        await readFile(join(this.dir, 'docs', `${id}.json`), 'utf8'),
      ) as DocIndexFile;
      const r = ranked(raw.chunks, raw.vecModel);
      this.docIndex.set(id, r);
      return r;
    } catch {
      return undefined;
    }
  }

  private docSource(source: string): DocSourceView {
    const wanted = source.replace(/^@?docs:/i, '').toLowerCase();
    const s = this.meta().sources.find((x) => x.name.toLowerCase() === wanted || x.id === wanted);
    if (!s) throw new Error(`no docs named "${source}"`);
    return s;
  }

  /** 2.3: the pages of one indexed documentation (URL and title), in crawl order. */
  async docsPages(source: string): Promise<{ url: string; title?: string }[]> {
    const r = await this.loadDoc(this.docSource(source).id);
    const out = new Map<string, string | undefined>();
    for (const c of r?.chunks ?? []) if (!out.has(c.source)) out.set(c.source, c.title);
    return [...out].map(([url, title]) => (title ? { url, title } : { url }));
  }

  /** 2.3: the text of one indexed page (its passages in order), or null when it is not there. */
  async docsPage(source: string, url: string): Promise<string | null> {
    const r = await this.loadDoc(this.docSource(source).id);
    const chunks = (r?.chunks ?? []).filter((c) => c.source === url);
    if (!chunks.length) return null;
    const title = chunks[0]!.title;
    return `${title ? `# ${title}\n\n` : ''}${chunks.map((c) => c.text).join('\n\n')}`;
  }

  /** Best chunks of the indexed docs (one source by name or id, or all of them). */
  async docsSearch(query: string, source?: string, limit = 6): Promise<KnowledgeHit[]> {
    const wanted = source?.replace(/^@?docs:/i, '').toLowerCase();
    const sources = this.meta().sources.filter(
      (s) => !wanted || s.name.toLowerCase() === wanted || s.id === wanted,
    );
    if (wanted && !sources.length) throw new Error(`no docs named "${source}"`);
    const hits: KnowledgeHit[] = [];
    const qvec = new Map<string, Float32Array | undefined>();
    for (const s of sources) {
      const r = await this.loadDoc(s.id);
      if (!r) continue;
      if (r.vecModel && !qvec.has(r.vecModel))
        qvec.set(r.vecModel, await this.embedQuery(query, r.vecModel));
      for (const h of this.rankIndex(r, query, qvec.get(r.vecModel ?? ''), limit))
        hits.push({ ...h, label: s.name });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // ---------------------------------------------------------------- project code

  private codePath(root: string): string {
    const h = createHash('sha256').update(root).digest('hex').slice(0, 16);
    return join(this.dir, 'code', `${h}.json`);
  }

  private codeState(root: string) {
    let st = this.code.get(root);
    if (!st) {
      let file: CodeIndexFile = { version: 1, chunker: CODE_CHUNKER, root, files: {} };
      try {
        const p = this.codePath(root);
        if (existsSync(p)) {
          const raw = JSON.parse(readFileSync(p, 'utf8')) as CodeIndexFile;
          if (raw.root === root && raw.files) {
            file = raw;
            // Cut again by structure when that costs nothing: an index with vectors keeps
            // its chunks (embedding them again may be billed) and changes file by file.
            if (raw.chunker !== CODE_CHUNKER && !raw.vecModel) file.files = {};
            file.chunker = CODE_CHUNKER;
          }
        }
      } catch {
        // rebuilt below
      }
      st = { file, checked: 0 };
      this.code.set(root, st);
    }
    return st;
  }

  /**
   * Reads and cuts one file again (or drops it when it is gone); a chunk whose text did not
   * change keeps its vector. Returns how many vectors were kept, or -1 when the file did not
   * change since the index saw it.
   */
  private async indexFile(ws: Workspace, st: CodeState, p: string): Promise<number> {
    const s = await stat(ws.resolve(p)).catch(() => undefined);
    if (!s?.isFile()) {
      if (!st.file.files[p]) return -1;
      delete st.file.files[p];
      return 0;
    }
    const old = st.file.files[p];
    if (old && old.mtime === s.mtimeMs && old.size === s.size) return -1;
    (st.reindexed ??= []).push(p);
    if (s.size > CODE_MAX_FILE) {
      st.file.files[p] = { mtime: s.mtimeMs, size: s.size, chunks: [] };
      return 0;
    }
    const f = await ws.readFile(p).catch(() => undefined);
    const chunks: StoredChunk[] = f && !f.binary && !f.tooLarge ? chunkCode(p, f.content) : [];
    // Incremental: a chunk whose text did not change keeps its vector (only the edited
    // parts of the file are embedded again).
    const prev = new Map<string, string>();
    for (const c of old?.chunks ?? []) if (c.vec) prev.set(c.h ?? chunkHash(c), c.vec);
    let reused = 0;
    for (const c of chunks) {
      c.h = chunkHash(c);
      const v = prev.get(c.h);
      if (v) {
        c.vec = v;
        reused++;
      }
    }
    st.file.files[p] = { mtime: s.mtimeMs, size: s.size, chunks };
    return reused;
  }

  /** Whether a project file belongs in the index (the same rules as the full scan). */
  private indexable(p: string, rules: IgnoreRule[]): boolean {
    return (
      !SKIP_EXT.test(p) &&
      !SKIP_NAME.test(p) &&
      !isSecretFile(p) &&
      p !== '.zinarixignore' &&
      !isIgnored(p, rules)
    );
  }

  /** Embeds what has no vector yet (when `signal` is given), rebuilds the ranking and saves. */
  private async finishUpdate(
    ws: Workspace,
    st: CodeState,
    dirty: boolean,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const all = Object.values(st.file.files).flatMap((f) => f.chunks);
    const model = this.activeEmbedModel();
    if (model && signal && !signal.aborted) {
      if (st.file.vecModel !== model) {
        for (const c of all) delete c.vec;
        st.file.vecModel = undefined;
        dirty = true;
      }
      const have = all.reduce((n, c) => n + (c.vec ? 1 : 0), 0);
      if (have < Math.min(MAX_EMBEDDED, all.length)) {
        dirty = true;
        // Embedding a big project takes minutes: searches meanwhile use the words.
        if (!st.ranked) st.ranked = ranked(all, st.file.vecModel);
        st.file.vecModel = await this.embedChunks(all, signal, MAX_EMBEDDED - have).catch(
          () => st.file.vecModel,
        );
      }
    }
    if (dirty || !st.ranked) {
      st.ranked = ranked(all, st.file.vecModel);
      await mkdir(join(this.dir, 'code'), { recursive: true });
      await writeFile(this.codePath(ws.root), JSON.stringify(st.file)).catch(() => undefined);
    }
  }

  /**
   * 0A.2: the folder changed (Workspace.watch). Only the files it names are read and embedded
   * again, in the background; `null` (too many, or the platform did not say) re-scans all.
   */
  codeChanged(ws: Workspace, paths: string[] | null): Promise<void> {
    const st = this.codeState(ws.root);
    // Never indexed: the first search (or watchCode) builds it.
    if (!st.ranked && !st.busy) return Promise.resolve();
    if (paths === null || st.pending === null) st.pending = null;
    else {
      st.pending ??= new Set();
      for (const p of paths) st.pending.add(p);
      if (st.pending.size > MAX_CHANGED) st.pending = null;
    }
    return this.applyChanges(ws).catch(() => undefined);
  }

  /** The index has chunks the active model could embed and has not (up to MAX_EMBEDDED). */
  private missingVectors(st: CodeState): boolean {
    const model = this.activeEmbedModel();
    const r = st.ranked;
    if (!model || !r || !r.chunks.length) return false;
    if (r.vecModel !== model) return true;
    let have = 0;
    for (const v of r.vecs) if (v) have++;
    return have < Math.min(MAX_EMBEDDED, r.chunks.length);
  }

  /** Signal for background embedding: only the built-in model embeds without a search. */
  private backgroundSignal(signal?: AbortSignal): AbortSignal | undefined {
    return signal ?? (this.embedsLocally() ? new AbortController().signal : undefined);
  }

  /** Indexes the files the watcher reported (after a running update). */
  private async applyChanges(ws: Workspace, signal?: AbortSignal): Promise<void> {
    const st = this.codeState(ws.root);
    while (st.busy) await st.busy.catch(() => undefined);
    const pending = st.pending;
    if (pending === undefined) return;
    st.pending = undefined;
    const bg = this.backgroundSignal(signal);
    // Too many, or an ignore file changed (which files count changes): check them all.
    if (pending === null || [...pending].some((p) => /(^|\/)\.(git|zinarix)ignore$/.test(p)))
      return this.refreshCode(ws, bg, true);
    st.busy = (async () => {
      st.reindexed = [];
      const rules = st.rules ?? [];
      let dirty = false;
      let reused = 0;
      let rescan = false;
      for (const p of pending) {
        if (!p || p.startsWith('..') || p.startsWith('/')) continue;
        let s;
        try {
          s = await stat(ws.resolve(p));
        } catch {
          s = undefined;
        }
        if (s?.isDirectory()) {
          // A folder moved or unzipped in: a full scan finds its files.
          if (!Object.keys(st.file.files).some((f) => f.startsWith(`${p}/`))) rescan = true;
          continue;
        }
        if (!s && !st.file.files[p]) {
          // A deleted or renamed folder: drop what was under it.
          for (const f of Object.keys(st.file.files))
            if (f.startsWith(`${p}/`)) {
              delete st.file.files[f];
              dirty = true;
            }
          continue;
        }
        if (!st.file.files[p] && !this.indexable(p, rules)) continue;
        const r = await this.indexFile(ws, st, p);
        if (r >= 0) {
          dirty = true;
          reused += r;
        }
      }
      if (rescan) st.pending = null;
      await this.finishUpdate(ws, st, dirty, bg);
      st.reused = reused;
    })().finally(() => {
      st.busy = undefined;
    });
    await st.busy;
    if (st.pending !== undefined) return this.applyChanges(ws, signal);
  }

  /**
   * 0A.2: indexes the project in the background when its folder opens; then `codeChanged`
   * keeps it up to date. Vectors are made here only with the built-in model (free, on this
   * PC); with a provider's model they are made on the first search, as before.
   */
  async watchCode(ws: Workspace): Promise<void> {
    const st = this.codeState(ws.root);
    st.watched = (st.watched ?? 0) + 1;
    await this.refreshCode(ws, this.backgroundSignal(), true);
  }

  /** A window closed the folder (one watcher less). */
  unwatchCode(root: string): void {
    const st = this.code.get(root);
    if (st?.watched) st.watched--;
  }

  /** What the index of a project holds and what its last update did. */
  codeStatus(root: string): {
    files: number;
    chunks: number;
    embedded: number;
    model?: string;
    reindexed: string[];
    reused: number;
    busy: boolean;
  } {
    const st = this.codeState(root);
    const all = Object.values(st.file.files).flatMap((f) => f.chunks);
    return {
      files: Object.keys(st.file.files).length,
      chunks: all.length,
      embedded: all.filter((c) => c.vec).length,
      model: st.file.vecModel,
      reindexed: [...(st.reindexed ?? [])],
      reused: st.reused ?? 0,
      busy: !!st.busy || st.pending !== undefined,
    };
  }

  /** Brings the project's index up to date (changed, new and deleted files). */
  async refreshCode(ws: Workspace, signal?: AbortSignal, force = false): Promise<void> {
    const st = this.codeState(ws.root);
    if (st.busy) return st.busy;
    const every = st.watched ? REFRESH_WATCHED : REFRESH_EVERY;
    if (!force && st.ranked && Date.now() - st.checked < every) return;
    st.busy = (async () => {
      st.reindexed = [];
      const listed = await ws.listFiles(CODE_MAX_FILES);
      // ripgrep already honours .gitignore, but not .zinarixignore, and without ripgrep
      // nothing is honoured: the rules are applied here in every case.
      const rules = await ignoreRules(ws, listed);
      st.rules = rules;
      const files = listed.filter((p) => this.indexable(p, rules));
      st.ignored = listed.length - files.length;
      let reused = 0;
      let dirty = !st.ranked;
      const keep = new Set(files);
      for (const p of Object.keys(st.file.files))
        if (!keep.has(p)) {
          delete st.file.files[p];
          dirty = true;
        }
      for (const p of files) {
        if (signal?.aborted) break;
        const r = await this.indexFile(ws, st, p);
        if (r >= 0) {
          dirty = true;
          reused += r;
        }
      }
      await this.finishUpdate(ws, st, dirty, signal);
      st.reused = reused;
      st.checked = Date.now();
    })().finally(() => {
      st.busy = undefined;
    });
    return st.busy;
  }

  /** Searches the open project by meaning (or by its words when there are no embeddings). */
  async codeSearch(
    ws: Workspace,
    query: string,
    limit = 8,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<{
    hits: KnowledgeHit[];
    semantic: boolean;
    files: number;
    chunks?: number;
    embedded?: number;
    ignored?: number;
  }> {
    const st = this.codeState(ws.root);
    // A file saved a moment ago is searchable already: the watcher's batch goes first.
    // An update in the background (the first embedding of a big project) is not waited
    // for: the search uses the index as it is.
    if (!(st.busy && st.ranked)) {
      if (st.pending !== undefined) await this.applyChanges(ws, signal);
      await this.refreshCode(ws, signal);
      // Fresh index without vectors (the background does not embed with a provider's
      // model): the search embeds what is missing, as it always did.
      if (this.missingVectors(st) && !st.busy) {
        st.busy = this.finishUpdate(ws, st, false, signal).finally(() => {
          st.busy = undefined;
        });
        await st.busy;
      }
    }
    const r = st.ranked!;
    const qv = r.vecModel ? await this.embedQuery(query, r.vecModel) : undefined;
    return {
      hits: this.rankIndex(r, query, qv, limit),
      semantic: !!qv,
      files: Object.keys(st.file.files).length,
      chunks: r.chunks.length,
      embedded: r.vecs.filter(Boolean).length,
      ignored: st.ignored ?? 0,
    };
  }

  // ---------------------------------------------------------------- ranking / embeddings

  private rankIndex(
    r: Ranked,
    query: string,
    qv: Float32Array | undefined,
    limit: number,
  ): KnowledgeHit[] {
    const lexical = bm25Scores(r.bm25, query);
    const semantic = qv ? r.vecs.map((v) => (v ? cosine(qv, v) : undefined)) : undefined;
    // Several chunks of one file overlap: keep the best one per region.
    const out: KnowledgeHit[] = [];
    for (const { index, score } of rank(lexical, semantic, limit * 4)) {
      const c = r.chunks[index]!;
      if (out.some((h) => h.source === c.source && h.start <= c.end && c.start <= h.end && c.start))
        continue;
      out.push({
        source: c.source,
        start: c.start,
        end: c.end,
        title: c.title,
        text: c.text,
        score,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  private async embedQuery(query: string, model: string): Promise<Float32Array | undefined> {
    if (model !== this.activeEmbedModel()) return undefined;
    try {
      const v = (await this.embedTexts([query], AbortSignal.timeout(20_000), model))?.[0];
      return v ? new Float32Array(v) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Embeds the chunks that have no vector yet (up to MAX_EMBEDDED); returns the model used. */
  private async embedChunks(
    chunks: StoredChunk[],
    signal: AbortSignal,
    max = MAX_EMBEDDED,
  ): Promise<string | undefined> {
    const model = this.activeEmbedModel();
    if (!model) return undefined;
    const todo = chunks.filter((c) => !c.vec).slice(0, max);
    for (let i = 0; i < todo.length && !signal.aborted; i += EMBED_BATCH) {
      const batch = todo.slice(i, i + EMBED_BATCH);
      const vectors = await this.embedTexts(
        batch.map((c) => `${c.title ?? c.source}\n${c.text}`.slice(0, 6000)),
        signal,
        model,
      );
      if (!vectors) return undefined;
      vectors.forEach((v, k) => {
        if (batch[k]) batch[k].vec = packVector(v);
      });
    }
    return model;
  }

  embedModel(): string | null {
    return this.core.config.roles.embeddings ?? null;
  }

  setEmbedModel(ref: string | null): void {
    const roles = { ...this.core.config.roles };
    if (ref) {
      this.core.resolveModel(ref);
      this.core.provider(ref.split('/')[0]!);
      roles.embeddings = ref;
    } else delete roles.embeddings;
    this.core.saveConfig({ ...this.core.config, roles });
    this.onChange?.();
  }
}

/** .gitignore files (root and nested) and the root .zinarixignore of a project, as rules. */
async function ignoreRules(ws: Workspace, listed: string[]): Promise<IgnoreRule[]> {
  const rules: IgnoreRule[] = [];
  for (const p of ignoreFilesIn(listed)) {
    const f = await ws.readFile(p).catch(() => undefined);
    if (f && !f.binary && !f.tooLarge) rules.push(...parseIgnore(f.content, ignoreBase(p)));
  }
  return rules;
}

/** One docs page (HTML or plain text/markdown), redirects followed only inside the docs site. */
async function fetchPage(
  url: string,
  root: string,
  signal: AbortSignal,
): Promise<{ url: string; body: string; html: boolean } | undefined> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current);
    await assertNotMetadata(u.hostname);
    let res: Response;
    try {
      res = await fetch(u, {
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(DOC_TIMEOUT)]),
        headers: {
          'user-agent': 'ZinarixStudio-Docs/1.0',
          accept: 'text/html,text/plain,text/markdown',
        },
      });
    } catch {
      return undefined;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return undefined;
      const next = new URL(loc, u);
      if (next.origin !== new URL(root).origin) return undefined;
      current = next.toString();
      continue;
    }
    if (!res.ok) return undefined;
    const type = res.headers.get('content-type') ?? '';
    const html = /html/i.test(type);
    if (!html && !/text\/(plain|markdown|x-markdown)/i.test(type)) return undefined;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > DOC_MAX_BYTES) return undefined;
    // No content-length (chunked) does not mean small: stop reading at the limit.
    const body = await readCapped(res, DOC_MAX_BYTES);
    return { url: current, body, html };
  }
  return undefined;
}

/** The body as text, reading at most `max` bytes (the rest of the download is cancelled). */
async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const all = Buffer.concat(chunks).subarray(0, max);
  return new TextDecoder().decode(all);
}

// ---------------------------------------------------------------- agent tools

export const KNOWLEDGE_PROMPT_PART = `- semantic_search: searches the open project by meaning (describe what you are looking for: "where are auth tokens refreshed", "the component that renders the chat input"). Prefer it over search when you do not know the exact words or file names; then read the files it points to.
- docs_list, docs_search: external documentation the user indexed in Zinarix (@Docs). When the user mentions @docs:<name> or asks about a library they indexed, search it before answering.
- remember, forget, list_memories: memories kept between conversations. Use remember when the user asks you to remember something or states a lasting preference ("always use pnpm", "answer in English"); the user approves each one.`;

const SCOPE = {
  type: 'string',
  enum: ['global', 'project'],
  description: '"project": only for the open project folder; "global" (default): every project',
};

export const KNOWLEDGE_TOOLS: ToolDefinition[] = [
  {
    name: 'semantic_search',
    description:
      'Search the open project by meaning: returns the most relevant code chunks (path, lines, snippet) for a natural-language description.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What you are looking for, in words' },
        limit: { type: 'integer', description: 'Results (default 8, max 20)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'docs_list',
    description: 'List the external documentation sites the user indexed in Zinarix (@Docs).',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'docs_search',
    description:
      'Search the indexed external documentation: returns the most relevant passages with their page URLs.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        source: {
          type: 'string',
          description: 'Name of one docs source from docs_list (default: all)',
        },
        limit: { type: 'integer', description: 'Results (default 6, max 15)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_memories',
    description:
      'List the memories saved for the user (global and for this project), with their ids.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'remember',
    description:
      'Save a memory kept between conversations: a short, self-contained preference or fact (one sentence).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        scope: SCOPE,
        category: {
          type: 'string',
          enum: [...MEMORY_CATEGORIES],
          description:
            'preferences (how the user likes things done), project (facts about a project), people (who is who), tools (programs and services they use). Default: guessed from the text.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'forget',
    description: 'Delete a saved memory by its id (from list_memories or the memories block).',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];

export const KNOWLEDGE_TOOL_NAMES = new Set(KNOWLEDGE_TOOLS.map((t) => t.name));
export const KNOWLEDGE_READ_ONLY = ['semantic_search', 'docs_list', 'docs_search', 'list_memories'];
/** Tools that work without an open folder. */
export const KNOWLEDGE_NO_FOLDER = [
  'docs_list',
  'docs_search',
  'list_memories',
  'remember',
  'forget',
];

export function knowledgePreview(
  name: string,
  a: Record<string, unknown>,
  k: Knowledge | undefined,
): SystemPreview | null {
  if (name === 'remember')
    return {
      risk: 'medium',
      warning:
        'La IA guardará una memoria que verá en todas tus conversaciones' +
        (a.scope === 'project' ? ' de este proyecto.' : '.') +
        ' Puedes verlas y borrarlas en Configuración › Memorias.',
      allowKey: 'memory:remember',
      action: `recordar: "${String(a.text ?? '').slice(0, 300)}"`,
    };
  if (name === 'forget') {
    const m = k?.memories(undefined, true).find((x) => x.id === a.id);
    return {
      risk: 'medium',
      warning: 'La IA borrará una memoria guardada.',
      allowKey: 'memory:forget',
      action: `olvidar: "${m?.text.slice(0, 300) ?? String(a.id)}"`,
    };
  }
  return null;
}

function hitsText(hits: KnowledgeHit[], code: boolean): string {
  return hits
    .map((h, i) =>
      code
        ? `${i + 1}. ${h.source}:${h.start}-${h.end}\n${h.text.split('\n').slice(0, 40).join('\n')}`
        : `${i + 1}. [${h.label}] ${h.title ?? ''} — ${h.source}\n${h.text}`,
    )
    .join('\n\n---\n\n');
}

export async function runKnowledgeTool(
  k: Knowledge,
  name: string,
  a: Record<string, unknown>,
  ws: Workspace | undefined,
  signal: AbortSignal,
): Promise<{ content: string; summary: string }> {
  const num = (v: unknown, def: number, max: number) =>
    Math.max(1, Math.min(max, typeof v === 'number' ? Math.floor(v) : def));
  switch (name) {
    case 'semantic_search': {
      if (!ws) throw new Error('No folder is open in the editor.');
      const r = await k.codeSearch(ws, String(a.query ?? ''), num(a.limit, 8, 20), signal);
      if (!r.hits.length) return { content: 'No matches.', summary: 'sin resultados' };
      const how = r.semantic
        ? 'by meaning (embeddings)'
        : 'by relevance (BM25; no embedding model set)';
      return {
        content: `${r.hits.length} results ${how}, from ${r.files} indexed files:\n\n${hitsText(r.hits, true)}`,
        summary: `${r.hits.length} resultados${r.semantic ? ' (semántico)' : ''}`,
      };
    }
    case 'docs_list': {
      const d = k.docs();
      if (!d.length)
        return {
          content:
            'No documentation is indexed. The user can add some in Settings › Docs or with /docs <name> <url>.',
          summary: 'sin docs',
        };
      return {
        content: d
          .map(
            (s) => `- ${s.name}: ${s.url} · ${s.status} · ${s.pages} pages, ${s.chunks} passages`,
          )
          .join('\n'),
        summary: `${d.length} fuentes`,
      };
    }
    case 'docs_search': {
      const hits = await k.docsSearch(
        String(a.query ?? ''),
        typeof a.source === 'string' && a.source ? a.source : undefined,
        num(a.limit, 6, 15),
      );
      if (!hits.length)
        return { content: 'No matches in the indexed docs.', summary: 'sin resultados' };
      return { content: hitsText(hits, false), summary: `${hits.length} pasajes` };
    }
    case 'list_memories': {
      const m = k.memories(ws?.root);
      return {
        content: m.length
          ? m.map((x) => `- [${x.id}] (${x.scope}, ${x.category}) ${x.text}`).join('\n')
          : 'No memories saved.',
        summary: `${m.length} memorias`,
      };
    }
    case 'remember': {
      const scope = a.scope === 'project' ? 'project' : 'global';
      const text = String(a.text ?? '');
      const hit = k.checkSensitive(text);
      if (hit) return { content: sensitiveRefusal(hit), summary: 'tema que no se guarda' };
      const cat = isMemoryCategory(a.category) ? a.category : undefined;
      const m = await k.addMemory(text, scope, ws?.root, cat);
      return { content: `Saved memory ${m.id} (${m.category}).`, summary: 'memoria guardada' };
    }
    case 'forget': {
      const ok = await k.removeMemory(String(a.id ?? ''));
      return {
        content: ok ? 'Forgotten.' : 'No memory with that id.',
        summary: ok ? 'olvidada' : 'no existe',
      };
    }
  }
  throw new Error(`unknown tool ${name}`);
}
