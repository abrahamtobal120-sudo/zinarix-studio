/**
 * What a build knows about itself. `build.mjs` works it out (scripts/build-info.mjs) and bakes
 * it into the main process as `__BUILD_INFO__`; everything here is pure.
 */

export interface BuildInfo {
  /** Full commit hash, or `'unknown'` when the app was built outside a git repository. */
  commit: string;
  /** Its first 7 characters. */
  commitShort: string;
  /** Built with uncommitted changes (never true in CI). */
  dirty: boolean;
  /** When it was built: ISO 8601 in UTC, to the second (`2026-11-25T18:04:11Z`). */
  builtAt: string;
  /** Branch or tag it was built from. */
  ref: string;
}

/** A build that carries no data: tests, and code run straight from the sources. */
export const UNKNOWN_BUILD: BuildInfo = {
  commit: 'unknown',
  commitShort: 'unknown',
  dirty: false,
  builtAt: '',
  ref: 'unknown',
};

// Replaced by esbuild (`define` in build.mjs) in the main process with the JSON text of a
// BuildInfo; not defined anywhere else.
declare const __BUILD_INFO__: string | undefined;

/** The data baked into this build (main process), or `UNKNOWN_BUILD` where there is none. */
export function buildInfo(): BuildInfo {
  if (typeof __BUILD_INFO__ === 'undefined') return UNKNOWN_BUILD;
  try {
    return { ...UNKNOWN_BUILD, ...(JSON.parse(__BUILD_INFO__) as Partial<BuildInfo>) };
  } catch {
    return UNKNOWN_BUILD;
  }
}

/**
 * Readable name and version of the system: "Windows 11 Pro 10.0.26300", "macOS 15.1",
 * "Linux 6.8.0-49-generic". `name` is os.version() (only Windows gives a product name there)
 * and `version` the system version (process.getSystemVersion() in Electron).
 */
export function osLabel(platform: string, name: string, version: string): string {
  if (platform === 'win32') return `${name || 'Windows'} ${version}`.trim();
  if (platform === 'darwin') return `macOS ${version}`.trim();
  if (platform === 'linux') return `Linux ${version}`.trim();
  return `${platform} ${version}`.trim();
}

export type ReleaseChannel = 'stable' | 'beta' | 'dev';

/**
 * How finished this build is: run from the sources → `dev`; a version with a pre-release suffix
 * (`0.7.0-beta.1`, `0.7.0-rc.1`) → `beta`; otherwise `stable`. Build metadata (`+…`) does not count.
 */
export function channelOf(version: string, packaged: boolean): ReleaseChannel {
  if (!packaged) return 'dev';
  return version.split('+')[0]!.includes('-') ? 'beta' : 'stable';
}

/** What `formatAbout` prints (the `AboutInfo` of the `app:about` channel has all of it). */
export interface AboutText {
  name: string;
  version: string;
  channel: ReleaseChannel;
  /** Update channel of the edition: `latest`, `pro`, `ai` or `proai`. */
  edition: string;
  commitShort: string;
  dirty: boolean;
  builtAt: string;
  electron: string;
  chromium: string;
  node: string;
  v8: string;
  /** Readable name and version: "Windows 11 Pro 10.0.26300". */
  os: string;
  arch: string;
}

/**
 * The text "Copy details" puts on the clipboard, the same in every language (it is pasted into
 * bug reports):
 *
 *     Zinarix Studio 0.7.0 (stable, latest)
 *     Commit: c63f004 · Build: 2026-11-25T18:04:11Z
 *     Electron 44.11.3 · Chromium 140.0.0.0 · Node 24.7.0 · V8 14.0.0
 *     Windows 11 Pro 10.0.26300 · x64
 */
export function formatAbout(info: AboutText): string {
  const commit = `${info.commitShort || 'unknown'}${info.dirty ? ' (dirty)' : ''}`;
  return [
    `${info.name} ${info.version} (${info.channel}, ${info.edition})`,
    `Commit: ${commit} · Build: ${info.builtAt || 'unknown'}`,
    `Electron ${info.electron} · Chromium ${info.chromium} · Node ${info.node} · V8 ${info.v8}`,
    `${info.os} · ${info.arch}`,
  ].join('\n');
}
