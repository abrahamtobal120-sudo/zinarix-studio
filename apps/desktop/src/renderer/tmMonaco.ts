import type * as Monaco from 'monaco-editor';
import type { IGrammar, StateStack } from 'vscode-textmate';
import type { ExtGrammarData } from '../shared/devtools';
import {
  BUILTIN_GRAMMARS,
  BUILTIN_TM_LANGUAGES,
  INITIAL,
  TextMate,
  extGrammarSource,
  scopeToToken,
} from './textmate';

/**
 * 0B.4: Monaco side of the TextMate grammars (engine in textmate.ts). A language gets a
 * TextMate tokenizer only when Monaco has no Monarch one for it: the built-in list (Vue, TOML…)
 * and the languages installed extensions add. Nothing is loaded until a file of that language
 * is opened: the grammar is its own chunk and Oniguruma's WebAssembly is fetched on first use.
 */

type M = typeof Monaco;

class TmState implements Monaco.languages.IState {
  constructor(readonly stack: StateStack) {}
  clone(): TmState {
    return new TmState(this.stack); // StateStack is immutable
  }
  equals(other: Monaco.languages.IState): boolean {
    return other instanceof TmState && other.stack.equals(this.stack);
  }
}

/** A Monaco tokens provider that runs a TextMate grammar. */
export function tokensProvider(grammar: IGrammar): Monaco.languages.TokensProvider {
  return {
    getInitialState: () => new TmState(INITIAL),
    tokenize(line, state) {
      const r = TextMate.tokenizeLine(grammar, line, (state as TmState).stack);
      return {
        tokens: r.tokens.map((t) => ({ startIndex: t.startIndex, scopes: scopeToToken(t.scopes) })),
        endState: new TmState(r.endState),
      };
    },
  };
}

async function fetchWasm(): Promise<ArrayBuffer> {
  const { default: url } = await import('vscode-oniguruma/release/onig.wasm?url');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`onig.wasm: HTTP ${r.status}`);
  return r.arrayBuffer();
}

let monacoRef: M | null = null;
const engine = new TextMate(fetchWasm);
/** Languages Monaco colors with Monarch (registered before this module ran). */
let monarch = new Set<string>();
/** Language id → the scope that colors it. */
const scopeOf = new Map<string, string>();
/** Languages whose tokenizer Monaco already asked for (they are set again on a change). */
const created = new Set<string>();
const disposers = new Map<string, Monaco.IDisposable>();

function install(m: M, id: string): void {
  disposers.get(id)?.dispose();
  const factory = {
    create: async (): Promise<Monaco.languages.TokensProvider | null> => {
      created.add(id);
      const scope = scopeOf.get(id);
      const g = scope ? await engine.grammar(scope) : null;
      // Without a grammar (broken file, no WebAssembly) the file is just shown plain.
      return g ? tokensProvider(g) : null;
    },
  };
  disposers.set(id, m.languages.registerTokensProviderFactory(id, factory));
  // Monaco already built this language's tokenizer: build it again with the new grammar.
  if (created.has(id))
    void factory.create().then((p) => {
      if (p) disposers.set(id, m.languages.setTokensProvider(id, p));
    });
}

/** Called once from monaco.ts, before the extension → language table is built. */
export function registerTextMate(m: M): void {
  monacoRef = m;
  monarch = new Set(m.languages.getLanguages().map((l) => l.id));
  for (const lang of BUILTIN_TM_LANGUAGES) {
    if (monarch.has(lang.id)) continue;
    m.languages.register({
      id: lang.id,
      extensions: lang.extensions ?? [],
      filenames: lang.filenames ?? [],
      aliases: lang.aliases ?? [],
    });
    scopeOf.set(lang.id, lang.scopeName);
    install(m, lang.id);
  }
}

/** Last grammars applied, to skip a reload that changed nothing. */
let lastKey = '';

/**
 * The grammars of the enabled extensions (from extensions.ts after every change). A grammar for
 * a language Monaco colors with Monarch is only used inside other grammars (embedded).
 */
export function setExtensionGrammars(list: ExtGrammarData[]): void {
  const m = monacoRef;
  if (!m) return;
  const key = JSON.stringify(list.map((g) => [g.scopeName, g.language, g.content.length]));
  if (key === lastKey) return;
  lastKey = key;
  engine.setSources([...BUILTIN_GRAMMARS, ...list.map(extGrammarSource)]);
  const byLang = new Map(BUILTIN_TM_LANGUAGES.map((l) => [l.id, l.scopeName]));
  for (const g of list) if (g.language) byLang.set(g.language, g.scopeName);
  const known = new Set(m.languages.getLanguages().map((l) => l.id));
  for (const [id, scope] of byLang) {
    if (monarch.has(id) || !known.has(id)) continue;
    scopeOf.set(id, scope);
    // The engine was rebuilt (an embedded grammar may be new): every TextMate language gets
    // its tokenizer again.
    install(m, id);
  }
}

/** For tests and the status bar: the scope a language is colored with, if any. */
export function textMateScope(languageId: string): string | null {
  return scopeOf.get(languageId) ?? null;
}
