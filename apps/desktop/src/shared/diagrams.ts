/**
 * Diagrams from the code (Fase 2, 2.2b): the `diagram` tool of the agent writes Mermaid from
 * what the project's files say, without asking a model:
 * - architecture: the modules of the project map (2.1a) and who imports whom;
 * - class: classes and interfaces (TS/JS, Python, Java, C#) with fields, methods, inheritance
 *   and associations;
 * - er: tables, columns, keys and relations from a Prisma schema, SQL (CREATE TABLE, ALTER TABLE
 *   … FOREIGN KEY, migrations in order) or Django models;
 * - sequence: the calls a function makes, followed into the project functions it calls.
 *
 * Everything here is pure (text in, Mermaid out) so it runs in tests; main reads the files and
 * draws / exports the result (main/knowledge/diagramTool.ts).
 */

import { matchModule } from './mentions.js';
import { shortLabel } from './projectGraph.js';
import type { ProjectMap } from './projectMap.js';

export type DiagramType = 'architecture' | 'sequence' | 'er' | 'class';
export const DIAGRAM_TYPES: readonly DiagramType[] = ['architecture', 'sequence', 'er', 'class'];

export interface SourceFile {
  /** Relative to the project root, "/" separators. */
  path: string;
  content: string;
}

export interface Diagram {
  type: DiagramType;
  mermaid: string;
  /** One line: what it shows ("6 classes, 5 relations from src/models"). */
  title: string;
  /** What was left out or guessed. */
  notes: string[];
}

// ------------------------------------------------------------------ Mermaid text

/** A Mermaid id: letters, digits and _ only, starting with a letter. */
export function mmdId(s: string, prefix = 'n'): string {
  const id = s.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_');
  return /^[A-Za-z]/.test(id) ? id : `${prefix}${id}`;
}

/** Text inside a quoted label ["…"]. */
export function mmdText(s: string): string {
  return s
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, '#quot;')
    .trim();
}

/** Ids that never repeat (two names that sanitize the same get _2, _3…). */
function idMaker(prefix: string): (key: string, base?: string) => string {
  const byKey = new Map<string, string>();
  const used = new Set<string>();
  return (key, base = key) => {
    const had = byKey.get(key);
    if (had) return had;
    const root = mmdId(base, prefix);
    let id = root;
    for (let i = 2; used.has(id.toLowerCase()); i++) id = `${root}_${i}`;
    used.add(id.toLowerCase());
    byKey.set(key, id);
    return id;
  };
}

// ------------------------------------------------------------------ reading code

export type CodeLang = 'ts' | 'java' | 'py';

/** The language family of a file for class / sequence diagrams (null = not read). */
export function codeLang(path: string): CodeLang | null {
  if (/\.d\.ts$/i.test(path)) return null;
  if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i.test(path)) return 'ts';
  if (/\.(java|cs)$/i.test(path)) return 'java';
  if (/\.py$/i.test(path)) return 'py';
  return null;
}

/**
 * The code with the text of strings, comments and regex literals blanked (same length, same
 * line breaks), so braces, quotes and words inside them do not count. 'c' = C-like languages
 * (TS/JS/Java/C#), 'py' = Python, 'sql' = SQL ("…" are identifiers there and stay).
 */
export function blankCode(src: string, lang: 'c' | 'py' | 'sql'): string {
  const out = src.split('');
  const n = src.length;
  const blank = (from: number, to: number): void => {
    for (let k = Math.max(0, from); k < Math.min(n, to); k++) if (out[k] !== '\n') out[k] = ' ';
  };
  const lineEnd = (from: number): number => {
    const e = src.indexOf('\n', from);
    return e < 0 ? n : e;
  };
  let last = '';
  let i = 0;
  while (i < n) {
    const c = src[i]!;
    const d = src[i + 1];
    if ((lang === 'c' && c === '/' && d === '/') || (lang === 'py' && c === '#')) {
      const e = lineEnd(i);
      blank(i, e);
      i = e;
      continue;
    }
    if (lang === 'sql' && c === '-' && d === '-') {
      const e = lineEnd(i);
      blank(i, e);
      i = e;
      continue;
    }
    if ((lang === 'c' || lang === 'sql') && c === '/' && d === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (lang === 'py' && (src.startsWith('"""', i) || src.startsWith("'''", i))) {
      const e = src.indexOf(src.slice(i, i + 3), i + 3);
      const end = e < 0 ? n : e + 3;
      blank(i + 3, end - 3);
      i = end;
      last = 'x';
      continue;
    }
    const quote =
      c === "'" || (c === '"' && lang !== 'sql') || (c === '`' && lang === 'c') ? c : '';
    if (quote) {
      let k = i + 1;
      while (k < n && src[k] !== quote) {
        if (src[k] === '\\' && lang !== 'sql') k++;
        else if (src[k] === '\n' && quote !== '`' && lang !== 'sql') break;
        k++;
      }
      blank(i + 1, k);
      i = k + 1;
      last = 'x';
      continue;
    }
    // A regex literal: a "/" where a value starts (after an operator, a bracket or nothing).
    if (lang === 'c' && c === '/' && (last === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(last))) {
      let k = i + 1;
      let inClass = false;
      while (k < n && src[k] !== '\n') {
        const ch = src[k];
        if (ch === '\\') {
          k += 2;
          continue;
        }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) break;
        k++;
      }
      if (src[k] === '/') {
        blank(i + 1, k);
        i = k + 1;
        last = 'x';
        continue;
      }
    }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out.join('');
}

/** Index of the bracket that closes the one at `open` (the text's length when unclosed). */
export function matchClose(text: string, open: number): number {
  const o = text[open]!;
  const c = o === '{' ? '}' : o === '(' ? ')' : o === '[' ? ']' : '>';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return text.length;
}

const lineAt = (text: string, index: number): number => {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
};

/** Splits on commas that are not inside brackets. */
export function splitTop(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if ('([{<'.includes(ch)) depth++;
    else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const stripGenerics = (s: string): string => {
  let prev: string;
  let cur = s;
  do {
    prev = cur;
    cur = cur.replace(/<[^<>]*>/g, '');
  } while (cur !== prev);
  return cur;
};

/** A type for a class member: short, with generics as ~T~ and nothing that breaks Mermaid. */
export function memberType(t: string | undefined): string {
  if (!t) return '';
  let s = t
    .replace(/\s+/g, ' ')
    .replace(/[{}();"'`#]/g, '')
    .replace(/=>/g, '→')
    .replace(/[<>]/g, '~')
    .replace(/:/g, '')
    .trim();
  if (s.length > 32) s = `${s.slice(0, 31)}…`;
  return s;
}

// ------------------------------------------------------------------ classes

export type Visibility = '+' | '-' | '#';

export interface ClassMember {
  name: string;
  kind: 'field' | 'method';
  vis: Visibility;
  type?: string;
  params?: string[];
  isStatic?: boolean;
  isAbstract?: boolean;
}

export interface ClassInfo {
  name: string;
  kind: 'class' | 'interface' | 'enum' | 'abstract';
  file: string;
  line: number;
  /** Classes it extends (names as written, without generics). */
  parents: string[];
  /** Interfaces it implements. */
  implements: string[];
  members: ClassMember[];
}

/** A member of a class body: its head (signature) and, for methods, its body range. */
export interface MemberSlice {
  head: string;
  /** Start of the head in the text. */
  at: number;
  /** { … } that followed the head, when there was one (positions in the text). */
  body?: { start: number; end: number };
}

/**
 * The members of a C-like class body (text between its braces, strings blanked): each piece
 * ends at a ";" or at the { … } block that follows its head. Parentheses are skipped whole, so
 * "f(a = {})" stays one head.
 */
export function sliceMembers(text: string, start: number, end: number): MemberSlice[] {
  const out: MemberSlice[] = [];
  let headStart = start;
  let i = start;
  // Generic brackets: Map<string, Foo> must not split at its comma.
  let angle = 0;
  const push = (to: number, body?: { start: number; end: number }): void => {
    const raw = text.slice(headStart, to);
    const lead = raw.length - raw.trimStart().length;
    const head = raw.trim();
    if (head) out.push({ head, at: headStart + lead, ...(body ? { body } : {}) });
  };
  while (i < end) {
    const ch = text[i];
    if (ch === '(' || ch === '[') {
      i = Math.min(end, matchClose(text, i) + 1);
      continue;
    }
    if (ch === '<' && /[\w$]/.test(text[i - 1] ?? '')) angle++;
    else if (ch === '>' && angle > 0 && text[i - 1] !== '=') angle--;
    if ((ch === ';' || ch === ',') && angle === 0) {
      push(i);
      headStart = i + 1;
    } else if (ch === '{') {
      const close = Math.min(end, matchClose(text, i));
      push(i, { start: i, end: close });
      i = close + 1;
      // "x: { a: 1 } = …;" → the rest up to ";" is still that member.
      headStart = i;
      continue;
    } else if (ch === '\n') {
      // A TS member without ";" (prettier-less code): a line that already looks complete.
      const pending = text.slice(headStart, i).trim();
      if (pending && /^[@\w#$].*[\w$\])?]$/.test(pending) && /^\s*[@\w#$]/.test(text.slice(i))) {
        const next = text.slice(i).trimStart();
        if (!/^(extends|implements|=|\.|\?|:|\|)/.test(next) && !/[=,(|&:]$/.test(pending)) {
          push(i);
          headStart = i + 1;
        }
      }
    }
    i++;
  }
  push(end);
  return out;
}

const MODIFIER =
  /^(public|private|protected|internal|static|readonly|abstract|async|override|declare|final|virtual|sealed|get|set|export|default|const|synchronized|native|transient|volatile|new|extern|unsafe|partial|required|accessor)\s+/;

function visOf(mods: Set<string>, name: string): Visibility {
  if (mods.has('private') || name.startsWith('#')) return '-';
  if (mods.has('protected')) return '#';
  return '+';
}

/** Parameter names of a parameter list ("a: number, { b }, ...rest" → a, {…}, rest). */
export function paramNames(list: string, lang: CodeLang): string[] {
  return splitTop(list)
    .map((p) => {
      const t = p.replace(/@\w+(\([^)]*\))?/g, '').trim();
      if (lang === 'py') return /^\**([A-Za-z_]\w*)/.exec(t)?.[1] ?? '';
      if (lang === 'java') {
        const words = t
          .replace(/=.*$/s, '')
          .replace(/\b(final|params|ref|out|in|this)\s+/g, '')
          .trim()
          .split(/\s+/);
        return (words[words.length - 1] ?? '').replace(/[^\w]/g, '');
      }
      if (/^[{[]/.test(t)) return '{…}';
      return (
        /^(?:\.\.\.)?(?:(?:public|private|protected|readonly|override)\s+)*([\w$]+)/.exec(t)?.[1] ??
        ''
      );
    })
    .filter((x) => x && x !== 'self' && x !== 'cls');
}

/** One member of a TS/JS or Java/C# class from its head (null = not a member: a nested type…). */
export function parseMemberHead(
  head: string,
  lang: 'ts' | 'java',
  className: string,
  inInterface = false,
): ClassMember | null {
  let h = head
    .replace(/@\w+(?:\.\w+)*(\([^)]*\))?/g, ' ')
    .replace(/^\[[^\]]*\]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!h || /^(static\s*)?\{?$/.test(h)) return null;
  const mods = new Set<string>();
  for (let m = MODIFIER.exec(h); m; m = MODIFIER.exec(h)) {
    // "get"/"set" alone are member names ("get(key)"), not modifiers.
    if ((m[1] === 'get' || m[1] === 'set') && /^\w+\s*[(<]/.test(h)) break;
    mods.add(m[1]!);
    h = h.slice(m[0].length);
  }
  if (/^(class|interface|enum|record|struct|type|namespace|module)\b/.test(h)) return null;
  const base = {
    vis: visOf(mods, h),
    ...(mods.has('static') ? { isStatic: true } : {}),
    ...(mods.has('abstract') || (inInterface && lang === 'java') ? { isAbstract: true } : {}),
  };
  if (lang === 'ts') {
    // name = (a, b) => … / name = async x => …
    const arrow =
      /^(#?[\w$]+)\s*[?!]?\s*(?::[^=]*)?=\s*(?:async\s*)?(?:\(([^]*?)\)|([\w$]+))\s*(?::[^=]*)?=>/.exec(
        h,
      );
    if (arrow)
      return {
        name: arrow[1]!,
        kind: 'method',
        params: arrow[2] !== undefined ? paramNames(arrow[2], 'ts') : [arrow[3]!],
        ...base,
      };
    const method = /^\*?\s*(#?[\w$]+)\s*[?!]?\s*(?:<[^(]*>)?\s*\(([^]*)\)\s*(?::\s*([^]*))?$/.exec(
      h,
    );
    if (method)
      return {
        name: method[1]!,
        kind: 'method',
        params: paramNames(method[2]!, 'ts'),
        ...(method[3] && method[1] !== 'constructor' ? { type: memberType(method[3]) } : {}),
        ...base,
      };
    const field = /^(#?[\w$]+)\s*[?!]?\s*(?::\s*([^=]*))?(?:=[^]*)?$/.exec(h);
    if (field) {
      const value = /=\s*new\s+([\w$]+)/.exec(h)?.[1];
      const t = field[2]?.trim() || value;
      return { name: field[1]!, kind: 'field', ...(t ? { type: memberType(t) } : {}), ...base };
    }
    return null;
  }
  // Java / C#
  const ctor =
    /^(\w+)\s*\(([^]*)\)\s*(?::\s*(?:base|this)\s*\([^]*\))?\s*(?:throws [\w., ]+)?$/.exec(h);
  if (ctor && ctor[1] === className)
    return { name: ctor[1], kind: 'method', params: paramNames(ctor[2]!, 'java'), ...base };
  const method =
    /^([\w<>[\],.? ]+?)\s+(\w+)\s*(?:<[^(]*>)?\s*\(([^]*)\)\s*(?:throws [\w., ]+)?$/.exec(h);
  if (method)
    return {
      name: method[2]!,
      kind: 'method',
      params: paramNames(method[3]!, 'java'),
      type: memberType(method[1]),
      ...base,
    };
  const field = /^([\w<>[\],.? ]+?)\s+(\w+)\s*(?:=[^]*)?$/.exec(h);
  if (field) {
    // Java has package visibility by default; shown as public, like most UML tools.
    const vis: Visibility =
      lang === 'java' && !mods.has('public') && !mods.has('protected') && !inInterface
        ? mods.has('private')
          ? '-'
          : '+'
        : base.vis;
    return { name: field[2]!, kind: 'field', type: memberType(field[1]), ...base, vis };
  }
  return null;
}

/** Parent names from "extends A<B>, C implements D" (or C#'s ": Base, IThing"). */
function heritage(h: string, lang: 'ts' | 'java'): { parents: string[]; impl: string[] } {
  const s = stripGenerics(h).replace(/\s+/g, ' ').trim();
  const names = (x: string | undefined): string[] =>
    (x ?? '')
      .split(',')
      .map((n) => n.trim().split(/\s+/)[0]!.replace(/\(.*$/, ''))
      .filter((n) => /^[\w$.]+$/.test(n));
  if (lang === 'java' && s.startsWith(':')) {
    // C#: the base class first, interfaces named I + capital.
    const all = names(s.slice(1));
    return {
      parents: all.filter((n) => !/^I[A-Z]/.test(n.split('.').pop()!)),
      impl: all.filter((n) => /^I[A-Z]/.test(n.split('.').pop()!)),
    };
  }
  const ext = /\bextends\s+(.*?)(?=\bimplements\b|$)/.exec(s)?.[1];
  const imp = /\bimplements\s+(.*)$/.exec(s)?.[1];
  return { parents: names(ext), impl: names(imp) };
}

const C_CLASS =
  /(?:^|[\s;{}])(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:(?:public|private|protected|internal|static|sealed|final|partial|abstract)\s+)*(abstract\s+)?(class|interface|enum|record|struct)\s+([A-Za-z_$][\w$]*)\s*(<[^{(]*?>)?\s*(\([^)]*\))?\s*((?:extends|implements|:)[^{;]*)?\{/g;

/** Classes and interfaces of a TS/JS or Java/C# file. */
export function parseClassesC(file: SourceFile, lang: 'ts' | 'java'): ClassInfo[] {
  const text = blankCode(file.content, 'c');
  const out: ClassInfo[] = [];
  for (const m of text.matchAll(C_CLASS)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    const kindWord = m[2]!;
    const name = m[3]!;
    const isAbstract = !!m[1] || /\babstract\s+class\b/.test(m[0]);
    const kind: ClassInfo['kind'] =
      kindWord === 'interface'
        ? 'interface'
        : kindWord === 'enum'
          ? 'enum'
          : isAbstract
            ? 'abstract'
            : 'class';
    const { parents, impl } = heritage(m[6] ?? '', lang);
    const members: ClassMember[] = [];
    if (kind === 'enum') {
      const body = text.slice(open + 1, close).split(';')[0]!;
      for (const part of splitTop(body)) {
        const n = /^([A-Za-z_$][\w$]*)/.exec(part.trim())?.[1];
        if (n) members.push({ name: n, kind: 'field', vis: '+' });
      }
    } else {
      for (const s of sliceMembers(text, open + 1, close)) {
        const mem = parseMemberHead(s.head, lang, name, kind === 'interface');
        if (!mem) continue;
        if (kind === 'interface' && lang === 'ts') delete mem.isAbstract;
        members.push(mem);
        // TS parameter properties: constructor(private readonly repo: Repo) are fields too.
        if (lang === 'ts' && mem.name === 'constructor') {
          const params = /\(([^]*)\)/.exec(s.head)?.[1] ?? '';
          for (const p of splitTop(params)) {
            const pp =
              /^(?:@\w+(?:\([^)]*\))?\s*)*((?:(?:public|private|protected|readonly|override)\s+)+)([\w$]+)\s*\??\s*(?::\s*([^=]+))?/.exec(
                p,
              );
            if (!pp) continue;
            const mods = new Set(pp[1]!.trim().split(/\s+/));
            members.push({
              name: pp[2]!,
              kind: 'field',
              vis: visOf(mods, pp[2]!),
              ...(pp[3] ? { type: memberType(pp[3]) } : {}),
            });
          }
        }
      }
      // Java records / Kotlin-like primary constructors: record Point(int x, int y).
      if (m[5] && lang === 'java')
        for (const p of splitTop(m[5].slice(1, -1))) {
          const words = p.trim().split(/\s+/);
          if (words.length >= 2)
            members.unshift({
              name: words[words.length - 1]!,
              kind: 'field',
              vis: '+',
              type: memberType(words.slice(0, -1).join(' ')),
            });
        }
    }
    out.push({
      name,
      kind,
      file: file.path,
      line: lineAt(text, m.index + m[0].indexOf(kindWord)),
      parents,
      implements: impl,
      members,
    });
  }
  return out;
}

const PY_CLASS = /^([ \t]*)class\s+([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s*:/gm;

/** The lines of a Python block that starts after `from` and is indented more than `indent`. */
function pyBlock(text: string, from: number, indent: number): { start: number; end: number } {
  let pos = text.indexOf('\n', from);
  if (pos < 0) return { start: text.length, end: text.length };
  const start = pos + 1;
  let end = start;
  pos = start;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    const lineEnd = nl < 0 ? text.length : nl;
    const line = text.slice(pos, lineEnd);
    if (line.trim()) {
      const ind = line.length - line.trimStart().length;
      if (ind <= indent) break;
      end = lineEnd;
    }
    pos = lineEnd + 1;
  }
  return { start, end };
}

const pyVis = (name: string): Visibility =>
  /^__.*__$/.test(name) ? '+' : name.startsWith('__') ? '-' : name.startsWith('_') ? '#' : '+';

/** Classes of a Python file. */
export function parseClassesPy(file: SourceFile): ClassInfo[] {
  const text = blankCode(file.content, 'py');
  const out: ClassInfo[] = [];
  for (const m of text.matchAll(PY_CLASS)) {
    const indent = m[1]!.replace(/\t/g, '    ').length;
    const name = m[2]!;
    const bases = splitTop(m[3] ?? '')
      .filter((b) => !b.includes('='))
      .map((b) => stripGenerics(b.replace(/\[.*\]$/s, '')).trim())
      .filter((b) => b && b !== 'object');
    const block = pyBlock(text, m.index + m[0].length, indent);
    const body = text.slice(block.start, block.end);
    const firstLine = body.split('\n').find((l) => l.trim()) ?? '';
    const inner = firstLine.length - firstLine.trimStart().length;
    const members: ClassMember[] = [];
    const seen = new Set<string>();
    const add = (mem: ClassMember): void => {
      if (seen.has(`${mem.kind}:${mem.name}`)) return;
      seen.add(`${mem.kind}:${mem.name}`);
      members.push(mem);
    };
    const isEnum = bases.some((b) => /(^|\.)(Int|Str)?Enum$|(^|\.)Flag$/.test(b));
    const lines = body.split('\n');
    let decorators: string[] = [];
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li]!;
      if (!line.trim()) continue;
      const ind = line.length - line.trimStart().length;
      if (ind !== inner) continue;
      const t = line.trim();
      if (t.startsWith('@')) {
        decorators.push(t);
        continue;
      }
      const def = /^(?:async\s+)?def\s+(\w+)\s*\(/.exec(t);
      if (def) {
        // Parameters may span lines.
        const rest = lines.slice(li).join('\n');
        const open = rest.indexOf('(');
        const close = matchClose(rest, open);
        const params = paramNames(rest.slice(open + 1, close), 'py');
        const ret = /^\s*->\s*([^:]+):/.exec(rest.slice(close + 1))?.[1];
        const isStatic = decorators.some((d) => /^@(staticmethod|classmethod)\b/.test(d));
        const isAbstract = decorators.some((d) => /abstractmethod/.test(d));
        const isProperty = decorators.some((d) => /^@(property|cached_property)\b/.test(d));
        add(
          isProperty
            ? {
                name: def[1]!,
                kind: 'field',
                vis: pyVis(def[1]!),
                ...(ret ? { type: memberType(ret) } : {}),
              }
            : {
                name: def[1]!,
                kind: 'method',
                vis: pyVis(def[1]!),
                params,
                ...(ret ? { type: memberType(ret) } : {}),
                ...(isStatic ? { isStatic } : {}),
                ...(isAbstract ? { isAbstract } : {}),
              },
        );
        // Fields assigned in __init__: self.x = … / self.x: T = …
        if (def[1] === '__init__') {
          const fn = pyBlock(text, block.start + lines.slice(0, li).join('\n').length + 1, ind);
          for (const f of text
            .slice(fn.start, fn.end)
            .matchAll(
              /\bself\.([A-Za-z_]\w*)\s*(?::\s*([^=\n]+))?=(?!=)\s*([A-Za-z_][\w.]*\()?/g,
            )) {
            const typ = f[2]?.trim() || f[3]?.slice(0, -1);
            add({
              name: f[1]!,
              kind: 'field',
              vis: pyVis(f[1]!),
              ...(typ ? { type: memberType(typ) } : {}),
            });
          }
        }
        decorators = [];
        continue;
      }
      decorators = [];
      const field = /^([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*(?:=(?!=).*)?$/.exec(t);
      if (field && (t.includes('=') || field[2]))
        add({
          name: field[1]!,
          kind: 'field',
          vis: pyVis(field[1]!),
          ...(field[2] && !isEnum ? { type: memberType(field[2]) } : {}),
        });
    }
    // The __init__ comes first among the fields it declares: methods after fields reads better.
    members.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'field' ? -1 : 1));
    const isProtocol = bases.some((b) => /(^|\.)(Protocol|ABC)$/.test(b));
    out.push({
      name,
      kind: isEnum
        ? 'enum'
        : isProtocol
          ? 'interface'
          : members.some((x) => x.isAbstract)
            ? 'abstract'
            : 'class',
      file: file.path,
      line: lineAt(text, m.index + m[1]!.length),
      parents: bases.filter(
        (b) =>
          !/(^|\.)(Protocol|ABC|Generic|object)$/.test(b) && !(isEnum && /Enum$|Flag$/.test(b)),
      ),
      implements: [],
      members,
    });
  }
  return out;
}

/** Classes of any supported file. */
export function parseClasses(file: SourceFile): ClassInfo[] {
  const lang = codeLang(file.path);
  if (lang === 'py') return parseClassesPy(file);
  if (lang) return parseClassesC(file, lang);
  return [];
}

export const CLASS_MAX = 40;
export const CLASS_MAX_MEMBERS = 14;

const MANY =
  /\[\]|^(Array|List|Set|ReadonlyArray|IEnumerable|ICollection|IList|Collection|Iterable|Sequence|list|set|tuple|Map|Dict|dict)\b|~(Array|List|Set)~/;

function memberLine(m: ClassMember, lang: CodeLang | null): string {
  const mark = m.isStatic ? '$' : m.isAbstract ? '*' : '';
  if (m.kind === 'method') {
    const ret = m.type ? ` ${m.type}` : '';
    return `${m.vis}${m.name}(${(m.params ?? []).join(', ')})${mark}${ret}`;
  }
  if (!m.type) return `${m.vis}${m.name}${mark}`;
  return lang === 'java'
    ? `${m.vis}${m.type} ${m.name}${mark}`
    : `${m.vis}${m.name}: ${m.type}${mark}`;
}

/** A class diagram of the classes found in `files`. */
export function classDiagram(files: readonly SourceFile[], where = ''): Diagram {
  const notes: string[] = [];
  const all: ClassInfo[] = [];
  const byName = new Map<string, ClassInfo>();
  let dup = 0;
  for (const f of files)
    for (const c of parseClasses(f)) {
      if (byName.has(c.name)) {
        dup++;
        continue;
      }
      byName.set(c.name, c);
      all.push(c);
    }
  if (dup) notes.push(`${dup} classes with a name already seen in another file were left out.`);
  // Links, to keep the most connected classes when there are too many.
  type Rel = {
    from: string;
    to: string;
    kind: 'extends' | 'implements' | 'has';
    many?: boolean;
    label?: string;
  };
  const rels: Rel[] = [];
  const relKey = new Set<string>();
  const addRel = (r: Rel): void => {
    const k = `${r.from}|${r.to}|${r.kind === 'has' ? 'has' : 'is'}`;
    if (relKey.has(k)) return;
    relKey.add(k);
    rels.push(r);
  };
  const simple = (n: string): string => n.split('.').pop()!;
  for (const c of all) {
    for (const p of c.parents) addRel({ from: c.name, to: simple(p), kind: 'extends' });
    for (const p of c.implements) addRel({ from: c.name, to: simple(p), kind: 'implements' });
    for (const m of c.members) {
      if (m.kind !== 'field' || !m.type) continue;
      for (const w of m.type.match(/[A-Za-z_$][\w$]*/g) ?? []) {
        if (w === c.name || !byName.has(w)) continue;
        addRel({ from: c.name, to: w, kind: 'has', many: MANY.test(m.type), label: m.name });
      }
    }
  }
  let shown = all;
  if (all.length > CLASS_MAX) {
    const score = new Map<string, number>();
    for (const r of rels) for (const n of [r.from, r.to]) score.set(n, (score.get(n) ?? 0) + 1);
    shown = [...all]
      .sort(
        (a, b) =>
          (score.get(b.name) ?? 0) - (score.get(a.name) ?? 0) ||
          b.members.length - a.members.length,
      )
      .slice(0, CLASS_MAX);
    notes.push(`${all.length} classes found; the ${CLASS_MAX} most connected are drawn.`);
  }
  const names = new Set(shown.map((c) => c.name));
  const id = idMaker('C');
  const lines = ['classDiagram'];
  let cut = 0;
  for (const c of shown) {
    const lang = codeLang(c.file);
    const cid = id(c.name);
    const label = cid === c.name ? '' : `["${mmdText(c.name)}"]`;
    const stereo =
      c.kind === 'interface'
        ? '<<interface>>'
        : c.kind === 'enum'
          ? '<<enumeration>>'
          : c.kind === 'abstract'
            ? '<<abstract>>'
            : '';
    const mems = c.members.slice(0, CLASS_MAX_MEMBERS).map((m) => memberLine(m, lang));
    if (c.members.length > CLASS_MAX_MEMBERS) {
      mems.push(`…${c.members.length - CLASS_MAX_MEMBERS} more`);
      cut++;
    }
    if (!stereo && !mems.length) {
      lines.push(`  class ${cid}${label}`);
      continue;
    }
    lines.push(`  class ${cid}${label} {`);
    if (stereo) lines.push(`    ${stereo}`);
    for (const m of mems) lines.push(`    ${m}`);
    lines.push('  }');
  }
  if (cut) notes.push(`Classes with more than ${CLASS_MAX_MEMBERS} members show the first ones.`);
  let relCount = 0;
  for (const r of rels) {
    if (!names.has(r.from)) continue;
    // Parents outside the files read are drawn too (a plain box): they say what it builds on.
    if (r.kind === 'has' && !names.has(r.to)) continue;
    if (r.kind !== 'has' && !names.has(r.to) && !/^[A-Za-z_$][\w$]*$/.test(r.to)) continue;
    const a = id(r.from);
    const b = id(r.to);
    if (r.kind === 'extends') lines.push(`  ${b} <|-- ${a}`);
    else if (r.kind === 'implements') lines.push(`  ${b} <|.. ${a}`);
    else lines.push(`  ${a} --> ${r.many ? '"*" ' : ''}${b} : ${mmdId(r.label ?? '', 'f')}`);
    relCount++;
  }
  if (!all.length) notes.push('No classes or interfaces were found there.');
  return {
    type: 'class',
    mermaid: lines.join('\n'),
    title: `${shown.length} classes, ${relCount} relations${where ? ` from ${where}` : ''}`,
    notes,
  };
}

// ------------------------------------------------------------------ database (ER)

export interface ErColumn {
  name: string;
  type: string;
  pk?: boolean;
  fk?: boolean;
  uk?: boolean;
  nullable?: boolean;
}

export interface ErTable {
  name: string;
  file: string;
  columns: ErColumn[];
}

/** child has a foreign key to parent. */
export interface ErRelation {
  parent: string;
  child: string;
  /** Cardinality, Mermaid style: "||--o{", "|o--o{", "||--o|", "}o--o{". */
  card: string;
  label: string;
}

export interface ErSchema {
  tables: ErTable[];
  relations: ErRelation[];
}

/** Files the ER diagram reads. */
export const isSchemaFile = (path: string): boolean =>
  /\.(prisma|sql)$/i.test(path) || /(^|\/)models(\.py|\/[^/]+\.py)$/i.test(path);

const PRISMA_SCALAR = new Set([
  'String',
  'Int',
  'BigInt',
  'Float',
  'Decimal',
  'Boolean',
  'DateTime',
  'Json',
  'Bytes',
  'Unsupported',
]);

/** Tables and relations of a Prisma schema. */
export function parsePrisma(file: SourceFile, schema: ErSchema): void {
  const text = blankCode(file.content, 'c');
  const enums = new Set([...text.matchAll(/^\s*enum\s+(\w+)\s*\{/gm)].map((m) => m[1]!));
  type Field = { name: string; type: string; list: boolean; optional: boolean; attrs: string };
  const models = new Map<string, Field[]>();
  for (const m of text.matchAll(/^\s*(?:model|view)\s+(\w+)\s*\{/gm)) {
    const open = m.index + m[0].length - 1;
    const body = file.content.slice(open + 1, matchClose(text, open));
    const fields: Field[] = [];
    for (const raw of blankCode(body, 'c').split('\n')) {
      const f = /^\s*(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(raw);
      if (f)
        fields.push({
          name: f[1]!,
          type: f[2]!,
          list: !!f[3],
          optional: !!f[4],
          attrs: f[5] ?? '',
        });
    }
    // @relation(fields: [...]) needs the real text (blankCode keeps brackets, not strings).
    models.set(m[1]!, fields);
  }
  for (const [model, fields] of models) {
    const fks = new Set<string>();
    for (const f of fields)
      for (const r of f.attrs.matchAll(/fields\s*:\s*\[([^\]]*)\]/g))
        for (const n of r[1]!.split(',')) fks.add(n.trim());
    const ids = new Set<string>();
    const blockId = /@@id\s*\(\s*\[([^\]]*)\]/.exec(
      file.content.slice(text.indexOf(`model ${model}`)),
    );
    const columns: ErColumn[] = [];
    for (const f of fields) {
      if (models.has(f.type) && !PRISMA_SCALAR.has(f.type)) continue;
      if (!PRISMA_SCALAR.has(f.type) && !enums.has(f.type)) continue;
      columns.push({
        name: f.name,
        type: f.type + (f.list ? '[]' : ''),
        ...(/@id\b/.test(f.attrs) ? { pk: true } : {}),
        ...(fks.has(f.name) ? { fk: true } : {}),
        ...(/@unique\b/.test(f.attrs) ? { uk: true } : {}),
        ...(f.optional ? { nullable: true } : {}),
      });
    }
    if (blockId) for (const n of blockId[1]!.split(',')) ids.add(n.trim());
    for (const c of columns) if (ids.has(c.name)) c.pk = true;
    schema.tables.push({ name: model, file: file.path, columns });
  }
  const done = new Set<string>();
  for (const [model, fields] of models)
    for (const f of fields) {
      if (!models.has(f.type)) continue;
      const other = models.get(f.type)!;
      if (/fields\s*:/.test(f.attrs)) {
        // The owning side: model has the foreign key to f.type.
        const back = other.find((o) => o.type === model);
        const fkCols =
          /fields\s*:\s*\[([^\]]*)\]/
            .exec(f.attrs)?.[1]
            ?.split(',')
            .map((x) => x.trim()) ?? [];
        const unique =
          fkCols.length === 1 &&
          fields.some((x) => x.name === fkCols[0] && /@(unique|id)\b/.test(x.attrs));
        const many = back ? back.list : !unique;
        schema.relations.push({
          parent: f.type,
          child: model,
          card: `${f.optional ? '|o' : '||'}--${many ? 'o{' : 'o|'}`,
          label: f.name,
        });
      } else if (f.list) {
        // Implicit many-to-many: both sides are lists and neither has the key.
        const back = other.find((o) => o.type === model && o.list && !/fields\s*:/.test(o.attrs));
        const key = [model, f.type].sort().join('|');
        if (back && !done.has(key)) {
          done.add(key);
          schema.relations.push({ parent: model, child: f.type, card: '}o--o{', label: f.name });
        }
      }
    }
}

const unquote = (s: string): string =>
  s
    .trim()
    .split('.')
    .pop()!
    .replace(/^["`[]|["`\]]$/g, '');

const SQL_TYPE =
  /^((?:double\s+precision|character\s+varying|bit\s+varying|timestamp(?:\s*\(\d+\))?(?:\s+with(?:out)?\s+time\s+zone)?|time(?:\s*\(\d+\))?(?:\s+with(?:out)?\s+time\s+zone)?|[\w]+)(?:\s*\([^)]*\))?(?:\s*\[\])?)/i;

/** A SQL type the ER diagram accepts ("character varying(20)" → "character_varying(20)"). */
export function erType(t: string): string {
  let s = t.trim().replace(/\s+/g, '_');
  if (/\(.*,.*\)/.test(s)) s = s.replace(/\(.*\)/, '');
  s = s.replace(/[^\w()[\]-]/g, '');
  return /^[A-Za-z_]/.test(s) ? s : `t_${s}`;
}

/** Tables and foreign keys of a SQL file (in order: a later DROP or ALTER changes them). */
export function parseSql(file: SourceFile, schema: ErSchema): void {
  const text = blankCode(file.content, 'sql');
  const table = (name: string): ErTable | undefined =>
    schema.tables.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const fk = (child: string, cols: string[], parent: string): void => {
    const t = table(child);
    const colsLower = cols.map((c) => unquote(c).toLowerCase());
    const columns = t?.columns.filter((c) => colsLower.includes(c.name.toLowerCase())) ?? [];
    for (const c of columns) c.fk = true;
    const nullable = columns.length > 0 && columns.every((c) => c.nullable);
    const one =
      columns.length === 1 &&
      (columns[0]!.uk || (columns[0]!.pk && t!.columns.filter((c) => c.pk).length === 1));
    schema.relations.push({
      parent: unquote(parent),
      child: t?.name ?? unquote(child),
      card: `${nullable ? '|o' : '||'}--${one ? 'o|' : 'o{'}`,
      label: colsLower.join('_'),
    });
  };
  const stmt =
    /\bcreate\s+(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:temp(?:orary)?\s+|unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?([\w."`[\]]+)\s*\(|\balter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?([\w."`[\]]+)\s+add\s+(?:constraint\s+\S+\s+)?foreign\s+key\s*\(([^)]*)\)\s*references\s+([\w."`[\]]+)|\bdrop\s+table\s+(?:if\s+exists\s+)?([\w."`[\]]+)/gi;
  for (const m of text.matchAll(stmt)) {
    if (m[5]) {
      const name = unquote(m[5]).toLowerCase();
      schema.tables = schema.tables.filter((t) => t.name.toLowerCase() !== name);
      schema.relations = schema.relations.filter(
        (r) => r.parent.toLowerCase() !== name && r.child.toLowerCase() !== name,
      );
      continue;
    }
    if (m[2]) {
      fk(m[2], m[3]!.split(','), m[4]!);
      continue;
    }
    const name = unquote(m[1]!);
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    const parts = splitTop(text.slice(open + 1, close));
    const t: ErTable = { name, file: file.path, columns: [] };
    schema.tables = schema.tables.filter((x) => x.name.toLowerCase() !== name.toLowerCase());
    schema.tables.push(t);
    const later: (() => void)[] = [];
    for (const part of parts) {
      const p = part.replace(/\s+/g, ' ').trim();
      const pk = /^(?:constraint\s+\S+\s+)?primary\s+key\s*\(([^)]*)\)/i.exec(p);
      if (pk) {
        const cols = pk[1]!.split(',').map((c) => unquote(c).toLowerCase());
        later.push(() =>
          t.columns.forEach((c) => cols.includes(c.name.toLowerCase()) && (c.pk = true)),
        );
        continue;
      }
      const f =
        /^(?:constraint\s+\S+\s+)?foreign\s+key\s*\(([^)]*)\)\s*references\s+([\w."`[\]]+)/i.exec(
          p,
        );
      if (f) {
        later.push(() => fk(name, f[1]!.split(','), f[2]!));
        continue;
      }
      const u = /^(?:constraint\s+\S+\s+)?unique\s*(?:key\s*\w*\s*)?\(([^),]*)\)/i.exec(p);
      if (u) {
        const col = unquote(u[1]!).toLowerCase();
        later.push(() => t.columns.forEach((c) => c.name.toLowerCase() === col && (c.uk = true)));
        continue;
      }
      if (/^(constraint|check|index|key|unique|exclude|fulltext|spatial|period)\b/i.test(p))
        continue;
      const col = /^([\w"`[\]]+)\s+(.*)$/s.exec(p);
      if (!col) continue;
      const type = SQL_TYPE.exec(col[2]!)?.[1] ?? col[2]!.split(' ')[0]!;
      const rest = col[2]!.slice(type.length);
      const c: ErColumn = { name: unquote(col[1]!), type: erType(type) };
      if (/\bprimary\s+key\b/i.test(rest)) c.pk = true;
      if (/\bunique\b/i.test(rest)) c.uk = true;
      if (!c.pk && !/\bnot\s+null\b/i.test(rest)) c.nullable = true;
      t.columns.push(c);
      const ref = /\breferences\s+([\w."`[\]]+)/i.exec(rest);
      if (ref) later.push(() => fk(name, [c.name], ref[1]!));
    }
    for (const fn of later) fn();
  }
}

/** Tables and relations of Django models (models.py). */
export function parseDjango(file: SourceFile, schema: ErSchema): void {
  const text = file.content;
  const clean = blankCode(text, 'py');
  for (const m of clean.matchAll(PY_CLASS)) {
    const bases = m[3] ?? '';
    if (!/(^|[\s,.])Model\b/.test(bases) && !/models\.Model/.test(bases)) continue;
    const name = m[2]!;
    const indent = m[1]!.length;
    const block = pyBlock(clean, m.index + m[0].length, indent);
    const body = text.slice(block.start, block.end);
    const t: ErTable = { name, file: file.path, columns: [] };
    let hasPk = false;
    for (const f of body.matchAll(/^[ \t]+(\w+)\s*=\s*(?:models\.)?(\w+)\(([^\n]*)/gm)) {
      const [, field, kind, args] = f as unknown as [string, string, string, string];
      const nullable = /\bnull\s*=\s*True\b/.test(args);
      const pk = /\bprimary_key\s*=\s*True\b/.test(args);
      if (pk) hasPk = true;
      if (/^(ForeignKey|OneToOneField|ManyToManyField)$/.test(kind)) {
        const target = /^\s*(?:to\s*=\s*)?['"]?([\w.]+)['"]?/.exec(args)?.[1] ?? '';
        const parent = target === 'self' ? name : target.split('.').pop()!;
        if (!parent) continue;
        if (kind === 'ManyToManyField') {
          schema.relations.push({ parent: name, child: parent, card: '}o--o{', label: field });
          continue;
        }
        t.columns.push({
          name: `${field}_id`,
          type: 'int',
          fk: true,
          ...(pk ? { pk } : {}),
          ...(nullable ? { nullable } : {}),
        });
        schema.relations.push({
          parent,
          child: name,
          card: `${nullable ? '|o' : '||'}--${kind === 'OneToOneField' ? 'o|' : 'o{'}`,
          label: field,
        });
        continue;
      }
      if (!/Field$/.test(kind)) continue;
      t.columns.push({
        name: field,
        type: kind.replace(/Field$/, '') || kind,
        ...(pk ? { pk } : {}),
        ...(/\bunique\s*=\s*True\b/.test(args) ? { uk: true } : {}),
        ...(nullable ? { nullable } : {}),
      });
    }
    if (!hasPk) t.columns.unshift({ name: 'id', type: 'int', pk: true });
    schema.tables.push(t);
  }
}

/** The schema of the files given (Prisma, SQL in path order, Django models). */
export function readSchema(files: readonly SourceFile[]): ErSchema {
  const schema: ErSchema = { tables: [], relations: [] };
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const f of sorted) {
    if (/\.prisma$/i.test(f.path)) parsePrisma(f, schema);
    else if (/\.sql$/i.test(f.path)) parseSql(f, schema);
    else if (/\.py$/i.test(f.path)) parseDjango(f, schema);
  }
  return schema;
}

export const ER_MAX_TABLES = 40;
export const ER_MAX_COLUMNS = 16;

/** An entity-relationship diagram of the tables found in `files`. */
export function erDiagram(files: readonly SourceFile[], where = ''): Diagram {
  const schema = readSchema(files);
  const notes: string[] = [];
  let tables = schema.tables;
  if (tables.length > ER_MAX_TABLES) {
    const links = new Map<string, number>();
    for (const r of schema.relations)
      for (const n of [r.parent, r.child])
        links.set(n.toLowerCase(), (links.get(n.toLowerCase()) ?? 0) + 1);
    tables = [...tables]
      .sort(
        (a, b) => (links.get(b.name.toLowerCase()) ?? 0) - (links.get(a.name.toLowerCase()) ?? 0),
      )
      .slice(0, ER_MAX_TABLES);
    notes.push(
      `${schema.tables.length} tables found; the ${ER_MAX_TABLES} most related are drawn.`,
    );
  }
  const id = idMaker('T');
  const known = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
  const lines = ['erDiagram'];
  let cut = false;
  for (const t of tables) {
    const tid = id(t.name.toLowerCase(), t.name);
    if (!t.columns.length) {
      lines.push(`  ${tid} {`, '  }');
      continue;
    }
    lines.push(`  ${tid} {`);
    for (const c of t.columns.slice(0, ER_MAX_COLUMNS)) {
      const keys = [c.pk && 'PK', c.fk && 'FK', c.uk && 'UK'].filter(Boolean).join(', ');
      lines.push(`    ${erType(c.type)} ${mmdId(c.name, 'c')}${keys ? ` ${keys}` : ''}`);
    }
    if (t.columns.length > ER_MAX_COLUMNS) cut = true;
    lines.push('  }');
  }
  if (cut) notes.push(`Tables with more than ${ER_MAX_COLUMNS} columns show the first ones.`);
  let rels = 0;
  const seen = new Set<string>();
  for (const r of schema.relations) {
    const p = known.get(r.parent.toLowerCase());
    const c = known.get(r.child.toLowerCase());
    if (!p || !c) continue;
    const k = `${p.name}|${c.name}|${r.label}`;
    if (seen.has(k)) continue;
    seen.add(k);
    lines.push(
      `  ${id(p.name.toLowerCase(), p.name)} ${r.card} ${id(c.name.toLowerCase(), c.name)} : "${mmdText(r.label)}"`,
    );
    rels++;
  }
  if (!schema.tables.length)
    notes.push(
      'No tables were found: the ER diagram reads Prisma schemas (.prisma), SQL (CREATE TABLE, migrations) and Django models (models.py).',
    );
  return {
    type: 'er',
    mermaid: lines.join('\n'),
    title: `${tables.length} tables, ${rels} relations${where ? ` from ${where}` : ''}`,
    notes,
  };
}

// ------------------------------------------------------------------ architecture

export const ARCH_MAX_MODULES = 30;

/** Group of a module for the architecture subgraphs ("apps/desktop", "packages/core", "src"). */
function groupOf(id: string): string {
  const segs = id.split('/');
  if (id === '.') return '';
  // "src" itself goes in the "src" box, with src/orders, src/db…
  if (segs.length < 2) return id;
  if (/^(apps|packages|libs|services|modules|crates|cmd)$/.test(segs[0]!))
    return segs.slice(0, 2).join('/');
  return segs[0]!;
}

/**
 * The architecture: modules (folders) as boxes, grouped by app / package, with an arrow from
 * each module to the ones it imports. `focus` = a module (matched like @mapa:modulo): it, the
 * modules it uses and the ones that use it.
 */
export function architectureDiagram(
  map: Pick<ProjectMap, 'modules' | 'moduleEdges' | 'entries'>,
  focus?: string,
  rootLabel = '.',
): Diagram | { error: string } {
  const notes: string[] = [];
  let shown = map.modules.filter((m) => m.kind !== 'test');
  let center: string | undefined;
  if (focus?.trim()) {
    const hit = matchModule(
      focus,
      map.modules.map((m) => m.id),
    );
    if (!('id' in hit))
      return {
        error: hit.candidates.length
          ? `"${focus}" matches several modules: ${hit.candidates.join(', ')}. Pick one.`
          : `No module "${focus}" in the project map.`,
      };
    center = hit.id;
    const near = new Set([center]);
    for (const e of map.moduleEdges)
      if (e.from === center) near.add(e.to);
      else if (e.to === center) near.add(e.from);
    shown = map.modules.filter((m) => near.has(m.id));
  }
  if (shown.length > ARCH_MAX_MODULES) {
    notes.push(`${shown.length} modules; the ${ARCH_MAX_MODULES} most important are drawn.`);
    shown = center
      ? [
          map.modules.find((m) => m.id === center)!,
          ...shown.filter((m) => m.id !== center).slice(0, ARCH_MAX_MODULES - 1),
        ]
      : shown.slice(0, ARCH_MAX_MODULES);
  }
  const ids = new Set(shown.map((m) => m.id));
  const entries = new Set(map.entries.map((e) => e.module));
  const id = idMaker('m');
  const node = (m: (typeof shown)[number]): string => {
    const label = mmdText(`${m.id === '.' ? rootLabel : shortLabel(m.id)} · ${m.files.length}`);
    const nid = id(m.id, `m_${m.id}`);
    return entries.has(m.id) || m.entries.length ? `${nid}(["${label}"])` : `${nid}["${label}"]`;
  };
  const lines = ['flowchart LR'];
  const groups = new Map<string, typeof shown>();
  for (const m of shown) {
    const g = groupOf(m.id);
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  const useGroups =
    groups.size >= 2 && groups.size <= 12 && [...groups.values()].some((g) => g.length > 1);
  if (useGroups) {
    let gi = 0;
    for (const [g, members] of groups) {
      if (!g || members.length < 2) {
        for (const m of members) lines.push(`  ${node(m)}`);
        continue;
      }
      lines.push(`  subgraph G${++gi}["${mmdText(g)}"]`);
      for (const m of members) lines.push(`    ${node(m)}`);
      lines.push('  end');
    }
  } else for (const m of shown) lines.push(`  ${node(m)}`);
  const edges = map.moduleEdges.filter((e) => e.from !== e.to && ids.has(e.from) && ids.has(e.to));
  const MAX_EDGES = 90;
  for (const e of edges.slice(0, MAX_EDGES))
    lines.push(`  ${id(e.from)} ${e.count >= 5 ? '==>' : '-->'} ${id(e.to)}`);
  if (edges.length > MAX_EDGES) notes.push(`${edges.length - MAX_EDGES} arrows left out.`);
  if (center) lines.push(`  style ${id(center)} stroke-width:3px`);
  notes.push(
    'Boxes are folders (with their number of files); rounded ones have an entry point; thick arrows = 5 or more imports.',
  );
  return {
    type: 'architecture',
    mermaid: lines.join('\n'),
    title: `${shown.length} modules, ${Math.min(edges.length, MAX_EDGES)} import arrows${center ? ` around ${center}` : ''}`,
    notes,
  };
}

// ------------------------------------------------------------------ sequence

export interface FnDef {
  /** "file:Class.name" */
  key: string;
  name: string;
  cls?: string;
  file: string;
  line: number;
  /** The body (strings blanked). */
  body: string;
  /** Written return type, when there is one. */
  returns?: string;
  /** It returns a value somewhere. */
  hasReturn: boolean;
}

const TS_FN =
  /(?:^|[^\w$.])(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*(?:<[^(]*>)?\s*\(|(?:^|[^\w$.])(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b[^(]*\(|(?:<[^(]*>)?\(|([\w$]+)\s*=>)/g;

const retType = (s: string | undefined): string | undefined => {
  const t = s
    ?.trim()
    .replace(/^Promise[<~](.*)[>~]$/s, '$1')
    // A type cut short (it went on over several lines): what was read of it.
    .replace(/^Promise[<~]/, '')
    .replace(/[<~]$/, '')
    .trim();
  return !t || /^(void|undefined|never|None)$/.test(t) ? undefined : memberType(t);
};

/** Functions and methods of a TS/JS or Python file, with their bodies. */
export function parseFunctions(file: SourceFile): FnDef[] {
  const lang = codeLang(file.path);
  if (!lang || lang === 'java') return [];
  const out: FnDef[] = [];
  const add = (
    name: string,
    cls: string | undefined,
    at: number,
    body: string,
    returns?: string,
  ): void => {
    out.push({
      key: `${file.path}:${cls ? `${cls}.` : ''}${name}`,
      name,
      ...(cls ? { cls } : {}),
      file: file.path,
      line: lineAt(text, at),
      body,
      ...(returns ? { returns } : {}),
      // A written return type also counts (an abstract method, a stub with "...").
      hasReturn: !!returns || /\breturn\s+[^;\s}]/.test(body),
    });
  };
  const text = blankCode(file.content, lang === 'py' ? 'py' : 'c');
  if (lang === 'py') {
    const classes = [...text.matchAll(PY_CLASS)].map((m) => {
      const ind = m[1]!.length;
      return { name: m[2]!, ind, ...pyBlock(text, m.index + m[0].length, ind) };
    });
    for (const m of text.matchAll(/^([ \t]*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm)) {
      const ind = m[1]!.length;
      const at = m.index + m[1]!.length;
      const cls = classes
        .filter((c) => c.ind < ind && at >= c.start && at <= c.end)
        .sort((a, b) => b.ind - a.ind)[0];
      const open = m.index + m[0].length - 1;
      const close = matchClose(text, open);
      const ret = /^\s*->\s*([^:]+):/.exec(text.slice(close + 1))?.[1];
      const block = pyBlock(text, close, ind);
      add(m[2]!, cls?.name, at, text.slice(block.start, block.end), retType(ret));
    }
    return out;
  }
  // Top-level functions and const arrows.
  for (const m of text.matchAll(TS_FN)) {
    const name = m[1] ?? m[2]!;
    let i = m.index + m[0].length;
    if (!m[3]) i = matchClose(text, i - 1) + 1;
    const after = text.slice(i, i + 400);
    const sig = /^\s*(?::\s*([^{=]*))?\s*(=>)?\s*(\{)?/.exec(after)!;
    // An overload or a declaration without a body, or a const that is not a function.
    if (!sig[3] && !sig[2] && !m[3]) continue;
    if (sig[3]) {
      let open = i + sig[0].length - 1;
      // f(): { a: number } { … } / f(): Promise<{ a }[]> { … }: the first braces are the type.
      for (let k = 0; k < 4; k++) {
        const close = matchClose(text, open);
        const next = /^\s*(\S)/.exec(text.slice(close + 1, close + 200))?.[1];
        if (!next || !'{[|&>'.includes(next)) break;
        const body = text.indexOf('{', close + 1);
        if (body < 0) break;
        open = body;
        if (next === '{') break;
      }
      add(name, undefined, m.index, text.slice(open, matchClose(text, open) + 1), retType(sig[1]));
    } else {
      // Arrow with an expression body: up to the end of the statement.
      const start = i + sig[0].length;
      let end = start;
      let depth = 0;
      for (; end < text.length; end++) {
        const ch = text[end]!;
        if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) {
          if (depth === 0) break;
          depth--;
        } else if ((ch === ';' || ch === '\n') && depth === 0) break;
      }
      add(name, undefined, m.index, `return ${text.slice(start, end)}`, retType(sig[1]));
    }
  }
  // Class methods.
  for (const m of text.matchAll(C_CLASS)) {
    if (m[2] !== 'class') continue;
    const open = m.index + m[0].length - 1;
    const close = matchClose(text, open);
    for (const s of sliceMembers(text, open + 1, close)) {
      if (!s.body) continue;
      const mem = parseMemberHead(s.head, 'ts', m[3]!);
      if (!mem || mem.kind !== 'method') continue;
      add(mem.name, m[3]!, s.at, text.slice(s.body.start, s.body.end + 1), retType(mem.type));
    }
  }
  return out;
}

const NOT_CALLS = new Set(
  'if for while switch catch return function typeof instanceof new super import require await yield sizeof def elif with assert print del lambda not and or in is constructor'.split(
    ' ',
  ),
);
/** Method names too common to resolve by name alone (Map.get, array.push…). */
const COMMON = new Set(
  'get set has delete push pop shift unshift map filter reduce forEach find findIndex some every join split then catch finally slice splice keys values entries add clear toString includes indexOf replace trim emit on off once send write read close open start stop call apply bind log error warn info debug json text parse stringify resolve reject append remove update run next test exec match sort concat fill flat assign load save create init execute handle process items copy format append extend'.split(
    ' ',
  ),
);

export interface CallSite {
  name: string;
  recv?: string;
  await: boolean;
  at: number;
}

/** Calls written in a body, in order. */
export function callsIn(body: string): CallSite[] {
  const out: CallSite[] = [];
  // The receiver may be a chain ("this.repo.save(") : the last part is the one that counts.
  const re =
    /(\bawait\s+)?((?:\b[A-Za-z_$][\w$]*\s*(?:\?\.|\.)\s*)+)?\b([A-Za-z_$][\w$]*)\s*(?:<[^()<>;=]*>)?\s*\(/g;
  for (const m of body.matchAll(re)) {
    const name = m[3]!;
    if (NOT_CALLS.has(name)) continue;
    const before = body.slice(Math.max(0, m.index - 12), m.index + (m[1]?.length ?? 0));
    if (/\bnew\s+$/.test(before) || /\b(function|def|class)\s+$/.test(before)) continue;
    const recv = m[2]
      ?.split(/\?\.|\./)
      .map((x) => x.trim())
      .filter(Boolean)
      .pop();
    out.push({ name, ...(recv ? { recv } : {}), await: !!m[1], at: m.index });
  }
  return out;
}

/** A name a file imports: from which module, under which exported name. */
export interface ImportedName {
  spec: string;
  /** The exported name ("default" for a default import). */
  name: string;
  /** import * as ns / import x (Python module): calls look like ns.f(). */
  namespace?: boolean;
}

/** The names a TS/JS or Python file imports (local name → where from). */
export function fileImports(file: SourceFile): Map<string, ImportedName> {
  const out = new Map<string, ImportedName>();
  const t = file.content;
  if (codeLang(file.path) === 'py') {
    for (const m of t.matchAll(/^\s*from\s+([.\w]+)\s+import\s+\(?([^)\n]+)\)?/gm))
      for (const part of m[2]!.split(',')) {
        const [name, alias] = part.trim().split(/\s+as\s+/);
        if (name && /^\w+$/.test(name)) out.set(alias?.trim() || name, { spec: m[1]!, name });
      }
    for (const m of t.matchAll(/^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/gm))
      out.set(m[2] ?? m[1]!.split('.')[0]!, { spec: m[1]!, name: '*', namespace: true });
    return out;
  }
  const IMPORT =
    /\bimport\s+(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\*\s+as\s+([\w$]+)|\{([^}]*)\})?\s*from\s*['"]([^'"]+)['"]/g;
  for (const m of t.matchAll(IMPORT)) {
    const spec = m[4]!;
    if (m[1]) out.set(m[1], { spec, name: 'default' });
    if (m[2]) out.set(m[2], { spec, name: '*', namespace: true });
    for (const part of (m[3] ?? '').split(',')) {
      const [name, alias] = part
        .replace(/^\s*type\s+/, '')
        .trim()
        .split(/\s+as\s+/);
      if (name && /^[\w$]+$/.test(name)) out.set(alias?.trim() || name, { spec, name });
    }
  }
  for (const m of t.matchAll(
    /\b(?:const|let|var)\s+(?:([\w$]+)|\{([^}]*)\})\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g,
  )) {
    if (m[1]) out.set(m[1], { spec: m[3]!, name: '*', namespace: true });
    for (const part of (m[2] ?? '').split(',')) {
      const [name, alias] = part.trim().split(/\s*:\s*/);
      if (name && /^[\w$]+$/.test(name)) out.set(alias?.trim() || name, { spec: m[3]!, name });
    }
  }
  return out;
}

const dirOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const noExt = (p: string): string =>
  p.replace(/\.(d\.)?(m?[jt]sx?|c[jt]s|py)$/i, '').replace(/\/(index|__init__)$/, '');

function joinPath(dir: string, rel: string): string {
  const parts = dir ? dir.split('/') : [];
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/** Does `spec`, imported by `from`, name the file `target`? */
export function specMatches(from: string, spec: string, target: string): boolean {
  const t = noExt(target);
  if (/^\.\.?(\/|$)/.test(spec)) return noExt(joinPath(dirOf(from), spec)) === t;
  if (/\.py$/i.test(from)) {
    const dots = /^\.*/.exec(spec)![0].length;
    const rest = spec.slice(dots).replace(/\./g, '/');
    if (dots) {
      let dir = dirOf(from);
      for (let i = 1; i < dots; i++) dir = dirOf(dir);
      return t === joinPath(dir, rest) || t.startsWith(`${joinPath(dir, rest)}/`);
    }
    return t === rest || t.endsWith(`/${rest}`);
  }
  // A package of the monorepo ("@omni/core" → a folder named core); node: and the rest are not
  // project files.
  if (spec.includes(':')) return false;
  const segs = spec.split('/');
  const pkg = spec.startsWith('@') ? segs[1] : segs[0];
  return !!pkg && t.split('/').includes(pkg);
}

export interface FnIndex {
  all: FnDef[];
  byName: Map<string, FnDef[]>;
  /** What each file imports. */
  imports: Map<string, Map<string, ImportedName>>;
  /** Each file's code (strings blanked), to see which classes it names. */
  texts: Map<string, string>;
}

export function indexFunctions(files: readonly SourceFile[]): FnIndex {
  const all = files.flatMap((f) => parseFunctions(f));
  const byName = new Map<string, FnDef[]>();
  for (const f of all) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  const imports = new Map<string, Map<string, ImportedName>>();
  const texts = new Map<string, string>();
  for (const f of files) {
    const lang = codeLang(f.path);
    if (lang !== 'ts' && lang !== 'py') continue;
    imports.set(f.path, fileImports(f));
    texts.set(f.path, blankCode(f.content, lang === 'py' ? 'py' : 'c'));
  }
  return { all, byName, imports, texts };
}

/**
 * The project function a call goes to (undefined = a library, a builtin or not sure). Read like a
 * person would: f() is a function of the same file or one the file imports; ns.f() one of the
 * module imported as ns; this.f() a method of the same class; obj.f() a method of a class whose
 * name matches obj or that the calling file names.
 */
export function resolveCall(idx: FnIndex, call: CallSite, from: FnDef): FnDef | undefined {
  const cands = idx.byName.get(call.name) ?? [];
  const r = call.recv;
  const imports = idx.imports.get(from.file);
  if (r === 'this' || r === 'self' || r === 'super') {
    return (
      cands.find((c) => c.cls === from.cls && c.file === from.file) ??
      (r === 'super' ? cands.find((c) => c.cls && c.cls !== from.cls) : undefined)
    );
  }
  if (r) {
    const ns = imports?.get(r);
    if (ns?.namespace) {
      const hit = cands.filter((c) => !c.cls && specMatches(from.file, ns.spec, c.file));
      return hit.length === 1 ? hit[0] : undefined;
    }
    const lower = r.toLowerCase().replace(/^_+/, '');
    const byClass = cands.filter(
      (c) =>
        c.cls &&
        (c.cls.toLowerCase() === lower ||
          lower.endsWith(c.cls.toLowerCase()) ||
          c.cls.toLowerCase().endsWith(lower)),
    );
    const exact = byClass.filter((c) => c.cls!.toLowerCase() === lower);
    if (exact.length === 1) return exact[0];
    // An instance whose class the calling file names (imports it, builds it, types with it).
    const text = idx.texts.get(from.file) ?? '';
    const isNamed = (c: FnDef): boolean =>
      new RegExp(`(^|[^\\w$])${c.cls!.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(text);
    // this.repo.save() → OrderRepo.save, when the file knows OrderRepo.
    const near = byClass.filter(isNamed);
    if (near.length === 1) return near[0];
    if (COMMON.has(call.name) || /^[A-Z_]+$/.test(r)) return undefined;
    const named = cands.filter((c) => c.cls && isNamed(c));
    return named.length === 1 ? named[0] : undefined;
  }
  const local = cands.find((c) => !c.cls && c.file === from.file);
  if (local) return local;
  const im = imports?.get(call.name);
  if (!im || im.namespace) return undefined;
  const pool = idx.byName.get(im.name === 'default' ? call.name : im.name) ?? [];
  return pool.find((c) => !c.cls && specMatches(from.file, im.spec, c.file));
}

/** Finds the entry function: "path/file.ts:name", "Class.method", "file.py:Class.method" or "name". */
export function findEntry(idx: FnIndex, spec: string): FnDef | { error: string } {
  const s = spec.trim().replace(/\\/g, '/').replace(/\(\)$/, '');
  if (!s)
    return {
      error:
        'For a sequence diagram, "source" names the function: "src/orders.ts:placeOrder" or "OrderService.place".',
    };
  const cut = s.lastIndexOf(':');
  const file = cut > 0 ? s.slice(0, cut).replace(/^\.\//, '') : '';
  const fn = cut > 0 ? s.slice(cut + 1) : s;
  const dot = fn.lastIndexOf('.');
  const cls = dot > 0 ? fn.slice(0, dot) : undefined;
  const name = dot > 0 ? fn.slice(dot + 1) : fn;
  let cands = (idx.byName.get(name) ?? []).filter((c) => !cls || c.cls === cls);
  if (file) cands = cands.filter((c) => c.file === file || c.file.endsWith(`/${file}`));
  if (cands.length === 1) return cands[0]!;
  if (cands.length > 1) {
    const exact = cands.filter((c) => !c.cls);
    if (exact.length === 1 && !cls) return exact[0]!;
    return {
      error: `"${spec}" matches several functions: ${cands
        .slice(0, 8)
        .map((c) => `${c.file}:${c.cls ? `${c.cls}.` : ''}${c.name}`)
        .join(', ')}. Name it as "file:function".`,
    };
  }
  const lower = name.toLowerCase();
  const close = idx.all
    .filter((c) => c.name.toLowerCase().includes(lower))
    .slice(0, 8)
    .map((c) => `${c.file}:${c.cls ? `${c.cls}.` : ''}${c.name}`);
  return {
    error: `No function "${spec}" was found in the project's TS/JS/Python files.${close.length ? ` Similar: ${close.join(', ')}.` : ''}`,
  };
}

export const SEQ_MAX_MESSAGES = 80;
export const SEQ_DEFAULT_DEPTH = 3;

const msgText = (s: string): string => s.replace(/[;#\r\n]/g, ' ').trim();

/**
 * A sequence diagram of what a function calls, read from the code: every call to a function of
 * the project, in the order it is written, followed into the callee up to `depth` levels.
 * Participants are classes (for methods) or files (for plain functions).
 */
export function sequenceDiagram(
  files: readonly SourceFile[],
  entrySpec: string,
  depth = SEQ_DEFAULT_DEPTH,
): Diagram | { error: string } {
  const idx = indexFunctions(files);
  const entry = findEntry(idx, entrySpec);
  if ('error' in entry) return entry;
  const maxDepth = Math.max(1, Math.min(6, Math.round(depth)));
  const parts = new Map<string, { id: string; label: string }>();
  const fileLabel = (p: string): string =>
    shortLabel(p.replace(/\.\w+$/, ''), 2).replace(/^…\//, '');
  const part = (f: FnDef): string => {
    const key = f.cls ? `c:${f.file}:${f.cls}` : `f:${f.file}`;
    let p = parts.get(key);
    if (!p) {
      p = { id: `P${parts.size + 1}`, label: f.cls ?? fileLabel(f.file) };
      parts.set(key, p);
    }
    return p.id;
  };
  const body: string[] = [];
  const expanded = new Set<string>();
  let messages = 0;
  let truncated = false;
  let deepest = 0;
  const walk = (fn: FnDef, level: number, stack: Set<string>): void => {
    expanded.add(fn.key);
    deepest = Math.max(deepest, level);
    const from = part(fn);
    let last = '';
    for (const call of callsIn(fn.body)) {
      if (messages >= SEQ_MAX_MESSAGES) {
        truncated = true;
        return;
      }
      const target = resolveCall(idx, call, fn);
      if (!target) continue;
      const to = part(target);
      const label = msgText(`${call.await ? 'await ' : ''}${target.name}()`);
      // The same call twice in a row (a loop body written out, a retry) is drawn once.
      const sig = `${to}|${label}`;
      if (sig === last) continue;
      last = sig;
      messages++;
      const recursive = stack.has(target.key);
      const expand = !recursive && level + 1 < maxDepth && !expanded.has(target.key);
      if (to === from || recursive) {
        body.push(`  ${from}->>${to}: ${label}`);
        if (expand && to === from) walk(target, level + 1, new Set([...stack, target.key]));
        continue;
      }
      body.push(`  ${from}->>+${to}: ${label}`);
      if (expand) walk(target, level + 1, new Set([...stack, target.key]));
      if (target.hasReturn)
        body.push(`  ${to}-->>-${from}: ${msgText(target.returns ?? 'return')}`);
      else body.push(`  deactivate ${to}`);
    }
  };
  part(entry);
  walk(entry, 0, new Set([entry.key]));
  const lines = ['sequenceDiagram'];
  for (const p of parts.values()) lines.push(`  participant ${p.id} as ${msgText(p.label)}`);
  const entryName = `${entry.cls ? `${entry.cls}.` : ''}${entry.name}()`;
  lines.push(`  Note over ${part(entry)}: ${msgText(entryName)}`);
  lines.push(...body);
  const notes = [
    `Read from the code (${entry.file}:${entry.line}): calls to project functions in the order they are written, ${maxDepth} levels deep; ifs and loops are not shown and calls to libraries are left out.`,
  ];
  if (truncated) notes.push(`Cut at ${SEQ_MAX_MESSAGES} messages.`);
  if (!messages) notes.push('The function calls no other function of the project.');
  return {
    type: 'sequence',
    mermaid: lines.join('\n'),
    title: `${entryName}: ${messages} calls between ${parts.size} participants`,
    notes,
  };
}
