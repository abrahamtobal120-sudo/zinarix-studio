/**
 * 4.3b — The plugin store: the pure part shared by main (main/pluginStore.ts) and the screen
 * (renderer/components/plugins/PluginStore.tsx). The catalog is catalog/plugins.json, signed
 * with the same Ed25519 key as catalog/providers.json (scripts/sign-catalog.mjs).
 */

/** A value a plugin asks for when it is installed (an API key, a folder…). */
export interface StoreInput {
  key: string;
  title: string;
  description?: string;
  /** Kept in the system keychain and never shown again. */
  sensitive: boolean;
  required: boolean;
  default?: string;
  placeholder?: string;
  /** The page where the user gets it (creates the API key). */
  url?: string;
}

/** 4.4b: 'acp' is an external agent (ACP) instead of a plugin. */
export type StoreKind = 'mcp' | 'skill' | 'plugin' | 'acp';

/**
 * 4.4b — How an ACP agent is installed, the same shape as the official ACP registry
 * (github.com/agentclientprotocol/registry, FORMAT.md): an npm package run with node, or an
 * archive per platform. Here every package version is exact and every archive is pinned by its
 * SHA-256, and the whole entry is signed with the catalog.
 */
export interface AcpBinaryTarget {
  /** .zip, .tar.gz, .tgz, .tar.bz2, .tbz2 or the program itself. */
  archive: string;
  sha256: string;
  /** The program inside the archive ("./opencode"). */
  cmd: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface AcpDistribution {
  npx?: { package: string; args?: string[]; env?: Record<string, string> };
  /** Platform ("windows-x86_64", "darwin-aarch64", "linux-x86_64-musl"…) → its archive. */
  binary?: Record<string, AcpBinaryTarget>;
}

/** How the store gets the plugin's files. */
export type StoreSource =
  /** A .zip of a plugin folder (any format 4.3a reads), pinned by its SHA-256. */
  | { type: 'zip'; url: string; sha256: string; size?: number }
  /** Small text files written as they are (skills, commands, subagents). */
  | { type: 'files'; files: Record<string, string> }
  /** MCP servers only (npx, uvx or a remote URL); their config can use ${user_config.KEY}. */
  | { type: 'mcp'; servers: Record<string, Record<string, unknown>> }
  /**
   * 4.4b: an ACP agent. `agent` is the id it gets in the launcher (default: the entry's id);
   * the id of a known agent ("claude-code", "gemini"…) replaces how that one is started.
   */
  | { type: 'acp'; agent?: string; distribution: AcpDistribution };

export interface StoreEntry {
  /** Also the name of the installed plugin. */
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  kind: StoreKind;
  categories: string[];
  keywords: string[];
  homepage?: string;
  license?: string;
  /** What has to be installed on the computer first ("Node.js", "uv"…). */
  requires?: string[];
  inputs: StoreInput[];
  source: StoreSource;
}

export interface StoreCatalog {
  version: 1;
  /** Goes up with every published edit: an older signed catalog is never taken back. */
  serial: number;
  updated: string;
  plugins: StoreEntry[];
}

/** One card of the store screen. */
export interface StoreItem {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  kind: StoreKind;
  categories: string[];
  keywords: string[];
  homepage?: string;
  license?: string;
  requires: string[];
  inputs: StoreInput[];
  /** The source in short: "npx @scope/pkg", "https://…/mcp", "3 archivos", "zip 1.2 MB". */
  runs: string;
  /** Version installed from the store (undefined = not installed). */
  installed?: string;
  /** The store has a newer version than the installed one. */
  update: boolean;
  /** A plugin with that name exists that did not come from the store (installing replaces it). */
  conflict: boolean;
  enabled?: boolean;
  /** Required inputs without a value (the plugin's MCP servers wait for them). */
  missing: string[];
  /** Sensitive inputs with a value saved in the keychain. */
  saved: string[];
  /** Plain input values already given (to fill the form again). */
  values: Record<string, string>;
  /** 4.4b: for an ACP agent, how it installs on this PC. */
  acp?: {
    /** Its id in the launcher of external agents. */
    agent: string;
    /** npm package or archive for this platform; undefined when it cannot install here. */
    via?: 'npx' | 'binary';
    /** Why it cannot be installed on this PC (no build for it, Node.js missing…). */
    unavailable?: string;
    /** The command line it runs once installed. */
    command?: string;
  };
}

export interface StoreStatus {
  /** Where the catalog shown comes from: the one in the app or a newer signed one downloaded. */
  source: 'bundled' | 'update';
  serial: number;
  updated: string;
  /** Last time it looked for a newer catalog (ms), and whether it is time to look again. */
  checkedAt?: number;
  stale: boolean;
  /** Why the last check failed (no internet, bad signature…). */
  error?: string;
  items: StoreItem[];
}

/** Compares "1.10.0" and "1.9.2" by numbers (pre-release text after "-" counts as lower). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = '', pre = ''] = v.trim().replace(/^v/i, '').split('-', 2);
    return { nums: main.split('.').map((x) => Number.parseInt(x, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export type StoreFilter = 'all' | StoreKind | 'installed' | 'updates';

/**
 * The store's search: every word must appear in the name, id, description, author,
 * categories or keywords (accents and case ignored). Matches in the name come first.
 */
export function searchStore(items: StoreItem[], query: string, filter: StoreFilter = 'all') {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const kept = items.filter((it) => {
    if (filter === 'installed' && !it.installed) return false;
    if (filter === 'updates' && !it.update) return false;
    if (
      (filter === 'mcp' || filter === 'skill' || filter === 'plugin' || filter === 'acp') &&
      it.kind !== filter
    )
      return false;
    if (!words.length) return true;
    const hay = fold(
      [it.name, it.id, it.description, it.author, ...it.categories, ...it.keywords].join(' '),
    );
    return words.every((w) => hay.includes(w));
  });
  if (!words.length) return kept;
  const score = (it: StoreItem) =>
    words.filter((w) => fold(`${it.name} ${it.id}`).includes(w)).length;
  return kept
    .map((it, i) => ({ it, i, s: score(it) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.it);
}
