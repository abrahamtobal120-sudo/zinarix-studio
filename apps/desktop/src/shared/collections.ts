/**
 * Fase 2.3 — context collections: a named group of files, folders, pages of @Docs, notes and
 * links ("Pagos", "Login") saved in .zinarix/collections/<slug>.json so it travels with git,
 * and added to a chat message with "@colección:pagos". Also "@carpeta/" (a whole folder as
 * context) with a size limit. Pure: validating, naming, picking files under the limit and
 * putting the text together; main reads the files (main/collections.ts).
 */

export type CollectionItem =
  | { type: 'file'; path: string }
  | { type: 'folder'; path: string }
  /** A page of an indexed documentation (page = its URL), or its best passages for a query. */
  | { type: 'docs'; source: string; page?: string; query?: string }
  | { type: 'note'; text: string; title?: string }
  | { type: 'link'; url: string; title?: string };

export type CollectionItemType = CollectionItem['type'];

export const COLLECTION_ITEM_TYPES: CollectionItemType[] = [
  'file',
  'folder',
  'docs',
  'note',
  'link',
];

export interface ContextCollection {
  name: string;
  description?: string;
  items: CollectionItem[];
}

/** A collection as listed: its file name (slug) and, when the JSON is broken, why. */
export interface CollectionEntry extends ContextCollection {
  slug: string;
  error?: string;
}

/** Folder of the collections, relative to the project root (shared through git). */
export const COLLECTIONS_DIR = '.zinarix/collections';

export const MAX_COLLECTION_ITEMS = 100;
export const MAX_NOTE_CHARS = 20_000;
/** What one collection may add to a message (~40k tokens). */
export const COLLECTION_MAX_CHARS = 160_000;
/** What "@carpeta/" (or a folder of a collection) may add (~30k tokens). */
export const FOLDER_MAX_CHARS = 120_000;
export const FOLDER_MAX_FILES = 150;
/** A bigger file is left out of a folder (it can still be mentioned alone). */
export const FOLDER_FILE_MAX_CHARS = 50_000;
/** A single file of a collection is cut at this size. */
export const FILE_MAX_CHARS = 60_000;

/** Rough tokens of a text (4 characters each), for the size shown in the panel. */
export const approxTokens = (chars: number): number => Math.ceil(chars / 4);

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** File name and mention of a collection: "Pagos y cobros" → "pagos-y-cobros". */
export function collectionSlug(name: string): string {
  return (
    fold(name)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'coleccion'
  );
}

/**
 * A project path as the collections keep it: forward slashes, no "./", no trailing "/".
 * Null for absolute paths, "..", and characters no file name has.
 */
export function cleanPath(p: string): string | null {
  const s = p
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '');
  if (!s || s === '.' || s.length > 500 || s.startsWith('/') || /^[a-z]:/i.test(s)) return null;
  if (/[\0<>|"?*]/.test(s) || s.split('/').some((part) => part === '..')) return null;
  return s;
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** One item read from a JSON file (or sent by the panel); null when it makes no sense. */
export function cleanItem(raw: unknown): CollectionItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'file':
    case 'folder': {
      const path = typeof r.path === 'string' ? cleanPath(r.path) : null;
      return path ? { type: r.type, path } : null;
    }
    case 'docs': {
      const source = str(r.source, 80);
      if (!source) return null;
      const page = str(r.page, 2048);
      const query = str(r.query, 500);
      if (page && !/^https?:\/\//i.test(page)) return null;
      return {
        type: 'docs',
        source,
        ...(page ? { page } : {}),
        ...(query && !page ? { query } : {}),
      };
    }
    case 'note': {
      const text = typeof r.text === 'string' ? r.text.slice(0, MAX_NOTE_CHARS) : '';
      if (!text.trim()) return null;
      const title = str(r.title, 120);
      return { type: 'note', text, ...(title ? { title } : {}) };
    }
    case 'link': {
      const url = str(r.url, 2048);
      if (!url || !/^https?:\/\/\S+$/i.test(url)) return null;
      const title = str(r.title, 120);
      return { type: 'link', url, ...(title ? { title } : {}) };
    }
    default:
      return null;
  }
}

const itemKey = (i: CollectionItem): string =>
  i.type === 'note'
    ? `note:${i.title ?? ''}:${i.text}`
    : i.type === 'link'
      ? `link:${i.url}`
      : i.type === 'docs'
        ? `docs:${i.source}:${i.page ?? ''}:${i.query ?? ''}`
        : `${i.type}:${i.path}`;

/**
 * A collection read from disk or sent by the panel: a name, an optional description and the
 * items that make sense (duplicates dropped, at most MAX_COLLECTION_ITEMS). Throws when there is
 * no name or the shape is not a collection.
 */
export function cleanCollection(raw: unknown): ContextCollection {
  if (!raw || typeof raw !== 'object') throw new Error('not a collection');
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 80)?.replace(/\s+/g, ' ');
  if (!name) throw new Error('the collection has no name');
  const description = str(r.description, 2000);
  const items: CollectionItem[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(r.items) ? r.items : []) {
    const item = cleanItem(x);
    if (!item) continue;
    const key = itemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
    if (items.length >= MAX_COLLECTION_ITEMS) break;
  }
  return { name, ...(description ? { description } : {}), items };
}

/** The JSON written to .zinarix/collections/<slug>.json (stable, readable in a diff). */
export function collectionJson(c: ContextCollection): string {
  const clean = cleanCollection(c);
  return `${JSON.stringify({ version: 1, ...clean }, null, 2)}\n`;
}

export type CollectionMatch =
  { found: CollectionEntry } | { ambiguous: CollectionEntry[] } | { none: true };

/**
 * Which collection "@colección:x" means: the slug or the name (accents and case ignored),
 * else the only one whose slug or name starts with it.
 */
export function findCollection(query: string, list: readonly CollectionEntry[]): CollectionMatch {
  const q = collectionSlug(query);
  const ok = list.filter((c) => !c.error);
  const exact = ok.filter((c) => c.slug === q || collectionSlug(c.name) === q);
  if (exact.length) return { found: exact[0]! };
  const pre = ok.filter((c) => c.slug.startsWith(q) || collectionSlug(c.name).startsWith(q));
  if (pre.length === 1) return { found: pre[0]! };
  if (pre.length > 1) return { ambiguous: pre };
  return { none: true };
}

/** The "@colección:" menu: collections whose slug or name contains what is typed. */
export function collectionSuggestions(
  q: string,
  list: readonly CollectionEntry[],
  limit = 12,
): CollectionEntry[] {
  const f = collectionSlug(q);
  const typed = q.trim() !== '';
  return list
    .filter((c) => !c.error)
    .map((c) => {
      const s = collectionSlug(c.name);
      const score = !typed
        ? 1
        : c.slug.startsWith(f) || s.startsWith(f)
          ? 3
          : c.slug.includes(f) || s.includes(f)
            ? 2
            : 0;
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.c.slug.localeCompare(b.c.slug))
    .slice(0, limit)
    .map((x) => x.c);
}

/** Folders of a list of project files ("src/api/x.ts" → "src", "src/api"). */
export function foldersOf(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    let i = f.indexOf('/');
    while (i > 0) {
      out.add(f.slice(0, i));
      i = f.indexOf('/', i + 1);
    }
  }
  return [...out].sort();
}

/**
 * "@carpeta/" mentions of a prompt: "@src/api/" when some project file is inside src/api
 * ("@./" is the whole project). At most 4, in the order they are written.
 */
export function mentionedFolders(prompt: string, files: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/(^|\s)@(@?[^\s@]*\/)(?=$|\s|[,.;!?)])/g)) {
    const raw = m[2]!;
    const dir = raw === './' ? '.' : cleanPath(raw);
    if (!dir || out.includes(dir)) continue;
    if (dir !== '.' && !files.some((f) => f.startsWith(`${dir}/`))) continue;
    out.push(dir);
    if (out.length >= 4) break;
  }
  return out;
}

/** Folder suggestions of the "@" menu: folders whose name (or path) starts with what is typed. */
export function folderSuggestions(q: string, folders: readonly string[], limit = 4): string[] {
  const lq = q.toLowerCase().replace(/\/+$/, '');
  if (!lq) return [];
  return folders
    .map((d) => {
      const lower = d.toLowerCase();
      const name = lower.slice(lower.lastIndexOf('/') + 1);
      const score = lower.startsWith(lq) ? 3 : name.startsWith(lq) ? 2 : 0;
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.d.length - b.d.length)
    .slice(0, limit)
    .map((x) => x.d);
}

const SKIP_NAME =
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|\.min\.(?:js|css)$|\.map$/i;
const BINARY_EXT =
  /\.(?:png|jpe?g|gif|webp|bmp|ico|icns|tiff?|psd|svgz|mp[34]|m4a|wav|ogg|flac|webm|mov|avi|mkv|zip|gz|tgz|bz2|xz|7z|rar|jar|war|exe|dll|so|dylib|bin|o|a|lib|class|pyc|wasm|pdf|docx?|xlsx?|pptx?|ttf|otf|woff2?|eot|sqlite|db|blend|fbx|glb|stl|3mf|onnx|safetensors|pt|ckpt|node)$/i;

export type FolderSkip = 'binary' | 'lockfile' | 'large' | 'limit';

export interface FolderPick {
  take: string[];
  skipped: { path: string; reason: FolderSkip }[];
}

/**
 * Which files of a folder go into the message: text files, shallow ones first (the README and
 * the entry points usually live at the top), until the size or the number of files runs out.
 * Sizes are in bytes (≈ characters for code).
 */
export function pickFolderFiles(
  files: readonly { path: string; size: number }[],
  maxChars = FOLDER_MAX_CHARS,
  maxFiles = FOLDER_MAX_FILES,
): FolderPick {
  const depth = (p: string) => p.split('/').length;
  const readme = (p: string) => (/(?:^|\/)readme(?:\.[a-z]+)?$/i.test(p) ? 0 : 1);
  const sorted = [...files].sort(
    (a, b) =>
      depth(a.path) - depth(b.path) ||
      readme(a.path) - readme(b.path) ||
      a.path.localeCompare(b.path),
  );
  const take: string[] = [];
  const skipped: FolderPick['skipped'] = [];
  let used = 0;
  for (const f of sorted) {
    if (BINARY_EXT.test(f.path)) skipped.push({ path: f.path, reason: 'binary' });
    else if (SKIP_NAME.test(f.path)) skipped.push({ path: f.path, reason: 'lockfile' });
    else if (f.size > FOLDER_FILE_MAX_CHARS) skipped.push({ path: f.path, reason: 'large' });
    else if (take.length >= maxFiles || used + f.size > maxChars)
      skipped.push({ path: f.path, reason: 'limit' });
    else {
      take.push(f.path);
      used += f.size + f.path.length + 16;
    }
  }
  return { take, skipped };
}

const FENCE_LANG: Record<string, string> = {
  ts: 'ts',
  tsx: 'tsx',
  js: 'js',
  jsx: 'jsx',
  mjs: 'js',
  cjs: 'js',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  cs: 'csharp',
  cpp: 'cpp',
  c: 'c',
  h: 'c',
  php: 'php',
  swift: 'swift',
  json: 'json',
  md: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'html',
  vue: 'vue',
  svelte: 'svelte',
  sql: 'sql',
  sh: 'bash',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  prisma: 'prisma',
};

/** A file as a fenced block ("### src/a.ts" + ```ts … ```), cut at `max` characters. */
export function fileBlock(path: string, content: string, max = FILE_MAX_CHARS): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  const body =
    content.length > max
      ? `${content.slice(0, max)}\n… (cut: ${content.length - max} more characters)`
      : content;
  const fence = body.includes('```') ? '````' : '```';
  return `### ${path}\n${fence}${FENCE_LANG[ext] ?? ''}\n${body.replace(/\n$/, '')}\n${fence}`;
}

const SKIP_TEXT: Record<FolderSkip, string> = {
  binary: 'binary',
  lockfile: 'lockfile or generated',
  large: 'too large',
  limit: 'size limit',
};

/** The list of what was left out, grouped by reason (at most 40 paths shown). */
export function skippedText(skipped: readonly { path: string; reason: FolderSkip }[]): string {
  if (!skipped.length) return '';
  const lines = skipped.slice(0, 40).map((s) => `- ${s.path} (${SKIP_TEXT[s.reason]})`);
  if (skipped.length > 40) lines.push(`- … and ${skipped.length - 40} more`);
  return `Left out (read them with your tools if you need them):\n${lines.join('\n')}`;
}

/** "@carpeta/" as context: a tree line per file, then the files that fit. */
export function formatFolder(
  dir: string,
  all: readonly string[],
  files: readonly { path: string; content: string }[],
  skipped: FolderPick['skipped'],
): string {
  const head = `# Folder ${dir === '.' ? '(project root)' : `${dir}/`}\n${all.length} files, ${files.length} included below.`;
  return [head, ...files.map((f) => fileBlock(f.path, f.content)), skippedText(skipped)]
    .filter(Boolean)
    .join('\n\n');
}

/** One resolved item of a collection: its heading and its text (or why it could not be read). */
export interface ResolvedPart {
  item: CollectionItem;
  label: string;
  text?: string;
  error?: string;
}

export const itemLabel = (i: CollectionItem): string =>
  i.type === 'file'
    ? i.path
    : i.type === 'folder'
      ? `${i.path}/`
      : i.type === 'docs'
        ? `@docs:${i.source}${i.page ? ` ${i.page}` : i.query ? ` "${i.query}"` : ''}`
        : i.type === 'note'
          ? (i.title ?? i.text.split('\n')[0]!.slice(0, 60))
          : (i.title ?? i.url);

/** Notes first (the team's own words), then code, then docs and pages. */
const ORDER: Record<CollectionItemType, number> = { note: 0, file: 1, folder: 2, docs: 3, link: 4 };

export interface AssembledCollection {
  text: string;
  chars: number;
  included: number;
  omitted: { label: string; reason: string }[];
}

/**
 * The collection as one context block, within `max` characters: parts that do not fit are
 * listed as left out (whole; a part bigger than everything left is never cut in the middle).
 */
export function assembleCollection(
  c: Pick<ContextCollection, 'name' | 'description'>,
  parts: readonly ResolvedPart[],
  max = COLLECTION_MAX_CHARS,
): AssembledCollection {
  const head = [`# Collection "${c.name}"`, c.description ?? ''].filter(Boolean).join('\n');
  let used = head.length;
  const body: string[] = [];
  const omitted: AssembledCollection['omitted'] = [];
  let included = 0;
  const sorted = [...parts].sort((a, b) => ORDER[a.item.type] - ORDER[b.item.type]);
  for (const p of sorted) {
    if (p.error || p.text === undefined) {
      omitted.push({ label: p.label, reason: p.error ?? 'could not be read' });
      continue;
    }
    const block =
      p.item.type === 'note'
        ? `## Note: ${p.label}\n${p.text}`
        : p.item.type === 'file'
          ? p.text
          : `## ${p.item.type === 'folder' ? 'Folder' : p.item.type === 'docs' ? 'Docs' : 'Link'}: ${p.label}\n${p.text}`;
    if (used + block.length + 2 > max) {
      omitted.push({ label: p.label, reason: `size limit (${approxTokens(block.length)} tokens)` });
      continue;
    }
    body.push(block);
    used += block.length + 2;
    included++;
  }
  const tail = omitted.length
    ? `Left out of the collection:\n${omitted.map((o) => `- ${o.label} (${o.reason})`).join('\n')}`
    : '';
  const text = [head, ...body, tail].filter(Boolean).join('\n\n');
  return { text, chars: text.length, included, omitted };
}
