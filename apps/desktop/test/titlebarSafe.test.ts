// F2.2.1 guard: nothing that floats over the app may start inside the title bar. On Windows the
// top 34px (--safe-top) is a drag area plus the - [] x buttons, so a click there never reaches
// the page. A `position: fixed` rule must keep its `top` at or below --safe-top.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../src/renderer');
const SAFE_TOP = 34;
/** Selectors allowed to sit in the title bar. */
const ALLOWED = new Set(['.titlebar']);
/** Selectors that must be checked (they cover the window, or float near its top edge). */
const REQUIRED = [
  '.modal-backdrop',
  '.confirm-backdrop',
  '.vs-rec-bar',
  '.vs-rec-countdown',
  '.vs-dialog-bg',
  '.drop-overlay',
];

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return cssFiles(p);
    return p.endsWith('.css') ? [p] : [];
  });
}

/** Evaluates `34px`, `0`, `calc(34px + 8px)` once --safe-top/--titlebar-h are 34px; null if not static. */
function px(raw: string): number | null {
  let v = raw.trim().replace(/var\(--(?:safe-top|titlebar-h)(?:\s*,[^)]*)?\)/g, `${SAFE_TOP}px`);
  if (/^0$/.test(v)) return 0;
  v = v.replace(/^calc\((.*)\)$/, '$1').replace(/\b0\b(?!px)/g, '0px');
  if (!/^[\d.\spx+\-*()]+$/.test(v)) return null;
  try {
    const n = Function(`"use strict"; return (${v.replace(/px/g, '')});`)() as unknown;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

interface Fixed {
  where: string;
  selector: string;
  top: number | null;
}

function fixedRules(): Fixed[] {
  const out: Fixed[] = [];
  for (const file of cssFiles(ROOT)) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
      c.replace(/[^\n]/g, ' '),
    );
    for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = m[2] ?? '';
      if (!/position:\s*fixed/.test(body)) continue;
      let top: number | null = null;
      for (const d of body.split(';')) {
        const i = d.indexOf(':');
        if (i < 0) continue;
        const prop = d.slice(0, i).trim();
        const val = d.slice(i + 1).trim();
        if (prop === 'top') top = px(val);
        else if (prop === 'inset') top = px(val.split(/\s+(?![^(]*\))/)[0] ?? '');
      }
      const line = src.slice(0, m.index! + m[0].indexOf('{')).split('\n').length;
      const selector = (m[1] ?? '').trim().replace(/\s+/g, ' ');
      out.push({ where: `${relative(ROOT, file)}:${line}`, selector, top });
    }
  }
  return out;
}

describe('title bar stays clear (F2.2.1)', () => {
  const rules = fixedRules();

  it('finds the fixed rules', () => {
    expect(rules.length).toBeGreaterThan(10);
  });

  it('no fixed rule starts above --safe-top', () => {
    const bad = rules
      .filter((r) => r.top !== null && r.top < SAFE_TOP)
      .filter((r) => !r.selector.split(',').every((s) => ALLOWED.has(s.trim())))
      .map((r) => `${r.where} ${r.selector} (top ${r.top}px)`);
    expect(bad).toEqual([]);
  });

  it.each(REQUIRED)('%s is checked and clear of the title bar', (sel) => {
    const own = rules.filter((r) => r.selector.split(',').some((s) => s.trim() === sel));
    // `.confirm-backdrop` inherits its position from `.modal-backdrop`, so it has no rule of its own.
    const hit = own.length ? own : rules.filter((r) => r.selector === '.modal-backdrop');
    expect(hit.length).toBeGreaterThan(0);
    for (const r of hit) {
      expect(r.top, `${r.where} ${r.selector}`).not.toBeNull();
      expect(r.top!).toBeGreaterThanOrEqual(SAFE_TOP);
    }
  });

  it('the Modal helper no longer needs a doubled-class `top` hack', () => {
    const css = readFileSync(join(ROOT, 'ui/modal.css'), 'utf8');
    expect(css).not.toMatch(/\.modal-backdrop\.ui-modal-backdrop\s*\{/);
  });
});
