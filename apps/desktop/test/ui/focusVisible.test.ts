// @vitest-environment jsdom
// Rediseño F6.1.1: visible focus everywhere. One global ring in layer `base`, the
// `outline: none` rules kept only where something else shows the focus, and the floating
// elements (toasts, banners, help button) that step aside while the keyboard focus is under
// them (criterion 2.4.11). Tabbing through the app is verified in the app.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkFocusUnobscured,
  coveredShare,
  installFocusUnobscured,
} from '../../src/renderer/focusUnobscured';

const ROOT = join(import.meta.dirname, '../../src/renderer');

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return p.endsWith('.css') ? [p] : [];
  });
}

/** Every `outline: none` / `outline: 0` as "file | selector" (the rule it is in). */
function hiddenRings(): string[] {
  const out: string[] = [];
  for (const file of cssFiles(ROOT)) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /outline:\s*(none|0)\b/g;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      const before = src.slice(0, m.index);
      const open = before.lastIndexOf('{');
      const prevEnd = Math.max(before.lastIndexOf('}', open), before.lastIndexOf('{', open - 1));
      const selector = before
        .slice(prevEnd + 1, open)
        .replace(/\s+/g, ' ')
        .trim();
      out.push(`${relative(ROOT, file).replace(/\\/g, '/')} | ${selector}`);
    }
  }
  return out.sort();
}

/** The rules allowed to hide the ring, each with what shows the focus instead. */
const KEPT: Record<string, string> = {
  'styles/02-app.css | input:where(:not([data-ui])), textarea:where(:not([data-ui]))':
    'the border turns --focus',
  'styles/02-app.css | select:where(:not([data-ui]))': 'the border turns --focus',
  'components/browser.css | .browser-panel-search .ui-input[data-ui]:focus-visible':
    'the box rings with :focus-within',
  'components/design/design.css | .dz-ai .ui-input': 'the pill rings with :focus-within',
  'styles/03-layout.css | .sx-field .ui-input:focus-visible': 'the box rings with :focus-within',
  'styles/10-browser.css | .browser-omni .browser-omni-input[data-ui]':
    'the address box rings with :focus-within',
  'styles/10-browser.css | .browser-start-search .ui-input[data-ui]:focus-visible':
    'the box rings with :focus-within',
  'components/vector/vector.css | .vd-text-edit.ui-input': 'its dashed accent border',
  'components/video/video.css | .vs-root': 'only takes the studio keys; a window-sized ring',
  'styles/04-editor.css | .editor-split-handle:focus-visible': 'the accent line (::after)',
  'styles/21-side-panel.css | .activity:focus-visible': 'the ring drawn by ::after',
};

describe('focus ring CSS', () => {
  it('has one global ring in layer base, 3 px with the thick preference', () => {
    const app = readFileSync(join(ROOT, 'styles/02-app.css'), 'utf8');
    const base = app.slice(app.indexOf('@layer base {'), app.indexOf('@layer features {'));
    expect(base).toMatch(
      /:focus-visible \{\s*outline: var\(--focus-width\) solid var\(--focus\);\s*outline-offset: 2px;/,
    );
    expect(base).toMatch(/html\[data-focus='thick'\] \{\s*--focus-width: 3px;/);
  });

  it('hides the ring in 12 rules or fewer, each one with a replacement', () => {
    const found = hiddenRings();
    expect(found.length).toBeLessThanOrEqual(12);
    expect(found.filter((r) => !(r in KEPT))).toEqual([]);
  });

  it('draws no focus ring with a fixed 2px width (the thick preference must reach it)', () => {
    const fixed = cssFiles(ROOT).filter((f) =>
      /outline:\s*2px solid var\(--focus\)/.test(readFileSync(f, 'utf8')),
    );
    expect(fixed.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it('fades what floats while the focus is under it, and keeps a ring in contrast themes', () => {
    const a11y = readFileSync(join(ROOT, 'styles/20-a11y.css'), 'utf8');
    expect(a11y).toMatch(/\[data-focus-under\] \{\s*opacity: 0 !important;/);
    expect(a11y).toMatch(/@media \(forced-colors: active\) \{\s*:focus-visible,/);
    expect(a11y).toMatch(/\.vs-tl-scroll \{\s*scroll-padding:/);
  });
});

describe('focus not obscured (2.4.11)', () => {
  const rect = (left: number, top: number, w: number, h: number) =>
    ({
      left,
      top,
      right: left + w,
      bottom: top + h,
      width: w,
      height: h,
      x: left,
      y: top,
    }) as DOMRect;
  const place = (el: Element, r: DOMRect) => {
    el.getBoundingClientRect = () => r;
  };
  let undo: (() => void) | null = null;

  function scene() {
    document.body.innerHTML = `
      <button id="under">Under</button>
      <button id="far">Far</button>
      <div class="ui-toasts"><div class="ui-toast"><button id="inside">Close</button></div></div>
      <button class="hlp-bubble" id="help">?</button>`;
    const $ = (id: string) => document.getElementById(id)!;
    place($('under'), rect(900, 700, 80, 24));
    place($('far'), rect(10, 10, 80, 24));
    place(document.querySelector('.ui-toast')!, rect(860, 660, 320, 80));
    place($('inside'), rect(1150, 670, 20, 20));
    place($('help'), rect(1200, 800, 38, 38));
    return { $, toast: document.querySelector<HTMLElement>('.ui-toast')! };
  }
  afterEach(() => {
    undo?.();
    undo = null;
    document.body.innerHTML = '';
  });

  it('measures how much of the focus a floating box covers', () => {
    expect(coveredShare(rect(0, 0, 10, 10), rect(5, 0, 10, 10))).toBe(0.5);
    expect(coveredShare(rect(0, 0, 10, 10), rect(20, 20, 5, 5))).toBe(0);
    expect(coveredShare(rect(0, 0, 10, 10), rect(-5, -5, 30, 30))).toBe(1);
  });

  it('marks a toast over the keyboard focus and unmarks it when the focus leaves', () => {
    const { $, toast } = scene();
    $('under').focus();
    checkFocusUnobscured(document, () => true);
    expect(toast.hasAttribute('data-focus-under')).toBe(true);
    expect($('help').hasAttribute('data-focus-under')).toBe(false);
    $('far').focus();
    checkFocusUnobscured(document, () => true);
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
  });

  it('leaves the toast alone for a mouse focus, a focus inside it, or a big element', () => {
    const { $, toast } = scene();
    $('under').focus();
    checkFocusUnobscured(document, () => false);
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
    $('inside').focus();
    checkFocusUnobscured(document, () => true);
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
    // The whole editor has the focus: a toast in its corner covers under a quarter of it.
    place($('under'), rect(0, 0, 1200, 800));
    $('under').focus();
    checkFocusUnobscured(document, () => true);
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
  });

  it('reacts to focus moves once installed, and cleans up when removed', async () => {
    const { $, toast } = scene();
    undo = installFocusUnobscured(document, () => true);
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    $('under').focus();
    await frame();
    expect(toast.hasAttribute('data-focus-under')).toBe(true);
    $('far').focus();
    await frame();
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
    $('under').focus();
    await frame();
    undo();
    undo = null;
    expect(toast.hasAttribute('data-focus-under')).toBe(false);
  });
});
