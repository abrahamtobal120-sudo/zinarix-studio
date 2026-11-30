import { Popover as R } from 'radix-ui';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { Tooltip } from './Tooltip';
import { portalContainer } from './portal';
import './popover.css';

/** Gap kept between a popover and the edges of the window. */
const EDGE = 8;

export type PopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The control that opens it. It must take a ref (a DOM element or a forwardRef component). */
  trigger: ReactElement;
  /** Name of the window for screen readers ("Servidor de lenguaje"). */
  label: string;
  /** Tooltip of the trigger. */
  tooltip?: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
  /**
   * What gets the focus on opening. Without it (or when it is disabled) the first control of the
   * window does, and the window itself when it has none.
   */
  initialFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
};

/**
 * A small window attached to a control (redesign F6.1.5), on Radix Popover. Not modal: the rest of
 * the app stays usable. The focus goes in on opening; Esc closes it and gives the focus back to the
 * control that opened it; a click outside closes it without moving the focus.
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  label,
  tooltip,
  side = 'top',
  align = 'start',
  sideOffset = 6,
  className,
  initialFocus,
  children,
}: PopoverProps) {
  const anchor = <R.Trigger asChild>{trigger}</R.Trigger>;
  return (
    <R.Root open={open} onOpenChange={onOpenChange} modal={false}>
      {tooltip ? <Tooltip content={tooltip}>{anchor}</Tooltip> : anchor}
      <R.Portal container={portalContainer()}>
        <R.Content
          data-ui="popover"
          className={className ? `ui-popover ${className}` : 'ui-popover'}
          role="dialog"
          aria-label={label}
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={EDGE}
          onOpenAutoFocus={(e) => {
            const el = initialFocus?.current;
            if (el && !(el as HTMLButtonElement).disabled) {
              e.preventDefault();
              el.focus();
            }
          }}
          onKeyDown={(e) => {
            // Esc is Radix' (it closes and returns the focus); the app-wide Esc handlers (Zen,
            // stop the chat…) must not act on it as well.
            if (e.key === 'Escape') e.stopPropagation();
          }}
        >
          {children}
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
