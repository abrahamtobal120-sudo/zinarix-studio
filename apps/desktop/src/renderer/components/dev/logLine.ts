/**
 * The lines of the live log (Rediseño F7.4.3), read from the JSON lines main/log.ts writes:
 * `{"ts":"…","level":"warn","msg":"[scope] text","data":{…}}`. Pure functions, no React, so the
 * test can check them. The lines arrive already redacted by the main process.
 */

export type LogLevel = 'info' | 'warn' | 'error';
export const LOG_LEVELS: readonly LogLevel[] = ['info', 'warn', 'error'];

/** Lines kept in memory by the view; older ones are dropped. */
export const MAX_LINES = 5000;
/** Lines asked for when the view opens (the channel allows up to 2000). */
export const TAIL_LINES = 1000;

export interface LogEntry {
  /** Unique within the view (keys, ids of the options). */
  id: number;
  /** Local time, "HH:MM:SS.mmm". */
  time: string;
  level: LogLevel;
  /** Where it comes from: the `[scope]` of the message ("main", "renderer:window"…). */
  scope: string;
  /** The message without its scope (may have more lines: a stack). */
  msg: string;
  /** The extra data, as compact JSON ('' when there is none). */
  data: string;
}

let seq = 0;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** "HH:MM:SS.mmm" in local time; the text as it came when it is not a date. */
export function clock(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 12);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** debug and unknown levels count as info (the filter only has three). */
const levelOf = (v: unknown): LogLevel => (v === 'warn' || v === 'error' ? v : 'info');

/** One line of the log file; a line that is not JSON is kept whole as an info message. */
export function parseLine(line: string): LogEntry {
  let ts = '';
  let level: LogLevel = 'info';
  let text = line;
  let data = '';
  try {
    const o = JSON.parse(line) as { ts?: unknown; level?: unknown; msg?: unknown; data?: unknown };
    if (o && typeof o === 'object') {
      ts = typeof o.ts === 'string' ? o.ts : '';
      level = levelOf(o.level);
      text = typeof o.msg === 'string' ? o.msg : JSON.stringify(o.msg ?? '');
      if (o.data !== undefined) data = typeof o.data === 'string' ? o.data : JSON.stringify(o.data);
    }
  } catch {
    // not JSON: shown as it is
  }
  const m = /^\[([^\]\n]{1,80})\] ?/.exec(text);
  return {
    id: ++seq,
    time: ts ? clock(ts) : '',
    level,
    scope: m ? m[1]! : '',
    msg: m ? text.slice(m[0].length) : text,
    data,
  };
}

/** Appends `more` and keeps the last `max` entries. */
export function appendCapped(
  list: readonly LogEntry[],
  more: readonly LogEntry[],
  max = MAX_LINES,
) {
  if (!more.length) return list as LogEntry[];
  const all = list.concat(more);
  return all.length > max ? all.slice(all.length - max) : all;
}

/** The entries of the levels shown whose scope, message or data contain `query`. */
export function filterEntries(
  list: readonly LogEntry[],
  levels: ReadonlySet<LogLevel>,
  query: string,
): LogEntry[] {
  const q = query.trim().toLowerCase();
  return list.filter(
    (e) =>
      levels.has(e.level) &&
      (!q ||
        e.msg.toLowerCase().includes(q) ||
        e.scope.toLowerCase().includes(q) ||
        e.data.toLowerCase().includes(q)),
  );
}

/** The entry as plain text, one line per entry plus its stack lines (for "Copiar selección"). */
export function entryText(e: LogEntry): string {
  const head = [e.time, e.level.toUpperCase(), e.scope ? `[${e.scope}]` : '']
    .filter(Boolean)
    .join(' ');
  return `${head} ${e.msg}${e.data ? ` ${e.data}` : ''}`;
}
