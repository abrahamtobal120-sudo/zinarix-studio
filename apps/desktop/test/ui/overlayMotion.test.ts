// Redesign F5.2.3: how modals, menus and tooltips come and go. A stylesheet check: jsdom does
// not run CSS animations.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = join(__dirname, '../../src/renderer/ui');
const css = (name: string) => readFileSync(join(UI, name), 'utf8');

/** Every `selector { body }` rule of a stylesheet, keyframes left out. */
function rules(src: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = [];
  const noComments = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const noKeyframes = noComments.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '');
  for (const m of noKeyframes.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    out.push({ selector: m[1]!.trim(), body: m[2]! });
  return out;
}

/** The animation names a rule body uses. */
function animationNames(body: string): string[] {
  const names: string[] = [];
  for (const m of body.matchAll(/animation(-name)?:\s*([^;]+);/g)) {
    const first = m[2]!.trim().split(/\s+/)[0]!;
    names.push(first);
  }
  return names;
}

/** Bodies of the @keyframes blocks, by name. */
function keyframes(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^}]*\})*[^}]*)\}/g))
    out.set(m[1]!, m[2]!);
  return out;
}

const FILES = ['modal.css', 'menu.css', 'tooltip.css'];

describe('modal, menu and tooltip motion', () => {
  it('with reduced motion the three only fade', () => {
    for (const file of FILES) {
      const reduced = rules(css(file)).filter((r) => r.selector.includes("[data-motion='reduce']"));
      expect(reduced.length, file).toBeGreaterThan(0);
      for (const r of reduced)
        for (const name of animationNames(r.body))
          expect(['m-fade-in', 'm-fade-out'], `${file}: ${r.selector}`).toContain(name);
    }
  });

  it('their own keyframes move only transform and opacity', () => {
    for (const file of FILES)
      for (const [name, body] of keyframes(css(file))) {
        const props = [...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
        for (const p of props) expect(['opacity', 'transform'], `${file} ${name}`).toContain(p);
      }
  });

  it('the modal box grows and rises; the veil fades', () => {
    const src = css('modal.css');
    expect(keyframes(src).get('ui-modal-in')).toMatch(
      /translateY\(var\(--motion-distance\)\) scale\(0\.96\)/,
    );
    expect(src).toMatch(
      /\.ui-modal-backdrop\.modal-backdrop \{\s*animation: m-fade-in var\(--motion-short\)/,
    );
    expect(src).toMatch(/\.quick-pick\.palette \{\s*animation: m-drop-in var\(--motion-short\)/);
  });

  it('menus grow from their opening edge and leave in 70 % of the time', () => {
    const src = css('menu.css');
    expect(src).toMatch(/--radix-dropdown-menu-content-transform-origin/);
    expect(src).toMatch(
      /\[data-state='closed'\] \{\s*animation: m-scale-out calc\(var\(--motion-short\) \* 0\.7\)/,
    );
    expect(src).toMatch(/\[data-side='right'\] \{\s*animation-name: m-slide-in-left/);
  });

  it('a tooltip shown right after another does not animate', () => {
    const src = css('tooltip.css');
    expect(src).toMatch(/\.ui-tooltip\[data-ui\] \{[^}]*animation: none/);
    expect(src).not.toMatch(/instant-open'\][^{]*\{[^}]*animation:/);
    expect(src).toMatch(/delayed-open'\] \{\s*animation: ui-tooltip-in var\(--motion-micro\)/);
  });
});
