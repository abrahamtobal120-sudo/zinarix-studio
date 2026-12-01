/**
 * Automatic project wiki (Fase 2, 2.1b): `.zinarix/wiki/*.md`, one page per module of the
 * project map, written in main (main/knowledge/wiki.ts). Plain data so it crosses IPC.
 */

/** What one update of the wiki did. */
export interface WikiUpdateResult {
  /** The wiki folder, relative to the project (".zinarix/wiki"). */
  dir: string;
  /** Module pages the wiki has now. */
  pages: number;
  /** Files written because their text changed (page names and README.md). */
  written: string[];
  /** Modules whose AI text was written in this update. */
  generated: string[];
  /** Pages removed (their module no longer exists). */
  removed: string[];
  /** Pages whose AI text was still current (the module did not change). */
  kept: number;
  /** AI pages that failed. */
  failed: number;
  /** Modules still waiting for their AI text (no model, limit, cancelled…). */
  pending: number;
  /** Model that wrote the texts ("" when none was used). */
  model: string;
  /** US$ spent. */
  cost: number;
  ms: number;
  /** Why some texts were not written ("no-model", "cancelled", the model's error…). */
  note?: string;
}

export interface WikiStatus {
  /** The project has a wiki (so it updates in the background when files change). */
  exists: boolean;
  dir: string;
  pages: number;
  /** An update is running or waiting. */
  running: boolean;
  /** The last update in this session. */
  last?: WikiUpdateResult;
}

/** Options of knowledge:wiki. */
export interface WikiOptions {
  /** Write the AI part of every page again. */
  force?: boolean;
  /** "provider/model" (default: a local model, else the cheapest one). */
  model?: string;
}

/** The page of the module at the root of the project ("." → "_root.md"). */
export const WIKI_ROOT_PAGE = '_root';

const slug = (id: string) =>
  id === '.'
    ? WIKI_ROOT_PAGE
    : id
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, 100) || 'module';

/**
 * A file name for every module ("apps/desktop/src/main" → "apps-desktop-src-main.md"),
 * unique even on case-insensitive disks; ids are taken in order so the names are stable.
 */
export function wikiPageNames(ids: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set(['readme']);
  for (const id of [...ids].sort()) {
    const base = slug(id);
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
    taken.add(name);
    out.set(id, `${name}.md`);
  }
  return out;
}
