/**
 * Shift+Tab in the message box changes the chat mode, but someone walking the app with Tab /
 * Shift+Tab / F6 (a screen reader user, say) must be able to walk back out of the box. So:
 * when the focus came into the box from one of those keys and nothing was typed since, Shift+Tab
 * moves the focus back as everywhere else; after a click, a programmatic focus (a new chat, after
 * sending) or once something is typed, Shift+Tab changes the mode as before.
 */
const NAV_KEYS = new Set(['Tab', 'F6']);
let lastNavKey = -Infinity;
let wired = false;

function wire(): void {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  window.addEventListener(
    'keydown',
    (e) => {
      if (NAV_KEYS.has(e.key)) lastNavKey = performance.now();
    },
    true,
  );
}

/** Tracks one box: call `focused` from onFocus and `typed` from onChange. */
export function passThroughTracker(): {
  focused(): void;
  typed(): void;
  /** True when Shift+Tab should leave the box instead of changing the mode. */
  readonly passing: boolean;
} {
  wire();
  let passing = false;
  return {
    focused() {
      passing = performance.now() - lastNavKey < 250;
    },
    typed() {
      passing = false;
    },
    get passing() {
      return passing;
    },
  };
}
