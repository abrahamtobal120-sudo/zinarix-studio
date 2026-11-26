import { ContextMenu as R } from 'radix-ui';
import type { KeyboardEvent, ReactElement } from 'react';
import { MenuItems } from './Menu';
import type { MenuItem } from './Menu';
import { portalContainer } from './portal';
import './menu.css';

/**
 * Context menu on Radix, with the same `items` as `Menu`. It opens with the right button, with
 * Shift+F10 and with the menu key; Escape closes it and focus goes back to where it was.
 * The child is the area that answers; it must take a ref and, for the keyboard, hold focus.
 */
export function ContextMenu({
  children,
  items,
  label,
  disabled,
  onOpenChange,
}: {
  children: ReactElement;
  items: MenuItem[];
  /** Accessible name of the menu. */
  label?: string;
  /** Lets the native context menu through. */
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  // The platform turns these keys into a `contextmenu` event only some of the time (and never in
  // tests), so open from the key itself, anchored to the focused element.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (disabled || e.defaultPrevented) return;
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    const box = target.getBoundingClientRect();
    target.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      }),
    );
  };

  return (
    <R.Root onOpenChange={onOpenChange} modal={false}>
      <R.Trigger asChild disabled={disabled} onKeyDown={onKeyDown}>
        {children}
      </R.Trigger>
      <R.Portal container={portalContainer()}>
        <R.Content
          className="ui-menu"
          collisionPadding={8}
          aria-label={label}
          // A right click (or the menu key) inside the open menu must not reach the trigger
          // through the React tree and move the menu.
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <MenuItems items={items} parts={R} />
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
