/** Makes inert every sibling of `el` and of its ancestors (up to <body>), but not live regions
 * (toasts and announcements must still be heard) nor the layer of popups and dialogs (#ui-portal,
 * where the studio's own menus open): a sibling holding one is covered child by
 * child around it. What was inert already stays as it was. Returns what it changed, to undo it. */
export function coverBehind(el: HTMLElement): HTMLElement[] {
  const made: HTMLElement[] = [];
  const cover = (n: Element) => {
    if (!(n instanceof HTMLElement) || n.inert || n.matches(LIVE)) return;
    if (n.querySelector(LIVE)) return void Array.from(n.children).forEach(cover);
    n.inert = true;
    made.push(n);
  };
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement)
    for (const sib of Array.from(node.parentElement?.children ?? [])) if (sib !== node) cover(sib);
  return made;
}
const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"], #ui-portal';
