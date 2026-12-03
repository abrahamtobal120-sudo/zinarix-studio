/**
 * Repo map: a compact list of the project's files with the symbols they define (exports,
 * classes, functions, types), ranked so the files other files import come first, and cut to a
 * token budget. It goes into the agent's system prompt so the model knows where things live
 * before it searches (the same idea as Aider's repo map).
 *
 * Symbols come from regular expressions per language: fast, offline and good enough for a
 * map (the LSP tools give exact answers when the agent needs them).
 */
import { stat } from 'node:fs/promises';
import { isSecretFile } from '../guard.js';
import { ignoreBase, ignoreFilesIn, isIgnored, parseIgnore } from '../../shared/ignore.js';
import type { IgnoreRule } from '../../shared/ignore.js';

export type SymbolKind = 'class' | 'function' | 'type' | 'const';

export interface RepoSymbol {
  name: string;
  kind: SymbolKind;
}

export interface RepoFileInfo {
  path: string;
  symbols: RepoSymbol[];
  /** Import specifiers as written ("./knowledge.js", "react", "app.models"). */
  imports: string[];
  /** The file starts a program by itself (Python __main__, Go/Rust/C/Java main…). */
  main?: true;
}

/** What repoMap needs from a Workspace (kept small so tests can pass a fake). */
export interface RepoMapSource {
  root: string;
  listFiles(limit?: number): Promise<string[]>;
  readFile(rel: string): Promise<{ content: string; binary: boolean; tooLarge: boolean }>;
  resolve(rel: string): string;
}

export const REPO_MAP_TOKENS = 1500;
const MAX_FILES = 3000;
/** Bigger files are left out (generated or bundled code); 1 MB keeps big hand-written ones. */
const MAX_FILE_BYTES = 1_000_000;
const MAX_SYMBOLS_PER_FILE = 12;
const REFRESH_MS = 60_000;

type Lang = 'js' | 'py' | 'go' | 'rs' | 'java' | 'cs' | 'c' | 'rb' | 'php' | 'swift' | 'gd';

const EXT_LANG: Record<string, Lang> = {
  ts: 'js',
  tsx: 'js',
  mts: 'js',
  cts: 'js',
  js: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  vue: 'js',
  svelte: 'js',
  py: 'py',
  go: 'go',
  rs: 'rs',
  java: 'java',
  kt: 'java',
  kts: 'java',
  scala: 'java',
  cs: 'cs',
  c: 'c',
  h: 'c',
  cc: 'c',
  cpp: 'c',
  cxx: 'c',
  hpp: 'c',
  hh: 'c',
  rb: 'rb',
  php: 'php',
  swift: 'swift',
  gd: 'gd',
};

export function langOf(path: string): Lang | undefined {
  if (/\.d\.ts$/.test(path) || /\.min\.js$/.test(path)) return undefined;
  const m = /\.([a-z0-9]+)$/i.exec(path);
  return m ? EXT_LANG[m[1]!.toLowerCase()] : undefined;
}

/** [regex (global, multiline), kind]; group 1 is the name. */
type Rule = [RegExp, SymbolKind];

const RULES: Record<Lang, Rule[]> = {
  js: [
    [/^export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm, 'class'],
    [/^export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm, 'function'],
    [/^export\s+(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm, 'type'],
    [/^export\s+(?:declare\s+)?const\s+enum\s+([A-Za-z_$][\w$]*)/gm, 'type'],
    [
      /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/gm,
      'function',
    ],
    [/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm, 'const'],
    // Not exported but top level: still useful landmarks in scripts and components.
    [/^(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm, 'class'],
    [/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm, 'function'],
  ],
  py: [
    [/^class\s+([A-Za-z_]\w*)/gm, 'class'],
    [/^(?:async\s+)?def\s+([A-Za-z_]\w*)/gm, 'function'],
  ],
  go: [
    [/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/gm, 'class'],
    [/^type\s+([A-Za-z_]\w*)\s/gm, 'type'],
    [/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[[(]/gm, 'function'],
  ],
  rs: [
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|union)\s+([A-Za-z_]\w*)/gm, 'class'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/gm, 'type'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)/gm, 'type'],
    [
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/gm,
      'function',
    ],
  ],
  java: [
    [
      /^\s*(?:(?:public|private|protected|internal|abstract|final|sealed|open|data|static|inner|enum|annotation)\s+)*(?:class|interface|enum|object|record)\s+([A-Za-z_]\w*)/gm,
      'class',
    ],
    [
      /^\s*(?:(?:public|private|protected|internal|override|suspend|inline)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)\s*\(/gm,
      'function',
    ],
    [
      /^\s+(?:public|protected)\s+(?:static\s+)?(?:final\s+)?(?:synchronized\s+)?(?:<[^>]*>\s+)?[\w<>[\],.? ]+\s+([a-z_]\w*)\s*\([^;]*$/gm,
      'function',
    ],
  ],
  cs: [
    [
      /^\s*(?:(?:public|private|protected|internal|abstract|sealed|static|partial|readonly)\s+)*(?:class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/gm,
      'class',
    ],
    [
      /^\s+(?:public|protected|internal)\s+(?:(?:static|virtual|override|abstract|async|sealed)\s+)*[\w<>[\],.? ]+\s+([A-Z]\w*)\s*\([^;]*$/gm,
      'function',
    ],
  ],
  c: [
    [/^\s*(?:class|struct)\s+([A-Za-z_]\w*)\s*(?::[^{;]*)?\{/gm, 'class'],
    [/^typedef\s+(?:struct|enum|union)?\s*\w*\s*\{?[^;]*?\}?\s*([A-Za-z_]\w*)\s*;/gm, 'type'],
    [
      /^(?!\s)(?!return\b|if\b|else\b|while\b|for\b|switch\b)(?:[\w*&:<>,]+\s+)+\**([A-Za-z_][\w:~]*)\s*\([^;]*\)\s*(?:const\s*)?\{?\s*$/gm,
      'function',
    ],
  ],
  rb: [
    [/^\s*(?:class|module)\s+([A-Z][\w:]*)/gm, 'class'],
    [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/gm, 'function'],
  ],
  php: [
    [
      /^\s*(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/gm,
      'class',
    ],
    [
      /^\s*(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?([A-Za-z_]\w*)/gm,
      'function',
    ],
  ],
  swift: [
    [
      /^\s*(?:(?:public|open|internal|private|fileprivate|final)\s+)*(?:class|struct|enum|protocol|actor|extension)\s+([A-Za-z_]\w*)/gm,
      'class',
    ],
    [
      /^\s*(?:(?:public|open|internal|private|fileprivate|static|class|override|mutating)\s+)*func\s+([A-Za-z_]\w*)/gm,
      'function',
    ],
  ],
  gd: [
    [/^class_name\s+([A-Za-z_]\w*)/gm, 'class'],
    [/^class\s+([A-Za-z_]\w*)/gm, 'class'],
    [/^(?:static\s+)?func\s+([A-Za-z_]\w*)/gm, 'function'],
    [/^signal\s+([A-Za-z_]\w*)/gm, 'const'],
  ],
};

const IMPORT_RULES: Partial<Record<Lang, RegExp[]>> = {
  js: [
    /^\s*import\s[^'"]*?from\s*['"]([^'"]+)['"]/gm,
    /^\s*import\s*['"]([^'"]+)['"]/gm,
    /^\s*export\s[^'"]*?from\s*['"]([^'"]+)['"]/gm,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ],
  py: [/^\s*from\s+([.\w]+)\s+import\b/gm, /^\s*import\s+([\w.]+)/gm],
  go: [/^\s*(?:import\s+)?(?:\w+\s+)?"([^"]+)"\s*$/gm],
  rs: [/^\s*(?:pub\s+)?(?:use|mod)\s+([\w:]+)/gm],
  java: [/^\s*import\s+(?:static\s+)?([\w.]+)/gm],
  cs: [/^\s*using\s+([\w.]+)\s*;/gm],
  c: [/^\s*#\s*include\s*["<]([^">]+)[">]/gm],
  rb: [/^\s*require(?:_relative)?\s*['"]([^'"]+)['"]/gm],
  php: [/^\s*use\s+([\w\\]+)/gm, /\b(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g],
  swift: [/^\s*import\s+(\w+)/gm],
  gd: [/\b(?:preload|load)\(\s*"([^"]+)"\s*\)/g],
};

const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'return',
  'catch',
  'new',
  'else',
  'do',
  'sizeof',
  'main',
]);

/** Blanks out comments and string bodies so symbol rules do not match inside them. */
function stripNoise(text: string, lang: Lang): string {
  // Block comments (C family) and Python docstrings keep their newlines so lines stay aligned.
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  let t = text;
  if (lang !== 'py' && lang !== 'rb' && lang !== 'gd') t = t.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (lang === 'py') t = t.replace(/("""|''')[\s\S]*?\1/g, blank);
  if (lang === 'rb') t = t.replace(/^=begin[\s\S]*?^=end/gm, blank);
  return t;
}

/** Symbols defined in one file (order of appearance, no duplicates, capped). */
export function extractSymbols(path: string, content: string): RepoSymbol[] {
  const lang = langOf(path);
  if (!lang) return [];
  const text = stripNoise(content, lang);
  const found: { name: string; kind: SymbolKind; at: number }[] = [];
  const seen = new Set<string>();
  for (const [re, kind] of RULES[lang]) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const name = m[1];
      if (!name || seen.has(name) || KEYWORDS.has(name)) continue;
      // Python and GDScript: names starting with "_" are private by convention.
      if ((lang === 'py' || lang === 'gd') && name.startsWith('_')) continue;
      seen.add(name);
      found.push({ name, kind, at: m.index });
    }
  }
  return found
    .sort((a, b) => a.at - b.at)
    .slice(0, 200)
    .map(({ name, kind }) => ({ name, kind }));
}

export function extractImports(path: string, content: string): string[] {
  const lang = langOf(path);
  const rules = lang && IMPORT_RULES[lang];
  if (!rules) return [];
  // Block comments and docstrings out, so an example in a comment is not an import.
  const text = stripNoise(content, lang);
  const out = new Set<string>();
  for (const re of rules) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) if (m[1]) out.add(m[1]);
  }
  return [...out];
}

const MAIN_RULES: Partial<Record<Lang, RegExp>> = {
  py: /^if\s+__name__\s*==\s*['"]__main__['"]\s*:/m,
  go: /^func\s+main\s*\(\s*\)/m,
  rs: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+main\s*\(\s*\)/m,
  c: /^\s*(?:int|void)\s+main\s*\(/m,
  java: /\bstatic\s+(?:public\s+)?void\s+main\s*\(|^fun\s+main\s*\(/m,
  cs: /\bstatic\s+(?:async\s+)?[\w<>]+\s+Main\s*\(/m,
};

/** Whether the file starts a program by itself (a main function or Python's __main__ guard). */
export function hasMain(path: string, content: string): boolean {
  const lang = langOf(path);
  const re = lang && MAIN_RULES[lang];
  if (!re) return false;
  if (lang === 'go' && !/^package\s+main\b/m.test(content)) return false;
  return re.test(stripNoise(content, lang));
}

/** "src/a/b.ts" → "src/a/b"; "pkg/index.ts" → "pkg" (the name an import would use). */
function importKey(path: string): string {
  const noExt = path.replace(/\.[^./]+$/, '');
  return noExt.replace(/\/(index|__init__|mod)$/, '') || noExt;
}

/** "./x/../y.js" seen from "src/a/main.ts" → "src/a/y". */
function resolveRelative(from: string, spec: string): string {
  const out = from.split('/').slice(0, -1);
  for (const part of spec.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return importKey(out.join('/'));
}

/**
 * The files an import points to: relative specifiers are resolved against the importing
 * file; package-style ones ("app.models", "crate::db", "@/lib/db") match files whose path ends
 * like them, and only when that is not ambiguous.
 */
function importTargets(
  from: string,
  spec: string,
  keys: Map<string, string>,
  bySuffix: Map<string, string[]>,
): string[] {
  if (spec.startsWith('.')) {
    // Python's "from .models import" and "from ..pkg import": dots are folder steps.
    const py = /^\.+[\w.]*$/.test(spec) && !spec.includes('/') && from.endsWith('.py');
    const rel = py
      ? spec
          .replace(/^(\.+)/, (d) => (d.length === 1 ? './' : '../'.repeat(d.length - 1)))
          .replace(/(?<=\w)\./g, '/')
      : spec;
    const hit = keys.get(resolveRelative(from, rel));
    return hit ? [hit] : [];
  }
  const tail = spec
    .replace(/\\/g, '/')
    .replace(/::/g, '/')
    .replace(/^(@\/|~\/|crate\/|super\/|self\/)/, '')
    .replace(/\.(js|mjs|cjs|ts|tsx|jsx|h|hpp|gd|rb|php)$/, '');
  const parts = (/[/]/.test(tail) ? tail.split('/') : tail.split('.')).filter(Boolean);
  if (!parts.length) return [];
  const hits = bySuffix.get(parts.slice(-2).join('/').toLowerCase()) ?? [];
  const exact = hits.filter((p) =>
    importKey(p).toLowerCase().endsWith(parts.join('/').toLowerCase()),
  );
  return exact.length && exact.length <= 2 ? exact : [];
}

export interface ImportGraph {
  /** [importer, imported] project files, no duplicates, no self loops. */
  edges: [string, string][];
  /** Per file, the imports that are not project files (packages: "react", "node:fs"…). */
  external: Map<string, string[]>;
}

/** Resolves the imports of every file to project files (what the map and the ranking use). */
export function importGraph(files: RepoFileInfo[]): ImportGraph {
  const keys = new Map<string, string>();
  const bySuffix = new Map<string, string[]>();
  for (const f of files) {
    const key = importKey(f.path);
    keys.set(key, f.path);
    const parts = key.toLowerCase().split('/');
    for (const n of [1, 2]) {
      if (parts.length < n) continue;
      const k = parts.slice(-n).join('/');
      const list = bySuffix.get(k) ?? [];
      list.push(f.path);
      bySuffix.set(k, list);
    }
  }
  const edges: [string, string][] = [];
  const external = new Map<string, string[]>();
  for (const f of files) {
    const counted = new Set<string>();
    const ext: string[] = [];
    for (const spec of f.imports) {
      const targets = importTargets(f.path, spec, keys, bySuffix);
      if (!targets.length && !spec.startsWith('.')) ext.push(spec);
      for (const t of targets)
        if (t !== f.path && !counted.has(t)) {
          counted.add(t);
          edges.push([f.path, t]);
        }
    }
    if (ext.length) external.set(f.path, ext);
  }
  return { edges, external };
}

const ENTRY = /(^|\/)(main|index|app|server|cli|lib|__main__|mod|program)\.[a-z]+$/i;
const LOW =
  /(^|\/)(tests?|__tests__|spec|specs|fixtures?|testdata|examples?|evals?|e2e|mocks?|__mocks__|scripts?|vendor|third_party)\/|\.(test|spec|stories)\.[a-z]+$/i;

/**
 * Orders files by importance: how many other files import them, then entry points, then how
 * many symbols they define; tests, fixtures and scripts go last.
 */
export function rankFiles(files: RepoFileInfo[]): RepoFileInfo[] {
  const used = new Map<string, number>();
  for (const [, t] of importGraph(files).edges) used.set(t, (used.get(t) ?? 0) + 1);
  const score = (f: RepoFileInfo) => {
    let v = 3 * Math.log2(1 + (used.get(f.path) ?? 0)) * 3;
    if (ENTRY.test(f.path)) v += 4;
    v += Math.min(f.symbols.length, 10) / 5;
    v -= f.path.split('/').length * 0.2;
    if (LOW.test(f.path)) v -= 100;
    return v;
  };
  return files
    .filter((f) => f.symbols.length)
    .map((f) => ({ f, s: score(f) }))
    .sort((a, b) => b.s - a.s || a.f.path.localeCompare(b.f.path))
    .map((x) => x.f);
}

/** Rough token count (about 4 characters per token for code identifiers). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function fileLine(f: RepoFileInfo): string {
  const shown = f.symbols
    .slice(0, MAX_SYMBOLS_PER_FILE)
    .map((s) =>
      s.kind === 'function' ? `${s.name}()` : s.kind === 'class' ? `class ${s.name}` : s.name,
    );
  const more = f.symbols.length - shown.length;
  return `${f.path}: ${shown.join(', ')}${more > 0 ? ` (+${more})` : ''}`;
}

/** The map as text, best files first, within maxTokens (whole lines only). */
export function formatRepoMap(ranked: RepoFileInfo[], maxTokens = REPO_MAP_TOKENS): string {
  const lines: string[] = [];
  let used = 0;
  for (const f of ranked) {
    const line = fileLine(f);
    const cost = estimateTokens(line) + 1;
    if (used + cost > maxTokens) break;
    lines.push(line);
    used += cost;
  }
  const rest = ranked.length - lines.length;
  if (rest > 0) lines.push(`(+${rest} more files with symbols not shown)`);
  return lines.join('\n');
}

const SKIP =
  /(^|\/)(node_modules|dist|build|out|target|vendor|\.next|\.nuxt|\.git|\.venv|venv|__pycache__|coverage|\.godot|Pods|bin|obj)\//;

/** Parses the project (or reuses what did not change) and returns its ranked files. */
export class RepoMap {
  private cache = new Map<
    string,
    {
      files: Map<string, { mtime: number; size: number; info: RepoFileInfo }>;
      checked: number;
      text?: string;
      tokens?: number;
      busy?: Promise<void>;
    }
  >();

  constructor(private readonly opts: { maxFiles?: number; refreshMs?: number } = {}) {}

  private state(root: string) {
    let st = this.cache.get(root);
    if (!st) {
      st = { files: new Map(), checked: 0 };
      this.cache.set(root, st);
    }
    return st;
  }

  /** Re-reads the files whose mtime or size changed (at most once per refresh window). */
  async refresh(src: RepoMapSource, force = false): Promise<void> {
    const st = this.state(src.root);
    if (st.busy) return st.busy;
    if (!force && st.checked && Date.now() - st.checked < (this.opts.refreshMs ?? REFRESH_MS))
      return;
    st.busy = (async () => {
      const listed = await src.listFiles(20_000);
      const rules: IgnoreRule[] = [];
      for (const p of ignoreFilesIn(listed)) {
        const f = await src.readFile(p).catch(() => undefined);
        if (f && !f.binary && !f.tooLarge) rules.push(...parseIgnore(f.content, ignoreBase(p)));
      }
      const files = listed
        .filter((p) => langOf(p) && !SKIP.test(p) && !isSecretFile(p) && !isIgnored(p, rules))
        .slice(0, this.opts.maxFiles ?? MAX_FILES);
      const keep = new Set(files);
      let changed = false;
      for (const p of [...st.files.keys()])
        if (!keep.has(p)) {
          st.files.delete(p);
          changed = true;
        }
      for (const p of files) {
        let s;
        try {
          s = await stat(src.resolve(p));
        } catch {
          continue;
        }
        const old = st.files.get(p);
        if (old && old.mtime === s.mtimeMs && old.size === s.size) continue;
        changed = true;
        let info: RepoFileInfo = { path: p, symbols: [], imports: [] };
        if (s.size <= MAX_FILE_BYTES) {
          const f = await src.readFile(p).catch(() => undefined);
          if (f && !f.binary && !f.tooLarge)
            info = {
              path: p,
              symbols: extractSymbols(p, f.content),
              imports: extractImports(p, f.content),
              ...(hasMain(p, f.content) ? { main: true as const } : {}),
            };
        }
        st.files.set(p, { mtime: s.mtimeMs, size: s.size, info });
      }
      if (changed) st.text = undefined;
      st.checked = Date.now();
    })().finally(() => {
      st.busy = undefined;
    });
    return st.busy;
  }

  /** The ranked files of the last refresh. */
  files(root: string): RepoFileInfo[] {
    return rankFiles([...this.state(root).files.values()].map((f) => f.info));
  }

  /** Every parsed file of the last refresh (with or without symbols), in path order. */
  allFiles(root: string): RepoFileInfo[] {
    return [...this.state(root).files.values()]
      .map((f) => f.info)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The map text (cached until a file changes or the budget changes). */
  async text(src: RepoMapSource, maxTokens = REPO_MAP_TOKENS): Promise<string> {
    await this.refresh(src);
    const st = this.state(src.root);
    if (st.text === undefined || st.tokens !== maxTokens) {
      st.text = formatRepoMap(this.files(src.root), maxTokens);
      st.tokens = maxTokens;
    }
    return st.text;
  }

  /**
   * The <repo-map> block for the system prompt, or '' when the project has no code or the
   * first parse takes longer than waitMs (it finishes in the background for the next turn).
   */
  async promptBlock(
    src: RepoMapSource,
    maxTokens = REPO_MAP_TOKENS,
    waitMs = 2000,
  ): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((r) => {
      timer = setTimeout(() => r(undefined), waitMs);
    });
    const job = this.text(src, maxTokens).catch(() => '');
    const text = await Promise.race([job, late]);
    clearTimeout(timer);
    if (!text) return '';
    return `

<repo-map>
The project's main files and the symbols they define (most imported first). Use it to know where to look; read a file before you change it.
${text}
</repo-map>`;
  }
}
