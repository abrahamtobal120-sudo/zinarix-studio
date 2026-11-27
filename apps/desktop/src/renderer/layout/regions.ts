/**
 * Rediseño F3.1.1: the named areas of the window and F6 / Shift+F6 to move between them.
 *
 * The title bar is a region too (a `<header>` that screen readers list) but it is left out of
 * the F6 cycle: Alt reaches its menus, as in a native menu bar.
 */

/** The areas F6 goes through, in this order. */
export const REGION_ORDER = ['activity', 'side', 'editor', 'panel', 'chat', 'status'] as const;
export type RegionId = (typeof REGION_ORDER)[number];

/** How each area is found. The activity and status bars carry their own class. */
const SELECTOR: Record<RegionId, string> = {
  activity: '.activity-bar',
  side: '[data-region="side"]',
  editor: '[data-region="editor"]',
  panel: '[data-region="panel"]',
  chat: '[data-region="chat"]',
  status: '.status-bar',
};

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Shown on screen: neither it nor a parent is `hidden` or `display: none`. */
export function isShown(el: Element): boolean {
  const check = (el as Element & { checkVisibility?: () => boolean }).checkVisibility;
  if (typeof check === 'function') return check.call(el);
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).hidden) return false;
    if (getComputedStyle(n).display === 'none') return false;
  }
  return true;
}

/** The element of an area that is on screen (the Panel de Edición also counts as the editor). */
export function regionElement(id: RegionId, root: ParentNode = document): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>(SELECTOR[id])) if (isShown(el)) return el;
  return null;
}

/** The area an element is in: the innermost one (the bottom panel sits inside the editor's). */
export function regionOf(el: Element | null, root: ParentNode = document): RegionId | null {
  if (!el) return null;
  let best: { id: RegionId; el: Element } | null = null;
  for (const id of REGION_ORDER) {
    const r = regionElement(id, root);
    if (r?.contains(el) && (!best || best.el.contains(r))) best = { id, el: r };
  }
  return best?.id ?? null;
}

/** The last element that had the focus in each area, to come back to it. */
const lastFocus = new Map<RegionId, WeakRef<HTMLElement>>();

/** Remembers where the focus was in each area. Idempotent. */
export function trackRegionFocus(doc: Document = document): void {
  const flagged = doc as Document & { __zxRegions?: boolean };
  if (flagged.__zxRegions) return;
  flagged.__zxRegions = true;
  doc.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    const id = regionOf(el, doc);
    if (id) lastFocus.set(id, new WeakRef(el));
  });
}

/** Puts the focus in an area: where it last was, else its first control, else the area itself. */
export function focusRegionById(id: RegionId, root: ParentNode = document): boolean {
  const region = regionElement(id, root);
  if (!region) return false;
  const last = lastFocus.get(id)?.deref();
  if (last && last.isConnected && region.contains(last) && isShown(last)) {
    last.focus();
    if (document.activeElement === last) return true;
  }
  // A control of an area nested inside this one (the panel inside the editor) is not its own.
  const nested = REGION_ORDER.flatMap((other) => {
    const r = other === id ? null : regionElement(other, root);
    return r && region.contains(r) ? [r] : [];
  });
  for (const el of region.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (nested.some((r) => r.contains(el)) || !isShown(el)) continue;
    el.focus();
    if (document.activeElement === el) return true;
  }
  if (!region.hasAttribute('tabindex')) region.tabIndex = -1;
  region.focus();
  return document.activeElement === region;
}

/** Moves the focus to the next (1) or previous (-1) area on screen, wrapping around. */
export function focusRegion(dir: 1 | -1, root: ParentNode = document): RegionId | null {
  const shown = REGION_ORDER.filter((id) => regionElement(id, root));
  if (!shown.length) return null;
  const here = regionOf(document.activeElement, root);
  const at = here ? shown.indexOf(here) : -1;
  const start = at < 0 ? (dir === 1 ? -1 : shown.length) : at;
  for (let step = 1; step <= shown.length; step++) {
    const id = shown[(start + dir * step + shown.length * 2) % shown.length]!;
    if (id !== here && focusRegionById(id, root)) return id;
  }
  return null;
}
