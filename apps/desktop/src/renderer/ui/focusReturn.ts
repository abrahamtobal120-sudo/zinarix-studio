/**
 * Focus that goes back to a control when a dialog closes is not the user moving to it: the
 * control's tooltip must not open then (a screen reader read it as if the dialog had not closed,
 * and its first Esc only hid the tooltip).
 */
let returning: Element | null = null;

/** Moves the focus back to `el`, marked as a return. */
export function returnFocus(el: HTMLElement): void {
  returning = el;
  try {
    el.focus();
  } finally {
    returning = null;
  }
}

/** True while `returnFocus` is focusing this element (read from its focus event). */
export function isFocusReturn(el: EventTarget | null): boolean {
  return returning !== null && returning === el;
}
