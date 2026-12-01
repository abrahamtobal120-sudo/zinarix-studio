/**
 * Rediseño F2.2.2: what a window does when its page tries to go somewhere else
 * ('will-navigate'). The interface is one page that never leaves: the only navigation it may
 * start is a reload of itself (change of language, "Recargar" after an error). Anything
 * else would replace the interface with another document and lose its state.
 *
 * Kept apart from main.ts so a test can run it without Electron.
 */
export type NavAction =
  /** The page that is already loaded: let it reload. */
  | 'reload'
  /** A web page: stopped here and opened as a link (the built-in browser). */
  | 'open'
  /** Any other address (another app:// document, file:, data:, javascript:…): stopped. */
  | 'block';

/** The address without its #fragment, or null when it is not a URL. */
function page(url: string): string | null {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

export function navAction(url: string, current: string): NavAction {
  const to = page(url);
  if (!to) return 'block';
  // Exactly the loaded document, query included: a form sent by mistake ("index.html?")
  // or another file of the app ("app://x/other.html") is not a reload.
  if (to.startsWith('app://')) return to === page(current) ? 'reload' : 'block';
  return to.startsWith('https://') || to.startsWith('http://') ? 'open' : 'block';
}
