// @vitest-environment jsdom
// Rediseño F6.1.3: everything that takes a click also works with the keyboard. The ESLint rule
// in eslint.config.js stops a <div>/<span> with onClick and no role or key handler (there is no
// jsx-a11y plugin; it is a no-restricted-syntax selector). This file checks the rule really
// catches the pattern, keeps its exceptions to a short, explained list, and covers the keyboard
// twins of the pointer-only value editors (curve points, ramp points, viewer handles: WCAG 2.5.7).
// F6.2.5 adds the role checks (problem M-11): a tablist has tabs, a tab holds no control, an
// option lives in a listbox and a menuitem in a menu; and the transcript word list is a full
// listbox with arrows.
// F8.1.3 adds three scans of every .tsx of the renderer: no <img> without alt, no positive
// tabIndex (it breaks the reading order of the Tab key) and no empty aria-label.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ESLint } from 'eslint';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { KeyboardEvent, SyntheticEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrowStep, pressable } from '../../src/renderer/a11y';
import { AiPanel } from '../../src/renderer/components/video/AiPanel';
import { ta } from '../../src/renderer/components/video/aiStrings';
import { CurvesBlock } from '../../src/renderer/components/video/CurvesBlock';
import { getV, setV } from '../../src/renderer/components/video/videoStore';
import { Menu, SegmentedControl, Tabs } from '../../src/renderer/ui';
import { List, ListRow } from '../../src/renderer/ui/ListRow';
import { newProject } from '../../src/shared/video';
import type { ColorGrade } from '../../src/shared/videoColor';
import ts from 'typescript';
import { domRoleProblems, sourceRoleProblems } from './ariaRoles';

vi.hoisted(() => {
  window.matchMedia ??= (() => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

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

describe('roles nest the way ARIA asks (F6.2.5, M-11)', () => {
  const rel = (f: string) => relative(RENDERER, f).split(sep).join('/');

  it('in the code: tablist→tab, no control in a tab, option in a listbox, menuitem in a menu', () => {
    // ui/ is checked rendered (below): its roles come from Radix or from a context.
    const files = tsxFiles(RENDERER).filter((f) => !rel(f).startsWith('ui/'));
    expect(files.length).toBeGreaterThan(100);
    const problems = files.flatMap((f) => sourceRoleProblems(rel(f), readFileSync(f, 'utf8')));
    expect(problems).toEqual([]);
  });

  it('the code check catches each broken pattern', () => {
    const bad = [
      // a tablist with no tab
      'const A = () => <div role="tablist"><button>a</button></div>;',
      // a close button inside the tab
      'const A = () => <div role="tablist"><div role="tab">a<button>x</button></div></div>;',
      'const A = () => <div role="tablist"><div role="tab"><IconButton /></div></div>;',
      // options and menu items with no container
      'const A = () => <ul><li role="option">a</li></ul>;',
      "const A = (c) => <div role={c ? 'option' : 'button'}>a</div>;",
      'const A = () => <div><button role="menuitem">a</button></div>;',
    ];
    for (const code of bad) expect(sourceRoleProblems('x.tsx', code), code).toHaveLength(1);
  });

  it('and follows a row drawn by a helper, an array or a component into its container', () => {
    const ok = [
      // a helper called in the listbox
      'const L = () => { const row = (i) => <div role="option">{i}</div>; return <div role="listbox">{[1].map(row)}</div>; };',
      // rows pushed to an array that the listbox shows (Search.tsx)
      'function L() { const row = (i) => <div role="option">{i}</div>; const out = []; out.push(row(1)); return <div role="listbox">{out}</div>; }',
      // a component rendered in the menu
      'function Item() { return <button role="menuitemradio">a</button>; }\nconst M = () => <div role="menu"><Item /></div>;',
      // the tab role written on the element, the rest spread (TasksPanel.tsx)
      'const T = () => <div role="tablist"><button role="tab" {...p("a")}>a</button></div>;',
      // a menubar holds menu items (the title bar)
      'const B = () => <div role="menubar"><button role="menuitem">File</button></div>;',
    ];
    for (const code of ok) expect(sourceRoleProblems('x.tsx', code), code).toEqual([]);
  });

  it('rendered: ui/ Tabs (closable), List, SegmentedControl and an open Menu', async () => {
    render(
      <>
        <Tabs
          label="Archivos"
          items={[
            { value: 'a', label: 'a.ts', content: 'x', closable: true, onClose: () => {} },
            { value: 'b', label: 'b.ts', content: 'y', closable: true, onClose: () => {} },
          ]}
        />
        <List aria-label="Modelos">
          <ListRow title="Uno" selected onPress={() => {}} />
          <ListRow title="Dos" onPress={() => {}} />
        </List>
        <SegmentedControl
          label="Vista"
          value="a"
          onValueChange={() => {}}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
        />
        <Menu
          trigger={<button>Ver</button>}
          items={[
            { label: 'Uno', onSelect: () => {} },
            { label: 'Sub', items: [{ label: 'Dos', onSelect: () => {} }] },
          ]}
        />
      </>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'Ver' }), { key: 'Enter' });
    await screen.findByRole('menu');
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0);
    expect(domRoleProblems(document.body)).toEqual([]);
  });

  it('the rendered check catches a control in a tab and stray options and menu items', () => {
    const div = document.createElement('div');
    div.innerHTML =
      '<div role="tablist"><div role="tab">a <button>x</button></div></div>' +
      '<div role="tablist"></div><span role="option">o</span><span role="menuitem">m</span>';
    expect(domRoleProblems(div)).toHaveLength(4);
  });
});

describe('transcript words: a full listbox (F6.2.5)', () => {
  const WORDS = ['hola', 'eh', 'que', 'tal'];

  const mount = async () => {
    // jsdom has no scrolling.
    Element.prototype.scrollIntoView ??= () => {};
    const stub = new Proxy({}, { get: () => () => Promise.resolve([]) });
    (window as unknown as { omni: unknown }).omni = {
      video: stub,
      app: stub,
      on: () => () => undefined,
    };
    const p = newProject({ name: 'Demo' });
    const v1 = p.tracks.find((t) => t.name === 'V1')!;
    setV({
      project: {
        ...p,
        media: [
          {
            id: 'm1',
            path: 'C:\\demo\\clip.mp4',
            name: 'clip.mp4',
            kind: 'video',
            duration: 4,
            width: 640,
            height: 360,
            fps: 30,
            hasVideo: true,
            hasAudio: true,
            size: 1000,
          },
        ],
        clips: [{ id: 'c1', mediaId: 'm1', trackId: v1.id, start: 0, in: 0, out: 4, volume: 1 }],
        transcripts: {
          m1: { engine: 'test', at: 1, words: WORDS.map((w, i) => ({ w, s: i, e: i + 0.9 })) },
        },
      },
      selection: [],
      playhead: 0,
    });
    render(<AiPanel />);
    await act(async () => {});
    return screen.getByRole('listbox', { name: ta('sttTitle') });
  };
  const activeWord = (list: HTMLElement) =>
    document.getElementById(list.getAttribute('aria-activedescendant') ?? '')?.textContent?.trim();
  const picked = () =>
    screen
      .getAllByRole('option')
      .filter((o) => o.getAttribute('aria-selected') === 'true')
      .map((o) => o.textContent!.trim());

  it('one tab stop; focus puts the keyboard on the first word; the hint describes the keys', async () => {
    const list = await mount();
    expect(list.tabIndex).toBe(0);
    expect(screen.getAllByRole('option').every((o) => !o.hasAttribute('tabindex'))).toBe(true);
    expect(document.getElementById(list.getAttribute('aria-describedby')!)?.textContent).toBe(
      ta('wordsHint'),
    );
    act(() => list.focus());
    expect(activeWord(list)).toBe('hola');
  });

  it('→/← and Home/End move and choose; Shift grows the choice from where it started', async () => {
    const list = await mount();
    act(() => list.focus());
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(activeWord(list)).toBe('eh');
    expect(picked()).toEqual(['eh']);
    fireEvent.keyDown(list, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(list, { key: 'ArrowRight', shiftKey: true });
    expect(picked()).toEqual(['eh', 'que', 'tal']);
    // Back past the start: the choice turns around the word it started from.
    fireEvent.keyDown(list, { key: 'Home', shiftKey: true });
    expect(picked()).toEqual(['hola', 'eh']);
    fireEvent.keyDown(list, { key: 'End' });
    expect(picked()).toEqual(['tal']);
    // ↓ with no layout (jsdom) falls back to the next word, never past the end.
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(activeWord(list)).toBe('tal');
    fireEvent.keyDown(list, { key: 'ArrowUp' });
    expect(activeWord(list)).toBe('que');
  });

  it('Enter picks the word under the keyboard and Delete cuts the choice', async () => {
    const list = await mount();
    act(() => list.focus());
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(picked()).toEqual([]);
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(picked()).toEqual(['eh']);
    fireEvent.keyDown(list, { key: 'Delete' });
    // The cut splits the clip in two and the word stays on the list, struck out and named so.
    expect(getV().project.clips.length).toBe(2);
    expect(screen.getByRole('option', { name: ta('wordGone', { w: 'eh' }) })).toBeTruthy();
  });
});

// ---------- F8.1.3: source scans ----------

type AttrProblem = { where: string; problem: string };

/** The literal values an attribute can take: a string, a number, or the branches of a ?: / ||. */
function literals(e: ts.Expression | undefined): (string | number)[] {
  if (!e) return [];
  if (ts.isParenthesizedExpression(e)) return literals(e.expression);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isNumericLiteral(e)) return [Number(e.text)];
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken)
    return literals(e.operand).map((v) => (typeof v === 'number' ? -v : v));
  if (ts.isConditionalExpression(e)) return [...literals(e.whenTrue), ...literals(e.whenFalse)];
  if (
    ts.isBinaryExpression(e) &&
    [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)
  )
    return [...literals(e.left), ...literals(e.right)];
  return [];
}

/** The <img> with no alt, the positive tabIndex and the empty aria-label of one .tsx file. */
function attrProblems(file: string, code: string): AttrProblem[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: AttrProblem[] = [];
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (n: ts.Node) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(sf);
      const props = n.attributes.properties;
      const spread = props.some((p) => ts.isJsxSpreadAttribute(p));
      const attrs = props.filter(ts.isJsxAttribute);
      const named = (name: string) => attrs.find((a) => a.name.getText(sf) === name);
      const values = (a: ts.JsxAttribute): (string | number)[] => {
        const init = a.initializer;
        // A bare attribute (`<div aria-hidden>`) is `true`: nothing to check.
        if (!init) return [];
        if (ts.isStringLiteral(init)) return [init.text];
        if (ts.isJsxExpression(init)) return literals(init.expression);
        return [];
      };
      // A spread may carry the alt (a props object); only a tag with nothing to hide it counts.
      if (tag === 'img' && !named('alt') && !spread)
        out.push({ where: at(n), problem: '<img> sin alt (usa alt="" si es decorativa)' });
      for (const a of attrs) {
        const name = a.name.getText(sf);
        if (name === 'tabIndex' || name === 'tabindex') {
          if (values(a).some((v) => Number(v) > 0))
            out.push({ where: at(a), problem: `${name} positivo` });
        } else if (name === 'aria-label') {
          if (values(a).some((v) => typeof v === 'string' && v.trim() === ''))
            out.push({ where: at(a), problem: 'aria-label vacío' });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe('source scans: alt, tabIndex and aria-label (F8.1.3)', () => {
  const rel = (f: string) => relative(RENDERER, f).split(sep).join('/');
  const all = () =>
    tsxFiles(RENDERER).flatMap((f) => attrProblems(rel(f), readFileSync(f, 'utf8')));

  it('reads the whole renderer', () => {
    expect(tsxFiles(RENDERER).length).toBeGreaterThan(100);
  });

  it('no <img> without alt', () => {
    expect(all().filter((p) => p.problem.startsWith('<img>'))).toEqual([]);
  });

  it('no positive tabIndex', () => {
    expect(all().filter((p) => p.problem.includes('positivo'))).toEqual([]);
  });

  it('no empty aria-label', () => {
    expect(all().filter((p) => p.problem.startsWith('aria-label'))).toEqual([]);
  });

  it('the scans catch each broken pattern and let the right ones through', () => {
    const bad = [
      'const A = () => <img src="a.png" />;',
      'const A = () => (\n  <img\n    className="x"\n    src={u}\n  />\n);',
      'const A = () => <div tabIndex={1}>a</div>;',
      'const A = () => <div tabIndex={on ? 2 : -1}>a</div>;',
      'const A = () => <div tabindex="3">a</div>;',
      'const A = () => <button aria-label="">a</button>;',
      "const A = () => <button aria-label={''}>a</button>;",
      "const A = () => <button aria-label={name || ''}>a</button>;",
      'const A = () => <button aria-label={`  `}>a</button>;',
    ];
    for (const code of bad) expect(attrProblems('x.tsx', code), code).toHaveLength(1);
    const ok = [
      'const A = () => <img src="a.png" alt="" />;',
      'const A = () => <img src="a.png" alt={name} />;',
      'const A = () => <img {...p} />;',
      'const A = () => <div tabIndex={0}>a</div>;',
      'const A = () => <div tabIndex={-1}>a</div>;',
      'const A = () => <div tabIndex={on ? 0 : -1}>a</div>;',
      'const A = () => <button aria-label={name}>a</button>;',
      'const A = () => <button aria-label={on ? "Sí" : "No"}>a</button>;',
    ];
    for (const code of ok) expect(attrProblems('x.tsx', code), code).toEqual([]);
  });
});
