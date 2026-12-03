/**
 * Fase 2.3 — context collections on disk (.zinarix/collections/<slug>.json, shared through
 * git) and what "@colección:x" and "@carpeta/" put in a message. The pure parts (validation,
 * names, the size limit, the text) are in shared/collections.ts.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  COLLECTIONS_DIR,
  COLLECTION_MAX_CHARS,
  FILE_MAX_CHARS,
  approxTokens,
  assembleCollection,
  cleanCollection,
  collectionJson,
  collectionSlug,
  fileBlock,
  findCollection,
  formatFolder,
  itemLabel,
  pickFolderFiles,
  type AssembledCollection,
  type CollectionEntry,
  type CollectionItem,
  type ContextCollection,
  type ResolvedPart,
} from '../shared/collections.js';

/** What the collections need of a window's folder (main/workspace.ts Workspace). */
export interface CollectionsWorkspace {
  root: string;
  resolve(rel: string): string;
  readFile(rel: string): Promise<{ content: string; binary: boolean; tooLarge: boolean }>;
  listFiles(limit?: number): Promise<string[]>;
}

/** The parts that live elsewhere: indexed docs (main/knowledge.ts) and web pages (@web). */
export interface CollectionSources {
  /** The text of one page of an indexed documentation, or null when it is not indexed. */
  docsPage(source: string, url: string): Promise<string | null>;
  /** Best passages of an indexed documentation for a query. */
  docsSearch(
    query: string,
    source: string,
  ): Promise<{ title?: string; source: string; text: string }[]>;
  /** A web page as text (the @web mention). */
  web(url: string, signal: AbortSignal): Promise<string>;
}

export interface CollectionPreview extends Omit<AssembledCollection, 'text'> {
  tokens: number;
}

export class Collections {
  constructor(private readonly sources: CollectionSources) {}

  private dir(root: string): string {
    return join(root, ...COLLECTIONS_DIR.split('/'));
  }

  /** The collections of the project, by name; a broken JSON is listed with its error. */
  async list(ws: Pick<CollectionsWorkspace, 'root'>): Promise<CollectionEntry[]> {
    let names: string[];
    try {
      names = (await readdir(this.dir(ws.root))).filter((n) => /\.json$/i.test(n));
    } catch {
      return [];
    }
    const out: CollectionEntry[] = [];
    for (const n of names.slice(0, 500)) {
      const slug = n.replace(/\.json$/i, '');
      try {
        const raw = JSON.parse(await readFile(join(this.dir(ws.root), n), 'utf8')) as unknown;
        out.push({ slug, ...cleanCollection(raw) });
      } catch (e) {
        out.push({
          slug,
          name: slug,
          items: [],
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Writes a collection (its file is the slug of its name). `previous` is the slug it had:
   * renaming moves the file. Two collections cannot share a name.
   */
  async save(
    ws: Pick<CollectionsWorkspace, 'root'>,
    raw: ContextCollection,
    previous?: string | null,
  ): Promise<CollectionEntry> {
    const c = cleanCollection(raw);
    const slug = collectionSlug(c.name);
    const dir = this.dir(ws.root);
    const prev = previous ? collectionSlug(previous) : null;
    if (slug !== prev) {
      const taken = (await this.list(ws)).some((x) => x.slug === slug);
      if (taken) throw new Error(`There is already a collection called "${c.name}".`);
    }
    await mkdir(dir, { recursive: true });
    // written whole or not at all (a watcher or git never sees half a file)
    const tmp = join(dir, `.${slug}.${process.pid}.tmp`);
    await writeFile(tmp, collectionJson(c), 'utf8');
    await rename(tmp, join(dir, `${slug}.json`));
    if (prev && prev !== slug) await rm(join(dir, `${prev}.json`), { force: true });
    return { slug, ...c };
  }

  async remove(ws: Pick<CollectionsWorkspace, 'root'>, slug: string): Promise<boolean> {
    const s = collectionSlug(slug);
    const file = join(this.dir(ws.root), `${s}.json`);
    try {
      await stat(file);
    } catch {
      return false;
    }
    await rm(file, { force: true });
    return true;
  }

  /** The collection "@colección:x" names (slug, name or the start of one); throws otherwise. */
  async find(ws: Pick<CollectionsWorkspace, 'root'>, query: string): Promise<CollectionEntry> {
    const list = await this.list(ws);
    const m = findCollection(query, list);
    if ('found' in m) return m.found;
    if ('ambiguous' in m)
      throw new Error(
        `"${query}" matches several collections: ${m.ambiguous.map((c) => c.slug).join(', ')}.`,
      );
    const names = list.filter((c) => !c.error).map((c) => c.slug);
    throw new Error(
      names.length
        ? `There is no collection "${query}". Collections: ${names.join(', ')}.`
        : `This project has no collections yet (${COLLECTIONS_DIR}/).`,
    );
  }

  /**
   * "@carpeta/" (or a folder of a collection): the folder's text files that fit in `max`
   * characters, shallow ones first, and the list of what was left out.
   */
  async folder(ws: CollectionsWorkspace, dir: string, max?: number): Promise<string> {
    const prefix = dir === '.' ? '' : `${dir}/`;
    if (prefix) ws.resolve(dir); // throws when it leaves the project
    const all = (await ws.listFiles()).filter((f) => f.startsWith(prefix));
    if (!all.length) throw new Error(`The folder ${dir}/ has no files (or is ignored).`);
    const sized: { path: string; size: number }[] = [];
    for (const path of all.slice(0, 5000)) {
      try {
        sized.push({ path, size: (await stat(ws.resolve(path))).size });
      } catch {
        // gone or outside: skipped
      }
    }
    const pick = pickFolderFiles(sized, max);
    const files: { path: string; content: string }[] = [];
    for (const path of pick.take) {
      try {
        const f = await ws.readFile(path);
        if (f.binary || f.tooLarge) pick.skipped.push({ path, reason: 'binary' });
        else files.push({ path, content: f.content });
      } catch {
        // unreadable: left out silently
      }
    }
    return formatFolder(dir, all, files, pick.skipped);
  }

  private async part(
    ws: CollectionsWorkspace,
    item: CollectionItem,
    question: string,
    signal: AbortSignal,
  ): Promise<ResolvedPart> {
    const label = itemLabel(item);
    try {
      switch (item.type) {
        case 'note':
          return { item, label, text: item.text };
        case 'file': {
          const f = await ws.readFile(item.path);
          if (f.binary) return { item, label, error: 'binary file' };
          if (f.tooLarge) return { item, label, error: 'file too large' };
          return { item, label, text: fileBlock(item.path, f.content, FILE_MAX_CHARS) };
        }
        case 'folder':
          return { item, label, text: await this.folder(ws, item.path, COLLECTION_MAX_CHARS / 2) };
        case 'docs': {
          if (item.page) {
            const text = await this.sources.docsPage(item.source, item.page);
            return text === null
              ? { item, label, error: 'page not indexed (add or re-index the docs)' }
              : { item, label, text: `${item.page}\n\n${text}` };
          }
          const hits = await this.sources.docsSearch(item.query || question, item.source);
          if (!hits.length) return { item, label, error: 'no passages found' };
          return {
            item,
            label,
            text: hits.map((h) => `### ${h.title ?? ''}\n${h.source}\n\n${h.text}`).join('\n\n'),
          };
        }
        case 'link':
          return { item, label, text: await this.sources.web(item.url, signal) };
      }
    } catch (e) {
      return { item, label, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async assemble(
    ws: CollectionsWorkspace,
    c: CollectionEntry,
    question: string,
    signal: AbortSignal,
  ): Promise<AssembledCollection> {
    // Several at a time (links and docs wait on the network); the order is restored below.
    const parts: ResolvedPart[] = [];
    for (let i = 0; i < c.items.length; i += 6)
      parts.push(
        ...(await Promise.all(
          c.items.slice(i, i + 6).map((item) => this.part(ws, item, question, signal)),
        )),
      );
    return assembleCollection(c, parts);
  }

  /** "@colección:x" as context text (the question picks passages of docs without a page). */
  async mention(
    ws: CollectionsWorkspace,
    query: string,
    question = '',
    signal: AbortSignal = AbortSignal.timeout(60_000),
  ): Promise<string> {
    const c = await this.find(ws, query);
    return (await this.assemble(ws, c, question || c.description || c.name, signal)).text;
  }

  /** Size of a collection once put together, and what would be left out (for the panel). */
  async preview(
    ws: CollectionsWorkspace,
    slug: string,
    signal: AbortSignal = AbortSignal.timeout(60_000),
  ): Promise<CollectionPreview> {
    const c = await this.find(ws, slug);
    const a = await this.assemble(ws, c, c.description || c.name, signal);
    return {
      chars: a.chars,
      tokens: approxTokens(a.chars),
      included: a.included,
      omitted: a.omitted,
    };
  }
}
