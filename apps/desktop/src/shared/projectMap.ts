/**
 * The project map (Fase 2, 2.1a): the project's modules (folders), who imports whom, its
 * entry points, the main flows from them and an AI summary per module. Built in main
 * (main/knowledge/projectMap.ts) on top of the repo map; plain data so it crosses IPC.
 */

export type MapModuleKind = 'code' | 'test' | 'script';

export interface MapModuleLink {
  /** The other module's id. */
  id: string;
  /** How many file-to-file imports go between the two. */
  count: number;
}

export interface MapModule {
  /** The folder ("apps/desktop/src/main", "." for the files at the root). */
  id: string;
  kind: MapModuleKind;
  /** Its files (relative to the root, "/" separators), sorted. */
  files: string[];
  /** File extensions, most frequent first ("ts", "py"…). */
  langs: string[];
  /** Symbols defined in its files (from the repo map). */
  symbols: number;
  /** Its most imported files with a few of their symbols. */
  top: { path: string; symbols: string[] }[];
  /** Modules it imports, most used first. */
  uses: MapModuleLink[];
  /** Modules that import it, most used first. */
  usedBy: MapModuleLink[];
  /** Packages it imports that are not project files ("react", "node:fs"…). */
  packages: string[];
  /** Entry points inside it. */
  entries: string[];
  /** Changes when its files, symbols or imports change (the summary is redone then). */
  fingerprint: string;
  /** One or two sentences by an AI model about what the module does. */
  summary?: string;
  /** The model that wrote the summary ("provider/model"). */
  summaryModel?: string;
  /** The summary was written for an older version of the module. */
  summaryStale?: true;
}

export interface MapEntryPoint {
  path: string;
  module: string;
  /** Why it is an entry point ("package.json main", "función main", "index.html"…). */
  why: string;
}

export interface MapFlow {
  /** The entry point the flow starts from. */
  entry: string;
  /**
   * The entry's module, then the modules its imports reach (at most 5), nearest first and,
   * at the same distance, the most used first.
   */
  modules: string[];
  /** Project files the entry reaches through its imports. */
  reach: number;
}

export interface ProjectMap {
  root: string;
  generatedAt: number;
  /** Code files the map looked at. */
  files: number;
  /** Modules, most important first (tests and scripts last). */
  modules: MapModule[];
  /** Import edges between files: [importer, imported]. */
  edges: [string, string][];
  /** Import edges between modules (aggregated file edges). */
  moduleEdges: { from: string; to: string; count: number }[];
  entries: MapEntryPoint[];
  flows: MapFlow[];
  /** About the AI summaries of the last build. */
  summaries: {
    /** Written in this build. */
    made: number;
    /** Reused from the cache (the module did not change). */
    cached: number;
    /** Failed (the model did not answer). */
    failed: number;
    /** Modules left without a summary because of the limit. */
    skipped: number;
    /** Model used ("" when none was asked or available). */
    model: string;
    /** US$ spent on summaries in this build. */
    cost: number;
    /** Why there are no new summaries (no model, cancelled…). */
    note?: string;
  };
}

/** Options of a build (IPC knowledge:projectMap). */
export interface ProjectMapOptions {
  /** Ask a model for the summaries that are missing or outdated (default false: cache only). */
  summaries?: boolean;
  /** "provider/model" for the summaries (default: a local model, else the cheapest one). */
  model?: string;
  /** Re-read every file instead of reusing what did not change. */
  force?: boolean;
}
