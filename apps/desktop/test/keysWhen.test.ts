import { describe, expect, it } from 'vitest';
import {
  CONTEXT_KEYS,
  KEYBINDINGS_TEMPLATE,
  WhenError,
  evalWhen,
  keybindingsSchema,
  normalizeCombo,
  normalizeKeySequence,
  parseKeybindingsJson,
  parseWhen,
  resolveKeys,
  whenMatches,
  type KeyRule,
} from '../src/renderer/keys';

/** 0B.3: keybindings.json with `when` conditions (renderer/keys.ts). */

describe('normalizeCombo', () => {
  it('writes shortcuts the way comboFromEvent reads them', () => {
    expect(normalizeCombo('ctrl+shift+g', false)).toBe('Ctrl+Shift+G');
    expect(normalizeCombo('Shift+Ctrl+g', false)).toBe('Ctrl+Shift+G');
    expect(normalizeCombo('alt+f5', false)).toBe('Alt+F5');
    expect(normalizeCombo('escape', false)).toBe('Esc');
    expect(normalizeCombo('ctrl+pagedown', false)).toBe('Ctrl+PageDown');
    expect(normalizeCombo('ctrl+`', false)).toBe('Ctrl+`');
    expect(normalizeCombo('ctrl+,', false)).toBe('Ctrl+,');
    expect(normalizeCombo('ctrl++', false)).toBe('Ctrl++');
    expect(normalizeCombo('cmd+k', true)).toBe('⌘+K');
    expect(normalizeCombo('cmd+k', false)).toBe('Meta+K');
    expect(normalizeCombo('mod+s', false)).toBe('Ctrl+S');
    expect(normalizeCombo('mod+s', true)).toBe('⌘+S');
  });

  it('refuses what is no shortcut', () => {
    expect(normalizeCombo('', false)).toBeNull();
    expect(normalizeCombo('ctrl+', false)).toBeNull();
    expect(normalizeCombo('ctrl+shift', false)).toBeNull();
    expect(normalizeCombo('ctrl+banana', false)).toBeNull();
    expect(normalizeCombo('g+ctrl', false)).toBeNull();
  });

  it('reads chords', () => {
    expect(normalizeKeySequence('ctrl+k  ctrl+s', false)).toEqual(['Ctrl+K', 'Ctrl+S']);
    expect(normalizeKeySequence('ctrl+k v', false)).toEqual(['Ctrl+K', 'V']);
    expect(normalizeKeySequence('ctrl+k nada', false)).toBeNull();
  });
});

describe('when expressions', () => {
  const ctx = {
    editorFocus: true,
    terminalFocus: false,
    resourceExtname: '.ts',
    resourceFilename: 'package.json',
    editorLangId: 'typescript',
    debugState: 'stopped',
    count: 3,
    empty: '',
    falseText: 'false',
    list: ['a', 'b'],
    map: { x: 1 },
    config: { wordWrap: true, fontSize: 14, theme: 'dark' },
    'config.minimap': false,
  };
  const ok = (src: string) => evalWhen(parseWhen(src), ctx);

  it('reads keys, ! && || and parentheses with the usual precedence', () => {
    expect(ok('editorFocus')).toBe(true);
    expect(ok('terminalFocus')).toBe(false);
    expect(ok('!terminalFocus')).toBe(true);
    expect(ok('!!editorFocus')).toBe(true);
    expect(ok('editorFocus && !terminalFocus')).toBe(true);
    expect(ok('terminalFocus || editorFocus')).toBe(true);
    // && binds tighter than ||
    expect(ok('editorFocus || terminalFocus && false')).toBe(true);
    expect(ok('(editorFocus || terminalFocus) && false')).toBe(false);
    expect(ok('true')).toBe(true);
    expect(ok('false || !(terminalFocus)')).toBe(true);
  });

  it('treats unknown keys, empty text and "false" as false', () => {
    expect(ok('noSuchKey')).toBe(false);
    expect(ok('!noSuchKey')).toBe(true);
    expect(ok('empty')).toBe(false);
    expect(ok('falseText')).toBe(false);
  });

  it('compares with == != (quoted or bare values) and numbers with < > <= >=', () => {
    expect(ok('resourceExtname == .ts')).toBe(true);
    expect(ok("resourceExtname == '.md'")).toBe(false);
    expect(ok('resourceExtname != .md')).toBe(true);
    expect(ok('resourceExtname === ".ts"')).toBe(true);
    expect(ok('debugState == stopped && editorFocus')).toBe(true);
    expect(ok('noSuchKey != x')).toBe(true);
    expect(ok('count > 2 && count <= 3')).toBe(true);
    expect(ok('count < 3')).toBe(false);
    expect(ok('count >= 4')).toBe(false);
    expect(ok('resourceExtname > 1')).toBe(false); // not a number: false
  });

  it('matches regular expressions with =~', () => {
    expect(ok('resourceFilename =~ /^package\\.json$/')).toBe(true);
    expect(ok('editorLangId =~ /^(java|type)script$/')).toBe(true);
    expect(ok('editorLangId =~ /PYTHON/i')).toBe(false);
    expect(ok('editorLangId =~ /TYPE/i')).toBe(true);
    expect(ok('noSuchKey =~ /x/')).toBe(false);
  });

  it('checks "in" and "not in" against a list or an object', () => {
    expect(evalWhen(parseWhen('v in list'), { v: 'a', list: ['a', 'b'] })).toBe(true);
    expect(evalWhen(parseWhen('v in list'), { v: 'z', list: ['a', 'b'] })).toBe(false);
    expect(evalWhen(parseWhen('v not in list'), { v: 'z', list: ['a'] })).toBe(true);
    expect(evalWhen(parseWhen('v in map'), { v: 'x', map: { x: 1 } })).toBe(true);
  });

  it('reads settings as config.<name>', () => {
    expect(ok('config.wordWrap')).toBe(true);
    expect(ok('config.fontSize == 14')).toBe(true);
    expect(ok("config.theme == 'dark' && !config.minimap")).toBe(true);
  });

  it('reports mistakes in Spanish with their column', () => {
    const err = (src: string) => {
      try {
        parseWhen(src);
      } catch (e) {
        expect(e).toBeInstanceOf(WhenError);
        return e as WhenError;
      }
      throw new Error(`no error for ${src}`);
    };
    expect(err('').message).toMatch(/vacía/);
    expect(err('editorFocus &&').message).toMatch(/termina/);
    expect(err('(editorFocus').message).toMatch(/\)/);
    expect(err('editorFocus )').message).toMatch(/sobra/);
    expect(err('a & b').message).toMatch(/&&/);
    expect(err('a == ').message).toMatch(/valor/);
    expect(err("a == 'x").message).toMatch(/cierra/);
    expect(err('a =~ x').message).toMatch(/regular/);
    expect(err('a =~ /(/').message).toMatch(/regular/);
    expect(err('a not b').message).toMatch(/in/);
    expect(err('editorFocus terminalFocus').pos).toBe(12);
  });

  it('whenMatches: no condition is always true', () => {
    expect(whenMatches(undefined, {})).toBe(true);
    expect(whenMatches('  ', {})).toBe(true);
    expect(whenMatches('editorFocus', { editorFocus: true })).toBe(true);
  });
});

describe('resolveKeys', () => {
  const builtIn = [
    { keys: ['Ctrl+P'], command: 'quickOpen' },
    { keys: ['Ctrl+K'], command: 'ai.edit' },
    { keys: ['Ctrl+J'], command: 'view.terminal' },
  ];
  const rule = (key: string, command: string, when?: string): KeyRule => ({
    keys: normalizeKeySequence(key, false)!,
    command,
    ...(when ? { when: parseWhen(when), whenText: when } : {}),
  });
  const editor = { editorFocus: true, terminalFocus: false };
  const terminal = { editorFocus: false, terminalFocus: true };

  it('runs a rule only while its when holds', () => {
    const rules = [rule('ctrl+shift+t', 'view.terminal', 'editorFocus')];
    expect(resolveKeys(['Ctrl+Shift+T'], builtIn, rules, editor)).toEqual({
      kind: 'run',
      command: 'view.terminal',
    });
    expect(resolveKeys(['Ctrl+Shift+T'], builtIn, rules, terminal)).toBeNull();
  });

  it('the same key does different things in the editor and in the terminal', () => {
    const rules = [
      rule('ctrl+e', 'file.save', 'editorFocus'),
      rule('ctrl+e', 'terminal.clear', 'terminalFocus'),
    ];
    expect(resolveKeys(['Ctrl+E'], builtIn, rules, editor)).toEqual({
      kind: 'run',
      command: 'file.save',
    });
    expect(resolveKeys(['Ctrl+E'], builtIn, rules, terminal)).toEqual({
      kind: 'run',
      command: 'terminal.clear',
    });
    expect(resolveKeys(['Ctrl+E'], builtIn, rules, {})).toBeNull();
  });

  it('the last rule that holds wins', () => {
    const rules = [
      rule('ctrl+e', 'a'),
      rule('ctrl+e', 'b', 'editorFocus'),
      rule('ctrl+e', 'c', 'nope'),
    ];
    expect(resolveKeys(['Ctrl+E'], [], rules, editor)).toEqual({ kind: 'run', command: 'b' });
    expect(resolveKeys(['Ctrl+E'], [], rules, terminal)).toEqual({ kind: 'run', command: 'a' });
  });

  it('a rule beats the built-in shortcut while its when holds; else the built-in one stays', () => {
    const rules = [rule('ctrl+p', 'view.chat', 'terminalFocus')];
    expect(resolveKeys(['Ctrl+P'], builtIn, rules, terminal)).toEqual({
      kind: 'run',
      command: 'view.chat',
    });
    // The built-in one is left to its own handler (the app menu).
    expect(resolveKeys(['Ctrl+P'], builtIn, rules, editor)).toBeNull();
  });

  it('"-command" removes a built-in shortcut (the key is swallowed)', () => {
    const rules = [rule('ctrl+p', '-quickOpen')];
    expect(resolveKeys(['Ctrl+P'], builtIn, rules, editor)).toEqual({ kind: 'block' });
    // Another key of the same command is not touched.
    expect(resolveKeys(['Ctrl+J'], builtIn, rules, editor)).toBeNull();
    // And a later rule can give the key to something else.
    const again = [...rules, rule('ctrl+p', 'view.chat', 'editorFocus')];
    expect(resolveKeys(['Ctrl+P'], builtIn, again, editor)).toEqual({
      kind: 'run',
      command: 'view.chat',
    });
    expect(resolveKeys(['Ctrl+P'], builtIn, again, terminal)).toEqual({ kind: 'block' });
  });

  it('"-command" removes a user rule too, matching its when when it gives one', () => {
    const rules = [
      rule('ctrl+e', 'file.save', 'editorFocus'),
      rule('ctrl+e', 'file.save', 'terminalFocus'),
      rule('ctrl+e', '-file.save', 'editorFocus'),
    ];
    expect(resolveKeys(['Ctrl+E'], [], rules, editor)).toBeNull();
    expect(resolveKeys(['Ctrl+E'], [], rules, terminal)).toEqual({
      kind: 'run',
      command: 'file.save',
    });
    const all = [...rules, rule('ctrl+e', '-file.save')];
    expect(resolveKeys(['Ctrl+E'], [], all, terminal)).toBeNull();
  });

  it('chords wait for the next key, even over a built-in shortcut of the first one', () => {
    const rules = [
      rule('ctrl+k ctrl+s', 'app.settings'),
      rule('ctrl+k v', 'view.chat', 'editorFocus'),
    ];
    expect(resolveKeys(['Ctrl+K'], builtIn, rules, editor)).toEqual({ kind: 'chord' });
    expect(resolveKeys(['Ctrl+K', 'Ctrl+S'], builtIn, rules, editor)).toEqual({
      kind: 'run',
      command: 'app.settings',
    });
    expect(resolveKeys(['Ctrl+K', 'V'], builtIn, rules, editor)).toEqual({
      kind: 'run',
      command: 'view.chat',
    });
    // Not in the editor: the "V" chord does not hold.
    expect(resolveKeys(['Ctrl+K', 'V'], builtIn, rules, terminal)).toBeNull();
    expect(resolveKeys(['Ctrl+K', 'X'], builtIn, rules, editor)).toBeNull();
  });

  it('a chord whose when does not hold leaves the first key alone', () => {
    const rules = [rule('ctrl+k v', 'view.chat', 'editorFocus')];
    expect(resolveKeys(['Ctrl+K'], builtIn, rules, terminal)).toBeNull();
  });
});

describe('parseKeybindingsJson', () => {
  const ids = new Set(['file.save', 'view.terminal', 'quickOpen', 'app.settings']);

  it('reads rules with comments and trailing commas', () => {
    const r = parseKeybindingsJson(
      `// mis atajos
      [
        { "key": "ctrl+shift+t", "command": "view.terminal", "when": "editorFocus && !inDebugMode" },
        /* acorde */ { "key": "ctrl+k ctrl+s", "command": "app.settings" },
        { "key": "ctrl+p", "command": "-quickOpen", },
      ]`,
      ids,
      false,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rules).toHaveLength(3);
    expect(r.rules[0]).toMatchObject({
      keys: ['Ctrl+Shift+T'],
      command: 'view.terminal',
      whenText: 'editorFocus && !inDebugMode',
    });
    expect(evalWhen(r.rules[0]!.when!, { editorFocus: true })).toBe(true);
    expect(r.rules[1]).toMatchObject({ keys: ['Ctrl+K', 'Ctrl+S'], command: 'app.settings' });
    expect(r.rules[1]!.when).toBeUndefined();
    expect(r.rules[2]!.command).toBe('-quickOpen');
  });

  it('the starter text is valid and has no rules', () => {
    expect(parseKeybindingsJson(KEYBINDINGS_TEMPLATE, ids)).toEqual({ ok: true, rules: [] });
    expect(parseKeybindingsJson('', ids)).toEqual({ ok: true, rules: [] });
  });

  it('reports every mistake with its rule number', () => {
    const r = parseKeybindingsJson(
      `[
        { "key": "ctrl+e", "command": "file.save", "when": "editorFocus &&" },
        { "key": "ctrl+banana", "command": "file.save" },
        { "key": "ctrl+e", "command": "file.sav" },
        { "key": "ctrl+e" },
        { "command": "file.save" },
        { "key": "ctrl+e", "command": "file.save", "wehn": "editorFocus" },
        "ctrl+e",
        { "key": "ctrl+e", "command": "file.save", "when": 3 }
      ]`,
      ids,
      false,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/^regla 1: "when" inválido \(columna \d+\)/);
    expect(r.errors[1]).toMatch(/^regla 2: el atajo "ctrl\+banana" no es válido/);
    expect(r.errors[2]).toBe('regla 3: no existe el comando "file.sav"');
    expect(r.errors[3]).toMatch(/^regla 4: falta "command"/);
    expect(r.errors[4]).toMatch(/^regla 5: falta "key"/);
    expect(r.errors[5]).toMatch(/^regla 6: campo desconocido "wehn"/);
    expect(r.errors[6]).toMatch(/^regla 7: debe ser un objeto/);
    expect(r.errors[7]).toMatch(/^regla 8: "when" debe ser un texto/);
  });

  it('refuses what is not a JSON list', () => {
    expect(parseKeybindingsJson('[ { "key": ', ids)).toMatchObject({ ok: false });
    expect(parseKeybindingsJson('{ "key": "ctrl+e" }', ids)).toMatchObject({
      ok: false,
      errors: [expect.stringMatching(/lista/)],
    });
  });

  it('without a command list any id is accepted', () => {
    expect(parseKeybindingsJson('[{"key":"f1","command":"x.y"}]', null)).toMatchObject({
      ok: true,
    });
  });
});

describe('keybindingsSchema', () => {
  it('completes the command ids (and their "-" form) and documents the context keys', () => {
    const schema = keybindingsSchema([
      { id: 'file.save', label: 'Guardar' },
      { id: 'view.terminal', label: 'Terminal' },
    ]) as {
      allowComments: boolean;
      items: {
        required: string[];
        properties: Record<string, { enum?: string[]; description: string }>;
      };
    };
    expect(schema.allowComments).toBe(true);
    expect(schema.items.required).toEqual(['key', 'command']);
    expect(schema.items.properties.command!.enum).toEqual([
      'file.save',
      'view.terminal',
      '-file.save',
      '-view.terminal',
    ]);
    for (const [k] of CONTEXT_KEYS) expect(schema.items.properties.when!.description).toContain(k);
  });
});
