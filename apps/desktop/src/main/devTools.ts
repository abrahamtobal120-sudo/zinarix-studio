import type {
  AboutInfo,
  AppEvent,
  DevBundleOptions,
  DevBundleResult,
  DevMetricsView,
  DevRequestView,
  DevResetKind,
  DevSimulateKind,
  Prefs,
} from '../shared/api.js';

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
}

export class DevTools<W> {
  constructor(private readonly deps: DevToolsDeps<W>) {}

  private guard(): void {
    assertDevMode(this.deps.devMode());
  }

  /** The last `n` lines of the log, redacted (F7.4.3). */
  async logTail(_w: W, _n: number): Promise<string[]> {
    this.guard();
    return [];
  }

  /** Starts or stops sending `dev:log` events to the window (F7.4.3). */
  async logFollow(_w: W, _on: boolean): Promise<void> {
    this.guard();
  }

  /** Memory and CPU of the app's processes (F7.4.4). */
  async metrics(_w: W): Promise<DevMetricsView> {
    this.guard();
    return {
      processes: [],
      main: { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 },
    };
  }

  /** Requests to AI providers kept in memory (F7.4.5). */
  async requests(_w: W): Promise<DevRequestView[]> {
    this.guard();
    return [];
  }

  async requestsClear(_w: W): Promise<void> {
    this.guard();
  }

  /** DevTools of the calling window, detached (F7.4.7). */
  async openDevTools(_w: W): Promise<void> {
    this.guard();
  }

  /** Cache, layout or interface preferences back to their defaults (F7.4.7). */
  async reset(_w: W, _what: DevResetKind): Promise<void> {
    this.guard();
  }

  /** A failure of the main process on purpose (F7.4.8). */
  async simulate(_w: W, _kind: DevSimulateKind): Promise<void> {
    this.guard();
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
  forget(_w: W): void {}

  /**
   * Developer mode was just turned off: stop every log follow and forget the requests kept
   * in memory (rule 1 of Fase 7: nothing stays around). Not guarded: it runs with the mode off.
   */
  disabled(): void {}
}
