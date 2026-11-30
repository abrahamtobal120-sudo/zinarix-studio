const isMac = navigator.platform.toLowerCase().includes('mac');

const NAMED: Record<string, string> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Esc',
};

/**
 * Shortcut text for a key event, in the same format the commands list shows
 * ("Ctrl+Shift+G", "⌘+K"). null for a lone modifier or a plain key without modifiers
 * (those would break typing), except function keys. `plain` lets plain keys through too
 * (keybindings.json may bind Esc or Enter under a `when`, and the 2nd key of a chord).
 */
export function comboFromEvent(e: KeyboardEvent, plain = false): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (e.code === 'Backquote') key = '`';
  else key = NAMED[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  const fn = /^F\d{1,2}$/.test(key);
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !fn && !plain) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push(isMac ? '⌘' : 'Meta');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

// ---------------------------------------------------------------------------------------------
// Redesign F6.1.4: single-key shortcuts (WCAG 2.1.4) and the shortcuts file of Settings.
// ---------------------------------------------------------------------------------------------

/**
 * A shortcut made of one character key (a letter, a digit, punctuation or a symbol, with or
 * without Shift): "S", "Shift+Z", "?", "[". These are the ones `prefs.singleKeyShortcuts` turns
 * off, because speech input or a stray key press can set them off. Space, Delete, arrows, Enter,
 * Esc and F keys are not characters, and Ctrl / Alt / ⌘ make it a combination.
 */
export function isSingleKeyCombo(combo: string): boolean {
  const parts = combo.split('+');
  // "Shift++" is the + key with Shift; "+" alone is the + key.
  const key = combo.endsWith('++') || combo === '+' ? '+' : parts[parts.length - 1]!;
  const mods = combo === '+' ? [] : combo.endsWith('++') ? parts.slice(0, -2) : parts.slice(0, -1);
  if (mods.some((m) => m !== 'Shift')) return false;
  return [...key].length === 1 && key !== ' ';
}

/** What "Export" in Settings → Shortcuts writes: the user's own shortcuts, nothing else. */
export function keymapExport(keybindings: Readonly<Record<string, string>>): string {
  const own = Object.fromEntries(
    Object.entries(keybindings)
      .filter(([, k]) => typeof k === 'string' && k)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return `${JSON.stringify({ zinarix: 'keybindings', version: 1, keybindings: own }, null, 2)}\n`;
}

export type KeymapImport =
  | { ok: true; keybindings: Record<string, string>; skipped: string[] }
  | { ok: false; error: 'json' | 'shape' };

/**
 * Reads a file made by "Export" (or a bare { "command.id": "Ctrl+K" } object). Commands this
 * version does not have are left out and listed in `skipped`; anything that is not a list of
 * shortcuts is refused whole, so a wrong file changes nothing.
 */
export function keymapImport(text: string, known: ReadonlySet<string>): KeymapImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'json' };
  }
  const obj = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(data)) return { ok: false, error: 'shape' };
  const map = 'keybindings' in data ? data.keybindings : data;
  if (!obj(map)) return { ok: false, error: 'shape' };
  const keybindings: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [id, keys] of Object.entries(map)) {
    if (typeof keys !== 'string' || !keys.trim() || keys.length > 40)
      return { ok: false, error: 'shape' };
    if (known.has(id)) keybindings[id] = keys.trim();
    else skipped.push(id);
  }
  return { ok: true, keybindings, skipped };
}
