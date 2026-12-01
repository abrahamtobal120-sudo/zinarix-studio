// Redesign F5.4.1: hover, press and focus of the base controls. A stylesheet check: jsdom does
// not apply :hover, :active or transitions.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI = join(__dirname, '../../src/renderer/ui');
const FILES = ['ui.css', 'fields.css', 'list.css', 'tabs.css'];
const all = FILES.map((f) => readFileSync(join(UI, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));
const src = all.join('\n');

/** The body of the first rule whose selector list is exactly `selector`. */
function body(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`).exec(src);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[1]!;
}

describe('hover, press and focus', () => {
  it('hover changes the fill in --motion-micro', () => {
    expect(body('.ui-btn')).toMatch(/background var\(--motion-micro\)/);
    expect(body('.ui-segment')).toMatch(/background var\(--motion-micro\)/);
    // Rows fade a fill layer in and out (opacity only), as list.test.tsx demands.
    expect(body('.ui-list-row::before')).toMatch(/transition: opacity var\(--motion-micro\)/);
    expect(body('.ui-list-row:hover::before')).toMatch(/opacity: 1/);
  });

  it('buttons scale when pressed; list rows only change their fill', () => {
    expect(body('.ui-btn:active:not(:disabled)')).toMatch(
      /transform: scale\(var\(--press-scale\)\)/,
    );
    expect(body('.ui-segment:active:not(:disabled)')).toMatch(
      /transform: scale\(var\(--press-scale\)\)/,
    );
    const row = body('.ui-list-row:active:not(.is-disabled)::before');
    expect(row).toMatch(/background:/);
    expect(row).not.toMatch(/transform/);
  });

  it('the focus ring fades in and closes from 4px to 2px with outline-offset', () => {
    const ring = /@keyframes ui-focus-ring\s*\{\s*from\s*\{([^}]*)\}/.exec(src)![1]!;
    expect(ring).toMatch(/outline-color: transparent/);
    expect(ring).toMatch(/outline-offset: 4px/);
    for (const sel of ['.ui-btn:focus-visible', '.ui-segment:focus-visible']) {
      expect(body(sel)).toMatch(/outline-offset: 2px/);
      expect(body(sel)).toMatch(/animation: ui-focus-ring var\(--motion-micro\)/);
    }
    // Inset rings only fade.
    expect(body('.ui-list-row:focus-visible')).toMatch(/animation: ui-focus-fade/);
    expect(body('.ui-tab > .ui-tabs-trigger:focus-visible')).toMatch(/animation: ui-focus-fade/);
  });

  it('the switch thumb slides with --ease-spring; the tick is drawn; fields shake when invalid', () => {
    expect(body('.ui-switch::after')).toMatch(/transition: transform [^;]*var\(--ease-spring\)/);
    expect(body('.ui-checkbox:checked::after')).toMatch(/animation: ui-check-draw/);
    expect(body(".ui-input[aria-invalid='true']")).toMatch(/animation: m-shake/);
    expect(body(".ui-select-el[aria-invalid='true']")).toMatch(/animation: m-shake/);
  });

  it('with reduced motion there is no scale and no slide', () => {
    expect(body("html[data-motion='reduce'] .ui-btn:active:not(:disabled)")).toMatch(
      /transform: none/,
    );
    expect(body("html[data-motion='reduce'] .ui-segment:active:not(:disabled)")).toMatch(
      /transform: none/,
    );
    expect(body("html[data-motion='reduce'] .ui-switch::after")).toMatch(/transition: none/);
    expect(
      body(
        "html[data-motion='reduce'] :is(.ui-btn, .ui-checkbox, .ui-switch, .ui-segment):focus-visible",
      ),
    ).toMatch(/animation-name: ui-focus-fade/);
    expect(body("html[data-motion='reduce'] .ui-input[aria-invalid='true']")).toMatch(
      /animation: none/,
    );
  });

  it('every transition here names only fills, colors, opacity or transform', () => {
    for (const m of src.matchAll(/transition:([^;]*);/g)) {
      const props = m[1]!
        .split(',')
        .map((part) => part.trim().split(/\s+/)[0]!)
        .filter(Boolean);
      for (const p of props)
        expect([
          'background',
          'background-color',
          'border-color',
          'color',
          'opacity',
          'transform',
          'none',
        ]).toContain(p);
    }
  });
});
