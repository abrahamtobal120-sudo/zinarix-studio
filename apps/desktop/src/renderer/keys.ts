import { stripJsonc } from '../shared/jsonc';

const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');

const NAMED: Record<string, string> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
};

/**
 * Shortcut text for a key event, in the same format the commands list shows
 * ("Ctrl+Shift+G", "⌘+K"). null for a lone modifier or a plain key without modifiers
 * (those would break typing), except function keys. `plain` lets plain keys through too
 * (keybindings.json may bind Esc or Enter under a `when`, and the 2nd key of a chord).
 */
export function comboFromEvent(e: KeyboardEvent, plain = false): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (e.code === 'Backquote') key = '`';
  else key = NAMED[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  const fn = /^F\d{1,2}$/.test(key);
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !fn && !plain) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push(isMac ? '⌘' : 'Meta');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

// ---------------------------------------------------------------------------------------------
// 0B.3: keybindings.json — rules { key, command, when } as in VS Code, with `when` expressions.
// Everything below is pure (no DOM): renderer/keybindings.ts feeds it the keys and the context.
// ---------------------------------------------------------------------------------------------

/** Lower-case key names people write (VS Code's and the browser's) → the name comboFromEvent gives. */
const KEY_ALIASES: Record<string, string> = {
  space: 'Space',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  esc: 'Esc',
  escape: 'Esc',
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  plus: '+',
};

/**
 * One key combination written by a person ("ctrl+shift+g", "Cmd+K", "shift+f5") in the canonical
 * form comboFromEvent produces ("Ctrl+Shift+G"); null when it is not a valid combination.
 */
export function normalizeCombo(text: string, mac = isMac): string | null {
  const raw = text.trim();
  if (!raw) return null;
  // "Ctrl++" ends in the + key itself.
  const parts = raw.endsWith('++') ? [...raw.slice(0, -2).split('+'), '+'] : raw.split('+');
  const mods = new Set<string>();
  let key: string | null = null;
  for (const p0 of parts) {
    const p = p0.trim();
    if (!p) return null;
    const l = p.toLowerCase();
    if (key !== null) return null; // the key must be last
    if (l === 'ctrl' || l === 'control') mods.add('Ctrl');
    else if (l === 'shift') mods.add('Shift');
    else if (l === 'alt' || l === 'option' || l === 'opt') mods.add('Alt');
    else if (l === 'cmd' || l === 'meta' || l === 'win' || l === 'super' || l === '⌘')
      mods.add('Meta');
    else if (l === 'cmdorctrl' || l === 'mod') mods.add(mac ? 'Meta' : 'Ctrl');
    else if (KEY_ALIASES[l]) key = KEY_ALIASES[l]!;
    else if (/^f([1-9]|1\d|2[0-4])$/.test(l)) key = l.toUpperCase();
    else if (p.length === 1) key = p.toUpperCase();
    else return null;
  }
  if (key === null) return null;
  const out: string[] = [];
  if (mods.has('Ctrl')) out.push('Ctrl');
  if (mods.has('Meta')) out.push(mac ? '⌘' : 'Meta');
  if (mods.has('Alt')) out.push('Alt');
  if (mods.has('Shift')) out.push('Shift');
  out.push(key);
  return out.join('+');
}

/** A whole shortcut: one combination, or a chord of two or more separated by spaces ("ctrl+k ctrl+s"). */
export function normalizeKeySequence(text: string, mac = isMac): string[] | null {
  const steps = text.trim().split(/\s+/).filter(Boolean);
  if (!steps.length || steps.length > 4) return null;
  const out: string[] = [];
  for (const s of steps) {
    const c = normalizeCombo(s, mac);
    if (!c) return null;
    out.push(c);
  }
  return out;
}

// ---------------- `when` expressions ----------------

/** Parsed `when`: evaluated against the context keys of the moment. */
export type WhenNode =
  | { t: 'const'; v: boolean }
  | { t: 'key'; key: string }
  | { t: 'not'; a: WhenNode }
  | { t: 'and' | 'or'; a: WhenNode; b: WhenNode }
  | { t: 'cmp'; op: '==' | '!=' | '<' | '<=' | '>' | '>='; key: string; value: string }
  | { t: 'regex'; key: string; re: RegExp }
  | { t: 'in'; key: string; list: string; not: boolean };

/** The values `when` can look at ("editorFocus", "resourceExtname", "config.wordWrap"…). */
export type KeyContext = Record<string, unknown>;

export class WhenError extends Error {
  constructor(
    message: string,
    readonly pos: number,
  ) {
    super(message);
  }
}

type Tok =
  | { k: 'op'; v: string; pos: number }
  | { k: 'word'; v: string; pos: number }
  | { k: 'str'; v: string; pos: number }
  | { k: 're'; v: RegExp; pos: number };

const OPS = ['===', '!==', '==', '!=', '=~', '<=', '>=', '&&', '||', '<', '>', '!', '(', ')'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const pos = i;
    // After =~ comes a /regex/flags.
    if (c === '/' && out.at(-1)?.k === 'op' && out.at(-1)!.v === '=~') {
      let j = i + 1;
      let body = '';
      while (j < src.length && src[j] !== '/') {
        if (src[j] === '\\' && j + 1 < src.length) {
          body += src[j]! + src[j + 1]!;
          j += 2;
        } else body += src[j++]!;
      }
      if (j >= src.length) throw new WhenError('falta la / que cierra la expresión regular', pos);
      j++;
      let flags = '';
      while (j < src.length && /[a-z]/i.test(src[j]!)) flags += src[j++]!;
      try {
        out.push({ k: 're', v: new RegExp(body, flags), pos });
      } catch (e) {
        throw new WhenError(`expresión regular inválida: ${(e as Error).message}`, pos);
      }
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new WhenError(`falta la ${c} que cierra el texto`, pos);
      out.push({ k: 'str', v: src.slice(i + 1, end), pos });
      i = end + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ k: 'op', v: op === '===' ? '==' : op === '!==' ? '!=' : op, pos });
      i += op.length;
      continue;
    }
    if (c === '&' || c === '|' || c === '=')
      throw new WhenError(`"${c}" sola no es un operador (usa && , || o ==)`, pos);
    let j = i;
    while (j < src.length && !/[\s()!=<>&|'"]/.test(src[j]!)) j++;
    out.push({ k: 'word', v: src.slice(i, j), pos });
    i = j;
  }
  return out;
}

/** Parses a `when` expression; throws WhenError (in Spanish, with the position) when it is wrong. */
export function parseWhen(src: string): WhenNode {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => peek()?.k === 'op' && peek()!.v === v;
  const end = () => src.length;
  const fail = (msg: string): never => {
    throw new WhenError(msg, peek()?.pos ?? end());
  };

  const value = (): string => {
    const t = peek();
    if (t && (t.k === 'word' || t.k === 'str')) {
      i++;
      return t.v;
    }
    return fail('falta el valor con que comparar');
  };

  const primary = (): WhenNode => {
    const t = peek();
    if (!t) return fail('la expresión termina antes de tiempo');
    if (isOp('(')) {
      i++;
      const e = or();
      if (!isOp(')')) fail('falta un ")"');
      i++;
      return e;
    }
    if (t.k !== 'word')
      return fail(`no se esperaba ${t.k === 'op' ? `"${t.v}"` : 'un texto'} aquí`);
    i++;
    if (t.v === 'true') return { t: 'const', v: true };
    if (t.v === 'false') return { t: 'const', v: false };
    const next = peek();
    if (next?.k === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(next.v)) {
      i++;
      return { t: 'cmp', op: next.v as '==', key: t.v, value: value() };
    }
    if (next?.k === 'op' && next.v === '=~') {
      i++;
      const r = peek();
      if (r?.k !== 're') return fail('después de =~ va una expresión regular: /…/');
      i++;
      return { t: 'regex', key: t.v, re: r.v };
    }
    if (next?.k === 'word' && (next.v === 'in' || next.v === 'not')) {
      i++;
      const not = next.v === 'not';
      if (not) {
        if (peek()?.k !== 'word' || peek()!.v !== 'in') fail('después de "not" va "in"');
        i++;
      }
      const list = peek();
      if (list?.k !== 'word') return fail('después de "in" va el nombre de una lista');
      i++;
      return { t: 'in', key: t.v, list: list.v, not };
    }
    return { t: 'key', key: t.v };
  };

  const unary = (): WhenNode => {
    if (isOp('!')) {
      i++;
      return { t: 'not', a: unary() };
    }
    return primary();
  };
  const and = (): WhenNode => {
    let a = unary();
    while (isOp('&&')) {
      i++;
      a = { t: 'and', a, b: unary() };
    }
    return a;
  };
  const or = (): WhenNode => {
    let a = and();
    while (isOp('||')) {
      i++;
      a = { t: 'or', a, b: and() };
    }
    return a;
  };

  if (!toks.length) throw new WhenError('la condición está vacía', 0);
  const node = or();
  if (i < toks.length) fail(`sobra "${(peek() as { v: unknown }).v}"`);
  return node;
}

/** A context key: by its full name ("config.wordWrap" as is), else walking the dots. */
function lookup(ctx: KeyContext, key: string): unknown {
  if (key in ctx) return ctx[key];
  let cur: unknown = ctx;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const truthy = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : Boolean(v) && v !== 'false';

/** Evaluates a parsed `when` (unknown keys are false, as in VS Code). */
export function evalWhen(node: WhenNode, ctx: KeyContext): boolean {
  switch (node.t) {
    case 'const':
      return node.v;
    case 'key':
      return truthy(lookup(ctx, node.key));
    case 'not':
      return !evalWhen(node.a, ctx);
    case 'and':
      return evalWhen(node.a, ctx) && evalWhen(node.b, ctx);
    case 'or':
      return evalWhen(node.a, ctx) || evalWhen(node.b, ctx);
    case 'regex': {
      const v = lookup(ctx, node.key);
      if (v === undefined || v === null) return false;
      node.re.lastIndex = 0;
      return node.re.test(String(v));
    }
    case 'in': {
      const v = lookup(ctx, node.key);
      const list = lookup(ctx, node.list);
      const has = Array.isArray(list)
        ? list.map(String).includes(String(v))
        : list !== null && typeof list === 'object'
          ? Object.prototype.hasOwnProperty.call(list, String(v))
          : false;
      return node.not ? !has : has;
    }
    case 'cmp': {
      const v = lookup(ctx, node.key);
      if (node.op === '==' || node.op === '!=') {
        const eq = v === undefined || v === null ? false : String(v) === node.value;
        return node.op === '==' ? eq : !eq;
      }
      const a = Number(v);
      const b = Number(node.value);
      if (v === undefined || v === null || v === '' || Number.isNaN(a) || Number.isNaN(b))
        return false;
      return node.op === '<' ? a < b : node.op === '<=' ? a <= b : node.op === '>' ? a > b : a >= b;
    }
  }
}

/** Shorthand: parses and evaluates (an empty / missing `when` is always true). */
export function whenMatches(src: string | undefined, ctx: KeyContext): boolean {
  if (!src?.trim()) return true;
  return evalWhen(parseWhen(src), ctx);
}

// ---------------- rules and resolving a key press ----------------

/** One rule of keybindings.json, already checked. `command` starting with "-" removes a binding. */
export interface KeyRule {
  /** The shortcut, one combination per step (a chord has several). */
  keys: string[];
  command: string;
  when?: WhenNode;
  /** The `when` as written (removals match on it). */
  whenText?: string;
}

/** What a key press does: run a command, wait for the next key of a chord, swallow it, or nothing. */
export type KeyResolution =
  { kind: 'run'; command: string } | { kind: 'chord' } | { kind: 'block' } | null;

const sameKeys = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);
const startsWith = (a: string[], prefix: string[]) =>
  a.length > prefix.length && prefix.every((x, i) => x === a[i]);

/**
 * Resolves the keys pressed (`pressed`: 1 combination, or the steps of a chord so far) against
 * the built-in shortcuts and the user's rules, as VS Code does:
 * - the rules are read from the last one up: the first whose keys match and whose `when` holds wins;
 * - `"-command"` removes the earlier bindings of that command (with that key; and that `when`
 *   when it gives one);
 * - a built-in shortcut that wins is left to its usual handler (the app menu…): null;
 * - a built-in shortcut that was removed (and nothing else took the key) is swallowed: block;
 * - keys that begin a longer chord of a rule that holds now: chord.
 */
export function resolveKeys(
  pressed: string[],
  builtIn: { keys: string[]; command: string }[],
  rules: KeyRule[],
  ctx: KeyContext,
): KeyResolution {
  type Entry = {
    keys: string[];
    command: string;
    when?: WhenNode;
    whenText?: string;
    user: boolean;
  };
  let list: Entry[] = builtIn.map((b) => ({ ...b, user: false }));
  let removed = false;
  for (const r of rules) {
    if (r.command.startsWith('-')) {
      const id = r.command.slice(1);
      list = list.filter((e) => {
        const gone =
          e.command === id &&
          (!r.keys.length || sameKeys(e.keys, r.keys)) &&
          (r.whenText === undefined || (e.whenText ?? '') === r.whenText);
        if (gone && !e.user && sameKeys(e.keys, pressed)) removed = true;
        return !gone;
      });
    } else list.push({ ...r, user: true });
  }
  const holds = (e: Entry) => {
    try {
      return !e.when || evalWhen(e.when, ctx);
    } catch {
      return false;
    }
  };
  // A chord of the user that begins with these keys waits for the next one.
  if (list.some((e) => e.user && startsWith(e.keys, pressed) && holds(e))) return { kind: 'chord' };
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!;
    if (!sameKeys(e.keys, pressed) || !holds(e)) continue;
    return e.user ? { kind: 'run', command: e.command } : null;
  }
  return removed ? { kind: 'block' } : null;
}

// ---------------- the file ----------------

export type KeybindingsParse = { ok: true; rules: KeyRule[] } | { ok: false; errors: string[] };

const RULE_FIELDS = new Set(['key', 'command', 'when']);

/**
 * Reads the text of keybindings.json (comments and trailing commas allowed): an array of
 * { "key", "command", "when"? }. `commands` = the ids that exist; an unknown one is an error,
 * so a typo does not leave a shortcut that silently does nothing. Errors are in Spanish.
 */
export function parseKeybindingsJson(
  text: string,
  commands: ReadonlySet<string> | null,
  mac = isMac,
): KeybindingsParse {
  let data: unknown;
  try {
    const clean = stripJsonc(text).trim();
    data = clean ? JSON.parse(clean) : [];
  } catch (e) {
    return { ok: false, errors: [`no es JSON válido: ${(e as Error).message}`] };
  }
  if (!Array.isArray(data))
    return { ok: false, errors: ['el archivo debe ser una lista: [ { "key": …, "command": … } ]'] };
  const errors: string[] = [];
  const rules: KeyRule[] = [];
  data.forEach((item, n) => {
    const at = `regla ${n + 1}`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`${at}: debe ser un objeto { "key", "command", "when" }`);
      return;
    }
    const o = item as Record<string, unknown>;
    for (const k of Object.keys(o))
      if (!RULE_FIELDS.has(k))
        errors.push(`${at}: campo desconocido "${k}" (usa key, command y when)`);
    const keyText = o.key;
    const command = o.command;
    if (typeof keyText !== 'string' || !keyText.trim()) {
      errors.push(`${at}: falta "key" (el atajo, como "ctrl+shift+g")`);
      return;
    }
    const keys = normalizeKeySequence(keyText, mac);
    if (!keys) {
      errors.push(
        `${at}: el atajo "${keyText}" no es válido (ejemplos: "ctrl+shift+g", "ctrl+k ctrl+s")`,
      );
      return;
    }
    if (typeof command !== 'string' || !command.trim() || command === '-') {
      errors.push(`${at}: falta "command" (el id del comando)`);
      return;
    }
    const id = command.startsWith('-') ? command.slice(1) : command;
    if (commands && !commands.has(id)) {
      errors.push(`${at}: no existe el comando "${id}"`);
      return;
    }
    let when: WhenNode | undefined;
    let whenText: string | undefined;
    if (o.when !== undefined) {
      if (typeof o.when !== 'string') {
        errors.push(`${at}: "when" debe ser un texto`);
        return;
      }
      whenText = o.when.trim();
      if (whenText) {
        try {
          when = parseWhen(whenText);
        } catch (e) {
          const pos = e instanceof WhenError ? ` (columna ${e.pos + 1})` : '';
          errors.push(`${at}: "when" inválido${pos}: ${(e as Error).message}`);
          return;
        }
      }
    }
    rules.push({
      keys,
      command,
      ...(when ? { when } : {}),
      ...(whenText !== undefined ? { whenText } : {}),
    });
  });
  return errors.length ? { ok: false, errors } : { ok: true, rules };
}

/** The context keys `when` can use, with what they mean (for the schema and the template). */
export const CONTEXT_KEYS: [string, string][] = [
  ['editorFocus', 'el editor de código tiene el teclado'],
  ['editorTextFocus', 'igual que editorFocus'],
  ['editorHasSelection', 'hay texto seleccionado en el editor'],
  ['editorLangId', 'lenguaje del archivo del editor ("typescript", "python"…)'],
  ['resourceExtname', 'extensión del archivo activo (".ts")'],
  ['resourceFilename', 'nombre del archivo activo ("package.json")'],
  ['resourcePath', 'ruta del archivo activo dentro de la carpeta'],
  ['activeEditorIsDirty', 'el archivo activo tiene cambios sin guardar'],
  ['multipleEditorGroups', 'el editor está dividido en varios grupos'],
  ['terminalFocus', 'la terminal tiene el teclado'],
  ['chatFocus', 'el chat tiene el teclado'],
  ['chatInputFocus', 'la caja de mensaje del chat tiene el teclado'],
  ['sideBarFocus', 'la barra lateral tiene el teclado'],
  ['panelFocus', 'el panel de abajo tiene el teclado'],
  ['inputFocus', 'el teclado está en un campo de texto (editor incluido)'],
  ['textInputFocus', 'el teclado está en un campo de texto que no es el editor'],
  ['focusedView', 'zona con el teclado: editor, side, panel, chat, activity o status'],
  ['activeViewlet', 'vista de la barra lateral ("explorer", "search", "git"…)'],
  ['sideBarVisible', 'la barra lateral está abierta'],
  ['panelVisible', 'el panel de abajo está abierto'],
  ['chatVisible', 'el chat está abierto'],
  ['workspaceOpen', 'hay una carpeta abierta'],
  ['inDebugMode', 'hay una sesión de depuración'],
  ['debugState', 'estado de la depuración: idle, running o stopped'],
  ['isWindows', 'Windows'],
  ['isMac', 'macOS'],
  ['isLinux', 'Linux'],
  ['config.<ajuste>', 'un ajuste de settings.json (config.wordWrap, config.fontSize…)'],
];

/** JSON schema of keybindings.json (validation, hover and completion in Monaco). */
export function keybindingsSchema(
  commands: { id: string; label: string }[],
): Record<string, unknown> {
  const ids = commands.map((c) => c.id);
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'keybindings.json',
    allowComments: true,
    allowTrailingCommas: true,
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['key', 'command'],
      defaultSnippets: [{ label: 'Atajo nuevo', body: { key: '$1', command: '$2', when: '$3' } }],
      properties: {
        key: {
          type: 'string',
          description:
            'El atajo: "ctrl+shift+g", "alt+f5", o una secuencia de dos ("ctrl+k ctrl+s"). ' +
            'Modificadores: ctrl, shift, alt, cmd (meta).',
        },
        command: {
          type: 'string',
          description: 'El id del comando. Con un "-" delante, quita ese atajo del comando.',
          enum: [...ids, ...ids.map((id) => `-${id}`)],
          enumDescriptions: [
            ...commands.map((c) => c.label),
            ...commands.map((c) => `Quitar el atajo de: ${c.label}`),
          ],
        },
        when: {
          type: 'string',
          description:
            'Cuándo vale el atajo. Operadores: ! && || == != =~ /regex/ < > in ( ). Claves: ' +
            CONTEXT_KEYS.map(([k, d]) => `${k} (${d})`).join('; ') +
            '.',
        },
      },
    },
  };
}

/** What a new keybindings.json says (only comments: no rule yet). */
export const KEYBINDINGS_TEMPLATE = `// Atajos de teclado propios. Cada regla: el atajo, el comando y, si quieres, cuándo vale.
// La última regla que coincide gana. Con "-" delante del comando se quita un atajo.
// Ejemplos:
//   { "key": "ctrl+shift+t", "command": "view.terminal", "when": "editorFocus" },
//   { "key": "ctrl+k ctrl+s", "command": "app.settings" },
//   { "key": "ctrl+enter", "command": "file.save", "when": "editorFocus && resourceExtname == .md" },
//   { "key": "ctrl+p", "command": "-quickOpen" }
// Claves para "when": editorFocus, terminalFocus, chatFocus, inputFocus, resourceExtname,
// editorLangId, sideBarVisible, panelVisible, inDebugMode, isWindows, config.<ajuste>… (pasa el
// mouse sobre "when" para ver todas).
[
]
`;

// ---------------------------------------------------------------------------------------------
// Redesign F6.1.4: single-key shortcuts (WCAG 2.1.4) and the shortcuts file of Settings.
// ---------------------------------------------------------------------------------------------

/**
 * A shortcut made of one character key (a letter, a digit, punctuation or a symbol, with or
 * without Shift): "S", "Shift+Z", "?", "[". These are the ones `prefs.singleKeyShortcuts` turns
 * off, because speech input or a stray key press can set them off. Space, Delete, arrows, Enter,
 * Esc and F keys are not characters, and Ctrl / Alt / ⌘ make it a combination.
 */
export function isSingleKeyCombo(combo: string): boolean {
  const parts = combo.split('+');
  // "Shift++" is the + key with Shift; "+" alone is the + key.
  const key = combo.endsWith('++') || combo === '+' ? '+' : parts[parts.length - 1]!;
  const mods = combo === '+' ? [] : combo.endsWith('++') ? parts.slice(0, -2) : parts.slice(0, -1);
  if (mods.some((m) => m !== 'Shift')) return false;
  return [...key].length === 1 && key !== ' ';
}

/** What "Export" in Settings → Shortcuts writes: the user's own shortcuts, nothing else. */
export function keymapExport(keybindings: Readonly<Record<string, string>>): string {
  const own = Object.fromEntries(
    Object.entries(keybindings)
      .filter(([, k]) => typeof k === 'string' && k)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return `${JSON.stringify({ zinarix: 'keybindings', version: 1, keybindings: own }, null, 2)}\n`;
}

export type KeymapImport =
  | { ok: true; keybindings: Record<string, string>; skipped: string[] }
  | { ok: false; error: 'json' | 'shape' };

/**
 * Reads a file made by "Export" (or a bare { "command.id": "Ctrl+K" } object). Commands this
 * version does not have are left out and listed in `skipped`; anything that is not a list of
 * shortcuts is refused whole, so a wrong file changes nothing.
 */
export function keymapImport(text: string, known: ReadonlySet<string>): KeymapImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'json' };
  }
  const obj = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(data)) return { ok: false, error: 'shape' };
  const map = 'keybindings' in data ? data.keybindings : data;
  if (!obj(map)) return { ok: false, error: 'shape' };
  const keybindings: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [id, keys] of Object.entries(map)) {
    if (typeof keys !== 'string' || !keys.trim() || keys.length > 40)
      return { ok: false, error: 'shape' };
    if (known.has(id)) keybindings[id] = keys.trim();
    else skipped.push(id);
  }
  return { ok: true, keybindings, skipped };
}
