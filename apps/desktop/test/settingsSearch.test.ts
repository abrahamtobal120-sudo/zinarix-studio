import { describe, expect, it } from 'vitest';
import { fold, searchSettings, type SettingEntry } from '../src/renderer/settingsSearch';
import { DEFAULT_PREFS } from '../src/shared/api';
import {
  A11Y_KEYS,
  a11yDefaults,
  accessibilityRows,
  changedA11yKeys,
  contrastChoice,
  contrastPlan,
  stepFontScale,
  toggledContrast,
  toggledMotion,
} from '../src/renderer/a11ySettings';
import { tax } from '../src/renderer/components/settings/a11yStrings';

const E = (section: string, label: string, extra: Partial<SettingEntry> = {}): SettingEntry => ({
  section,
  sectionLabel: section,
  label,
  ...extra,
});

const entries: SettingEntry[] = [
  E('appearance', 'Tema', { keywords: 'theme dark oscuro claro' }),
  E('appearance', 'Tamaño de fuente', { keywords: 'font size letra' }),
  E('editor', 'Ajuste de línea', { keywords: 'word wrap' }),
  E('editor', 'Formatear al guardar', { hint: 'Usa Prettier si el proyecto lo tiene' }),
  E('editor', 'Guardado automático', { hint: 'Guarda tras una pausa al escribir' }),
  E('keys', 'Guardar archivo', { command: 'file.save' }),
];

describe('fold', () => {
  it('ignores accents and case', () => {
    expect(fold('Tamaño de LÍNEA')).toBe('tamano de linea');
  });
});

describe('searchSettings', () => {
  it('returns nothing for an empty query', () => {
    expect(searchSettings(entries, '   ')).toEqual([]);
  });

  it('finds a setting typed without accents', () => {
    expect(searchSettings(entries, 'tamano').map((h) => h.label)).toEqual(['Tamaño de fuente']);
    expect(searchSettings(entries, 'linea').map((h) => h.label)).toEqual(['Ajuste de línea']);
  });

  it('finds by keyword in the other language', () => {
    expect(searchSettings(entries, 'word wrap')[0]!.label).toBe('Ajuste de línea');
    expect(searchSettings(entries, 'dark')[0]!.label).toBe('Tema');
  });

  it('needs every word to match', () => {
    expect(searchSettings(entries, 'formatear guardar').map((h) => h.label)).toEqual([
      'Formatear al guardar',
    ]);
    expect(searchSettings(entries, 'formatear tema')).toEqual([]);
  });

  it('ranks a label match above a hint match, and a setting above a shortcut', () => {
    const labels = searchSettings(entries, 'guarda').map((h) => h.label);
    // Label starts with it (setting), label starts with it (shortcut), word inside the label,
    // none of them only in the hint.
    expect(labels).toEqual(['Guardado automático', 'Guardar archivo', 'Formatear al guardar']);
    const prettier = searchSettings(entries, 'prettier');
    expect(prettier).toHaveLength(1);
    expect(prettier[0]!.score).toBeLessThan(searchSettings(entries, 'formatear')[0]!.score);
  });

  it('matches the section name and respects the limit', () => {
    expect(searchSettings(entries, 'editor')).toHaveLength(3);
    expect(searchSettings(entries, 'editor', 2)).toHaveLength(2);
  });
});

// Rediseño F6.5.1: the Accessibility section of Settings.
describe('Settings → Accessibility', () => {
  const a11yEntries: SettingEntry[] = [
    ...entries,
    ...accessibilityRows().map(([label, hint, keywords]) =>
      E('accessibility', label, { hint, keywords, sectionLabel: tax('title') }),
    ),
  ];
  const first = (q: string) => searchSettings(a11yEntries, q)[0]?.label;

  it('the words people type lead to the option', () => {
    expect(first('contraste')).toBe(tax('contrast'));
    expect(first('daltón')).toBe(tax('colorVision'));
    expect(first('daltonismo')).toBe(tax('colorVision'));
    expect(first('animac')).toBe(tax('motion'));
    expect(first('lector')).toBe(tax('announce'));
    expect(first('subtítulos')).toBe(tax('captions'));
    expect(first('foco')).toBe(tax('focusRing'));
  });

  it('every row has a label and words to find it by', () => {
    for (const [label, , keywords] of accessibilityRows()) {
      expect(label.trim()).not.toBe('');
      expect(keywords?.trim()).toBeTruthy();
    }
  });

  it('reset covers the nine keys of table 0.7 with their defaults', () => {
    expect(A11Y_KEYS).toHaveLength(9);
    const d = a11yDefaults();
    for (const k of A11Y_KEYS) expect(d[k]).toBe(DEFAULT_PREFS[k]);
    expect(changedA11yKeys(d)).toEqual([]);
    expect(changedA11yKeys({ ...d, fontScale: 150, announce: 'off' })).toEqual([
      'fontScale',
      'announce',
    ]);
  });

  it('the text size moves 10 % at a time, between 80 % and 200 %', () => {
    expect(stepFontScale(100, 1)).toBe(110);
    expect(stepFontScale(100, -1)).toBe(90);
    expect(stepFontScale(200, 1)).toBe(200);
    expect(stepFontScale(80, -1)).toBe(80);
    // Off the grid (hand-edited settings.json): the first step lands on it.
    expect(stepFontScale(105, 1)).toBe(110);
    expect(stepFontScale(105, -1)).toBe(100);
    expect(stepFontScale(Number.NaN, 1)).toBe(110);
  });

  it('the four high-contrast choices map to the theme and followSystemContrast', () => {
    expect(contrastChoice('dark', true)).toBe('system');
    expect(contrastChoice('nord', false)).toBe('off');
    expect(contrastChoice('hc-dark', true)).toBe('dark');
    expect(contrastChoice('hc-light', false)).toBe('light');
    expect(contrastPlan('dark', 'nord')).toEqual({ theme: 'hc-dark', followSystemContrast: false });
    expect(contrastPlan('light', 'dark')).toEqual({
      theme: 'hc-light',
      followSystemContrast: false,
    });
    // Leaving a high-contrast theme goes to the plain one of the same brightness.
    expect(contrastPlan('system', 'hc-dark')).toEqual({
      theme: 'dark',
      followSystemContrast: true,
    });
    expect(contrastPlan('off', 'hc-light')).toEqual({
      theme: 'light',
      followSystemContrast: false,
    });
    expect(contrastPlan('off', 'dracula')).toEqual({
      theme: 'dracula',
      followSystemContrast: false,
    });
  });

  it('the palette toggles act on what is on screen', () => {
    // The system asks for high contrast and the app follows it: the toggle turns it off.
    expect(toggledContrast('dark', 'hc-dark', true)).toEqual({
      theme: 'dark',
      followSystemContrast: false,
      on: false,
    });
    expect(toggledContrast('github-light', 'github-light', false)).toEqual({
      theme: 'hc-light',
      followSystemContrast: false,
      on: true,
    });
    expect(toggledMotion(true)).toBe('off');
    expect(toggledMotion(false)).toBe('on');
  });
});
