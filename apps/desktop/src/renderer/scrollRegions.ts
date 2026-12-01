/**
 * A box that scrolls must be reachable by the keyboard, or its hidden part can only be read
 * with a mouse (WCAG 2.1.1; axe "scrollable-region-focusable"). Boxes with a control inside are
 * already reachable (scrolling follows the focus); the others get a Tab stop, named after
 * their title, only while they really overflow. Watches `root` and keeps it so.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export function keepScrollRegionsReachable(
  root: HTMLElement,
  selector: string,
  nameOf: (el: HTMLElement) => string | undefined = (el) =>
    el.querySelector<HTMLElement>('.vs-panel-title, h2, h3')?.textContent?.trim() || undefined,
): () => void {
  let frame = 0;
  const update = () => {
    frame = 0;
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      const ours = el.dataset.scrollStop === '1';
      const inner = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].some((c) => c !== el);
      const scrolls = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
      if (scrolls && !inner) {
        if (ours || !el.hasAttribute('tabindex')) {
          el.tabIndex = 0;
          el.dataset.scrollStop = '1';
          el.setAttribute('role', 'region');
          const name = nameOf(el);
          if (name) el.setAttribute('aria-label', name);
        }
      } else if (ours) {
        el.removeAttribute('tabindex');
        el.removeAttribute('role');
        el.removeAttribute('aria-label');
        delete el.dataset.scrollStop;
      }
    }
  };
  const later = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  update();
  const mo = new MutationObserver(later);
  mo.observe(root, { childList: true, subtree: true });
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
  ro?.observe(root);
  return () => {
    mo.disconnect();
    ro?.disconnect();
    cancelAnimationFrame(frame);
  };
}
