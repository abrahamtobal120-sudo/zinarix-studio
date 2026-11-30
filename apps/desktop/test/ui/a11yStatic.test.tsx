// @vitest-environment jsdom
// Rediseño F6.1.3: everything that takes a click also works with the keyboard. The ESLint rule
// in eslint.config.js stops a <div>/<span> with onClick and no role or key handler (there is no
// jsx-a11y plugin; it is a no-restricted-syntax selector). This file checks the rule really
// catches the pattern, keeps its exceptions to a short, explained list, and covers the keyboard
// twins of the pointer-only value editors (curve points, ramp points, viewer handles: WCAG 2.5.7).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ESLint } from 'eslint';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { KeyboardEvent, SyntheticEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrowStep, pressable } from '../../src/renderer/a11y';
import { CurvesBlock } from '../../src/renderer/components/video/CurvesBlock';
import type { ColorGrade } from '../../src/shared/videoColor';

afterEach(cleanup);

const REPO = join(import.meta.dirname, '../../../..');
const RENDERER = join(import.meta.dirname, '../../src/renderer');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/**
 * The places allowed to keep a mouse-only onClick, each with why the keyboard is covered. At
 * most 10 (the acceptance of F6.1.3). A new one needs its line here and its reason in the code.
 */
const EXCEPTIONS: Record<string, string> = {
  'components/Browser.tsx': 'tab strip: routes clicks to ui/Tabs, which have their keys',
  'components/Terminal.tsx': 'tab strip: routes clicks to ui/Tabs, which have their keys',
  'components/DesignPanel.tsx': 'tab strip: routes clicks to the tabs, which have their keys',
  'components/ChatHistory.tsx': 'row: the title inside is its keyboard button',
  'components/chat/ChatList.tsx': 'row: the name inside is its keyboard button',
  'components/Outline.tsx': 'twisty: a mouse shortcut for →/← on the tree row',
};

describe('ESLint rule: onClick needs the keyboard', () => {
  const lint = async (code: string) => {
    const eslint = new ESLint({ cwd: REPO });
    const [res] = await eslint.lintText(code, {
      filePath: join(REPO, 'apps/desktop/src/renderer/components/__fixture__.tsx'),
    });
    return res!.messages.filter((m) => m.ruleId === 'no-restricted-syntax').length;
  };

  it('flags a clickable <div>/<span> with no role and no key handler', async () => {
    expect(await lint('export const A = () => <div onClick={() => 1}>a</div>;\n')).toBe(1);
    expect(await lint('export const A = () => <span onClick={() => 1}>a</span>;\n')).toBe(1);
    // A role alone is not enough: Enter and Space would still do nothing.
    expect(
      await lint('export const A = () => <div role="button" onClick={() => 1}>a</div>;\n'),
    ).toBe(1);
  }, 30_000);

  it('lets through buttons, pressable(), key handlers, event stoppers and listbox options', async () => {
    const ok = [
      '<button onClick={() => 1}>a</button>',
      '<div role="button" tabIndex={0} onClick={() => 1} onKeyDown={() => 1}>a</div>',
      '<div {...p} onDoubleClick={() => 1}>a</div>',
      '<span onClick={(e) => e.stopPropagation()}>a</span>',
      '<span onClick={stop}>a</span>',
      '<div role="option" aria-selected onClick={() => 1}>a</div>',
    ];
    for (const el of ok)
      expect(
        await lint(`const p = {}; const stop = () => 1;\nexport const A = () => ${el};\n`),
        el,
      ).toBe(0);
  }, 30_000);
});

describe('exceptions', () => {
  it('only the listed places disable the rule, each with a reason, 10 at most', () => {
    const found: string[] = [];
    for (const file of tsxFiles(RENDERER)) {
      const src = readFileSync(file, 'utf8');
      const re = /eslint-disable(?:-next-line)?\s+no-restricted-syntax(.*)/g;
      for (let m = re.exec(src); m; m = re.exec(src)) {
        const name = relative(RENDERER, file).replace(/\\/g, '/');
        found.push(name);
        expect(m[1], `${name}: say why after "--"`).toMatch(/--\s*\S{3,}/);
      }
    }
    expect(found.sort()).toEqual(Object.keys(EXCEPTIONS).sort());
    expect(found.length).toBeLessThanOrEqual(10);
  });
});

describe('arrowStep', () => {
  const k = (key: string, shiftKey = false) => arrowStep({ key, shiftKey });
  it('gives x from ←/→ and y from ↑/↓ (up is more), ×10 with Shift', () => {
    expect(k('ArrowRight')).toEqual({ x: 1, y: 0 });
    expect(k('ArrowLeft', true)).toEqual({ x: -10, y: 0 });
    expect(k('ArrowUp')).toEqual({ x: 0, y: 1 });
    expect(k('ArrowDown', true)).toEqual({ x: 0, y: -10 });
    expect(k('PageUp')).toEqual({ x: 0, y: 10 });
    expect(k('Home')).toMatchObject({ edge: 'min' });
    expect(k('End')).toMatchObject({ edge: 'max' });
  });
  it('ignores other keys and shortcuts with Ctrl, Alt or Cmd', () => {
    expect(k('a')).toBeNull();
    expect(arrowStep({ key: 'ArrowUp', shiftKey: false, ctrlKey: true })).toBeNull();
    expect(arrowStep({ key: 'ArrowUp', shiftKey: false, altKey: true })).toBeNull();
  });
});

describe('pressable keys', () => {
  it('F2 (or any extra key) acts only when the row itself has the focus', () => {
    const press = vi.fn();
    const f2 = vi.fn();
    const p = pressable(press, { F2: f2 });
    const row = document.createElement('div');
    const child = document.createElement('button');
    const ev = (key: string, target: Element) =>
      ({
        key,
        target,
        currentTarget: row,
        preventDefault: vi.fn(),
      }) as unknown as KeyboardEvent<HTMLElement>;
    p.onKeyDown(ev('F2', row));
    expect(f2).toHaveBeenCalledTimes(1);
    p.onKeyDown(ev('F2', child));
    expect(f2).toHaveBeenCalledTimes(1);
    p.onKeyDown(ev('Enter', row));
    expect(press).toHaveBeenCalledTimes(1);
    p.onClick({} as SyntheticEvent<HTMLElement>);
    expect(press).toHaveBeenCalledTimes(2);
  });
});

describe('curve points', () => {
  const grade: ColorGrade = {
    curves: {
      m: [
        [0, 0],
        [0.5, 0.6],
        [1, 1],
      ],
    },
  } as ColorGrade;

  it('every point is a slider in the tab order, named and with its value', () => {
    render(<CurvesBlock grade={grade} onChange={() => {}} />);
    const pts = screen.getAllByRole('slider');
    expect(pts).toHaveLength(3);
    expect(pts[1]!.getAttribute('tabindex')).toBe('0');
    expect(pts[1]!.getAttribute('aria-valuenow')).toBe('153');
    expect(pts[1]!.getAttribute('aria-valuetext')).toMatch(/128.*153/);
  });

  it('the arrows move a point (Shift ×10); the ends only move up and down', () => {
    const onChange = vi.fn();
    render(<CurvesBlock grade={grade} onChange={onChange} />);
    const pts = screen.getAllByRole('slider');
    fireEvent.keyDown(pts[1]!, { key: 'ArrowUp' });
    let next = onChange.mock.calls.at(-1)![1] as [number, number][];
    expect(next[1]![1]).toBeCloseTo(0.6 + 1 / 255, 3);
    fireEvent.keyDown(pts[1]!, { key: 'ArrowRight', shiftKey: true });
    next = onChange.mock.calls.at(-1)![1] as [number, number][];
    expect(next[1]![0]).toBeCloseTo(0.5 + 10 / 255, 3);
    fireEvent.keyDown(pts[0]!, { key: 'ArrowRight' });
    // x of the first point stays 0: nothing changes, so nothing is sent.
    expect(onChange).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(pts[2]!, { key: 'Home' });
    next = onChange.mock.calls.at(-1)![1] as [number, number][];
    expect(next[2]).toEqual([1, 0]);
  });

  it('+ adds a point halfway to the next one and Delete removes a middle point', () => {
    const onChange = vi.fn();
    render(<CurvesBlock grade={grade} onChange={onChange} />);
    const pts = screen.getAllByRole('slider');
    fireEvent.keyDown(pts[0]!, { key: '+' });
    const next = onChange.mock.calls.at(-1)![1] as [number, number][];
    expect(next).toHaveLength(4);
    expect(next[1]![0]).toBeCloseTo(0.25, 3);
    fireEvent.keyDown(pts[1]!, { key: 'Delete' });
    // Only the ends are left: a straight line, sent as "no curve".
    expect(onChange.mock.calls.at(-1)![1]).toBeUndefined();
    // The ends cannot be removed.
    const calls = onChange.mock.calls.length;
    fireEvent.keyDown(pts[0]!, { key: 'Delete' });
    expect(onChange).toHaveBeenCalledTimes(calls);
  });
});
