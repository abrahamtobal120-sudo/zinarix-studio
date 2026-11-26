import { describe, expect, it, vi } from 'vitest';

// themes.ts imports the Monaco bundle (workers, DOM); the data under test does not need it.
const defineTheme = vi.fn();
const setTheme = vi.fn();
vi.mock('../src/renderer/monaco', () => ({ monaco: { editor: { defineTheme, setTheme } } }));

const { CUSTOM_THEMES, REQUIRED_VARS, applyThemeColors, monacoTheme } =
  await import('../src/renderer/themes.js');

function luminance(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT = 4.5;
const UI = 3;
const HC = 7;

describe('custom themes', () => {
  for (const [id, th] of Object.entries(CUSTOM_THEMES)) {
    const v = th.vars as Record<string, string>;

    it(`${id} sets every required variable`, () => {
      for (const k of REQUIRED_VARS) expect(v[k], k).toBeTruthy();
    });

    it(`${id} meets WCAG AA on its main pairs`, () => {
      const pairs: [string, string, number][] = [
        ['--fg', '--bg', TEXT],
        ['--fg', '--bg-2', TEXT],
        ['--fg-dim', '--bg', TEXT],
        // Secondary text also sits on panels, cards and hovered rows, not only on --bg.
        ['--fg-dim', '--bg-2', TEXT],
        ['--fg-dim', '--bg-3', TEXT],
        ['--fg-dim', '--hover', TEXT],
        ['--danger', '--bg', TEXT],
        ['--ok', '--bg', TEXT],
        ['--warn', '--bg', TEXT],
        ['--info', '--bg', TEXT],
        ['--brand', '--bg', TEXT],
        ['--status-fg', '--status', TEXT],
        ['--accent-fg', '--accent', TEXT],
        ['--accent-fg', '--accent-hover', TEXT],
        ['--focus', '--bg', UI],
      ];
      for (const [fg, bg, min] of pairs) {
        expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
      }
      // Primary buttons draw white text on the brand gradient.
      for (const k of ['--brand-1', '--brand-2']) {
        expect(contrast('#ffffff', v[k]!), `#fff on ${k}`).toBeGreaterThanOrEqual(TEXT);
      }
    });
  }
});

describe('high contrast themes', () => {
  for (const id of ['hc-dark', 'hc-light'] as const) {
    const v = CUSTOM_THEMES[id].vars as Record<string, string>;

    it(`${id} keeps text at 7:1 or more on every surface`, () => {
      const text = ['--fg', '--fg-dim', '--accent-text', '--danger', '--ok', '--warn', '--info'];
      for (const fg of text) {
        for (const bg of ['--bg', '--bg-2', '--bg-3', '--bg-4']) {
          expect(contrast(v[fg]!, v[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(HC);
        }
      }
      expect(contrast(v['--accent-fg']!, v['--accent']!)).toBeGreaterThanOrEqual(HC);
      expect(contrast(v['--status-fg']!, v['--status']!)).toBeGreaterThanOrEqual(HC);
    });

    it(`${id} draws every border in the text color and has no shadows`, () => {
      expect(v['--border']).toBe(v['--fg']);
      expect(v['--shadow']).toBe('none');
      expect(v['--elev']).toBe('none');
      expect(v['--shadow-color']).toBe('transparent');
    });
  }

  it('use the high contrast themes of Monaco as their base', () => {
    expect(monacoTheme('hc-dark')).toBe('zs-hc-dark');
    const base = (name: string) =>
      (defineTheme.mock.calls.find((c) => c[0] === name)?.[1] as { base: string }).base;
    expect(base('zs-hc-dark')).toBe('hc-black');
    expect(base('zs-hc-light')).toBe('hc-light');
    expect(base('zs-nord')).toBe('vs-dark');
    expect(base('zs-light')).toBe('vs');
  });
});

describe('applyThemeColors', () => {
  it('replaces the theme variables without wiping the rest of the style attribute', () => {
    const props = new Map<string, string>([['--font-scale', '1.2']]);
    const root = {
      dataset: {} as Record<string, string>,
      style: {
        setProperty: (k: string, val: string) => void props.set(k, val),
        removeProperty: (k: string) => void props.delete(k),
      },
    };
    vi.stubGlobal('document', { documentElement: root });
    vi.stubGlobal('window', { dispatchEvent: () => true });
    try {
      applyThemeColors('hc-dark');
      expect(root.dataset.theme).toBe('dark');
      expect(props.get('--bg')).toBe('#000000');
      expect(props.get('--shadow')).toBe('none');
      expect(setTheme).toHaveBeenLastCalledWith('zs-hc-dark');

      // A base theme sets nothing: every variable of the previous theme goes away.
      applyThemeColors('light');
      expect(root.dataset.theme).toBe('light');
      expect([...props.keys()]).toEqual(['--font-scale']);
      expect(props.get('--font-scale')).toBe('1.2');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
