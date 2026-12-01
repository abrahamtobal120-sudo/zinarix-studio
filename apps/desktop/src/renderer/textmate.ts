import onig from 'vscode-oniguruma';
import vsctm from 'vscode-textmate';
import type { IGrammar, IOnigLib, IRawGrammar, StateStack } from 'vscode-textmate';
import type { ExtGrammarData } from '../shared/devtools';

/**
 * 0B.4: TextMate grammars (the format VS Code and Open VSX extensions use) for the languages
 * Monaco has no Monarch tokenizer for: Vue, Svelte, Astro, TOML… and for every language an
 * installed extension brings. vscode-textmate runs the grammar; its regular expressions run in
 * Oniguruma compiled to WebAssembly. No Monaco and no DOM here (tested in Node); the editor glue
 * is in tmMonaco.ts.
 */

type RawGrammar = IRawGrammar | Record<string, unknown>;

export interface GrammarSource {
  scopeName: string;
  /** The grammar: an object (already parsed) or a file's text with its path (JSON or plist). */
  load: () => Promise<RawGrammar | { path: string; content: string }>;
  /** Scopes this grammar is injected into. */
  injectTo?: string[];
}

/** A language Monaco gets from TextMate. */
export interface TmLanguage {
  id: string;
  scopeName: string;
  extensions?: string[];
  filenames?: string[];
  aliases?: string[];
}

type JsonModule = { default: unknown };
const tmg = (
  scopeName: string,
  load: () => Promise<JsonModule>,
  injectTo?: string[],
): GrammarSource => ({
  scopeName,
  load: async () => (await load()).default as RawGrammar,
  ...(injectTo ? { injectTo } : {}),
});

/**
 * Grammars that ship with Zinarix (tm-grammars, MIT; every grammar keeps its own license in its
 * NOTICE). Each one is its own chunk, loaded only when a file needs it. The ones without a
 * language of their own are the languages embedded inside Vue, Svelte and Astro files.
 * Copyleft grammars (nginx is GPL) and ones with an unclear license (sass) are left out.
 */
export const BUILTIN_GRAMMARS: GrammarSource[] = [
  tmg('text.html.vue', () => import('tm-grammars/grammars/vue.json')),
  tmg('vue.directives', () => import('tm-grammars/grammars/vue-directives.json'), [
    'text.html.vue',
    'text.html.markdown',
    'text.html.derivative',
    'text.pug',
  ]),
  tmg('vue.interpolations', () => import('tm-grammars/grammars/vue-interpolations.json'), [
    'text.html.vue',
    'text.html.markdown',
    'text.html.derivative',
    'text.pug',
  ]),
  tmg(
    'vue.sfc.style.variable.injection',
    () => import('tm-grammars/grammars/vue-sfc-style-variable-injection.json'),
    ['text.html.vue'],
  ),
  tmg('source.svelte', () => import('tm-grammars/grammars/svelte.json')),
  tmg('source.astro', () => import('tm-grammars/grammars/astro.json')),
  tmg('source.toml', () => import('tm-grammars/grammars/toml.json')),
  tmg('source.makefile', () => import('tm-grammars/grammars/make.json')),
  tmg('source.diff', () => import('tm-grammars/grammars/diff.json')),
  tmg('source.prisma', () => import('tm-grammars/grammars/prisma.json')),
  tmg('source.nix', () => import('tm-grammars/grammars/nix.json')),
  tmg('source.zig', () => import('tm-grammars/grammars/zig.json')),
  tmg('source.gleam', () => import('tm-grammars/grammars/gleam.json')),
  tmg('source.wgsl', () => import('tm-grammars/grammars/wgsl.json')),
  tmg('source.cmake', () => import('tm-grammars/grammars/cmake.json')),
  tmg('source.just', () => import('tm-grammars/grammars/just.json')),
  tmg('source.dotenv', () => import('tm-grammars/grammars/dotenv.json')),
  tmg('source.json.lines', () => import('tm-grammars/grammars/jsonl.json')),
  // Embedded in the ones above.
  tmg('text.html.basic', () => import('tm-grammars/grammars/html.json')),
  tmg('text.html.derivative', () => import('tm-grammars/grammars/html-derivative.json')),
  tmg('source.css', () => import('tm-grammars/grammars/css.json')),
  tmg('source.css.scss', () => import('tm-grammars/grammars/scss.json')),
  tmg('source.css.less', () => import('tm-grammars/grammars/less.json')),
  tmg('source.css.postcss', () => import('tm-grammars/grammars/postcss.json')),
  tmg('source.stylus', () => import('tm-grammars/grammars/stylus.json')),
  tmg('source.js', () => import('tm-grammars/grammars/javascript.json')),
  tmg('source.ts', () => import('tm-grammars/grammars/typescript.json')),
  tmg('source.js.jsx', () => import('tm-grammars/grammars/jsx.json')),
  tmg('source.tsx', () => import('tm-grammars/grammars/tsx.json')),
  tmg('source.json', () => import('tm-grammars/grammars/json.json')),
  tmg('source.json.comments', () => import('tm-grammars/grammars/jsonc.json')),
  tmg('source.json5', () => import('tm-grammars/grammars/json5.json')),
  tmg('source.yaml', () => import('tm-grammars/grammars/yaml.json')),
  tmg('source.graphql', () => import('tm-grammars/grammars/graphql.json')),
  tmg('text.pug', () => import('tm-grammars/grammars/pug.json')),
  tmg('source.coffee', () => import('tm-grammars/grammars/coffee.json')),
  tmg('text.html.markdown', () => import('tm-grammars/grammars/markdown.json')),
  tmg('markdown.vue.codeblock', () => import('tm-grammars/grammars/markdown-vue.json'), [
    'text.html.markdown',
  ]),
];

/** The languages Zinarix colors with a built-in grammar (none of them has a Monarch one). */
export const BUILTIN_TM_LANGUAGES: TmLanguage[] = [
  { id: 'vue', scopeName: 'text.html.vue', extensions: ['.vue'], aliases: ['Vue'] },
  { id: 'svelte', scopeName: 'source.svelte', extensions: ['.svelte'], aliases: ['Svelte'] },
  { id: 'astro', scopeName: 'source.astro', extensions: ['.astro'], aliases: ['Astro'] },
  {
    id: 'toml',
    scopeName: 'source.toml',
    extensions: ['.toml'],
    filenames: ['Cargo.lock', 'Pipfile', 'poetry.lock', 'uv.lock'],
    aliases: ['TOML'],
  },
  {
    id: 'makefile',
    scopeName: 'source.makefile',
    extensions: ['.mk', '.mak'],
    filenames: ['Makefile', 'makefile', 'GNUmakefile'],
    aliases: ['Makefile'],
  },
  { id: 'diff', scopeName: 'source.diff', extensions: ['.diff', '.patch'], aliases: ['Diff'] },
  { id: 'prisma', scopeName: 'source.prisma', extensions: ['.prisma'], aliases: ['Prisma'] },
  { id: 'nix', scopeName: 'source.nix', extensions: ['.nix'], aliases: ['Nix'] },
  { id: 'zig', scopeName: 'source.zig', extensions: ['.zig', '.zon'], aliases: ['Zig'] },
  { id: 'gleam', scopeName: 'source.gleam', extensions: ['.gleam'], aliases: ['Gleam'] },
  { id: 'wgsl', scopeName: 'source.wgsl', extensions: ['.wgsl'], aliases: ['WGSL'] },
  {
    id: 'cmake',
    scopeName: 'source.cmake',
    extensions: ['.cmake'],
    filenames: ['CMakeLists.txt'],
    aliases: ['CMake'],
  },
  {
    id: 'just',
    scopeName: 'source.just',
    extensions: ['.just'],
    filenames: ['justfile', 'Justfile', '.justfile'],
    aliases: ['Just'],
  },
  {
    id: 'dotenv',
    scopeName: 'source.dotenv',
    filenames: ['.env', '.env.local', '.env.example', '.env.development', '.env.production'],
    aliases: ['Dotenv'],
  },
  {
    id: 'jsonl',
    scopeName: 'source.json.lines',
    extensions: ['.jsonl', '.ndjson'],
    aliases: ['JSON Lines'],
  },
];

/** An extension's grammar as a source (it replaces a built-in one with the same scope). */
export function extGrammarSource(g: ExtGrammarData): GrammarSource {
  return {
    scopeName: g.scopeName,
    load: async () => ({ path: g.path, content: g.content }),
    ...(g.injectTo?.length ? { injectTo: g.injectTo } : {}),
  };
}

// ---------------- scopes → Monaco tokens ----------------

/**
 * Monaco's themes (and the ones Zinarix builds from extension themes, see shared/extContrib.ts)
 * color Monarch token names. Each TextMate scope becomes the Monaco token that plays its role;
 * the first matching prefix wins, so more specific scopes go first.
 */
const SCOPE_TOKEN: [prefix: string, token: string][] = [
  ['comment', 'comment'],
  ['punctuation.definition.comment', 'comment'],
  ['string.regexp', 'regexp'],
  ['constant.character.escape', 'string.escape'],
  ['punctuation.definition.string', 'string'],
  ['string.unquoted.cdata', 'string'],
  ['string', 'string'],
  ['constant.numeric', 'number'],
  ['constant.other.color', 'number.hex'],
  ['constant.language', 'constant'],
  ['constant', 'constant'],
  ['invalid', 'invalid'],
  ['entity.name.tag', 'tag'],
  ['punctuation.definition.tag', 'delimiter.html'],
  ['entity.other.attribute-name', 'attribute.name'],
  ['support.type.property-name', 'attribute.name'],
  ['meta.object-literal.key', 'attribute.name'],
  ['support.constant', 'attribute.value'],
  ['entity.name.function', 'entity.name.function'],
  ['support.function', 'entity.name.function'],
  ['meta.function-call', 'entity.name.function'],
  ['entity.name.type', 'type'],
  ['entity.name.class', 'type'],
  ['entity.name.namespace', 'type'],
  ['entity.other.inherited-class', 'type'],
  ['support.type', 'type'],
  ['support.class', 'type'],
  ['entity.name.section', 'type'],
  ['storage.type', 'keyword.type'],
  ['storage.modifier', 'keyword'],
  ['storage', 'keyword'],
  ['keyword.operator', 'operator'],
  ['keyword', 'keyword'],
  ['markup.heading', 'keyword.md'],
  ['markup.bold', 'strong'],
  ['markup.italic', 'emphasis'],
  ['markup.inserted', 'string'],
  ['markup.deleted', 'invalid'],
  ['markup.changed', 'number'],
  ['markup.inline.raw', 'string'],
  ['meta.diff.header', 'keyword'],
  ['meta.diff.range', 'type'],
  ['meta.annotation', 'annotation'],
  ['variable.parameter', 'variable.parameter'],
  ['variable.language', 'variable.predefined'],
  ['variable', 'variable'],
  ['entity.name', 'type'],
  ['punctuation', 'delimiter'],
];

function tokenOf(scope: string): string | null {
  for (const [prefix, token] of SCOPE_TOKEN)
    if (scope === prefix || scope.startsWith(`${prefix}.`)) return token;
  return null;
}

/** The Monaco token for a TextMate scope stack (outermost first): its innermost known role. */
export function scopeToToken(scopes: readonly string[]): string {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const t = tokenOf(scopes[i]!);
    if (t) return t;
  }
  return '';
}

// ---------------- engine ----------------

/** Lines longer than this are not tokenized past the limit time (like VS Code). */
const LINE_TIME_LIMIT_MS = 500;

export interface TmToken {
  startIndex: number;
  scopes: string[];
}

export interface TmLineResult {
  tokens: TmToken[];
  endState: StateStack;
}

let onigLib: Promise<IOnigLib> | null = null;

/** Oniguruma is loaded once per page (loadWASM cannot run twice). */
function oniguruma(wasm: () => Promise<ArrayBuffer>): Promise<IOnigLib> {
  onigLib ??= wasm()
    .then((data) => onig.loadWASM(data))
    .then(() => ({
      createOnigScanner: (patterns: string[]) => new onig.OnigScanner(patterns),
      createOnigString: (s: string) => new onig.OnigString(s),
    }));
  // A failed load can be tried again (e.g. the file came back after a reinstall).
  onigLib.catch(() => (onigLib = null));
  return onigLib;
}

export const INITIAL: StateStack = vsctm.INITIAL;

/**
 * Grammars by scope. The sources can change while the app runs (an extension is installed);
 * then the registry is built again and the grammars already loaded are forgotten.
 */
export class TextMate {
  private sources = new Map<string, GrammarSource>();
  private registry: InstanceType<typeof vsctm.Registry> | null = null;
  private grammars = new Map<string, Promise<IGrammar | null>>();

  constructor(
    private readonly wasm: () => Promise<ArrayBuffer>,
    sources: GrammarSource[] = BUILTIN_GRAMMARS,
  ) {
    this.setSources(sources);
  }

  /** Replaces every source; later ones with the same scope win (extensions over built-in). */
  setSources(sources: GrammarSource[]): void {
    this.sources = new Map(sources.map((s) => [s.scopeName, s]));
    this.registry = null;
    this.grammars.clear();
  }

  has(scopeName: string): boolean {
    return this.sources.has(scopeName);
  }

  private getRegistry(): InstanceType<typeof vsctm.Registry> {
    this.registry ??= new vsctm.Registry({
      onigLib: oniguruma(this.wasm),
      loadGrammar: async (scope) => {
        const src = this.sources.get(scope);
        if (!src) return null; // an embedded language Zinarix has no grammar for stays plain
        try {
          const raw = await src.load();
          if ('content' in raw && typeof raw.content === 'string' && 'path' in raw)
            return vsctm.parseRawGrammar(raw.content, String(raw.path));
          return raw as IRawGrammar;
        } catch {
          return null; // a broken grammar file only loses its colors
        }
      },
      getInjections: (scope) => {
        const out: string[] = [];
        for (const s of this.sources.values())
          if (s.injectTo?.includes(scope)) out.push(s.scopeName);
        return out;
      },
    });
    return this.registry;
  }

  /** The grammar of a scope with its embedded and injected ones, or null when it fails. */
  grammar(scopeName: string): Promise<IGrammar | null> {
    let p = this.grammars.get(scopeName);
    if (!p) {
      p = this.getRegistry()
        .loadGrammar(scopeName)
        .catch(() => null);
      this.grammars.set(scopeName, p);
    }
    return p;
  }

  /** One line from a state (INITIAL for the first line). */
  static tokenizeLine(grammar: IGrammar, line: string, state: StateStack): TmLineResult {
    const r = grammar.tokenizeLine(line, state, LINE_TIME_LIMIT_MS);
    return {
      tokens: r.tokens.map((t) => ({ startIndex: t.startIndex, scopes: t.scopes })),
      endState: r.ruleStack,
    };
  }

  /** Every line of a text (for tests and the chat): tokens of each line. */
  async tokenize(scopeName: string, text: string): Promise<TmToken[][] | null> {
    const g = await this.grammar(scopeName);
    if (!g) return null;
    let state = INITIAL;
    const out: TmToken[][] = [];
    for (const line of text.split(/\r?\n/)) {
      const r = TextMate.tokenizeLine(g, line, state);
      out.push(r.tokens);
      state = r.endState;
    }
    return out;
  }
}
