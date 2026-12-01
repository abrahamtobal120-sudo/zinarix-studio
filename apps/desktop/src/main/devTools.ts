import type {
  AboutInfo,
  AppEvent,
  DevBundleOptions,
  DevBundleSection,
  DevBundleResult,
  DevMetricsView,
  DevProcessMetricView,
  DevRequestView,
  DevResetKind,
  DevSimulateKind,
  Prefs,
  ThemeId,
} from '../shared/api.js';
import { DEFAULT_PREFS, DEV_BUNDLE_SECTIONS } from '../shared/api.js';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { cpus, homedir, totalmem } from 'node:os';
import { basename } from 'node:path';
import { redact } from '@omni/security';
import { logDir, logError, logErrorLines, logTailLines, onLogLine } from './log.js';
import { MASK, sanitize } from '../shared/devSanitize.js';
import { SimulatedError } from '../shared/devSimulate.js';
import { clear as clearRequests, list as listRequests, setRequestsGate } from './devRequests.js';

/**
 * What the `dev:*` channels do (developer mode, Fase 7 of the redesign). main.ts registers each
 * channel with handle() and calls the method of the same name; nothing else lives in main.ts, so
 * the tasks that fill the panel (F7.4.x) only edit this file.
 *
 * Two locks, both in the main process: every handle('dev:…') calls `assertDevMode` first, and
 * every method here checks `devMode()` again, so neither a renderer nor a forgotten handler can
 * reach them while the mode is off. Nothing here leaves the PC and nothing is written to disk
 * except the bundle the user saves.
 *
 * No `electron` import: what needs Electron comes in `DevToolsDeps`, so tests run in Node.
 */

export const DEV_MODE_OFF = 'dev mode is off';

/** How deep `redactDeep` goes (sanitize already sums up past its 6th level). */
const REDACT_DEPTH = 32;

/** A copy of a JSON value with every string and key name through `redact`. */
function redactDeep(v: unknown, depth: number): unknown {
  if (typeof v === 'string') return redact(v);
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? null : (v ?? null);
  if (depth >= REDACT_DEPTH) return null;
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>))
    out[redact(k)] = redactDeep(x, depth + 1);
  return out;
}

/** Throws unless developer mode is on (the guard every `dev:*` handler starts with). */
export function assertDevMode(on: boolean | undefined): void {
  if (on !== true) throw new Error(DEV_MODE_OFF);
}

/** What main.ts lends; `W` is its window record. */
export interface DevToolsDeps<W> {
  /** `prefs().devMode`, read on every call (never cached). */
  devMode(): boolean;
  prefs(): Prefs;
  about(): AboutInfo;
  /** Sends an event to that window's renderer (ignored once it is closed). */
  send(w: W, ev: AppEvent): void;
  /** Opens a folder in the system's file manager; resolves with an error text ('' when fine). */
  openFolder?(path: string): Promise<string>;
  /** `app.getAppMetrics()` (F7.4.4). */
  appMetrics?(): AppProcessMetric[];
  /** `process.memoryUsage()` of the main process (lent so tests can fake it). */
  memoryUsage?(): NodeJS.MemoryUsage;
  /** The app's data folder (`app.getPath('userData')`, F7.4.7). */
  dataDir?(): string;
  /** `webContents.openDevTools({ mode: 'detach' })` of that window (F7.4.7). */
  openDevTools?(w: W): void;
  /**
   * `clearCache()` and `clearCodeCaches({})` of that window's session, the app's own one: the
   * built-in browser has a partition of its own and is not touched (F7.4.7).
   */
  clearCache?(w: W): Promise<void>;
  /** Reloads that window (F7.4.7, after the renderer forgot its layout). */
  reload?(w: W): void;
  /** Saves the preferences patch and the theme, and tells every window (F7.4.7). */
  resetUi?(patch: Partial<Prefs>, theme: ThemeId): void;
  /**
   * Runs `fn` outside the current call, so what it throws or rejects reaches the process's
   * `uncaughtException` / `unhandledRejection` handlers (F7.4.8). Default `setImmediate`;
   * tests lend their own so the test runner is not hit.
   */
  later?(fn: () => void): void;
  /** Waits `ms` (F7.4.8, "IPC lento"); tests lend a fake clock. */
  sleep?(ms: number): Promise<void>;
  /** Screens and their scale (F7.4.9, `system` section of the bundle). */
  displays?(): { scale: number }[];
  /** The folders open in every window (F7.4.9): paths inside them leave the bundle. */
  workspaceRoots?(): string[];
  /**
   * The save dialog of the bundle (F7.4.9), on that window, starting at `name`; resolves with
   * the chosen path, or null when the user cancelled.
   */
  saveBundle?(w: W, name: string): Promise<string | null>;
}

/** How long "IPC lento" takes to answer (F7.4.8). */
export const SLOW_IPC_MS = 5000;

/**
 * What "Restablecer preferencias de interfaz" puts back (F7.4.7): the keys of table 0.7 of the
 * redesign plus uiZoom and windowEffects. A closed list: shortcuts, models, keys, accounts,
 * licenses and conversations are not in Prefs or not here. devMode stays on (turning it off
 * would close the panel the user is in; "Desactivar modo desarrollador" does that).
 */
export const UI_RESET_KEYS = [
  'reduceMotion',
  'fontScale',
  'colorVision',
  'followSystemContrast',
  'focusRing',
  'largeTargets',
  'singleKeyShortcuts',
  'announce',
  'captionsDefault',
  'showVersionInStatusBar',
  'flags',
  'uiZoom',
  'windowEffects',
] as const satisfies ReadonlyArray<keyof Prefs>;

/** The theme a reset leaves (the same one main uses when none was saved). */
export const DEFAULT_THEME: ThemeId = 'dark';

/** The patch of `reset('prefs')`: each key of UI_RESET_KEYS at its default value. */
export function uiResetPatch(): Partial<Prefs> {
  const patch: Partial<Record<keyof Prefs, unknown>> = {};
  for (const k of UI_RESET_KEYS) {
    const v = DEFAULT_PREFS[k];
    patch[k] = v && typeof v === 'object' ? structuredClone(v) : v;
  }
  return patch as Partial<Prefs>;
}

/** The part of Electron's `ProcessMetric` that `dev:metrics` reads (no `electron` import here). */
export interface AppProcessMetric {
  pid: number;
  type: string;
  name?: string;
  serviceName?: string;
  cpu: { percentCPUUsage: number };
  /** Kilobytes. */
  memory: { workingSetSize: number };
}

/** Order of the process types in the list: main, renderers, GPU, then the helpers. */
const PROCESS_ORDER = ['Browser', 'Tab', 'GPU'];

/**
 * `app.getAppMetrics()` summed up (F7.4.4): pid, type, name, memory (KB) and CPU (%, one
 * decimal) of each process, main first, then the renderers, the GPU and the helpers.
 */
export function summarizeMetrics(list: readonly AppProcessMetric[]): DevProcessMetricView[] {
  const rank = (type: string) => {
    const i = PROCESS_ORDER.indexOf(type);
    return i < 0 ? PROCESS_ORDER.length : i;
  };
  return list
    .map((m) => {
      const name = (m.serviceName || m.name || '').slice(0, 80);
      return {
        pid: m.pid,
        type: String(m.type).slice(0, 40),
        ...(name ? { name } : {}),
        memoryKb: Math.max(0, Math.round(m.memory?.workingSetSize ?? 0)),
        cpuPercent: Math.max(0, Math.round((m.cpu?.percentCPUUsage ?? 0) * 10) / 10),
      };
    })
    .sort((a, b) => rank(a.type) - rank(b.type) || a.pid - b.pid);
}

// ---------------- diagnostic bundle (F7.4.9) ----------------

/** How many error lines and log lines the bundle keeps. */
export const BUNDLE_ERRORS = 50;
export const BUNDLE_LOG_LINES = 2000;

/** The `system` section: only counts and sizes, nothing that names the user or the PC. */
export interface DevSystemInfo {
  screens: number;
  /** Scale of each screen (1, 1.25, 1.5…). */
  scales: number[];
  /** Bytes. */
  totalMemory: number;
  cores: number;
}

/** The `system` section: screens, their scale, total memory and cores. */
export function systemInfo(displays: readonly { scale: number }[]): DevSystemInfo {
  return {
    screens: displays.length,
    scales: displays.map((d) => d.scale),
    totalMemory: totalmem(),
    cores: cpus().length,
  };
}

/** `zinarix-diagnostico-<fecha>.json`, the date of the day (YYYY-MM-DD). */
export function bundleFileName(now = new Date()): string {
  return `zinarix-diagnostico-${now.toISOString().slice(0, 10)}.json`;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const trimSep = (s: string) => s.replace(/[\\/]+$/, '');

/** A path as a pattern that takes `\` and `/` alike (any number of them). */
function pathPattern(path: string): string {
  return trimSep(path)
    .split(/[\\/]+/)
    .map(escapeRe)
    .join('[\\\\/]+');
}

/** What may follow a folder inside a text: a separator and the rest, up to a space or quote. */
const PATH_TAIL = '([\\\\/][^\\s"\'`<>()[\\]{}|,;]*)?';

/** An e-mail address (step 4 of F7.4.9: no mail in the bundle). */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
export const EMAIL_MASK = '•••@•••';

/**
 * Hides in a text what the bundle never carries (step 4 of F7.4.9) besides keys:
 * - a path inside an open folder keeps only the folder's name: `C:\code\app\src\x.ts:3`
 *   becomes `<app>/…` (and the folder alone `<app>`);
 * - the user's home folder becomes `~` (it carries the user name);
 * - an e-mail address becomes `•••@•••`;
 * - and what `redact` finds (keys, tokens, passwords in URLs…).
 * Paths are matched without regard to case or to `\` versus `/`.
 */
export function scrubText(text: string, roots: readonly string[], home: string): string {
  let out = redact(text);
  // Longest first: a folder inside another open one keeps its own name.
  const sorted = [...new Set(roots.map(trimSep).filter((r) => r.length > 3))].sort(
    (a, b) => b.length - a.length,
  );
  for (const root of sorted) {
    const name = basename(root.replace(/\\/g, '/')) || 'folder';
    const re = new RegExp(pathPattern(root) + PATH_TAIL, 'gi');
    out = out.replace(re, (_m, tail?: string) =>
      tail && tail.length > 1 ? `<${name}>/…` : `<${name}>`,
    );
  }
  const h = trimSep(home);
  if (h.length > 3) out = out.replace(new RegExp(pathPattern(h), 'gi'), '~');
  return out.replace(EMAIL, EMAIL_MASK);
}

/** Every string of a JSON value (keys too) through `scrubText`. */
function scrubDeep(v: unknown, roots: readonly string[], home: string): unknown {
  if (typeof v === 'string') return scrubText(v, roots, home);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, roots, home));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      out[scrubText(k, roots, home)] = scrubDeep(x, roots, home);
    }
    return out;
  }
  return v;
}

/**
 * The value of every `env` object of the preferences (ACP agents, MCP servers…) is hidden,
 * whatever its name: an environment variable is where a key usually lives.
 */
function maskEnv(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(maskEnv);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] =
        /^env$/i.test(k) && x && typeof x === 'object' && !Array.isArray(x)
          ? Object.fromEntries(Object.keys(x).map((name) => [name, MASK]))
          : maskEnv(x);
    }
    return out;
  }
  return v;
}

/** A log line as an object (it is JSON); a line that is not stays as text. */
function parseLine(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return line;
  }
}

/** What the bundle is made of (DevTools gathers it; tests lend their own). */
export interface BundleParts {
  sections: readonly DevBundleSection[];
  /** Include `prefs.keybindings`. */
  keybindings: boolean;
  about: () => unknown;
  prefs: () => Prefs;
  /** Sent by the renderer (layoutStore). */
  layout?: unknown;
  /** Sent by the renderer (the last snapshot of "Rendimiento"). */
  perf?: unknown;
  requests: () => unknown;
  errors: () => string[];
  log: () => string[];
  system: () => DevSystemInfo;
  /** Open folders: paths inside them keep only the folder's name. */
  roots: readonly string[];
  /** The user's home folder: becomes `~`. */
  home: string;
  now?: Date;
}

/**
 * The diagnostic bundle as JSON text (F7.4.9): a header plus the chosen sections, in the order
 * of DEV_BUNDLE_SECTIONS. Every value goes through `sanitize` (secret-named keys hidden, long
 * values cut), then `scrubText` (paths, home, mail and `redact`), and the whole text through
 * `redact` once more right before it is returned (step 2). Conversations, file contents, mail
 * and cookies are never read here; `prefs` drops `keybindings` unless asked, and `flags`
 * (they have their own section).
 */
export function buildBundle(p: BundleParts): string {
  const chosen = new Set(p.sections);
  const sections = DEV_BUNDLE_SECTIONS.filter((s) => chosen.has(s));
  const body: Record<string, unknown> = {
    format: 'zinarix-diagnostic',
    version: 1,
    createdAt: (p.now ?? new Date()).toISOString(),
    sections,
  };
  const read: Record<DevBundleSection, () => unknown> = {
    about: p.about,
    prefs: () => {
      const { keybindings, flags: _flags, ...rest } = p.prefs();
      const out = sanitize(maskEnv(rest)) as Record<string, unknown>;
      // Its name has "key" in it, so sanitize would hide it whole: its entries go one by one.
      if (p.keybindings) out.keybindings = sanitize(keybindings ?? {});
      return out;
    },
    flags: () => p.prefs().flags ?? {},
    layout: () => p.layout ?? null,
    perf: () => p.perf ?? null,
    requests: p.requests,
    errors: () => p.errors().map(parseLine),
    log: () => p.log().map(parseLine),
    system: p.system,
  };
  for (const s of sections) {
    let value: unknown;
    try {
      value = read[s]();
    } catch (e) {
      // A section that cannot be read says so; the others still go.
      value = { error: e instanceof Error ? e.message : String(e) };
    }
    // The log keeps its own count (2000), not the 100 items sanitize cuts a list to.
    body[s] =
      (s === 'log' || s === 'errors') && Array.isArray(value)
        ? value.map((x) => sanitize(x))
        : s === 'prefs'
          ? value // already sanitized, keybindings apart
          : s === 'requests'
            ? // The closed list of F7.4.5 (no headers, bodies or keys): sanitize would hide
              // inputTokens and the other numbers whose names have "token" in them.
              value
            : sanitize(value);
  }
  return redact(JSON.stringify(scrubDeep(body, p.roots, p.home), null, 2));
}

export class DevTools<W> {
  constructor(private readonly deps: DevToolsDeps<W>) {
    // F7.4.5: the requests queue keeps entries only while this says developer mode is on.
    setRequestsGate(() => deps.devMode());
  }

  /** Windows following the log, with the function that stops each one (F7.4.3). */
  private readonly follows = new Map<W, () => void>();

  private guard(): void {
    assertDevMode(this.deps.devMode());
  }

  /** The last `n` lines of the log, redacted (F7.4.3). */
  async logTail(_w: W, n: number): Promise<string[]> {
    this.guard();
    return logTailLines(n);
  }

  /**
   * Starts or stops sending `dev:log` events to the window (F7.4.3). Each event carries one
   * line as log.ts wrote it, after the redactor. Calling it twice with true follows once.
   */
  async logFollow(w: W, on: boolean): Promise<void> {
    this.guard();
    if (!on) return this.unfollow(w);
    if (this.follows.has(w)) return;
    const stop = onLogLine((line) => {
      // Belt and braces: the mode went off without disabled() (it should not happen).
      if (!this.deps.devMode()) return this.unfollow(w);
      this.deps.send(w, { type: 'dev:log', line });
    });
    this.follows.set(w, stop);
  }

  private unfollow(w: W): void {
    this.follows.get(w)?.();
    this.follows.delete(w);
  }

  /** Opens the folder of the log files (F7.4.3, "Abrir carpeta de registros"). */
  async openLogFolder(_w: W): Promise<void> {
    this.guard();
    const dir = logDir();
    if (!dir) throw new Error('the log is not started');
    mkdirSync(dir, { recursive: true });
    const err = (await this.deps.openFolder?.(dir)) ?? '';
    if (err) throw new Error(err);
  }

  /**
   * Memory and CPU of the app's processes and process.memoryUsage() of main (F7.4.4). The
   * panel asks every 2 s while "Rendimiento" is on screen; nothing is kept between calls.
   */
  async metrics(_w: W): Promise<DevMetricsView> {
    this.guard();
    const mem = (this.deps.memoryUsage ?? (() => process.memoryUsage()))();
    return {
      processes: summarizeMetrics(this.deps.appMetrics?.() ?? []),
      main: {
        rss: mem.rss,
        heapTotal: mem.heapTotal,
        heapUsed: mem.heapUsed,
        external: mem.external,
        arrayBuffers: mem.arrayBuffers,
      },
    };
  }

  /**
   * Requests to AI providers kept in memory (F7.4.5), oldest first: only the closed list of
   * fields of devRequests.ts (no headers, bodies, messages, keys or URLs).
   */
  async requests(_w: W): Promise<DevRequestView[]> {
    this.guard();
    // Redacted again on the way out (rule 2): a key registered after the request was kept.
    return listRequests().map((r) => ({
      ...r,
      provider: redact(r.provider),
      model: redact(r.model),
      host: redact(r.host),
    }));
  }

  async requestsClear(_w: W): Promise<void> {
    this.guard();
    clearRequests();
  }

  /** DevTools of the calling window, detached (F7.4.7). */
  async openDevTools(w: W): Promise<void> {
    this.guard();
    if (!this.deps.openDevTools) throw new Error('DevTools are not available');
    this.deps.openDevTools(w);
  }

  /** Opens the app's data folder (F7.4.7, "Abrir carpeta de datos"). */
  async openDataFolder(_w: W): Promise<void> {
    this.guard();
    const dir = this.deps.dataDir?.();
    if (!dir) throw new Error('no data folder');
    const err = (await this.deps.openFolder?.(dir)) ?? '';
    if (err) throw new Error(err);
  }

  /**
   * Back to defaults (F7.4.7), a closed list per kind:
   * - `cache`: HTTP and code caches of the app's session (not the built-in browser's).
   * - `layout`: reloads the window; the renderer forgot `zs.layout` and the sizes before asking.
   * - `prefs`: UI_RESET_KEYS and the theme, nothing else.
   */
  async reset(w: W, what: DevResetKind): Promise<void> {
    this.guard();
    if (what === 'cache') {
      if (!this.deps.clearCache) throw new Error('no cache to clear');
      await this.deps.clearCache(w);
    } else if (what === 'layout') {
      if (!this.deps.reload) throw new Error('cannot reload');
      this.deps.reload(w);
    } else if (what === 'prefs') {
      if (!this.deps.resetUi) throw new Error('cannot save preferences');
      this.deps.resetUi(uiResetPatch(), DEFAULT_THEME);
    } else {
      throw new Error('unknown reset');
    }
  }

  /**
   * A failure of the main process on purpose (F7.4.8). Every one is a SimulatedError, so the
   * log marks it `simulated` (main.ts's process handlers use simulatedScope):
   * - `main-error`: an exception nobody catches, thrown after this call answers;
   * - `main-rejection`: a promise rejected with nobody listening;
   * - `slow-ipc`: this call answers after SLOW_IPC_MS;
   * - `ipc-error`: this call fails (logged here: handle() does not log what it throws).
   */
  async simulate(_w: W, kind: DevSimulateKind): Promise<void> {
    this.guard();
    const later = this.deps.later ?? ((fn: () => void) => void setImmediate(fn));
    if (kind === 'main-error') {
      later(() => {
        throw new SimulatedError('uncaught exception in the main process');
      });
    } else if (kind === 'main-rejection') {
      later(() => {
        void Promise.reject(new SimulatedError('unhandled rejection in the main process'));
      });
    } else if (kind === 'slow-ipc') {
      await (this.deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(SLOW_IPC_MS);
    } else if (kind === 'ipc-error') {
      const err = new SimulatedError('the IPC call failed');
      logError('main:ipc:simulated', err);
      throw err;
    } else {
      throw new Error('unknown simulation');
    }
  }

  /**
   * `value` with every string and key name through `redact` (F7.4.10, rule 2). The state
   * inspector builds its tree in the renderer, whose redactor only knows the shapes of keys;
   * here the keys of the vault (registered with registerSecret) are known too. The value is
   * already cut by `sanitize`; levels past REDACT_DEPTH become null.
   */
  async redact(_w: W, value: unknown): Promise<unknown> {
    this.guard();
    return redactDeep(value, 0);
  }

  /**
   * The diagnostic bundle (F7.4.9). With `preview` it is only built: its text and size come
   * back and nothing is written. Otherwise the save dialog opens on
   * `zinarix-diagnostico-<fecha>.json` and the bundle is built again (with the log as it is
   * then) and written there, one JSON file. Cancelling gives `{ path: null, bytes: 0 }`.
   */
  async exportBundle(w: W, opts: DevBundleOptions): Promise<DevBundleResult> {
    this.guard();
    const build = () =>
      buildBundle({
        sections: opts.sections,
        keybindings: opts.keybindings,
        about: () => this.deps.about(),
        prefs: () => this.deps.prefs(),
        layout: opts.layout,
        perf: opts.perf,
        requests: () => listRequests(),
        errors: () => logErrorLines(BUNDLE_ERRORS),
        log: () => logTailLines(BUNDLE_LOG_LINES),
        system: () => systemInfo(this.deps.displays?.() ?? []),
        roots: this.deps.workspaceRoots?.() ?? [],
        home: homedir(),
      });
    if (opts.preview) {
      const text = build();
      return { path: null, bytes: Buffer.byteLength(text, 'utf8'), text };
    }
    if (!opts.sections.length) throw new Error('no sections chosen');
    if (!this.deps.saveBundle) throw new Error('cannot save files');
    const path = await this.deps.saveBundle(w, bundleFileName());
    if (!path) return { path: null, bytes: 0 };
    // The mode could have gone off while the dialog was open.
    this.guard();
    const text = build();
    await writeFile(path, text, 'utf8');
    return { path, bytes: Buffer.byteLength(text, 'utf8') };
  }

  /**
   * The window closed: drop what it had (log follow…). Works with the mode off too, so
   * nothing stays behind.
   */
  forget(w: W): void {
    this.unfollow(w);
  }

  /**
   * Developer mode was just turned off: stop every log follow and forget the requests kept
   * in memory (rule 1 of Fase 7: nothing stays around). Not guarded: it runs with the mode off.
   */
  disabled(): void {
    for (const w of [...this.follows.keys()]) this.unfollow(w);
    clearRequests();
  }
}
