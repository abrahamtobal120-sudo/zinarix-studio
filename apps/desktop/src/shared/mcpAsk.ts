/**
 * 4.1c: what an MCP server asks Zinarix while it works.
 *
 * - Elicitation (`elicitation/create`): the server needs data from the user. Its
 *   `requestedSchema` (a flat object of primitive fields) becomes a form; the answer is
 *   accept + the values, decline or cancel.
 * - Sampling (`sampling/createMessage`): the server wants an AI answer. The user allows it
 *   (once or always for that server), the call is paid from a daily budget per server and in
 *   100 % local mode only a local model answers.
 *
 * Pure: shared by main (validates what it sends back) and the renderer (draws the form).
 */

// ---------------------------------------------------------------- elicitation

export interface ElicitOption {
  value: string;
  label: string;
}

/** One field of the form, already normalized from the JSON Schema the server sent. */
export type ElicitField = {
  key: string;
  title: string;
  description?: string;
  required: boolean;
  /** Looks like a password, token or key: the form warns not to type it. */
  sensitive?: boolean;
} & (
  | {
      kind: 'string';
      default?: string;
      minLength?: number;
      maxLength?: number;
      format?: 'email' | 'uri' | 'date' | 'date-time';
    }
  | { kind: 'number'; default?: number; minimum?: number; maximum?: number }
  | { kind: 'integer'; default?: number; minimum?: number; maximum?: number }
  | { kind: 'boolean'; default?: boolean }
  | { kind: 'enum'; default?: string; options: ElicitOption[] }
  | {
      kind: 'multi';
      default?: string[];
      options: ElicitOption[];
      minItems?: number;
      maxItems?: number;
    }
);

export type ElicitValue = string | number | boolean | string[];

const MAX_FIELDS = 30;
const MAX_OPTIONS = 200;
const SENSITIVE =
  /pass(word|wd|phrase)?|contrase|secret|token|api[-_ ]?key|apikey|private[-_ ]?key|credential|\bpin\b|cvv|cvc|card[-_ ]?number|tarjeta|ssn|clave/i;

const str = (v: unknown, max = 500): string | undefined =>
  typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** enum / oneOf+const / anyOf+const (+ the legacy enumNames) as options. */
function optionsOf(s: Record<string, unknown>): ElicitOption[] | null {
  if (Array.isArray(s.enum)) {
    const names = Array.isArray(s.enumNames) ? s.enumNames : [];
    const out = s.enum
      .map((v, i) =>
        typeof v === 'string'
          ? { value: v, label: typeof names[i] === 'string' && names[i] ? names[i] : v }
          : null,
      )
      .filter((o): o is ElicitOption => o !== null);
    return out.length === s.enum.length ? out : null;
  }
  const list = Array.isArray(s.oneOf) ? s.oneOf : Array.isArray(s.anyOf) ? s.anyOf : null;
  if (!list) return null;
  const out: ElicitOption[] = [];
  for (const o of list) {
    const c = o && typeof o === 'object' ? (o as Record<string, unknown>).const : undefined;
    if (typeof c !== 'string') return null;
    out.push({ value: c, label: str((o as Record<string, unknown>).title, 200) ?? c });
  }
  return out;
}

/**
 * The form a server asks for, or why it cannot be shown. Only what the MCP spec allows: an
 * object whose properties are strings (email, uri, date, date-time), numbers, integers,
 * booleans, single-choice enums and multi-choice arrays of enums. No nesting.
 */
export function parseElicitSchema(schema: unknown): { fields: ElicitField[] } | { error: string } {
  if (!schema || typeof schema !== 'object') return { error: 'no requestedSchema' };
  const s = schema as Record<string, unknown>;
  if (s.type !== undefined && s.type !== 'object') return { error: 'the schema is not an object' };
  const props = s.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props))
    return { error: 'the schema has no properties' };
  const req = new Set(
    Array.isArray(s.required) ? s.required.filter((x) => typeof x === 'string') : [],
  );
  const fields: ElicitField[] = [];
  for (const [key, raw] of Object.entries(props as Record<string, unknown>)) {
    if (fields.length >= MAX_FIELDS) return { error: `more than ${MAX_FIELDS} fields` };
    if (!raw || typeof raw !== 'object') return { error: `field "${key}" has no schema` };
    const p = raw as Record<string, unknown>;
    const title = str(p.title, 200) ?? key;
    const description = str(p.description, 1000);
    const base = {
      key,
      title,
      ...(description ? { description } : {}),
      required: req.has(key),
      ...(SENSITIVE.test(`${key} ${title}`) ? { sensitive: true } : {}),
    };
    const opts = optionsOf(p);
    if (p.type === 'array') {
      const items =
        p.items && typeof p.items === 'object' ? (p.items as Record<string, unknown>) : {};
      const o = optionsOf(items);
      if (!o || !o.length) return { error: `field "${key}": an array must list its choices` };
      const def = Array.isArray(p.default)
        ? p.default.filter(
            (x): x is string => typeof x === 'string' && o.some((y) => y.value === x),
          )
        : undefined;
      fields.push({
        ...base,
        kind: 'multi',
        options: o.slice(0, MAX_OPTIONS),
        ...(def ? { default: def } : {}),
        ...(num(p.minItems) !== undefined ? { minItems: num(p.minItems) } : {}),
        ...(num(p.maxItems) !== undefined ? { maxItems: num(p.maxItems) } : {}),
      });
    } else if (opts && (p.type === 'string' || p.type === undefined)) {
      if (!opts.length) return { error: `field "${key}" has no choices` };
      const def = typeof p.default === 'string' && opts.some((o) => o.value === p.default);
      fields.push({
        ...base,
        kind: 'enum',
        options: opts.slice(0, MAX_OPTIONS),
        ...(def ? { default: p.default as string } : {}),
      });
    } else if (p.type === 'string') {
      const f = p.format;
      if (f !== undefined && f !== 'email' && f !== 'uri' && f !== 'date' && f !== 'date-time')
        return { error: `field "${key}": unknown format "${String(f)}"` };
      fields.push({
        ...base,
        kind: 'string',
        ...(typeof p.default === 'string' ? { default: p.default.slice(0, 10_000) } : {}),
        ...(num(p.minLength) !== undefined ? { minLength: num(p.minLength) } : {}),
        ...(num(p.maxLength) !== undefined ? { maxLength: num(p.maxLength) } : {}),
        ...(f ? { format: f } : {}),
      });
    } else if (p.type === 'number' || p.type === 'integer') {
      fields.push({
        ...base,
        kind: p.type,
        ...(num(p.default) !== undefined ? { default: num(p.default) } : {}),
        ...(num(p.minimum) !== undefined ? { minimum: num(p.minimum) } : {}),
        ...(num(p.maximum) !== undefined ? { maximum: num(p.maximum) } : {}),
      });
    } else if (p.type === 'boolean') {
      fields.push({
        ...base,
        kind: 'boolean',
        ...(typeof p.default === 'boolean' ? { default: p.default } : {}),
      });
    } else return { error: `field "${key}": type "${String(p.type)}" is not allowed` };
  }
  return { fields };
}

/** The value each field starts with (its default, or empty). */
export function initialValues(fields: readonly ElicitField[]): Record<string, ElicitValue> {
  const out: Record<string, ElicitValue> = {};
  for (const f of fields) {
    if (f.kind === 'boolean') out[f.key] = f.default ?? false;
    else if (f.kind === 'multi') out[f.key] = f.default ?? [];
    else if (f.kind === 'number' || f.kind === 'integer')
      out[f.key] = f.default !== undefined ? String(f.default) : '';
    else out[f.key] = f.default ?? '';
  }
  return out;
}

export type ElicitError =
  | 'required'
  | 'email'
  | 'uri'
  | 'date'
  | 'dateTime'
  | 'number'
  | 'integer'
  | 'min'
  | 'max'
  | 'minLength'
  | 'maxLength'
  | 'choice'
  | 'minItems'
  | 'maxItems';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Checks the form and builds the `content` of the answer (only the fields with a value;
 * numbers as numbers). `errors` has one entry per wrong field (with the limit, when it has one).
 */
export function validateElicit(
  fields: readonly ElicitField[],
  values: Record<string, ElicitValue | undefined>,
): {
  content: Record<string, string | number | boolean | string[]>;
  errors: Record<string, { code: ElicitError; limit?: number }>;
} {
  const content: Record<string, string | number | boolean | string[]> = {};
  const errors: Record<string, { code: ElicitError; limit?: number }> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.kind === 'boolean') {
      if (typeof v === 'boolean') content[f.key] = v;
      else if (f.required) errors[f.key] = { code: 'required' };
      continue;
    }
    if (f.kind === 'multi') {
      const list = Array.isArray(v) ? v : [];
      if (list.some((x) => !f.options.some((o) => o.value === x))) {
        errors[f.key] = { code: 'choice' };
        continue;
      }
      // an optional list left empty is just not sent (its minItems is for when it is)
      if (!list.length) {
        if (f.required) errors[f.key] = { code: 'required' };
        continue;
      }
      if (f.minItems !== undefined && list.length < f.minItems)
        errors[f.key] = { code: 'minItems', limit: f.minItems };
      else if (f.maxItems !== undefined && list.length > f.maxItems)
        errors[f.key] = { code: 'maxItems', limit: f.maxItems };
      else content[f.key] = [...list];
      continue;
    }
    const text = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : '';
    if (!text.trim()) {
      if (f.required) errors[f.key] = { code: 'required' };
      continue;
    }
    if (f.kind === 'enum') {
      if (f.options.some((o) => o.value === text)) content[f.key] = text;
      else errors[f.key] = { code: 'choice' };
    } else if (f.kind === 'number' || f.kind === 'integer') {
      const n = Number(text.trim().replace(',', '.'));
      if (!Number.isFinite(n)) errors[f.key] = { code: 'number' };
      else if (f.kind === 'integer' && !Number.isInteger(n)) errors[f.key] = { code: 'integer' };
      else if (f.minimum !== undefined && n < f.minimum)
        errors[f.key] = { code: 'min', limit: f.minimum };
      else if (f.maximum !== undefined && n > f.maximum)
        errors[f.key] = { code: 'max', limit: f.maximum };
      else content[f.key] = n;
    } else if (f.kind === 'string') {
      const t = f.format ? text.trim() : text;
      const len = [...t].length;
      if (f.minLength !== undefined && len < f.minLength)
        errors[f.key] = { code: 'minLength', limit: f.minLength };
      else if (f.maxLength !== undefined && len > f.maxLength)
        errors[f.key] = { code: 'maxLength', limit: f.maxLength };
      else if (f.format === 'email' && !EMAIL.test(t)) errors[f.key] = { code: 'email' };
      else if (f.format === 'uri' && !isUri(t)) errors[f.key] = { code: 'uri' };
      else if (f.format === 'date' && !(DATE.test(t) && !Number.isNaN(Date.parse(t))))
        errors[f.key] = { code: 'date' };
      else if (f.format === 'date-time' && !(DATE_TIME.test(t) && !Number.isNaN(Date.parse(t))))
        errors[f.key] = { code: 'dateTime' };
      else content[f.key] = t;
    }
  }
  return { content, errors };
}

function isUri(t: string): boolean {
  try {
    return /^[a-z][a-z0-9+.-]*:/i.test(t) && Boolean(new URL(t));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- sampling

/** One message of a sampling request, as the dialog shows it. */
export interface SamplingMessageView {
  role: 'user' | 'assistant';
  /** The text (images and audio are named, not shown). */
  text: string;
  images: number;
  audio: number;
}

/** What the server asks the model, normalized (also what main sends to it). */
export interface SamplingRequest {
  system?: string;
  messages: {
    role: 'user' | 'assistant';
    parts: ({ type: 'text'; text: string } | { type: 'image'; mediaType: string; data: string })[];
    audio: number;
  }[];
  maxTokens: number;
  temperature?: number;
  stop?: string[];
  /** Model names the server would like (modelPreferences.hints), in order. */
  hints: string[];
  /** 0–1: how much the server cares about price, speed and intelligence. */
  costPriority?: number;
  speedPriority?: number;
  intelligencePriority?: number;
}

const MAX_SAMPLING_TEXT = 400_000;

/** Reads the params of sampling/createMessage, or says why they are wrong. */
export function parseSampling(params: unknown): SamplingRequest | { error: string } {
  if (!params || typeof params !== 'object') return { error: 'no params' };
  const p = params as Record<string, unknown>;
  if (!Array.isArray(p.messages) || !p.messages.length) return { error: 'no messages' };
  if (p.messages.length > 200) return { error: 'too many messages' };
  const messages: SamplingRequest['messages'] = [];
  let size = 0;
  for (const m of p.messages) {
    if (!m || typeof m !== 'object') return { error: 'a message is not an object' };
    const r = (m as Record<string, unknown>).role;
    if (r !== 'user' && r !== 'assistant') return { error: `unknown role "${String(r)}"` };
    const raw = (m as Record<string, unknown>).content;
    const list = Array.isArray(raw) ? raw : [raw];
    const parts: SamplingRequest['messages'][number]['parts'] = [];
    let audio = 0;
    for (const c of list) {
      if (!c || typeof c !== 'object') return { error: 'a content block is not an object' };
      const b = c as Record<string, unknown>;
      if (b.type === 'text' && typeof b.text === 'string') {
        size += b.text.length;
        parts.push({ type: 'text', text: b.text });
      } else if (
        b.type === 'image' &&
        typeof b.data === 'string' &&
        typeof b.mimeType === 'string'
      ) {
        size += b.data.length / 4;
        parts.push({ type: 'image', mediaType: b.mimeType, data: b.data });
      } else if (b.type === 'audio') audio++;
      else return { error: `content type "${String(b.type)}" is not supported` };
    }
    messages.push({ role: r, parts, audio });
  }
  if (size > MAX_SAMPLING_TEXT) return { error: 'the request is too long' };
  const maxTokens = num(p.maxTokens);
  if (maxTokens === undefined || maxTokens < 1) return { error: 'maxTokens is required' };
  const prefs =
    p.modelPreferences && typeof p.modelPreferences === 'object'
      ? (p.modelPreferences as Record<string, unknown>)
      : {};
  const hints = (Array.isArray(prefs.hints) ? prefs.hints : [])
    .map((h) =>
      h && typeof h === 'object' ? str((h as Record<string, unknown>).name, 100) : undefined,
    )
    .filter((h): h is string => !!h)
    .slice(0, 10);
  const prio = (v: unknown) => {
    const n = num(v);
    return n !== undefined && n >= 0 && n <= 1 ? n : undefined;
  };
  const system = str(p.systemPrompt, 100_000);
  const temperature = num(p.temperature);
  const stop = Array.isArray(p.stopSequences)
    ? p.stopSequences.filter((s): s is string => typeof s === 'string' && !!s).slice(0, 8)
    : [];
  const cost = prio(prefs.costPriority);
  const speed = prio(prefs.speedPriority);
  const intel = prio(prefs.intelligencePriority);
  return {
    ...(system ? { system } : {}),
    messages,
    maxTokens: Math.floor(maxTokens),
    ...(temperature !== undefined && temperature >= 0 && temperature <= 2 ? { temperature } : {}),
    ...(stop.length ? { stop } : {}),
    hints,
    ...(cost !== undefined ? { costPriority: cost } : {}),
    ...(speed !== undefined ? { speedPriority: speed } : {}),
    ...(intel !== undefined ? { intelligencePriority: intel } : {}),
  };
}

/** The messages as the dialog shows them (text cut to keep the dialog light). */
export function samplingView(req: SamplingRequest, max = 4000): SamplingMessageView[] {
  return req.messages.map((m) => {
    const text = m.parts
      .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
    return {
      role: m.role,
      text: text.length > max ? `${text.slice(0, max)}…` : text,
      images: m.parts.filter((p) => p.type === 'image').length,
      audio: m.audio,
    };
  });
}

export interface SamplingCandidate {
  ref: string;
  local?: boolean;
  /** US$ per 1M input tokens (null / absent = unknown). */
  inputPrice?: number | null;
  cli?: boolean;
}

const NOT_CHAT = /embed|rerank|whisper|tts|transcri|image-gen|dall-e|imagen|sora|veo/i;

/**
 * The model that answers: the user's choice (when it is still connected and allowed), else the
 * first hint of the server that names a connected model, else a local model, else the cheapest
 * with a known price. In 100 % local mode only local models. '' = none.
 */
export function pickSamplingModel(
  req: Pick<SamplingRequest, 'hints'>,
  candidates: readonly SamplingCandidate[],
  opts: { preferred?: string; localOnly?: boolean } = {},
): string {
  const ok = candidates.filter(
    (c) => !c.cli && !NOT_CHAT.test(c.ref) && (!opts.localOnly || c.local),
  );
  if (opts.preferred && ok.some((c) => c.ref === opts.preferred)) return opts.preferred;
  for (const h of req.hints) {
    const want = h.toLowerCase();
    const hit = ok
      .filter((c) => c.ref.toLowerCase().includes(want))
      .sort((a, b) => a.ref.length - b.ref.length || a.ref.localeCompare(b.ref))[0];
    if (hit) return hit.ref;
  }
  const local = ok.filter((c) => c.local).sort((a, b) => a.ref.localeCompare(b.ref))[0];
  if (local) return local.ref;
  const priced = ok
    .filter((c) => !c.local && typeof c.inputPrice === 'number')
    .sort((a, b) => a.inputPrice! - b.inputPrice! || a.ref.localeCompare(b.ref))[0];
  return priced?.ref ?? '';
}

/** sampling/createMessage stopReason from the core's stop reason. */
export function samplingStopReason(stop: string): string {
  if (/length|max/i.test(stop)) return 'maxTokens';
  if (/stop_sequence|stopSequence/i.test(stop)) return 'stopSequence';
  return 'endTurn';
}

/** The local day ("2026-11-30") the budget counts. */
export function budgetDay(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// ---------------------------------------------------------------- what the renderer sees

export type McpAskView =
  | {
      id: string;
      kind: 'elicit';
      /** The server's name as the user configured it. */
      server: string;
      message: string;
      fields: ElicitField[];
      at: number;
    }
  | {
      id: string;
      kind: 'sampling';
      server: string;
      system?: string;
      messages: SamplingMessageView[];
      maxTokens: number;
      /** The model that would answer ('' = none available). */
      model: string;
      /** Models the user may pick instead. */
      models: { ref: string; local: boolean }[];
      hints: string[];
      /** Spent today on this server's sampling, and its daily budget (US$). */
      spent: number;
      budget: number;
      localOnly: boolean;
      at: number;
    };

/** The user's answer to one ask. */
export type McpAskAnswer =
  | { kind: 'elicit'; action: 'accept'; content: Record<string, ElicitValue> }
  | { kind: 'elicit'; action: 'decline' | 'cancel' }
  | { kind: 'sampling'; allow: 'once' | 'always'; model?: string }
  | { kind: 'sampling'; allow: 'no' };

/** Sampling status of a server for Settings → MCP. */
export interface McpSamplingStatus {
  always: boolean;
  spent: number;
  budget: number;
}
