import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { UI_PREF_KEYS, uiPrefsShape } from '../src/main/prefsSchema.js';
import { DEFAULT_PREFS, PHONE_PREF_KEYS, type Prefs } from '../src/shared/api.js';

/**
 * Rediseño F1.5.1: the 12 new preferences (docs/rediseno, table 0.7): defaults, what
 * 'app:setPrefs' accepts and that an old desktop.json without them still reads well.
 */

// The same shape 'app:setPrefs' checks its patch with (main.ts spreads uiPrefsShape into it).
const patch = z.object(uiPrefsShape).partial();
const ok = (p: unknown) => patch.safeParse(p).success;

describe('new interface preferences', () => {
  it('has the 12 keys with their defaults', () => {
    expect(UI_PREF_KEYS).toHaveLength(12);
    const defaults = Object.fromEntries(UI_PREF_KEYS.map((k) => [k, DEFAULT_PREFS[k]]));
    expect(defaults).toEqual({
      reduceMotion: 'system',
      fontScale: 100,
      colorVision: 'none',
      followSystemContrast: true,
      focusRing: 'normal',
      largeTargets: false,
      singleKeyShortcuts: true,
      announce: 'brief',
      captionsDefault: false,
      showVersionInStatusBar: false,
      devMode: false,
      flags: {},
    });
  });

  it('the defaults pass their own validation', () => {
    expect(z.object(uiPrefsShape).safeParse(DEFAULT_PREFS).success).toBe(true);
  });

  it('accepts valid changes', () => {
    expect(ok({ fontScale: 150 })).toBe(true);
    expect(ok({ fontScale: 80 })).toBe(true);
    expect(ok({ fontScale: 200 })).toBe(true);
    expect(ok({ reduceMotion: 'on', colorVision: 'tritan', focusRing: 'thick' })).toBe(true);
    expect(ok({ announce: 'full', devMode: true, flags: { newChat: true } })).toBe(true);
    expect(ok({})).toBe(true);
  });

  it('rejects values out of range or of another kind', () => {
    expect(ok({ fontScale: 500 })).toBe(false);
    expect(ok({ fontScale: 70 })).toBe(false);
    expect(ok({ fontScale: 155 })).toBe(false);
    expect(ok({ fontScale: 100.5 })).toBe(false);
    expect(ok({ fontScale: '150' })).toBe(false);
    expect(ok({ reduceMotion: 'x' })).toBe(false);
    expect(ok({ colorVision: 'mono' })).toBe(false);
    expect(ok({ focusRing: 'huge' })).toBe(false);
    expect(ok({ announce: true })).toBe(false);
    expect(ok({ largeTargets: 'yes' })).toBe(false);
  });

  it('limits the flags: names of 40 characters, 50 entries, booleans only', () => {
    const many = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, true]));
    expect(ok({ flags: many(50) })).toBe(true);
    expect(ok({ flags: many(51) })).toBe(false);
    expect(ok({ flags: { ['a'.repeat(40)]: false } })).toBe(true);
    expect(ok({ flags: { ['a'.repeat(41)]: false } })).toBe(false);
    expect(ok({ flags: { a: 'on' } })).toBe(false);
  });

  it('an old desktop.json without the new keys takes the defaults', () => {
    // What prefs() in main.ts does with the saved (partial) preferences.
    const old: Partial<Prefs> = { fontSize: 16, uiZoom: 125, keybindings: { 'file.save': 'F2' } };
    const read: Prefs = { ...DEFAULT_PREFS, ...old, keybindings: { ...old.keybindings } };
    expect(read.fontSize).toBe(16);
    for (const k of UI_PREF_KEYS) expect(read[k]).toEqual(DEFAULT_PREFS[k]);
    // And a saved change wins over the default.
    expect({ ...DEFAULT_PREFS, ...old, fontScale: 150 }.fontScale).toBe(150);
  });

  it('the phone cannot change them', () => {
    const phone: readonly string[] = PHONE_PREF_KEYS;
    for (const k of UI_PREF_KEYS) expect(phone).not.toContain(k);
  });

  it("main.ts checks 'app:setPrefs' with this shape and reads old files over the defaults", () => {
    const main = readFileSync(join(__dirname, '..', 'src', 'main', 'main.ts'), 'utf8');
    // 0B.2: the whole shape lives in prefsSchema.ts (settings.json is checked with it too).
    const schema = readFileSync(join(__dirname, '..', 'src', 'main', 'prefsSchema.ts'), 'utf8');
    expect(schema).toMatch(/\.\.\.uiPrefsShape,\s*\} satisfies/);
    expect(schema).toMatch(/export const prefsPatch = z\.object\(prefsShape\)\.partial\(\)/);
    expect(main).toMatch(/prefsPatch,[\s\S]*?\} from '\.\/prefsSchema\.js'/);
    expect(main).toMatch(/handle\('app:setPrefs', z\.tuple\(\[prefsPatch\]\)/);
    expect(main).toMatch(/return \{ \.\.\.DEFAULT_PREFS, \.\.\.p, keybindings:/);
  });
});
