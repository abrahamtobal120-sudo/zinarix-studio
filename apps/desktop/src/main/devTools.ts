import type {
  AboutInfo,
  AppEvent,
  DevBundleOptions,
  DevBundleResult,
  DevMetricsView,
  DevProcessMetricView,
  DevRequestView,
  DevResetKind,
  DevSimulateKind,
  Prefs,
  ThemeId,
} from '../shared/api.js';
import { DEFAULT_PREFS } from '../shared/api.js';
import { mkdirSync } from 'node:fs';
import { logDir, logError, logTailLines, onLogLine } from './log.js';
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
    return listRequests();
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

  /** The diagnostic bundle, previewed or saved where the user chooses (F7.4.9). */
  async exportBundle(_w: W, _opts: DevBundleOptions): Promise<DevBundleResult> {
    this.guard();
    return { path: null, bytes: 0 };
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
