import { redact } from '@omni/security/redact';

/**
 * What the developer panel shows of the app's own data (Rediseño F7.4.2). Everything the state
 * inspector draws or copies goes through `sanitize` first, so no key, token or password of the
 * store, the layout or the preferences ever reaches the screen or the clipboard (rules 2 and 4
 * of Fase 7).
 */

/** What a hidden value shows instead. */
export const MASK = '•••';

/** Rule 4: a key whose name has any of these words keeps its value hidden (any case). */
export const SECRET_KEY = /key|token|secret|password|auth|cookie|credential|license/i;

/** How much of a value is kept: longer strings and lists are cut, deeper levels summed up. */
export const LIMITS = { string: 500, list: 100, depth: 6 } as const;

/** True when the value of a key with this name must stay hidden. */
export function isSecretKey(name: string): boolean {
  return SECRET_KEY.test(name);
}

/** Text that stands for a cut: `… (+N)`. Kept in the copy, so the JSON says it is not whole. */
export function cutMark(more: number): string {
  return `… (+${more})`;
}

/** The kind of a value that JSON cannot hold, as it is shown: `[Function open]`, `[Map(3)]`. */
function kindOf(v: object | ((...a: unknown[]) => unknown)): string | null {
  if (typeof v === 'function') return v.name ? `[Function ${v.name}]` : '[Function]';
  if (v instanceof Map) return `[Map(${v.size})]`;
  if (v instanceof Set) return `[Set(${v.size})]`;
  if (v instanceof WeakMap) return '[WeakMap]';
  if (v instanceof WeakSet) return '[WeakSet]';
  if (v instanceof Promise) return '[Promise]';
  if (v instanceof RegExp) return `[RegExp ${redact(String(v))}]`;
  if (ArrayBuffer.isView(v)) return `[${v.constructor.name}(${v.byteLength})]`;
  if (v instanceof ArrayBuffer) return `[ArrayBuffer(${v.byteLength})]`;
  if (typeof Node !== 'undefined' && v instanceof Node) return `[${v.constructor.name}]`;
  if (typeof Window !== 'undefined' && v instanceof Window) return '[Window]';
  const proto = Object.getPrototypeOf(v) as object | null;
  if (proto !== null && proto !== Object.prototype && !Array.isArray(v) && !(v instanceof Date)) {
    // A class instance (an editor model, an AbortController…): only its name.
    if (!(v instanceof Error)) return `[${(v.constructor as { name?: string })?.name || 'Object'}]`;
  }
  return null;
}

function text(s: string): string {
  const clean = redact(s);
  return clean.length > LIMITS.string
    ? clean.slice(0, LIMITS.string) + cutMark(clean.length - LIMITS.string)
    : clean;
}

function walk(v: unknown, depth: number, seen: WeakSet<object>): unknown {
  switch (typeof v) {
    case 'string':
      return text(v);
    case 'number':
      return Number.isFinite(v) ? v : String(v);
    case 'boolean':
      return v;
    case 'undefined':
      return null;
    case 'bigint':
      return `${v}n`;
    case 'symbol':
      return `[Symbol ${redact(v.description ?? '')}]`.replace(' ]', ']');
    case 'function':
      return kindOf(v as (...a: unknown[]) => unknown);
  }
  if (v === null) return null;
  const o = v as object;
  const kind = kindOf(o);
  if (kind) return kind;
  if (o instanceof Date) return Number.isNaN(o.getTime()) ? 'Invalid Date' : o.toISOString();
  if (o instanceof Error) {
    // Its fields are not enumerable: name and message by hand (the stack is not needed here).
    return walk({ name: o.name, message: o.message }, depth, seen);
  }
  if (seen.has(o)) return '[Circular]';
  if (depth >= LIMITS.depth) {
    return Array.isArray(o) ? `[Array(${o.length})]` : `[Object(${Object.keys(o).length})]`;
  }
  seen.add(o);
  try {
    if (Array.isArray(o)) {
      const out: unknown[] = o.slice(0, LIMITS.list).map((x) => walk(x, depth + 1, seen));
      if (o.length > LIMITS.list) out.push(cutMark(o.length - LIMITS.list));
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      // Names can carry a secret too (a map keyed by URL with a token in it).
      out[text(k)] = isSecretKey(k) ? MASK : walk(x, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(o);
  }
}

/**
 * A deep copy that is safe to show: (a) the value of every key whose name matches `SECRET_KEY`
 * becomes `"•••"`; (b) strings longer than 500 characters are cut; (c) lists longer than 100
 * items are cut; (d) levels below the 6th are summed up as `[Object(n)]` / `[Array(n)]`; (e)
 * functions and values JSON cannot hold become their kind. Every string also goes through
 * `redact`, so a key pasted into an ordinary field (a URL, a command) is hidden as well.
 * The result is plain JSON (`undefined` becomes `null`).
 */
export function sanitize(value: unknown): unknown {
  return walk(value, 0, new WeakSet());
}

/** A chat tab as the inspector receives it: its fields plus its turns (from its handle). */
export type ChatLike = Record<string, unknown>;

/** Chat fields that carry what the user wrote: shown as a count unless asked for. */
const CHAT_TEXT = ['turns', 'queued'] as const;

/**
 * Rule of F7.4.2 step 4: what the user and the AIs wrote stays out of the inspector unless
 * "Mostrar contenido de chats" is on. Lists (`turns`, `queued`) become a count, the text of a
 * message still being answered (`resume`) and of one about to be sent (`initial`) its length.
 */
export function hideChatText(
  chats: readonly ChatLike[],
  label: {
    turns: (n: number) => string;
    queued: (n: number) => string;
    hidden: (n: number) => string;
  },
): ChatLike[] {
  return chats.map((c) => {
    const out: ChatLike = { ...c };
    for (const k of CHAT_TEXT) {
      const list = c[k];
      if (Array.isArray(list)) out[k] = label[k](list.length);
    }
    if (typeof c.resume === 'string') out.resume = label.hidden(c.resume.length);
    const initial = c.initial as { prompt?: unknown } | undefined;
    if (initial && typeof initial === 'object') {
      out.initial = {
        ...initial,
        prompt: typeof initial.prompt === 'string' ? label.hidden(initial.prompt.length) : null,
        context: undefined,
      };
    }
    return out;
  });
}
