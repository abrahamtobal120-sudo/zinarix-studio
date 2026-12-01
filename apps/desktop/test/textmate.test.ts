import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { parseVsix } from '../src/main/extensions/vsix';
import {
  BUILTIN_GRAMMARS,
  BUILTIN_TM_LANGUAGES,
  TextMate,
  extGrammarSource,
  scopeToToken,
  type TmToken,
} from '../src/renderer/textmate';

/** 0B.4: TextMate grammars with vscode-textmate and Oniguruma (WebAssembly). */

const require = createRequire(import.meta.url);
const wasmPath = require.resolve('vscode-oniguruma/release/onig.wasm');
const wasm = async () => {
  const b = readFileSync(wasmPath);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

/** Each token of a text as [its text, the Monaco token, its innermost scope]. */
async function tokens(engine: TextMate, scope: string, text: string) {
  const lines = (await engine.tokenize(scope, text))!;
  expect(lines).not.toBeNull();
  const src = text.split('\n');
  const out: { text: string; token: string; scope: string; scopes: string[] }[] = [];
  lines.forEach((line: TmToken[], i) =>
    line.forEach((t, j) => {
      const end = line[j + 1]?.startIndex ?? src[i]!.length;
      const piece = src[i]!.slice(t.startIndex, end);
      if (piece.trim())
        out.push({
          text: piece.trim(),
          token: scopeToToken(t.scopes),
          scope: t.scopes[t.scopes.length - 1]!,
          scopes: t.scopes,
        });
    }),
  );
  return out;
}
const find = (list: Awaited<ReturnType<typeof tokens>>, text: string, nth = 0) =>
  list.filter((t) => t.text === text)[nth]!;

describe('built-in TextMate grammars', () => {
  const engine = new TextMate(wasm);

  it('colors a .toml file', async () => {
    const list = await tokens(
      engine,
      'source.toml',
      '# ajustes\n[server]\nport = 8080\nname = "api"\nenabled = true\nratio = 0.5',
    );
    expect(find(list, '#').token).toBe('comment');
    expect(find(list, 'ajustes').token).toBe('comment');
    expect(find(list, 'server').scope).toBe('entity.name.section.toml');
    expect(find(list, 'server').token).toBe('type');
    expect(find(list, 'port').scope).toBe('variable.other.key.toml');
    expect(find(list, '8080').token).toBe('number');
    expect(find(list, 'api').token).toBe('string');
    expect(find(list, '"').token).toBe('string');
    expect(find(list, 'true').token).toBe('constant');
    expect(find(list, '0.5').token).toBe('number');
  });

  it('colors a .vue file with its template, script and style inside', async () => {
    const list = await tokens(
      engine,
      'text.html.vue',
      [
        '<template>',
        '  <p v-if="ok" class="x">{{ msg }}</p>',
        '</template>',
        '<script setup lang="ts">',
        'const msg: string = "hola" // saludo',
        '</script>',
        '<style lang="scss">',
        '.a { color: red; }',
        '</style>',
      ].join('\n'),
    );
    // Template: Vue tags, HTML tags, the v-if directive and the {{ }} interpolation.
    expect(find(list, 'template').token).toBe('tag');
    expect(find(list, 'p').token).toBe('tag');
    expect(find(list, '<').token).toBe('delimiter.html');
    expect(find(list, 'v-if').token).toBe('keyword');
    expect(find(list, 'class').token).toBe('attribute.name');
    expect(find(list, 'msg').scopes).toContain('source.ts.embedded.html.vue');
    // Script: TypeScript (lang="ts").
    expect(find(list, 'const').scope).toBe('storage.type.ts');
    expect(find(list, 'const').token).toBe('keyword.type');
    expect(find(list, 'string').token).toBe('type');
    expect(find(list, 'hola').token).toBe('string');
    expect(find(list, '//').token).toBe('comment');
    // Style: SCSS (lang="scss").
    expect(find(list, 'color').scopes).toContain('source.css.scss');
    expect(find(list, 'color').token).toBe('attribute.name');
    expect(find(list, 'red').token).toBe('attribute.value');
  });

  it('keeps the state across lines (a block comment that spans lines)', async () => {
    const list = await tokens(
      engine,
      'source.svelte',
      '<script>\n/* uno\ndos */\nlet a = 1\n</script>',
    );
    expect(find(list, 'dos').token).toBe('comment');
    expect(find(list, 'let').token).toBe('keyword.type');
  });

  it('every built-in language has a grammar, and every grammar loads', async () => {
    for (const lang of BUILTIN_TM_LANGUAGES) expect(engine.has(lang.scopeName), lang.id).toBe(true);
    for (const src of BUILTIN_GRAMMARS) {
      const g = (await src.load()) as { scopeName?: string };
      expect(g.scopeName, src.scopeName).toBe(src.scopeName);
    }
  });

  it('a scope without a grammar gives no tokens instead of failing', async () => {
    expect(await engine.tokenize('source.nothing', 'x')).toBeNull();
  });
});

describe('scope → Monaco token', () => {
  it('picks the innermost scope with a known role', () => {
    expect(scopeToToken(['source.ts', 'meta.var.expr.ts', 'storage.type.ts'])).toBe('keyword.type');
    expect(scopeToToken(['source.ts', 'string.quoted.double.ts'])).toBe('string');
    expect(scopeToToken(['source.toml', 'comment.line.number-sign.toml'])).toBe('comment');
    expect(scopeToToken(['source.x', 'meta.block.x'])).toBe('');
    // "keyword.operator" is more specific than "keyword".
    expect(scopeToToken(['source.ts', 'keyword.operator.assignment.ts'])).toBe('operator');
  });
});

// ---------------- grammars from Open VSX extensions ----------------

/** A minimal stored (uncompressed) zip, enough for readZip. */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, 'utf8');
    const n = Buffer.from(name, 'utf8');
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(0x800, 6);
    loc.writeUInt32LE(data.length, 18);
    loc.writeUInt32LE(data.length, 22);
    loc.writeUInt16LE(n.length, 26);
    locals.push(loc, n, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A tiny language as a plist .tmLanguage (the old TextMate format many extensions still ship). */
const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>scopeName</key><string>source.zin</string>
  <key>patterns</key><array>
    <dict><key>match</key><string>\\b(cuando|si|no)\\b</string><key>name</key><string>keyword.control.zin</string></dict>
    <dict><key>begin</key><string>;</string><key>end</key><string>$</string><key>name</key><string>comment.line.zin</string></dict>
    <dict><key>include</key><string>source.toml</string></dict>
  </array>
</dict></plist>`;

describe('grammars of Open VSX extensions', () => {
  const vsix = zip({
    'extension/package.json': JSON.stringify({
      name: 'zin',
      publisher: 'prueba',
      contributes: {
        languages: [{ id: 'zin', extensions: ['.zin'] }],
        grammars: [
          { language: 'zin', scopeName: 'source.zin', path: './syntaxes/zin.tmLanguage' },
          {
            scopeName: 'zin.todo.injection',
            path: './syntaxes/todo.json',
            injectTo: ['source.zin'],
          },
          { scopeName: 'source.missing', path: './syntaxes/nope.json' },
        ],
      },
    }),
    'extension/syntaxes/zin.tmLanguage': PLIST,
    'extension/syntaxes/todo.json': JSON.stringify({
      scopeName: 'zin.todo.injection',
      injectionSelector: 'L:comment.line.zin',
      patterns: [{ match: 'TODO', name: 'keyword.todo.zin' }],
    }),
  });

  it('the .vsix reader keeps the grammars (no longer "unsupported")', () => {
    const parsed = parseVsix(vsix);
    expect(parsed.unsupported).not.toContain('grammars');
    expect(parsed.grammars.map((g) => g.scopeName)).toEqual(['source.zin', 'zin.todo.injection']);
    expect(parsed.grammars[0]).toMatchObject({
      language: 'zin',
      path: './syntaxes/zin.tmLanguage',
    });
    expect(parsed.grammars[1]!.injectTo).toEqual(['source.zin']);
  });

  it('a plist grammar from an extension tokenizes, with its injection and an embedded built-in', async () => {
    const parsed = parseVsix(vsix);
    const engine = new TextMate(wasm, [
      ...BUILTIN_GRAMMARS,
      ...parsed.grammars.map(extGrammarSource),
    ]);
    const list = await tokens(engine, 'source.zin', 'cuando x = 3 ; TODO revisar');
    expect(find(list, 'cuando').token).toBe('keyword');
    expect(find(list, '3').token).toBe('number'); // from the built-in TOML grammar it includes
    expect(find(list, 'TODO').scope).toBe('keyword.todo.zin'); // injected
    expect(find(list, 'TODO').scopes).toContain('comment.line.zin');
  });

  it("an extension's grammar replaces the built-in one with the same scope", async () => {
    const engine = new TextMate(wasm, [
      ...BUILTIN_GRAMMARS,
      extGrammarSource({
        scopeName: 'source.toml',
        path: 'toml.json',
        content: JSON.stringify({
          scopeName: 'source.toml',
          patterns: [{ match: 'port', name: 'keyword.mine.toml' }],
        }),
      }),
    ]);
    const list = await tokens(engine, 'source.toml', 'port = 1');
    expect(find(list, 'port').scope).toBe('keyword.mine.toml');
  });

  it('a broken grammar only loses its colors', async () => {
    const engine = new TextMate(wasm, [
      extGrammarSource({ scopeName: 'source.bad', path: 'bad.json', content: '{ no es json' }),
    ]);
    expect(await engine.tokenize('source.bad', 'x')).toBeNull();
  });
});
