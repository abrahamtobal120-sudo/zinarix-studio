import { OmniError } from '@omni/shared';
import { resolveBaseUrl, type OmniCore, type OmniEvent } from '@omni/core';
import { redact } from '@omni/security';
import type { DevRequestView } from '../shared/api.js';

/**
 * Requests to AI providers seen by the developer panel (Rediseño F7.4.5, "Peticiones de IA").
 *
 * A queue in memory of the last MAX_REQUESTS requests; nothing is written to disk and nothing
 * leaves the PC. Each entry keeps **only** the closed list REQUEST_FIELDS (rule 3 of Fase 7): no
 * headers, no request or response body, no messages, no keys and no URL (only its host name).
 * `record` does nothing unless developer mode is on, read on every call through the gate that
 * DevTools sets (until then the gate is closed, so nothing is kept by default).
 */

export const MAX_REQUESTS = 200;
/** errorKind is cut to this many characters (after redact). */
export const ERROR_KIND_MAX = 200;

/** The 17 fields an entry has, and no others. */
export const REQUEST_FIELDS = [
  'id',
  'startedAt',
  'provider',
  'model',
  'role',
  'host',
  'status',
  'errorKind',
  'durationMs',
  'firstTokenMs',
  'inputTokens',
  'outputTokens',
  'cachedTokens',
  'costUsd',
  'streamed',
  'toolCalls',
  'retries',
] as const satisfies readonly (keyof DevRequestView)[];

// Compile-time check that the list covers every field of DevRequestView.
type Missing = Exclude<keyof DevRequestView, (typeof REQUEST_FIELDS)[number]>;
const _complete: Missing extends never ? true : Missing = true;
void _complete;

let gate: () => boolean = () => false;
const queue: DevRequestView[] = [];
let seq = 0;

/** DevTools lends `prefs().devMode` (read on every call, never cached). */
export function setRequestsGate(devMode: () => boolean): void {
  gate = devMode;
}

/** Host name of a URL: no scheme, port, path, query or user info. '' when it is not a URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.slice(0, 253);
  } catch {
    return '';
  }
}

const ROLES = ['chat', 'agent', 'edit'] as const;
/** A text field, through redact before it is cut (half a key would no longer be found; rule 2). */
const text = (v: unknown, max = 200) => (typeof v === 'string' ? redact(v).slice(0, max) : '');
const count = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
const ms = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;

/**
 * Copies the allowed fields of `entry` into a new object, checking each one. Whatever else it
 * carries (headers, apiKey, body, url…) is never read.
 */
export function pickEntry(entry: Partial<Record<keyof DevRequestView, unknown>>): DevRequestView {
  const status = entry.status;
  const err = entry.errorKind;
  const host = text(entry.host, 2048);
  return {
    id: text(entry.id, 64) || `r${++seq}`,
    startedAt: ms(entry.startedAt) ?? Date.now(),
    provider: text(entry.provider, 80),
    model: text(entry.model, 200),
    role: ROLES.includes(entry.role as never) ? (entry.role as DevRequestView['role']) : 'chat',
    // Only a host name: a full URL is cut down to its host.
    host: host.includes('/') || host.includes('?') ? hostOf(host) : host.slice(0, 253),
    status:
      typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : 'error',
    errorKind: err == null || err === '' ? null : redact(String(err)).slice(0, ERROR_KIND_MAX),
    durationMs: ms(entry.durationMs) ?? 0,
    firstTokenMs: ms(entry.firstTokenMs),
    inputTokens: count(entry.inputTokens),
    outputTokens: count(entry.outputTokens),
    cachedTokens: count(entry.cachedTokens),
    costUsd:
      typeof entry.costUsd === 'number' && Number.isFinite(entry.costUsd) && entry.costUsd > 0
        ? entry.costUsd
        : 0,
    streamed: entry.streamed === true,
    toolCalls: count(entry.toolCalls),
    retries: count(entry.retries),
  };
}

/** Keeps one request (only with developer mode on). */
export function record(entry: Partial<Record<keyof DevRequestView, unknown>>): void {
  if (!gate()) return;
  queue.push(pickEntry(entry));
  if (queue.length > MAX_REQUESTS) queue.splice(0, queue.length - MAX_REQUESTS);
}

/** The requests kept, oldest first (copies). */
export function list(): DevRequestView[] {
  return queue.map((e) => ({ ...e }));
}

export function clear(): void {
  queue.length = 0;
}

/** chat, agent or edit (inline edit and autocomplete); other roles count as chat. */
function roleOf(role: string | undefined): DevRequestView['role'] {
  if (role === 'agent') return 'agent';
  if (role === 'inline' || role === 'autocomplete') return 'edit';
  return 'chat';
}

/** The class of a failure: the error code (never its message, which may quote a URL). */
function errorKindOf(e: unknown): string {
  if (e instanceof OmniError) return e.code;
  if (e instanceof Error) return e.name === 'AbortError' ? 'aborted' : e.name || 'Error';
  return 'unknown';
}

type StreamFn = OmniCore['stream'];

/**
 * `core.stream` wrapped so every request (chat, agent, inline edit, titles…, also through
 * core.complete) is recorded when it ends, well or badly. The events pass through untouched
 * and in order; with developer mode off at the start it is the plain stream.
 */
export function recordedStream(core: OmniCore): StreamFn {
  const stream: StreamFn = core.stream.bind(core);
  const hostFor = (provider: string): string => {
    try {
      const cfg = core.config.providers[provider];
      return hostOf(resolveBaseUrl(core.provider(provider), cfg?.params ?? {}, cfg?.baseUrl));
    } catch {
      return '';
    }
  };
  return async function* recorded(req, signal): AsyncGenerator<OmniEvent> {
    if (!gate()) {
      yield* stream(req, signal);
      return;
    }
    const startedAt = Date.now();
    const t0 = performance.now();
    const [p0, ...m0] = (req.model ?? '').split('/');
    let provider = m0.length ? (p0 ?? '') : '';
    let model = m0.join('/');
    let starts = 0;
    let firstTokenMs: number | null = null;
    let chunks = 0;
    const tools = new Set<string>();
    let usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    let costUsd = 0;
    let finished = false;
    let status: number | 'error' = 'error';
    let errorKind: string | null = null;
    try {
      for await (const ev of stream(req, signal)) {
        switch (ev.type) {
          case 'start':
            starts++;
            provider = ev.provider;
            model = ev.model;
            break;
          case 'text':
          case 'reasoning':
          case 'tool_call':
            if (firstTokenMs === null) firstTokenMs = performance.now() - t0;
            chunks++;
            if (ev.type === 'tool_call') tools.add(ev.id || ev.name);
            break;
          case 'usage':
            usage = {
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens,
              cachedTokens: ev.cachedTokens ?? 0,
            };
            break;
          case 'cost':
            finished = true;
            costUsd = ev.usd ?? 0;
            usage = { ...usage, inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
            break;
          case 'error':
            errorKind = ev.code;
            break;
        }
        yield ev;
      }
      if (finished && !errorKind) status = 200;
      else errorKind ??= signal.aborted ? 'aborted' : 'incomplete';
    } catch (e) {
      errorKind = signal.aborted ? 'aborted' : errorKindOf(e);
      if (e instanceof OmniError && e.status) status = e.status;
      throw e;
    } finally {
      // The consumer stopped early (break / return()): neither branch above ran.
      if (!finished && errorKind === null) errorKind = 'aborted';
      try {
        record({
          startedAt,
          provider,
          model,
          role: roleOf(req.role),
          host: hostFor(provider),
          status,
          errorKind,
          durationMs: performance.now() - t0,
          firstTokenMs,
          ...usage,
          costUsd,
          // The answer arrived as stream deltas (text, reasoning or tool calls), not in one block.
          streamed: chunks > 0,
          toolCalls: tools.size,
          retries: Math.max(0, starts - 1),
        });
      } catch {
        // The panel must never break a request.
      }
    }
  };
}
