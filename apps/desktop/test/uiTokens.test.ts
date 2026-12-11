// Phase 16 guard: the renderer CSS takes colors, font sizes and layers from ui/tokens.css
// (or the theme blocks), never as loose literals. This stands in for a stylelint rule and runs
// with the rest of the suite, so a stray hex fails `pnpm test`.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../src/renderer');
const TOKENS = join(ROOT, 'ui', 'tokens.css');

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return p.endsWith('.css') ? [p] : [];
  });
}

/** Lines outside :root theme blocks, with comments removed, as [file:line, text]. */
function ruleLines(file: string): [string, string][] {
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
    c.replace(/[^\n]/g, ' '),
  );
  const out: [string, string][] = [];
  let inTheme = false;
  src.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*:root/.test(line)) inTheme = true;
    else if (line.includes('{')) inTheme = false;
    if (!inTheme) out.push([`${relative(ROOT, file)}:${i + 1}`, line]);
  });
  return out;
}

const files = cssFiles(ROOT).filter((f) => f !== TOKENS);
const lines = files.flatMap(ruleLines);
const tokens = readFileSync(TOKENS, 'utf8');
const defined = new Set([...tokens.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]!));

describe('ui tokens', () => {
  it('no hex colors outside tokens.css and the theme blocks', () => {
    const bad = lines
      .filter(([, l]) => /#[0-9a-f]{3,8}\b/i.test(l))
      .map(([w, l]) => `${w} ${l.trim()}`);
    expect(bad).toEqual([]);
  });

  it('font sizes in px come from the type scale', () => {
    const bad = lines
      .filter(([, l]) => /font-size:\s*[0-9.]+px/.test(l))
      .map(([w, l]) => `${w} ${l.trim()}`);
    expect(bad).toEqual([]);
  });

  it('z-index above 10 uses a named layer', () => {
    const bad = lines
      .filter(([, l]) => {
        const m = /z-index:\s*(-?\d+)/.exec(l);
        return m ? Math.abs(Number(m[1])) > 10 : false;
      })
      .map(([w, l]) => `${w} ${l.trim()}`);
    expect(bad).toEqual([]);
  });

  it('every --text-*, --z-*, --space-* and --elevation-* used is defined', () => {
    const used = new Set(
      lines.flatMap(([, l]) =>
        [...l.matchAll(/var\((--(?:text|z|space|elevation|radius-(?:xs|md|lg|full))[\w-]*)/g)].map(
          (m) => m[1]!,
        ),
      ),
    );
    expect([...used].filter((u) => !defined.has(u))).toEqual([]);
  });

  it('the type scale stays small: 8 interface sizes and 2 display sizes', () => {
    const sizes = [...defined].filter((d) => d.startsWith('--text-'));
    expect(sizes).toHaveLength(10);
  });

  it('every size of the type scale follows --font-scale', () => {
    const sizes = [...tokens.matchAll(/^\s*(--text-[\w-]+):\s*([^;]+);/gm)];
    expect(sizes).toHaveLength(10);
    expect(sizes.filter((m) => !m[2]!.includes('var(--font-scale)')).map((m) => m[1])).toEqual([]);
  });

  it('the dark and light themes are declared once, in tokens.css', () => {
    expect(tokens.match(/:root\[data-theme='dark'\]\s*\{/g)).toHaveLength(1);
    // --bg is the first variable of a theme: one Dark block and one Light block, nowhere else.
    expect(tokens.match(/^\s*--bg:/gm)).toHaveLength(2);
    expect(files.filter((f) => /^\s*--bg:/m.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});

/** Top-level blocks of a CSS text (comments and strings skipped), as their preludes. */
function topLevel(css: string): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      i = end < 0 ? src.length : end;
    } else if (c === '{') {
      if (depth === 0) out.push(src.slice(start, i).trim());
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) start = i + 1;
    } else if (c === ';' && depth === 0) {
      out.push(src.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  return out;
}

const STYLES = join(ROOT, 'styles');
const OVERRIDES = join(STYLES, 'overrides.css');
const LAYERS = ['reset', 'tokens', 'base', 'components', 'features', 'refine', 'utilities'];

describe('cascade layers (16B)', () => {
  it('styles.css is gone: the app CSS lives in styles/', () => {
    expect(existsSync(join(ROOT, 'styles.css'))).toBe(false);
    expect(readdirSync(STYLES).filter((f) => f.endsWith('.css')).length).toBeGreaterThan(10);
  });

  it('the layer order is declared once, first thing in tokens.css', () => {
    const first = topLevel(tokens)[0];
    expect(first).toBe(`@layer ${LAYERS.join(', ')};`);
    const all = cssFiles(ROOT).flatMap((f) =>
      topLevel(readFileSync(f, 'utf8')).filter((p) => /^@layer [^{]*;$/.test(p) && p.includes(',')),
    );
    expect(all).toHaveLength(1);
  });

  it('every renderer CSS file is inside a known layer, except styles/overrides.css', () => {
    const bad = cssFiles(ROOT)
      .filter((f) => f !== OVERRIDES)
      .flatMap((f) =>
        topLevel(readFileSync(f, 'utf8'))
          .filter(
            (p) =>
              !(p.startsWith('@layer ') && LAYERS.includes(p.slice(7).replace(/[;\s].*$/, ''))),
          )
          .filter((p) => !(f === TOKENS && p.startsWith('@layer ') && p.endsWith(';')))
          .map((p) => `${relative(ROOT, f)}: ${p.slice(0, 60)}`),
      );
    expect(bad).toEqual([]);
  });

  it('overrides.css only touches what Monaco and xterm draw', () => {
    const css = readFileSync(OVERRIDES, 'utf8');
    const selectors = topLevel(css).flatMap((p) => p.split(','));
    expect(selectors.length).toBeGreaterThan(0);
    const bad = selectors
      .map((s) => s.trim())
      .filter((s) => !/^(\.monaco-editor|\.xterm)\b|::-webkit-scrollbar/.test(s));
    expect(bad).toEqual([]);
  });

  it('no file in styles/ is longer than 1,200 lines', () => {
    const long = readdirSync(STYLES)
      .filter((f) => f.endsWith('.css'))
      .map((f) => [f, readFileSync(join(STYLES, f), 'utf8').split('\n').length] as const)
      .filter(([, n]) => n > 1200);
    expect(long).toEqual([]);
  });

  it('styles/index.ts imports every file of styles/, overrides.css last', () => {
    const index = readFileSync(join(STYLES, 'index.ts'), 'utf8');
    const imported = [...index.matchAll(/import '\.\/([^']+)'/g)].map((m) => m[1]);
    const onDisk = readdirSync(STYLES).filter((f) => f.endsWith('.css'));
    expect([...imported].sort()).toEqual([...onDisk].sort());
    expect(imported.at(-1)).toBe('overrides.css');
  });

  it('generic element rules skip the primitives ([data-ui])', () => {
    const css = readFileSync(join(STYLES, '02-app.css'), 'utf8');
    expect(css).toMatch(/^\s*button:where\(:not\(\[data-ui\]\)\) \{/m);
    expect(css).not.toMatch(/^\s*button \{/m);
  });
});

// Redesign F1.2.6 guards: colors, motion and radii/shadows only through tokens.
const BASELINE = join(import.meta.dirname, 'fixtures', 'uiTokensBaseline.json');

/** Declarations of `prop` (transition or animation, with comments removed), as `file:line text`. */
function declarations(prop: RegExp): [string, string][] {
  const out: [string, string][] = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
      c.replace(/[^\n]/g, ' '),
    );
    for (const m of src.matchAll(prop)) {
      const line = src.slice(0, m.index).split('\n').length;
      out.push([
        `${relative(ROOT, file).replaceAll('\\', '/')}:${line}`,
        m[0].replace(/\s+/g, ' '),
      ]);
    }
  }
  return out;
}

describe('ui tokens: motion, color and radius guards (F1.2.6)', () => {
  it('no rgb()/rgba() outside tokens.css and styles/overrides.css', () => {
    const bad = lines
      .filter(([w]) => !w.replaceAll('\\', '/').startsWith('styles/overrides.css:'))
      .filter(([, l]) => /\brgba?\(/i.test(l))
      .map(([w, l]) => `${w} ${l.trim()}`);
    expect(bad).toEqual([]);
  });

  it('no legacy --radius, --radius-sm, --shadow or --elev in use', () => {
    const bad = lines
      .filter(([, l]) => /var\(--(radius|radius-sm|shadow|elev)\)/.test(l))
      .map(([w, l]) => `${w} ${l.trim()}`);
    expect(bad).toEqual([]);
  });

  // Regenerate the baseline after CSS edits that move or fix offenders:
  //   UI_TOKENS_UPDATE=1 npx vitest run apps/desktop/test/uiTokens.test.ts
  it('every transition and animation takes its duration from var(--motion-*) or var(--duration-*)', () => {
    const found = declarations(/(?<![\w-])(?:transition|animation)\s*:[^;}]*/g).filter(([, text]) =>
      /(?<![\w-])\d*\.?\d+m?s\b/.test(text),
    );
    // Key = `file|normalized declaration` (no line number), value = how many times it appears.
    const current: Record<string, number> = {};
    const where: Record<string, string[]> = {};
    for (const [loc, text] of found) {
      const key = `${loc.slice(0, loc.lastIndexOf(':'))}|${text.trim()}`;
      current[key] = (current[key] ?? 0) + 1;
      (where[key] ??= []).push(loc);
    }
    const sorted = (o: Record<string, number>) =>
      Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    if (process.env.UI_TOKENS_UPDATE) {
      writeFileSync(BASELINE, JSON.stringify(sorted(current), null, 2) + '\n');
      return;
    }
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, number>;
    const regen = 'UI_TOKENS_UPDATE=1 npx vitest run apps/desktop/test/uiTokens.test.ts';
    // More occurrences than the list allows = new offender. Fewer (or gone) = stale list: it only shrinks.
    const added = Object.keys(current)
      .filter((k) => current[k]! > (baseline[k] ?? 0))
      .map((k) => `${k} (now ${current[k]}, list ${baseline[k] ?? 0}) at ${where[k]!.join(', ')}`);
    const stale = Object.keys(baseline)
      .filter((k) => (current[k] ?? 0) < baseline[k]!)
      .map((k) => `${k} (list ${baseline[k]}, now ${current[k] ?? 0})`);
    expect(
      added,
      `New hard-coded durations: use var(--motion-*)/var(--duration-*) (or regenerate with ${regen})`,
    ).toEqual([]);
    expect(stale, `Entries fixed or gone: regenerate the list with ${regen}`).toEqual([]);
  });
});

// Redesign F5.5.1 guard: nothing animates layout. A transition or @keyframes that moves a box's
// size or place makes the browser lay the page out again every frame; use transform and opacity.
// The exception list stays empty: an entry needs a comment saying why and the orchestrator's OK.
const LAYOUT_PROP =
  /^(?:width|height|min-width|min-height|max-width|max-height|top|left|right|bottom|inset(?:-[\w-]+)?|margin(?:-[\w-]+)?|padding(?:-[\w-]+)?|flex-basis|grid-template(?:-[\w-]+)?)$/;
const LAYOUT_EXCEPTIONS: string[] = [];

/** Splits a value on the commas that are not inside parentheses. */
function topCommas(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      out.push(value.slice(start, i));
      start = i + 1;
    }
  }
  out.push(value.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Every `@keyframes` block of a renderer CSS file, as [file:line name, body], matching braces. */
function allKeyframes(): [string, string][] {
  const out: [string, string][] = [];
  for (const file of cssFiles(ROOT)) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
      c.replace(/[^\n]/g, ' '),
    );
    for (const m of src.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
      let depth = 1;
      let i = m.index + m[0].length;
      const start = i;
      for (; i < src.length && depth > 0; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
      }
      const line = src.slice(0, m.index).split('\n').length;
      out.push([
        `${relative(ROOT, file).replaceAll('\\', '/')}:${line} ${m[1]}`,
        src.slice(start, i - 1),
      ]);
    }
  }
  return out;
}

describe('nothing animates layout (F5.5.1)', () => {
  it('the exception list is empty', () => {
    expect(LAYOUT_EXCEPTIONS).toEqual([]);
  });

  it('no transition names width, height, top, left, right, bottom, margin, padding, flex-basis or grid-template', () => {
    const shorthand = declarations(/(?<![\w-])transition\s*:([^;}]*)/g).flatMap(([loc, text]) =>
      topCommas(text.replace(/^transition\s*:/, ''))
        .map((part) => part.split(/\s+/)[0]!)
        .filter((prop) => LAYOUT_PROP.test(prop))
        .map((prop) => `${loc} ${prop} (${text.trim()})`),
    );
    const longhand = declarations(/(?<![\w-])transition-property\s*:([^;}]*)/g).flatMap(
      ([loc, text]) =>
        topCommas(text.replace(/^transition-property\s*:/, ''))
          .filter((prop) => LAYOUT_PROP.test(prop))
          .map((prop) => `${loc} ${prop} (${text.trim()})`),
    );
    const bad = [...shorthand, ...longhand].filter(
      (b) => !LAYOUT_EXCEPTIONS.some((e) => b.startsWith(e)),
    );
    expect(bad, 'Animate transform/opacity instead of layout').toEqual([]);
  });

  it('no @keyframes of the renderer contains a layout property', () => {
    const frames = allKeyframes();
    expect(frames.length).toBeGreaterThan(13);
    const bad = frames
      .flatMap(([where, body]) =>
        [...new Set([...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]!))]
          .filter((p) => LAYOUT_PROP.test(p))
          .map((p) => `${where}: ${p}`),
      )
      .filter((b) => !LAYOUT_EXCEPTIONS.some((e) => b.startsWith(e)));
    expect(bad, 'Animate transform/opacity instead of layout').toEqual([]);
  });
});

// Redesign F5.1.1: the motion library animates only what the compositor moves for free.
describe('ui/motion.css (F5.1.1)', () => {
  const css = readFileSync(join(ROOT, 'ui', 'motion.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  /** `@keyframes` blocks as [name, body], matching braces. */
  function keyframes(): [string, string][] {
    const out: [string, string][] = [];
    for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
      let depth = 1;
      let i = m.index + m[0].length;
      const start = i;
      for (; i < css.length && depth > 0; i++) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}') depth--;
      }
      out.push([m[1]!, css.slice(start, i - 1)]);
    }
    return out;
  }

  it('has the 13 keyframes of the plan', () => {
    expect(keyframes().map(([n]) => n)).toEqual([
      'm-fade-in',
      'm-fade-out',
      'm-rise-in',
      'm-drop-in',
      'm-slide-in-left',
      'm-slide-in-right',
      'm-scale-in',
      'm-scale-out',
      'm-pop',
      'm-shake',
      'm-spin',
      'm-pulse',
      'm-shimmer',
    ]);
  });

  it('no @keyframes touches a layout property: only transform and opacity', () => {
    const bad = keyframes().flatMap(([name, body]) =>
      [...body.matchAll(/([\w-]+)\s*:/g)]
        .map((m) => m[1]!)
        .filter((p) => p !== 'transform' && p !== 'opacity')
        .map((p) => `${name}: ${p}`),
    );
    expect(bad).toEqual([]);
  });

  it('has the 5 utility classes, each with a reduced-motion fade', () => {
    for (const c of ['m-enter', 'm-exit', 'm-rise', 'm-pop', 'm-shake']) {
      expect(css, c).toMatch(new RegExp(`^\\s*\\.${c} \\{`, 'm'));
      expect(css, c).toMatch(new RegExp(`html\\[data-motion='reduce'\\][^{]*\\.${c}\\b`));
    }
    expect(css).not.toMatch(/data-motion='reduce'\][^{]*m-spin/);
  });

  it('main.tsx loads it', () => {
    expect(readFileSync(join(ROOT, 'main.tsx'), 'utf8')).toContain("import './ui/motion.css';");
  });
});
