import { openDevBundleTab } from '../../store';

/**
 * "Ver contenido" of the diagnostic bundle (Rediseño F7.4.9): the JSON as main built it, shown
 * by BundleView in the read-only tab `::dev-bundle`. The text lives only in memory.
 */
let text = '';
const listeners = new Set<() => void>();

/** The JSON last opened (for BundleView). */
export function bundleText(): string {
  return text;
}

export function onBundleText(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Shows `json` in the bundle tab (opening it, or refreshing the one already open). */
export async function openBundleText(json: string): Promise<void> {
  text = json;
  for (const fn of [...listeners]) fn();
  openDevBundleTab();
}
