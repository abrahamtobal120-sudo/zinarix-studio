// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QuickPick } from '../src/renderer/components/QuickPick';
import {
  bumpRecent,
  byLast,
  frecency,
  parseLine,
  parseQuery,
  prefixOf,
  previewer,
  rankItems,
  readRecent,
  recentKey,
  SUBPAGES,
  topUsed,
} from '../src/shared/palette';

// Redesign F3.2.1: the palette itself, with the store and the command table replaced.
const fake = vi.hoisted(() => ({
  state: {
    chats: [],
    models: [{ kind: 'chat', provider: 'p', id: 'm1', label: 'Model one' }],
    workspace: null,
    settings: { theme: 'dark', defaultModel: 'p/m1' },
    modal: { kind: 'palette' } as unknown,
  },
  applyTheme: vi.fn(),
  setTheme: vi.fn(async () => {}),
  runCommand: vi.fn(),
}));
vi.mock('../src/renderer/monaco', () => ({
  monaco: { editor: { setTheme() {}, defineTheme() {} }, languages: { SymbolKind: {} } },
  languageFor: () => 'text',
}));
vi.mock('../src/renderer/commands', () => ({
  commands: () => [
    { id: 'view.toggleTheme', label: 'Theme', run() {} },
    { id: 'file.save', label: 'Save', keys: 'Ctrl+S', run() {} },
  ],
  runCommand: fake.runCommand,
}));
vi.mock('../src/renderer/components/Search', () => ({
  fuzzyMarks: (_q: string, s: string) => s,
}));
vi.mock('../src/renderer/store', () => ({
  api: () => ({}),
  applyTheme: fake.applyTheme,
  setTheme: fake.setTheme,
  chooseModel: vi.fn(),
  dirtyCount: () => 0,
  getEditor: () => null,
  getState: () => fake.state,
  newChat: vi.fn(),
  openFile: vi.fn(async () => {}),
  openToSide: vi.fn(),
  selectChat: vi.fn(),
  setState: (p: Record<string, unknown>) => Object.assign(fake.state, p),
  toast: vi.fn(),
  useStore: (sel: (s: typeof fake.state) => unknown) => sel(fake.state),
}));

import { Palette } from '../src/renderer/components/Palette';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe('parseQuery', () => {
  it('reads the scope from the first character', () => {
    expect(parseQuery('app.tsx')).toEqual({ scope: 'files', text: 'app.tsx' });
    expect(parseQuery('>  theme')).toEqual({ scope: 'commands', text: 'theme' });
    expect(parseQuery('@render')).toEqual({ scope: 'symbols', text: 'render' });
    expect(parseQuery('#bug')).toEqual({ scope: 'chats', text: 'bug' });
    expect(parseQuery(':12')).toEqual({ scope: 'line', text: '12' });
  });
  it('a prefix later in the text is plain text', () => {
    expect(parseQuery('a>b')).toEqual({ scope: 'files', text: 'a>b' });
    expect(parseQuery('')).toEqual({ scope: 'files', text: '' });
  });
  it('prefixOf is the inverse', () => {
    for (const s of ['commands', 'symbols', 'chats', 'line'] as const)
      expect(parseQuery(prefixOf(s)).scope).toBe(s);
    expect(prefixOf('files')).toBe('');
  });
});

describe('parseLine', () => {
  it('line and optional column', () => {
    expect(parseLine('120')).toEqual({ line: 120, column: 1 });
    expect(parseLine('120:8')).toEqual({ line: 120, column: 8 });
    expect(parseLine(' 5 , 3 ')).toEqual({ line: 5, column: 3 });
  });
  it('rejects what is not a line', () => {
    expect(parseLine('')).toBeNull();
    expect(parseLine('0')).toBeNull();
    expect(parseLine('abc')).toBeNull();
    expect(parseLine('12a')).toBeNull();
  });
});

describe('recent', () => {
  it('frecency halves after a week and caps the count', () => {
    expect(frecency(undefined, NOW)).toBe(0);
    expect(frecency({ n: 4, last: NOW }, NOW)).toBe(4);
    expect(frecency({ n: 4, last: NOW - 7 * DAY }, NOW)).toBeCloseTo(2);
    expect(frecency({ n: 500, last: NOW }, NOW)).toBe(20);
  });
  it('bump counts and keeps the cap, never dropping the one just picked', () => {
    let r = bumpRecent({}, 'files:a', NOW);
    r = bumpRecent(r, 'files:a', NOW + 1);
    expect(r['files:a']).toEqual({ n: 2, last: NOW + 1 });
    const many = { x: { n: 9, last: NOW }, y: { n: 1, last: NOW - 60 * DAY } };
    const capped = bumpRecent(many, 'z', NOW, 2);
    expect(Object.keys(capped).sort()).toEqual(['x', 'z']);
  });
  it('bump does not change its input', () => {
    const r = { a: { n: 1, last: 0 } };
    bumpRecent(r, 'a', NOW);
    expect(r.a.n).toBe(1);
  });
  it('readRecent drops broken entries', () => {
    expect(readRecent(null)).toEqual({});
    expect(readRecent([1, 2])).toEqual({});
    expect(
      readRecent({
        ok: { n: 2.7, last: 5 },
        bad: { n: 'x', last: 1 },
        neg: { n: -1, last: 1 },
        no: 3,
      }),
    ).toEqual({ ok: { n: 2, last: 5 } });
  });
  it('recentKey separates scopes', () => {
    expect(recentKey('files', 'a')).not.toBe(recentKey('commands', 'a'));
  });
});

describe('rankItems', () => {
  const s = (item: string, score: number) => ({ item, score, key: item });
  it('empty query: used lately first, then the original order', () => {
    const recent = { c: { n: 3, last: NOW }, b: { n: 1, last: NOW } };
    expect(rankItems([s('a', 0), s('b', 0), s('c', 0), s('d', 0)], recent, NOW, true)).toEqual([
      'c',
      'b',
      'a',
      'd',
    ]);
  });
  it('drops non-matches', () => {
    expect(rankItems([s('a', -1), s('b', 3)], {}, NOW, false)).toEqual(['b']);
  });
  it('use breaks a near tie but not a much better match', () => {
    const recent = { used: { n: 5, last: NOW } };
    expect(rankItems([s('other', 995), s('used', 990)], recent, NOW, false)).toEqual([
      'used',
      'other',
    ]);
    expect(rankItems([s('other', 995), s('used', 12)], recent, NOW, false)).toEqual([
      'other',
      'used',
    ]);
  });
});

// Rediseño F2.2.6: the quick pick (and the palette, same Modal) is a real dialog.
describe('QuickPick dialog', () => {
  beforeAll(() => {
    // jsdom lays nothing out, so every element would look hidden to the focus trap.
    HTMLElement.prototype.getClientRects = function () {
      return [{}] as unknown as DOMRectList;
    };
    HTMLElement.prototype.scrollIntoView = () => {};
  });
  afterEach(cleanup);

  function open(onClose = vi.fn()) {
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    const items = [
      { id: 'a', label: 'alpha' },
      { id: 'b', label: 'beta' },
    ];
    const view = render(
      createElement(QuickPick, {
        placeholder: 'Pick',
        items,
        onPick: () => {},
        onClose,
        footer: createElement('button', { type: 'button' }, 'more'),
      }),
    );
    return { outside, onClose, view };
  }

  it('is a named modal dialog that keeps the combobox pattern', () => {
    open();
    const dialog = screen.getByRole('dialog', { name: 'Pick' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const box = screen.getByRole('combobox');
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]!.id);
  });

  it('Tab and Shift+Tab stay inside', () => {
    open();
    const box = screen.getByRole('combobox');
    const more = screen.getByText('more');
    more.focus();
    fireEvent.keyDown(more, { key: 'Tab' });
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(more);
  });

  it('Esc closes from any element and the focus goes back', () => {
    const { outside, onClose, view } = open();
    const more = screen.getByText('more');
    more.focus();
    fireEvent.keyDown(more, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => view.unmount());
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});

describe('palette subpages (F3.2.1)', () => {
  it('theme, model and language open a second list', () => {
    expect(SUBPAGES['view.toggleTheme']).toBe('theme');
    expect(SUBPAGES['ai.pickModel']).toBe('model');
    expect(SUBPAGES['app.language']).toBe('language');
    expect(SUBPAGES['file.save']).toBeUndefined();
  });

  it('recent by the last pick, suggested by the count, per scope', () => {
    const r = {
      'commands:a': { n: 9, last: 1 },
      'commands:b': { n: 1, last: 5 },
      'commands:c': { n: 4, last: 3 },
      'files:x': { n: 50, last: 9 },
    };
    expect(byLast(r, 'commands')).toEqual(['b', 'c', 'a']);
    expect(topUsed(r, 'commands')).toEqual(['a', 'c', 'b']);
    expect(topUsed(r, 'files')).toEqual(['x']);
  });

  it('the preview puts back the old value unless one is picked', () => {
    const apply = vi.fn();
    const p = previewer<string>('dark', apply);
    p.show('dark');
    expect(apply).not.toHaveBeenCalled();
    p.show('light');
    p.show('midnight');
    p.restore();
    expect(apply.mock.calls.map((c) => c[0])).toEqual(['light', 'midnight', 'dark']);
    p.show('light');
    p.commit();
    p.restore();
    expect(apply).toHaveBeenLastCalledWith('light');
  });

  it('walks the themes as a preview, Backspace goes back and closing restores', () => {
    HTMLElement.prototype.getClientRects = function () {
      return [{}] as unknown as DOMRectList;
    };
    HTMLElement.prototype.scrollIntoView = () => {};
    fake.applyTheme.mockClear();
    const view = render(createElement(Palette, { initial: '>' }));
    const box = screen.getByRole('combobox');
    // The shortcut is drawn as keys.
    expect(document.querySelector('[data-ui="kbd"][aria-label="Ctrl+S"]')).toBeTruthy();
    expect(document.querySelector('.palette-keys [aria-label="Esc"]')).toBeTruthy();
    const themeRow = screen.getAllByRole('option').find((o) => o.textContent?.includes('Theme'))!;
    fireEvent.click(themeRow);
    // Still open, now listing themes, starting on the one in use (no preview yet).
    expect(screen.getAllByRole('option').length).toBeGreaterThan(5);
    expect(screen.getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
    expect(fake.applyTheme).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(fake.applyTheme).toHaveBeenLastCalledWith('light');
    // Backspace with the field empty: back to the commands, the theme put back.
    fireEvent.keyDown(box, { key: 'Backspace' });
    expect(fake.applyTheme).toHaveBeenLastCalledWith('dark');
    expect((box as HTMLInputElement).value).toBe('>');
    // Again, then Esc: the dialog closes and the old theme comes back.
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.includes('Theme'))!);
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(fake.applyTheme).toHaveBeenLastCalledWith('midnight');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(fake.state.modal).toBeNull();
    act(() => view.unmount());
    expect(fake.applyTheme).toHaveBeenLastCalledWith('dark');
    expect(fake.setTheme).not.toHaveBeenCalled();
  });

  it('no results shows the empty state with the prefix hint', () => {
    render(createElement(Palette, { initial: '>zzzzqqq' }));
    expect(screen.getByRole('status').textContent).toMatch(/>/);
  });
});
