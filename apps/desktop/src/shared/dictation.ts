/**
 * 3.1a: voice dictation into the chat box. Pure parts shared by the renderer (recording) and
 * main (transcription), so they can be tested without a microphone:
 * - 16 kHz mono 16-bit WAV encoding (what whisper.cpp reads directly and providers accept),
 * - reading a WAV header back (main checks what the renderer sent),
 * - cleaning a transcript (whisper's "[BLANK_AUDIO]", "(música)"…),
 * - inserting the text at the caret of the box,
 * - choosing an engine (local whisper first, a provider only when allowed).
 */

/** Sample rate every dictation is sent at. */
export const DICTATION_RATE = 16_000;
/** Longest dictation (seconds); the recorder stops by itself here. */
export const DICTATION_MAX_SECONDS = 300;
/** Shortest recording worth sending (seconds): a tap of the key is not a dictation. */
export const DICTATION_MIN_SECONDS = 0.3;
/** Largest WAV main accepts (5 min of 16 kHz mono 16-bit + header). */
export const DICTATION_MAX_BYTES = 44 + DICTATION_MAX_SECONDS * DICTATION_RATE * 2;

export type DictationEngineId = 'local' | 'openai' | 'groq';

export interface DictationEngine {
  id: DictationEngineId;
  label: string;
  ready: boolean;
  /** The audio is uploaded to a provider. */
  cloud: boolean;
  note: string;
}

export interface DictationResult {
  text: string;
  /** Engine that answered, e.g. "whisper.cpp" or "openai/whisper-1". */
  engine: string;
  /** Seconds of audio. */
  seconds: number;
  /** 3.1b: project words given to the engine as a hint (0 = none). */
  terms?: number;
}

/** Mixes channels down to one (average). */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]!;
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] = out[i]! + c[i]! / channels.length;
  return out;
}

/**
 * Linear resampling with a box average when going down (enough for speech; OfflineAudioContext
 * does better in the renderer, this is the fallback and what the tests use).
 */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to || samples.length === 0) return samples;
  const ratio = from / to;
  const n = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const start = i * ratio;
    const end = Math.min(samples.length, start + Math.max(1, ratio));
    let sum = 0;
    let count = 0;
    for (let j = Math.floor(start); j < end; j++) {
      sum += samples[j]!;
      count++;
    }
    out[i] = count ? sum / count : 0;
  }
  return out;
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, rate = DICTATION_RATE): Uint8Array {
  const data = samples.length * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export interface WavInfo {
  rate: number;
  channels: number;
  bits: number;
  /** Byte offset and length of the samples. */
  dataOffset: number;
  dataLength: number;
  seconds: number;
}

/** Reads a PCM WAV header (walks the chunks, so LIST / fact chunks are fine). Throws if not PCM. */
export function parseWav(bytes: Uint8Array): WavInfo {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE')
    throw new Error('El audio no es un WAV.');
  let o = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') {
      fmt = {
        format: v.getUint16(o + 8, true),
        channels: v.getUint16(o + 10, true),
        rate: v.getUint32(o + 12, true),
        bits: v.getUint16(o + 22, true),
      };
    } else if (id === 'data') {
      if (!fmt) break;
      if ((fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.bits !== 16)
        throw new Error('El WAV debe ser PCM de 16 bits.');
      if (fmt.rate < 8000 || fmt.rate > 48_000 || fmt.channels < 1 || fmt.channels > 2)
        throw new Error('Formato de audio no admitido.');
      const dataLength = Math.min(size, bytes.length - (o + 8));
      return {
        rate: fmt.rate,
        channels: fmt.channels,
        bits: fmt.bits,
        dataOffset: o + 8,
        dataLength,
        seconds: dataLength / (fmt.rate * fmt.channels * 2),
      };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('El WAV no tiene audio.');
}

/** Loudest sample of a 16-bit WAV, 0…1 (to tell silence apart without sending it). */
export function wavPeak(bytes: Uint8Array): number {
  const info = parseWav(bytes);
  const v = new DataView(bytes.buffer, bytes.byteOffset + info.dataOffset, info.dataLength);
  let peak = 0;
  for (let i = 0; i + 1 < info.dataLength; i += 2)
    peak = Math.max(peak, Math.abs(v.getInt16(i, true)));
  return peak / 0x8000;
}

/** Below this peak the recording is treated as silence (nothing is sent). */
export const SILENCE_PEAK = 0.01;

/**
 * Whisper's non-speech marks and filler it invents on silence: "[BLANK_AUDIO]", "[Música]",
 * "(risas)", "♪"… Removes them, joins the lines and squeezes spaces.
 */
export function cleanDictation(text: string): string {
  const out = text
    .replace(/\[[^\]\n]{0,40}\]/g, ' ')
    .replace(
      /\((?:m[uú]sica|music|risas?|laughs?|aplausos|applause|silencio|silence|inaudible|ruido|noise)[^)\n]{0,20}\)/gi,
      ' ',
    )
    .replace(/[♪♫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Phrases whisper is known to make up on silence (whole result only).
  if (
    /^(?:gracias(?: por ver(?: el video)?)?|subt[ií]tulos? (?:realizados? )?por .*|thanks? for watching!?|thank you\.?)[.!]?$/i.test(
      out,
    )
  )
    return '';
  return out;
}

/**
 * Puts dictated text at the caret (replacing a selection) with a space on each side when the
 * neighbours are not spaces. Returns the new value and where the caret goes.
 */
export function insertDictation(
  value: string,
  start: number,
  end: number,
  text: string,
): { value: string; caret: number } {
  const s = Math.max(0, Math.min(start, value.length));
  const e = Math.max(s, Math.min(end, value.length));
  const t = text.trim();
  if (!t) return { value, caret: e };
  const before = value.slice(0, s);
  const after = value.slice(e);
  const lead = before && !/\s$/.test(before) ? ' ' : '';
  const trail = after && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  const ins = lead + t + trail;
  return { value: before + ins + after, caret: before.length + lead.length + t.length };
}

/**
 * Which engine to use: the one asked for when it is ready (and allowed), else whisper.cpp on
 * this machine, else a connected provider. In 100 % local mode providers are never used.
 */
export function pickDictationEngine(
  engines: DictationEngine[],
  want: DictationEngineId | 'auto',
  localOnly: boolean,
): DictationEngine | null {
  const usable = engines.filter((e) => e.ready && !(localOnly && e.cloud));
  if (want !== 'auto') {
    const asked = usable.find((e) => e.id === want);
    if (asked) return asked;
  }
  return usable.find((e) => !e.cloud) ?? usable[0] ?? null;
}

/** Two-letter language code for the engines from a UI language like "es" or "en-US". */
export function dictationLang(lang: string | undefined): string | undefined {
  const m = /^([a-z]{2,3})(?:[-_]|$)/i.exec(lang ?? '');
  return m ? m[1]!.toLowerCase() : undefined;
}

// ---------------- 3.1b: project words as a hint ----------------

/**
 * Longest hint (characters). whisper keeps at most 224 tokens of prompt (half its text context)
 * and so does the OpenAI API; identifiers cost about 3 characters per token, so 600 stays under.
 */
export const DICTATION_PROMPT_CHARS = 600;
/** Words the renderer may send along (identifiers of the selection of Ctrl+K…). */
export const DICTATION_MAX_WORDS = 60;

/** What the hint is built from: the repo map files (ranked) and the file being edited. */
export interface HintFile {
  path: string;
  symbols: { name: string }[];
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
/** Keywords of common languages: whisper does not need them and they would take the budget. */
const KEYWORDS = new Set(
  (
    'export import return function default extends implements interface private public ' +
    'protected static typeof instanceof string number boolean object symbol bigint unknown ' +
    'undefined require module package struct switch continue finally delete yield lambda ' +
    'global nonlocal assert except unsafe mutable override virtual readonly declare ' +
    'namespace abstract internal sealed include define ifndef endif unsigned signed double ' +
    'float select having insert update values elseif elsif unless rescue ensure begin ' +
    'class const async await while break throw catch print self this super'
  ).split(' '),
);

/**
 * A word worth hinting: whisper writes plain words well, so it is a name it would get wrong
 * (camelCase, PascalCase, snake_case, digits, an acronym) or a long lowercase one. Very short
 * names and dunder names are left out.
 */
export function isHintWord(w: string): boolean {
  if (w.length < 3 || w.length > 48 || !IDENT.test(w)) return false;
  if (/^__\w+__$/.test(w) || /^_+$/.test(w)) return false;
  if (KEYWORDS.has(w)) return false;
  if (/[A-Z]/.test(w.slice(1)) || /[_\d$]/.test(w) || /^[A-Z]/.test(w)) return true;
  return w.length >= 6;
}

/** Identifiers of a piece of code worth hinting (most repeated first), for the selection of Ctrl+K. */
export function identifiersIn(code: string, max = 30): string[] {
  const count = new Map<string, number>();
  // Strings hold words, not names: a rough skip is enough for a hint.
  const bare = code.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, ' ');
  for (const m of bare.matchAll(/[A-Za-z_$][\w$]*/g)) {
    const w = m[0];
    if (isHintWord(w)) count.set(w, (count.get(w) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([w]) => w);
}

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop() ?? p;

/** Same file written two ways (absolute, relative, "@root/…", back slashes). */
export function samePath(a: string, b: string): boolean {
  const n = (p: string) =>
    p
      .replace(/\\/g, '/')
      .replace(/^@[^/]+\//, '')
      .toLowerCase();
  const x = n(a);
  const y = n(b);
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

/**
 * The words of the hint, in order of importance: words sent by the renderer (the selection of
 * Ctrl+K), the name and the symbols of the file being edited, then the symbols and names of the
 * project's most imported files (repo map order). No repeats, cut to the budget.
 */
export function projectTerms(
  files: HintFile[],
  opts: { focus?: string; words?: string[]; maxChars?: number } = {},
): string[] {
  const max = opts.maxChars ?? DICTATION_PROMPT_CHARS;
  const out: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  const add = (w: string): boolean => {
    const k = w.toLowerCase();
    if (seen.has(k)) return true;
    const cost = w.length + 2;
    if (used + cost > max) return false;
    seen.add(k);
    out.push(w);
    used += cost;
    return true;
  };
  const fileName = (p: string) => {
    const name = baseName(p);
    return /^[\w.$-]{3,60}$/.test(name) ? name : null;
  };
  for (const w of (opts.words ?? []).slice(0, DICTATION_MAX_WORDS))
    if (isHintWord(w) && !add(w)) return out;
  const focus = opts.focus ? files.find((f) => samePath(f.path, opts.focus!)) : undefined;
  if (opts.focus) {
    const name = fileName(opts.focus);
    if (name && !add(name)) return out;
  }
  if (focus) for (const s of focus.symbols) if (isHintWord(s.name) && !add(s.name)) return out;
  // Then the rest of the project: one round of symbols per file (so one huge file does not
  // take the whole budget), then the file names.
  const rest = files.filter((f) => f !== focus);
  for (let round = 0; round < 4; round++)
    for (const f of rest) {
      const s = f.symbols.filter((x) => isHintWord(x.name))[round];
      if (s && !add(s.name)) return out;
    }
  for (const f of rest) {
    const name = fileName(f.path);
    if (name && !add(name)) return out;
  }
  return out;
}

/**
 * The prompt the engine gets (whisper's initial prompt / the API's "prompt"): a short sentence
 * with the words. whisper copies the spelling of what it saw before, so the names come out
 * written like in the code.
 */
export function dictationPrompt(terms: string[], lang?: string): string {
  if (!terms.length) return '';
  const head = dictationLang(lang) === 'en' ? 'Project vocabulary' : 'Vocabulario del proyecto';
  return `${head}: ${terms.join(', ')}.`;
}

// ---------------- 3.1b: dictating a comment in the editor ----------------

export interface CommentSyntax {
  line?: string;
  block?: [string, string];
}

const LINE_SLASH = new Set([
  'javascript',
  'typescript',
  'javascriptreact',
  'typescriptreact',
  'java',
  'c',
  'cpp',
  'csharp',
  'go',
  'rust',
  'swift',
  'kotlin',
  'scala',
  'php',
  'dart',
  'scss',
  'less',
  'fsharp',
  'objective-c',
  'groovy',
  'jsonc',
  'json5',
  'solidity',
  'glsl',
  'hlsl',
  'wgsl',
  'zig',
  'proto',
  'cuda',
  'hcl',
  'graphql',
]);
const LINE_HASH = new Set([
  'python',
  'shell',
  'shellscript',
  'bash',
  'ruby',
  'perl',
  'r',
  'yaml',
  'toml',
  'dockerfile',
  'powershell',
  'makefile',
  'coffeescript',
  'julia',
  'elixir',
  'gdscript',
  'nim',
  'tcl',
  'cmake',
  'properties',
  'dotenv',
  'ignore',
]);
const LINE_DASH = new Set(['sql', 'lua', 'haskell', 'elm', 'ada', 'mysql', 'pgsql']);
const BLOCK_XML = new Set(['html', 'xml', 'markdown', 'vue', 'svelte', 'astro', 'svg']);

/** How a language writes comments (Monaco language ids); null = plain text, no comment marks. */
export function commentSyntax(languageId: string): CommentSyntax | null {
  const id = languageId.toLowerCase();
  if (LINE_SLASH.has(id)) return { line: '//', block: ['/*', '*/'] };
  if (LINE_HASH.has(id)) return { line: '#' };
  if (LINE_DASH.has(id)) return { line: '--' };
  if (id === 'css') return { block: ['/*', '*/'] };
  if (BLOCK_XML.has(id)) return { block: ['<!--', '-->'] };
  if (id === 'latex' || id === 'tex' || id === 'matlab') return { line: '%' };
  if (id === 'ini' || id === 'clojure' || id === 'scheme') return { line: ';' };
  if (id === 'vb') return { line: "'" };
  if (id === 'bat') return { line: 'REM' };
  return null;
}

/** The cursor is already inside a comment (after "//" outside a string, or in an open block). */
export function caretInComment(lineBefore: string, syntax: CommentSyntax): boolean {
  if (syntax.block) {
    const [open, close] = syntax.block;
    const o = lineBefore.lastIndexOf(open);
    if (o >= 0 && lineBefore.indexOf(close, o + open.length) < 0) return true;
    // A middle line of a /** … */ block.
    if (open === '/*' && /^\*(?!\/)/.test(lineBefore.trimStart())) return true;
  }
  if (syntax.line) {
    let quote: string | null = null;
    for (let i = 0; i < lineBefore.length; i++) {
      const c = lineBefore[i]!;
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = null;
      } else if (lineBefore.startsWith(syntax.line, i)) {
        return true;
      } else if (c === '"' || c === "'" || c === '`') {
        quote = c;
      }
    }
  }
  return false;
}

export type CommentPlacement =
  | { kind: 'insert' }
  | { kind: 'replaceLine'; text: string; caret: number }
  | { kind: 'lineAbove'; text: string };

/**
 * Where a dictated comment goes:
 * - the cursor is in a comment: the words go at the cursor;
 * - the line is empty: it becomes the comment (with the line's indentation);
 * - the line has code: a comment line goes above it, with the same indentation;
 * - a language without comments (plain text): the words go at the cursor.
 * `caret` is the 1-based column where the cursor ends (after the words).
 */
export function commentDictation(
  line: string,
  column: number,
  languageId: string,
  text: string,
): CommentPlacement {
  const t = text.trim();
  const syntax = commentSyntax(languageId);
  if (!syntax || !t) return { kind: 'insert' };
  if (caretInComment(line.slice(0, Math.max(0, column - 1)), syntax)) return { kind: 'insert' };
  const indent = /^\s*/.exec(line)![0];
  const head = `${indent}${syntax.line ?? syntax.block![0]} ${t}`;
  const body = syntax.line ? head : `${head} ${syntax.block![1]}`;
  if (!line.trim()) return { kind: 'replaceLine', text: body, caret: head.length + 1 };
  return { kind: 'lineAbove', text: body };
}
