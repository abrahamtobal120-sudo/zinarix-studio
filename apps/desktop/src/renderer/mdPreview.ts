import { useSyncExternalStore } from 'react';

/**
 * Which Markdown files show their preview beside the code (Fase 2.2a). Kept for the session, per
 * file, like the 3D view of a .scad. Small and outside the store so the editor can read it without
 * loading the preview itself (that one is a lazy chunk).
 */
const open = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

export const isMarkdownPath = (path: string | null | undefined): boolean =>
  !!path && /\.(md|markdown)$/i.test(path);

export function isMdPreviewOpen(path: string | null | undefined): boolean {
  return !!path && open.has(path);
}

export function setMdPreview(path: string, on: boolean): void {
  if (on === open.has(path)) return;
  if (on) open.add(path);
  else open.delete(path);
  version++;
  for (const fn of listeners) fn();
}

export function toggleMdPreview(path: string): void {
  setMdPreview(path, !open.has(path));
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-renders when any preview opens or closes; returns whether `path` has one. */
export function useMdPreviewOpen(path: string | null | undefined): boolean {
  useSyncExternalStore(subscribe, () => version);
  return isMdPreviewOpen(path);
}

/** The text a preview shows: without a leading --- front matter block (YAML of the page). */
export function previewText(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
}
