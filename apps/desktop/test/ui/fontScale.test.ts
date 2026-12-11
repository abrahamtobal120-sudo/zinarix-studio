// Rediseño F6.3.1: the text size of Accessibility (prefs.fontScale, 80 … 200 %) reaches the
// editor (Monaco), the Git diff, the notebook and the terminal (xterm), and grows the window's
// minimum size; the title bar keeps its height.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fontScaleFactor, htmlAttrs, scaledFontSize } from '../../src/renderer/a11yPrefs';
import { BASE_MIN, windowMinSize } from '../../src/main/windowMin';

const SRC = join(__dirname, '..', '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

describe('scaled font sizes', () => {
  it('is the plain factor --font-scale holds, clamped to 80 … 200 %', () => {
    expect(fontScaleFactor({ fontScale: 100 })).toBe(1);
    expect(fontScaleFactor({ fontScale: 200 })).toBe(2);
    expect(fontScaleFactor({ fontScale: 80 })).toBe(0.8);
    expect(fontScaleFactor({ fontScale: 500 })).toBe(2);
    expect(fontScaleFactor({ fontScale: 10 })).toBe(0.8);
    expect(fontScaleFactor({ fontScale: Number.NaN })).toBe(1);
    // F6.3.2: a store with no preferences yet (still loading, a test) counts as 100 %.
    expect(fontScaleFactor(undefined)).toBe(1);
    expect(scaledFontSize(24, undefined)).toBe(24);
    const html = htmlAttrs(
      {
        reduceMotion: 'off',
        fontScale: 150,
        colorVision: 'none',
        focusRing: 'normal',
        largeTargets: false,
        devMode: false,
      },
      { reducedMotion: false, highContrast: false },
    );
    expect(html.style['--font-scale']).toBe('1.5');
  });

  it('Monaco: prefs.fontSize × fontScale / 100; xterm: 13 × fontScale / 100', () => {
    expect(scaledFontSize(14, { fontScale: 200 })).toBe(28);
    expect(scaledFontSize(14, { fontScale: 80 })).toBe(11);
    expect(scaledFontSize(13, { fontScale: 200 })).toBe(26);
    expect(scaledFontSize(13, { fontScale: 125 })).toBe(16);
  });
});

describe('window minimum size', () => {
  const big = { width: 2560, height: 1400 };
  it('is 800 × 500 up to 100 %, and grows with the text size', () => {
    expect(windowMinSize(100, big)).toEqual(BASE_MIN);
    expect(windowMinSize(80, big)).toEqual(BASE_MIN);
    expect(windowMinSize(150, big)).toEqual({ width: 1200, height: 750 });
    expect(windowMinSize(200, big)).toEqual({ width: 1600, height: 1000 });
  });

  it('never takes more than 90 % of the screen, nor less than the base size that fits', () => {
    expect(windowMinSize(200, { width: 1366, height: 728 })).toEqual({ width: 1229, height: 655 });
    // A tiny screen: the base size, as far as it fits.
    expect(windowMinSize(200, { width: 700, height: 400 })).toEqual({ width: 700, height: 400 });
  });

  it('main.ts uses it when a window opens and when fontScale changes', () => {
    const main = read('main/main.ts');
    expect(main).not.toMatch(/minWidth:\s*\d/);
    expect(main).toMatch(/minWidth: min\.width/);
    expect(main).toMatch(/patch\.fontScale !== undefined\) applyMinSize\(\)/);
  });
});

describe('guard: Monaco and xterm read the scaled size', () => {
  it('no editor, diff, notebook or terminal takes prefs.fontSize or 13 px as they are', () => {
    const files = [
      'renderer/components/Editor.tsx',
      'renderer/components/EditorSplit.tsx',
      'renderer/components/GitModals.tsx',
      'renderer/components/notebook/NotebookView.tsx',
      'renderer/components/Terminal.tsx',
    ];
    const bad: string[] = [];
    for (const f of files) {
      read(f)
        .split('\n')
        .forEach((line, i) => {
          if (
            /fontSize:\s*(\w+\.)?fontSize\b|fontSize:\s*\d|fontSize=\{prefs\.fontSize\}/.test(line)
          )
            bad.push(`${f}:${i + 1}: ${line.trim()}`);
          if (/s\.prefs\.fontSize\)/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(bad).toEqual([]);
    expect(read('renderer/components/EditorSplit.tsx')).toMatch(
      /fontSize: scaledFontSize\(p\.fontSize, p\)/,
    );
    expect(read('renderer/components/Terminal.tsx')).toMatch(/scaledFontSize\(13, prefs\)/);
  });

  it('the body text (what the chat box and the Git rows inherit) follows --font-scale', () => {
    const base = read('renderer/styles/01-base.css');
    expect(base).toMatch(/font:\s*var\(--text-base\) \/ 1\.4 system-ui/);
    expect(base).not.toMatch(/font:\s*13px/);
    expect(read('renderer/styles/03-layout.css')).toMatch(
      /600 calc\(11\.5px \* var\(--font-scale\)\)/,
    );
  });

  it('the title bar keeps its height; only its text grows, as far as it fits', () => {
    const css = read('renderer/layout/titlebar.css');
    expect(css).toMatch(/--titlebar-h: 36px;/);
    expect(css).not.toMatch(/--titlebar-h:[^;]*font-scale/);
    expect(css).toMatch(
      /--text-sm: min\(calc\(12px \* var\(--font-scale\)\), calc\(var\(--titlebar-h\) \/ 2\)\)/,
    );
  });
});

// Rediseño F6.3.2: a virtual list places its rows at index × row height. When the CSS row grows
// with the text and the script's number does not (or the other way), the rows overlap at 200 %.
describe('guard: virtual rows grow with the text in the script and in the CSS alike', () => {
  const css = (rel: string, sel: string) => {
    const text = read(rel);
    const at = text.indexOf(`  ${sel} {`);
    expect(at, `${sel} in ${rel}`).toBeGreaterThan(-1);
    return text.slice(at, text.indexOf('}', at));
  };
  it.each([
    [
      'renderer/components/Explorer.tsx',
      'ROW_BASE = 24',
      'renderer/styles/03-layout.css',
      '.tree-row',
      24,
    ],
    [
      'renderer/components/Outline.tsx',
      'ROW_BASE = 24',
      'renderer/styles/03-layout.css',
      '.tree-row',
      24,
    ],
    [
      'renderer/components/FileViewers.tsx',
      'ROW_H_BASE = 20',
      'renderer/styles/04-editor.css',
      '.hex-row',
      20,
    ],
  ])('%s', (tsx, constant, cssFile, sel, px) => {
    const code = read(tsx);
    expect(code).toContain(`const ${constant};`);
    // F6.3.4: tree rows use targetRowHeight, the same scaling with the 32 px of large targets.
    expect(code).toMatch(
      /useStore\(\(s\) => (scaledFontSize|targetRowHeight)\(ROW(_H)?_BASE, s\.prefs\)\)/,
    );
    // F6.3.4: a tree row is a target, so its height never goes under --target-min either.
    expect(css(cssFile, sel)).toMatch(
      new RegExp(
        `height: (max\\(var\\(--target-min\\), )?calc\\(${px}px \\* var\\(--font-scale\\)\\)\\)?;`,
      ),
    );
  });
  it('the video timeline ruler', () => {
    expect(read('renderer/components/video/Timeline.tsx')).toContain(
      'scaledFontSize(RULER_H, s.prefs)',
    );
  });
});
