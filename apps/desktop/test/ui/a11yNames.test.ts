// Rediseño F6.2.4: accessible names. scripts/ui-audit.mjs checks the running app ("unnamed",
// "titleOnly" and "svg" must stay at 0 on every screen); this file keeps the two rules it can
// check in the source: every <svg> written in the renderer is either decoration (aria-hidden) or
// a picture with a name (role="img" plus aria-label / aria-labelledby, or an interactive group
// with its name), and every <img> has an alt (alt="" for decoration).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const RENDERER = join(import.meta.dirname, '../../src/renderer');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/** Every opening tag `<name ...>` of the renderer, with where it is. */
function tags(name: string): { at: string; tag: string }[] {
  const out: { at: string; tag: string }[] = [];
  for (const file of tsxFiles(RENDERER)) {
    const src = readFileSync(file, 'utf8');
    // `<svg\s` and not `<svg>`: a JSX tag always has attributes here, a comment does not.
    const re = new RegExp(`<${name}\\s[^>]*?/?>`, 'gs');
    for (const m of src.matchAll(re)) {
      const line = src.slice(0, m.index).split('\n').length;
      out.push({
        at: `${relative(RENDERER, file).replace(/\\/g, '/')}:${line}`,
        tag: m[0].replace(/\s+/g, ' '),
      });
    }
  }
  return out;
}

describe('F6.2.4 accessible names in the source', () => {
  it('every <svg> is decoration or a named picture', () => {
    const svgs = tags('svg');
    expect(svgs.length).toBeGreaterThan(5);
    const bad = svgs.filter(({ tag }) => {
      if (/\baria-hidden\b/.test(tag)) return false;
      const role = /\brole="(img|group)"/.test(tag);
      const named = /\baria-(label|labelledby)=/.test(tag);
      return !(role && named);
    });
    expect(bad.map((b) => `${b.at} ${b.tag.slice(0, 80)}`)).toEqual([]);
  });

  it('every <img> has an alt', () => {
    const imgs = tags('img');
    expect(imgs.length).toBeGreaterThan(3);
    // `{...props}` may carry the alt from the caller: those are checked where they are used.
    const bad = imgs.filter(({ tag }) => !/\balt=/.test(tag) && !/\{\.\.\./.test(tag));
    expect(bad.map((b) => `${b.at} ${b.tag.slice(0, 80)}`)).toEqual([]);
  });

  it('the canvas overlays of the vector editor and of Paint are hidden decoration', () => {
    const svgs = tags('svg');
    for (const cls of ['vd-overlay', 'pv-overlay']) {
      const found = svgs.find((s) => s.tag.includes(`className="${cls}"`));
      expect(found?.tag, cls).toMatch(/aria-hidden="true"/);
    }
  });
});
