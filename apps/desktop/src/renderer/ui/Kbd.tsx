import './feedback.css';

const IS_MAC = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');

// What macOS draws on its own keys. Shortcuts are written the Windows way ("Ctrl+Shift+P") and
// Ctrl stands for the main modifier, which is ⌘ on a Mac (same rule as commands.ts).
const MAC_KEYS: Record<string, string> = {
  ctrl: '⌘',
  control: '⌘',
  cmd: '⌘',
  command: '⌘',
  meta: '⌘',
  mod: '⌘',
  shift: '⇧',
  alt: '⌥',
  option: '⌥',
};
const MAC_NAMES: Record<string, string> = { '⌘': 'Cmd', '⇧': 'Shift', '⌥': 'Option' };

/** "Ctrl+Shift+P" as its parts. "Ctrl++" keeps the plus key as a part. */
function splitKeys(keys: string): string[] {
  return keys
    .replace(/\+\s*\+/g, '+Plus')
    .split('+')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => (k === 'Plus' ? '+' : k));
}

/**
 * A keyboard shortcut: "Ctrl+Shift+P" is drawn as one key per part. On macOS the modifiers are
 * drawn with their symbols (⌘ ⇧ ⌥) and read by screen readers with their names.
 */
export function Kbd({
  keys,
  className,
  mac = IS_MAC,
}: {
  keys: string;
  className?: string;
  /** Draw the macOS symbols. Defaults to the platform the app runs on. */
  mac?: boolean;
}) {
  const parts = splitKeys(keys).map((k) => (mac ? (MAC_KEYS[k.toLowerCase()] ?? k) : k));
  const name = mac ? parts.map((k) => MAC_NAMES[k] ?? k).join('+') : keys;
  return (
    // role="img": an aria-label on a bare <kbd> (no role) is not read by every screen reader;
    // as an image the whole shortcut is one name, and the drawn keys stay hidden.
    <kbd
      data-ui="kbd"
      role="img"
      className={className ? `ui-kbd ${className}` : 'ui-kbd'}
      aria-label={name}
    >
      {parts.map((k, i) => (
        <span key={i} className="ui-kbd-key" aria-hidden="true">
          {k}
        </span>
      ))}
    </kbd>
  );
}
