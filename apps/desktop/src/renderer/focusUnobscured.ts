/**
 * F6.1.1, WCAG 2.4.11 "focus not obscured": the toasts, the update and notice banners and the help
 * button float over the app, so the keyboard focus can land on something under them. While it
 * does, the floating element gets `data-focus-under`, and styles/20-a11y.css fades it out (and lets
 * clicks through); it comes back as soon as the focus leaves that spot. A toast stays in the
 * accessibility tree while it is faded, so a screen reader still has it.
 *
 * Only the keyboard focus counts (:focus-visible): a click never makes a toast step aside.
 */

/** What floats over the app and must not cover the focus. */
export const FLOATING = '.ui-toast, .update-banner, .notice-banner, .hlp-bubble';
/** Containers whose children come and go (a toast arriving over the focus is caught too). */
const ROOTS = '.ui-toasts, .app-banners';
/** Share of the focused element that must be covered before the floating one steps aside. A big
 * element (the editor, a panel) is never really hidden by a toast in a corner. */
export const COVERED = 0.25;

type Box = { left: number; top: number; right: number; bottom: number };

/** Share (0–1) of `a` covered by `b`. */
export function coveredShare(a: Box, b: Box): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (w <= 0 || h <= 0) return 0;
  const area = (a.right - a.left) * (a.bottom - a.top);
  return area > 0 ? (w * h) / area : 1;
}

function keyboardFocus(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true; // an engine without :focus-visible: better to step aside than to cover
  }
}

/** Marks or unmarks every floating element of `doc` against the current focus. */
export function checkFocusUnobscured(
  doc: Document,
  isKeyboard: (el: Element) => boolean = keyboardFocus,
): void {
  const active = doc.activeElement;
  const focus = active && active !== doc.body && isKeyboard(active) ? active : null;
  const box = focus?.getBoundingClientRect();
  doc.querySelectorAll<HTMLElement>(`${FLOATING}, [data-focus-under]`).forEach((el) => {
    const under =
      !!focus &&
      !!box &&
      !el.contains(focus) &&
      !focus.contains(el) &&
      coveredShare(box, el.getBoundingClientRect()) >= COVERED;
    if (under) el.setAttribute('data-focus-under', '');
    else el.removeAttribute('data-focus-under');
  });
}

/** Keeps the floating elements of `doc` off the keyboard focus. Returns the uninstall function. */
export function installFocusUnobscured(
  doc: Document = document,
  isKeyboard?: (el: Element) => boolean,
): () => void {
  const win = doc.defaultView ?? window;
  let frame = 0;
  const watched = new WeakSet<Element>();
  const roots = new MutationObserver(() => schedule());
  const run = () => {
    frame = 0;
    checkFocusUnobscured(doc, isKeyboard);
    doc.querySelectorAll(ROOTS).forEach((root) => {
      if (watched.has(root)) return;
      watched.add(root);
      roots.observe(root, { childList: true, subtree: true });
    });
  };
  // One check per frame at most: focus, scroll and resize can fire many times in a row.
  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(run);
  };
  doc.addEventListener('focusin', schedule);
  doc.addEventListener('focusout', schedule);
  doc.addEventListener('scroll', schedule, { capture: true, passive: true });
  win.addEventListener('resize', schedule);
  schedule();
  return () => {
    if (frame) win.cancelAnimationFrame(frame);
    doc.removeEventListener('focusin', schedule);
    doc.removeEventListener('focusout', schedule);
    doc.removeEventListener('scroll', schedule, { capture: true });
    win.removeEventListener('resize', schedule);
    roots.disconnect();
    doc
      .querySelectorAll('[data-focus-under]')
      .forEach((el) => el.removeAttribute('data-focus-under'));
  };
}
