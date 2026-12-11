// Rediseño F6.3.4: pointer targets of 24 px or more (WCAG 2.5.8), and 32 px with the "large
// targets" preference (styles/26-targets.css, data-targets="large" on <html>). The real sizes are
// measured in the app by scripts/ui-audit.mjs ("small"); these guard the pieces it relies on.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { htmlAttrs, LARGE_TARGET, TARGET_MIN, targetRowHeight } from '../../src/renderer/a11yPrefs';

const DESKTOP = join(__dirname, '..', '..');
const R = join(DESKTOP, 'src', 'renderer');
const read = (rel: string) => readFileSync(join(R, rel), 'utf8');
/** The declarations of the first rule whose selector list contains `selector`. */
const rule = (css: string, selector: string) => {
  const at = css.indexOf(selector + ' {');
  expect(at, `${selector} not found`).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};

const prefs = (largeTargets: boolean) =>
  htmlAttrs(
    {
      reduceMotion: 'off',
      fontScale: 100,
      colorVision: 'none',
      focusRing: 'normal',
      largeTargets,
      devMode: false,
    },
    { reducedMotion: false, highContrast: false },
  );

describe('large targets preference', () => {
  it('puts data-targets="large" on <html> only when it is on', () => {
    expect(prefs(true).attrs['data-targets']).toBe('large');
    expect(prefs(false).attrs['data-targets']).toBeNull();
  });

  it('26-targets.css raises --target-min to 32 px, and every control and row height follows', () => {
    expect(rule(read('styles/26-targets.css'), ":root[data-targets='large']")).toMatch(
      /--target-min:\s*32px/,
    );
    // The heights never go under --target-min: at a small text size, in the compact density and
    // with large targets (then 32 px) alike.
    const floor = (token: string) => new RegExp(`${token}: max\\(var\\(--target-min\\), calc\\(`);
    const tokens = read('ui/tokens.css');
    for (const token of ['--control-h', '--control-h-sm', '--row-h'])
      expect(tokens).toMatch(floor(token));
    const layout = read('layout/layout.css');
    const compact = rule(layout, ":root[data-density='compact']");
    for (const token of ['--control-h', '--row-h']) expect(compact).toMatch(floor(token));
    expect(rule(layout, ":root[data-density='compact'] .tree-row")).toContain(
      'height: max(var(--target-min), calc(22px',
    );
    expect(rule(read('styles/03-layout.css'), '  .tree-row')).toContain(
      'height: max(var(--target-min), calc(24px * var(--font-scale)))',
    );
  });

  it('26-targets.css gives every pointer target 32 px, and checkboxes a 32 px click area', () => {
    const css = read('styles/26-targets.css');
    const all = css.slice(css.indexOf(":root[data-targets='large']\n    :is(\n      button,"));
    for (const sel of ['button', 'select', 'summary', 'a[href]', "[role='tab']", "[tabindex='0']"])
      expect(all.slice(0, all.indexOf('{'))).toContain(sel);
    expect(all).toMatch(/\{\s*min-height: 32px;/);
    expect(css).toMatch(
      /:is\(button, \[role='button'\], \[role='tab'\]\)[^{]*\{\s*min-width: 32px/,
    );
    // The drawing stays; an invisible ::before takes the click (::after is the tick / thumb).
    expect(css).toMatch(
      /:is\(\.ui-checkbox, \.ui-switch\)::before \{[^}]*width: max\(100%, 32px\)/,
    );
    expect(css).toMatch(
      /\.status-bar[^{]*\{[^}]*height: calc\(max\(32px, 24px \* var\(--font-scale\)\) \+ 1px\)/,
    );
  });

  it('the layer order is set in index.html, before any stylesheet, as in tokens.css', () => {
    // A layer takes its place where it first appears; shared chunks' CSS is linked ahead of
    // index.css, so without this line tokens came after features and beat them.
    const order = /@layer (reset, tokens, base, components, features, refine, utilities);/;
    const html = read('index.html');
    expect(html).toMatch(order);
    expect(read('ui/tokens.css')).toMatch(order);
    const at = html.search(order);
    expect(at).toBeLessThan(html.indexOf('</head>'));
    expect(html.slice(0, at)).not.toMatch(/<link[^>]+stylesheet|<script/);
  });

  it('is imported after the other app styles', () => {
    const index = read('styles/index.ts');
    expect(index).toContain("import './26-targets.css';");
    expect(index.indexOf('26-targets.css')).toBeGreaterThan(index.indexOf('25-color-vision.css'));
    expect(index.indexOf('26-targets.css')).toBeLessThan(index.indexOf('overrides.css'));
  });

  it('tree rows placed from code match the CSS: 24 px × the text size, never under --target-min', () => {
    expect([TARGET_MIN, LARGE_TARGET]).toEqual([24, 32]);
    expect(targetRowHeight(24, { fontScale: 100, largeTargets: false })).toBe(24);
    expect(targetRowHeight(24, { fontScale: 80, largeTargets: false })).toBe(24);
    expect(targetRowHeight(24, { fontScale: 150, largeTargets: false })).toBe(36);
    expect(targetRowHeight(24, { fontScale: 100, largeTargets: true })).toBe(32);
    expect(targetRowHeight(24, { fontScale: 80, largeTargets: true })).toBe(32);
    expect(targetRowHeight(24, { fontScale: 200, largeTargets: true })).toBe(48);
    expect(targetRowHeight(24, undefined)).toBe(24);
    for (const file of ['components/Explorer.tsx', 'components/Outline.tsx'])
      expect(read(file)).toMatch(/targetRowHeight\(ROW_BASE, s\.prefs\)/);
  });
});

describe('24 px targets', () => {
  it('the base target is 24 px', () => {
    expect(read('ui/tokens.css')).toMatch(/--target-min: 24px;/);
  });

  it('the rows and buttons the walk found under 24 px take --target-min', () => {
    expect(rule(read('components/run.css'), '.rp-files summary')).toContain(
      'min-height: var(--target-min)',
    );
    expect(rule(read('components/run.css'), '.rp-file-row')).toContain(
      'min-height: var(--target-min)',
    );
    expect(rule(read('components/test-explorer.css'), '.te-row')).toContain(
      'min-height: var(--target-min)',
    );
    const ui = read('ui/ui.css');
    expect(rule(ui, '.ui-toast-close')).toContain('min-height: var(--target-min)');
    expect(ui).toMatch(/\.ui-toast-close \{\s*min-width: var\(--target-min\)/);
    // The status bar items reach over its 1 px top border.
    expect(rule(read('styles/03-layout.css'), '.status-item::before')).toContain('inset: -1px 0 0');
    // Video Studio: track buttons, chips, the V / A adders and the sticker colours.
    const video = read('components/video/video.css');
    expect(rule(video, '.vs-head-btns .vs-icon-btn')).toContain('width: var(--target-min)');
    expect(rule(video, '.vs-chip')).toContain('min-height: var(--target-min)');
    expect(rule(video, '.vs-mini')).toContain('min-height: var(--target-min)');
    expect(rule(read('components/video/video-fx.css'), '.vs-sticker-color')).toContain(
      'width: var(--target-min)',
    );
    // Godot scene: the rows, and the 12 px chevron with a --target-min click area.
    const games = read('components/games/games.css');
    expect(rule(games, '.gm-tnode')).toContain('min-height: var(--target-min)');
    expect(rule(games, 'button.gm-twisty::before')).toContain('width: var(--target-min)');
    // Sliders drawn by the browser are a --target-min box with the track in the middle.
    expect(rule(read('components/cad/cad.css'), ".cad-tools) .ui-input[type='range']")).toContain(
      'min-height: var(--target-min)',
    );
    expect(rule(read('components/three/studio3d.css'), '.s3-track .ui-input')).toContain(
      'min-height: var(--target-min)',
    );
  });

  it('ui-audit.mjs measures targets and fails on any under the minimum', () => {
    const audit = readFileSync(join(DESKTOP, 'scripts', 'ui-audit.mjs'), 'utf8');
    for (const sel of [
      'button',
      'a[href]',
      'input',
      '[role="button"]',
      '[role="tab"]',
      '[tabindex="0"]',
    ])
      expect(audit).toContain(sel);
    expect(audit).toContain('elementFromPoint');
    expect(audit).toContain('--large-targets');
    expect(audit).toMatch(/\|\|\s*small > 0\s*\|\|/);
  });

  it('ui-audit.mjs fails on contrast at --min-contrast, invisible and unframed controls (F6.3.5)', () => {
    const audit = readFileSync(join(DESKTOP, 'scripts', 'ui-audit.mjs'), 'utf8');
    expect(audit).toContain('--min-contrast');
    expect(audit).toContain('--forced-colors');
    expect(audit).toContain("emulateMedia({ forcedColors: 'active' })");
    // color-mix() computes to color(srgb …): parsed, not skipped.
    expect(audit).toContain('color\(srgb');
    expect(audit).toMatch(/\(contrastArg && contrast > 0\)\s*\|\|\s*invisible \+ unframed > 0/);
  });
});
