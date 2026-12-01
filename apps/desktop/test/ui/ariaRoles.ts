// Rediseño F6.2.5: checks that ARIA roles are nested the way the spec asks (problem M-11).
// Two halves of the same rules:
//  - sourceRoleProblems reads the .tsx code (TypeScript's parser) and follows each written role
//    up to its container, also across a helper function (`renderRow`) or a component (<Row />)
//    that is called inside the container in the same file;
//  - domRoleProblems looks at rendered DOM, for the ui/ primitives whose roles come from a
//    library or a context (Tabs, Menu, List) and for the real tab strips.
// The rules: a tablist has tabs; a tab holds no control (close buttons go beside it); an option
// lives in a listbox; a menuitem* lives in a menu or menubar.
import ts from 'typescript';

export type RoleProblem = { where: string; problem: string };

const OPTION_PARENTS = ['listbox'];
const MENU_PARENTS = ['menu', 'menubar'];
const isMenuItem = (r: string) => /^menuitem(radio|checkbox)?$/.test(r);

/** Everything that can be focused or pressed on its own. */
export const INTERACTIVE =
  'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"]';

// ---------- rendered DOM ----------

export function domRoleProblems(root: ParentNode): RoleProblem[] {
  const out: RoleProblem[] = [];
  const name = (el: Element) =>
    `<${el.tagName.toLowerCase()} role="${el.getAttribute('role')}"${el.id ? ` id="${el.id}"` : ''}> "${(el.textContent ?? '').trim().slice(0, 40)}"`;
  for (const el of root.querySelectorAll('[role="tablist"]'))
    if (!el.querySelector('[role="tab"]'))
      out.push({ where: name(el), problem: 'tablist sin tab' });
  for (const el of root.querySelectorAll('[role="tab"]')) {
    const inner = el.querySelector(INTERACTIVE);
    if (inner) out.push({ where: name(el), problem: `control dentro de un tab: ${name(inner)}` });
  }
  for (const el of root.querySelectorAll('[role="option"]'))
    if (!el.parentElement?.closest(OPTION_PARENTS.map((r) => `[role="${r}"]`).join(',')))
      out.push({ where: name(el), problem: 'option fuera de un listbox' });
  for (const el of root.querySelectorAll('[role^="menuitem"]'))
    if (!el.parentElement?.closest(MENU_PARENTS.map((r) => `[role="${r}"]`).join(',')))
      out.push({ where: name(el), problem: 'menuitem fuera de un menu' });
  return out;
}

// ---------- source code ----------

type El = ts.JsxElement | ts.JsxSelfClosingElement;

const opening = (el: El) => (ts.isJsxElement(el) ? el.openingElement : el);

/** The string values a role attribute can take: role="x", role={c ? 'x' : 'y'}, role={'x'}. */
function rolesOf(el: El): string[] {
  const attr = opening(el).attributes.properties.find(
    (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === 'role',
  );
  const init = attr?.initializer;
  if (!init) return [];
  if (ts.isStringLiteral(init)) return [init.text];
  const out: string[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isConditionalExpression(n)) return [n.whenTrue, n.whenFalse].forEach(walk);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))
      return void out.push(n.text);
    if (
      ts.isParenthesizedExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isBinaryExpression(n) ||
      ts.isJsxExpression(n)
    )
      ts.forEachChild(n, walk);
  };
  walk(init);
  return out;
}

const isEl = (n: ts.Node): n is El => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);

function allEls(sf: ts.SourceFile): El[] {
  const out: El[] = [];
  const walk = (n: ts.Node) => {
    if (isEl(n)) out.push(n);
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

/** Name of the function (or component) the node is written in, if it has one. */
function enclosingName(n: ts.Node): string | null {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) {
      let q: ts.Node = p.parent;
      // memo(() => …), forwardRef(function …)
      while (q && (ts.isCallExpression(q) || ts.isParenthesizedExpression(q))) q = q.parent;
      if (q && ts.isVariableDeclaration(q) && ts.isIdentifier(q.name)) return q.name.text;
      // An unnamed callback (items.map(…)): keep going up.
    }
  }
  return null;
}

/**
 * The variable that keeps what the expression at `n` gives, inside the same statement:
 * `rows.push(<n>)` → rows, `const rows = …<n>…` → rows.
 */
function holderName(n: ts.Node): string | null {
  for (let p = n.parent; p && !ts.isBlock(p) && !ts.isSourceFile(p); p = p.parent) {
    if (
      ts.isCallExpression(p) &&
      ts.isPropertyAccessExpression(p.expression) &&
      p.expression.name.text === 'push' &&
      ts.isIdentifier(p.expression.expression)
    )
      return p.expression.expression.text;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
    if (isEl(p)) return null;
  }
  return null;
}

/**
 * Whether `n` sits inside an element with one of `roles`: directly, or because the function it is
 * written in (or the variable that keeps it) is used inside such an element, up to `depth` hops.
 */
function reaches(sf: ts.SourceFile, n: ts.Node, roles: string[], depth = 4): boolean {
  for (let p = n.parent; p; p = p.parent)
    if (isEl(p) && rolesOf(p).some((r) => roles.includes(r))) return true;
  if (depth === 0) return false;
  const names = [enclosingName(n), holderName(n)].filter((x): x is string => !!x);
  let ok = false;
  const walk = (m: ts.Node) => {
    if (ok) return;
    if (
      ts.isIdentifier(m) &&
      names.includes(m.text) &&
      m !== n &&
      !isDeclarationName(m) &&
      reaches(sf, m, roles, depth - 1)
    )
      ok = true;
    else ts.forEachChild(m, walk);
  };
  walk(sf);
  return ok;
}

function isDeclarationName(id: ts.Identifier): boolean {
  const p = id.parent;
  return (
    ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name === id) ||
    ts.isJsxClosingElement(p)
  );
}

const CONTROL_TAGS = new Set([
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'Button',
  'IconButton',
]);

function hasControlInside(el: El): string | null {
  if (!ts.isJsxElement(el)) return null;
  let found: string | null = null;
  const walk = (n: ts.Node) => {
    if (found) return;
    if (isEl(n)) {
      const o = opening(n);
      const tag = o.tagName.getText();
      const clicks = o.attributes.properties.some(
        (p) => ts.isJsxAttribute(p) && p.name.getText() === 'onClick',
      );
      if (CONTROL_TAGS.has(tag) || clicks || rolesOf(n).some((r) => r === 'button')) {
        found = `<${tag}>`;
        return;
      }
    }
    ts.forEachChild(n, walk);
  };
  el.children.forEach(walk);
  return found;
}

export function sourceRoleProblems(file: string, code: string): RoleProblem[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: RoleProblem[] = [];
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  for (const el of allEls(sf)) {
    const roles = rolesOf(el);
    if (roles.includes('tablist')) {
      let tab = false;
      const walk = (n: ts.Node) => {
        if (tab) return;
        if (isEl(n) && n !== el && rolesOf(n).includes('tab')) tab = true;
        else ts.forEachChild(n, walk);
      };
      walk(el);
      if (!tab) out.push({ where: at(el), problem: 'tablist sin role="tab" dentro' });
    }
    if (roles.includes('tab')) {
      const c = hasControlInside(el);
      if (c) out.push({ where: at(el), problem: `control ${c} dentro de un role="tab"` });
    }
    if (roles.includes('option') && !reaches(sf, el, OPTION_PARENTS))
      out.push({ where: at(el), problem: 'role="option" fuera de un listbox' });
    if (roles.some(isMenuItem) && !reaches(sf, el, MENU_PARENTS))
      out.push({ where: at(el), problem: 'role="menuitem*" fuera de un menu' });
  }
  return out;
}
