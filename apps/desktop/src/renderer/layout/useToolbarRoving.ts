import { useEffect, useRef } from 'react';
import type { KeyboardEvent, RefObject } from 'react';

/**
 * A horizontal role="toolbar" with one Tab stop: ←/→, Home and End move the focus between the
 * elements matching `selector` that are shown (`shown` filters out the ones hidden by the
 * overflow rules). It works on the DOM, so items drawn by other components (popover triggers,
 * the plan badge) join without passing refs around; keys pressed inside their popovers are left
 * alone. Returns the ref for the toolbar, its onKeyDown and `refresh` (call it after changing
 * which items are shown).
 */
export function useToolbarRoving(
  selector: string,
  shown: (el: HTMLElement) => boolean = () => true,
): {
  ref: RefObject<HTMLDivElement | null>;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  refresh: () => void;
} {
  const ref = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const items = () =>
    [...(ref.current?.querySelectorAll<HTMLElement>(selector) ?? [])].filter(
      (el) => !el.matches(':disabled') && shownRef.current(el),
    );
  // Gives the Tab stop to the last focused item (or the first one), every other item -1.
  const apply = () => {
    const list = items();
    const stop = current.current && list.includes(current.current) ? current.current : list[0];
    for (const el of list) {
      const want = el === stop ? 0 : -1;
      if (el.tabIndex !== want) el.tabIndex = want;
    }
  };

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    apply();
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (el.matches(selector)) {
        current.current = el;
        apply();
      }
    };
    root.addEventListener('focusin', onFocus);
    // Items come and go (a debug session, unsaved files): keep a single Tab stop.
    const mo = new MutationObserver(apply);
    mo.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['tabindex'],
    });
    return () => {
      root.removeEventListener('focusin', onFocus);
      mo.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply and items read refs only
  }, [selector]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (!target.matches(selector) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const list = items();
    const i = list.indexOf(target);
    if (i < 0) return;
    const n = list.length;
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    list[next]!.focus();
  };

  return { ref, onKeyDown, refresh: apply };
}
