import { describe, expect, it } from 'vitest';
import {
  PREF_KEYS,
  parseSettingsJson,
  prefsPatch,
  settingsJsonSchema,
  settingsJsonText,
  stripJsonc,
} from '../src/main/prefsSchema.js';
import { DEFAULT_PREFS, type Prefs } from '../src/shared/api.js';

/**
 * 0B.2: settings.json, the preferences as editable JSON. The schema (validation, hover and
 * completion in Monaco), the text the tab shows and how an edited text becomes preferences.
 */

type Props = Record<string, Record<string, unknown>>;
const schema = settingsJsonSchema() as {
  properties: Props;
  additionalProperties: unknown;
  allowComments: boolean;
  allowTrailingCommas: boolean;
  $schema: string;
};

const ok = (text: string): Prefs => {
  const r = parseSettingsJson(text);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.prefs;
};
const errors = (text: string): string[] => {
  const r = parseSettingsJson(text);
  if (r.ok) throw new Error('should not validate');
  return r.errors;
};

describe('settings.json schema', () => {
  it('describes every preference, with its default, and no other key', () => {
    expect(Object.keys(schema.properties).sort()).toEqual([...PREF_KEYS].sort());
    expect(Object.keys(DEFAULT_PREFS).sort()).toEqual([...PREF_KEYS].sort());
    expect(schema.additionalProperties).toBe(false);
    expect(schema.$schema).toContain('draft-07');
    for (const key of PREF_KEYS) {
      const p = schema.properties[key]!;
      expect(typeof p.description, key).toBe('string');
      expect(p.default, key).toEqual(DEFAULT_PREFS[key]);
    }
  });

  it('carries the types, ranges and choices Monaco checks and completes', () => {
    expect(schema.properties.fontSize).toMatchObject({ type: 'integer', minimum: 8, maximum: 40 });
    expect(schema.properties.wordWrap).toMatchObject({ type: 'boolean' });
    expect(schema.properties.announce).toMatchObject({ enum: ['off', 'brief', 'full'] });
    expect(schema.properties.fontScale).toMatchObject({ multipleOf: 10 });
    expect(schema.properties.keybindings).toMatchObject({
      type: 'object',
      additionalProperties: { type: 'string', maxLength: 60 },
    });
    expect(schema.properties.helperModel!.pattern).toBeTypeOf('string');
  });

  it('allows comments and trailing commas in this file only (the schema says so)', () => {
    expect(schema.allowComments).toBe(true);
    expect(schema.allowTrailingCommas).toBe(true);
  });
});

describe('settings.json text', () => {
  it('lists every key and reads back to the same preferences', () => {
    const prefs: Prefs = {
      ...DEFAULT_PREFS,
      fontSize: 18,
      keybindings: { 'git.commit': 'Ctrl+K' },
    };
    const text = settingsJsonText(prefs);
    expect(Object.keys(JSON.parse(text))).toEqual(PREF_KEYS);
    expect(ok(text)).toEqual(prefs);
  });

  it('a change in the JSON becomes that preference', () => {
    const edited = settingsJsonText(DEFAULT_PREFS)
      .replace('"fontSize": 14', '"fontSize": 19')
      .replace('"wordWrap": false', '"wordWrap": true')
      .replace('"announce": "brief"', '"announce": "full"');
    const prefs = ok(edited);
    expect(prefs).toMatchObject({ fontSize: 19, wordWrap: true, announce: 'full' });
    // What main hands setPrefs passes the same validation as the Settings screen.
    expect(prefsPatch.safeParse(prefs).success).toBe(true);
  });

  it('a key left out goes back to its default', () => {
    expect(ok('{ "tabSize": 4 }')).toEqual({ ...DEFAULT_PREFS, tabSize: 4 });
    expect(ok('')).toEqual(DEFAULT_PREFS);
    expect(ok('{}')).toEqual(DEFAULT_PREFS);
  });

  it('accepts comments and trailing commas, and keeps // inside strings', () => {
    const prefs = ok(`{
      // bigger text
      "fontSize": 16, /* block */
      "fontFamily": "Fira Code, // not a comment",
      "keybindings": { "app.settings": "Ctrl+,", },
    }`);
    expect(prefs.fontSize).toBe(16);
    expect(prefs.fontFamily).toBe('Fira Code, // not a comment');
    expect(prefs.keybindings).toEqual({ 'app.settings': 'Ctrl+,' });
    expect(stripJsonc('{"a":"x\\"//y",}')).toBe('{"a":"x\\"//y"}');
  });
});

describe('settings.json errors (nothing is applied)', () => {
  it('broken JSON', () => {
    expect(errors('{ "fontSize": ')[0]).toMatch(/^JSON:/);
    expect(errors('[1, 2]')[0]).toMatch(/objeto/);
  });

  it('a value out of range or of the wrong type names its key', () => {
    expect(errors('{ "fontSize": 99 }')[0]).toMatch(/^"fontSize":/);
    expect(errors('{ "wordWrap": "yes" }')[0]).toMatch(/^"wordWrap":/);
    expect(errors('{ "announce": "loud" }')[0]).toMatch(/^"announce":/);
    expect(errors('{ "fontScale": 85 }')[0]).toMatch(/^"fontScale":/);
    expect(errors('{ "keybindings": { "x": 3 } }')[0]).toMatch(/^"keybindings\.x":/);
  });

  it('an unknown key (a typo) is refused instead of ignored', () => {
    expect(errors('{ "fontsize": 16 }')).toEqual(['Ajuste desconocido: "fontsize"']);
  });
});
