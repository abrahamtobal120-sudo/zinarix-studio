import { Tooltip as R } from 'radix-ui';
import { createContext, useContext } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { isFocusReturn } from './focusReturn';
import { Kbd } from './Kbd';
import { portalContainer } from './portal';
import './tooltip.css';

const DELAY = 400;
const SKIP = 150;
/** Gap kept between a tooltip and the edges of the window. */
const EDGE = 8;
/** Height of the title bar when --safe-top cannot be read (tests, or before the styles load). */
const TITLEBAR_FALLBACK = 34;

/** True below a TooltipProvider, so a Tooltip knows whether it must bring its own. */
const InProvider = createContext(false);

/**
 * Mount once near the root of the app: a short wait before the first tooltip, then none while the
 * pointer moves from one control to the next.
 */
export function TooltipProvider({
  children,
  delayDuration = DELAY,
  skipDelayDuration = SKIP,
}: {
  children: ReactNode;
  delayDuration?: number;
  skipDelayDuration?: number;
}) {
  return (
    <R.Provider delayDuration={delayDuration} skipDelayDuration={skipDelayDuration}>
      <InProvider.Provider value={true}>{children}</InProvider.Provider>
    </R.Provider>
  );
}

/** The top edge for everything that floats: the title bar (window drag area and − □ ×). */
function safeTop(): number {
  if (typeof document === 'undefined') return TITLEBAR_FALLBACK;
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--safe-top');
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) ? px : TITLEBAR_FALLBACK;
}

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left';

export type TooltipProps = {
  content: ReactNode;
  /** Keyboard shortcut drawn after the text, such as "Ctrl+S". */
  shortcut?: string;
  side?: TooltipSide;
  children: ReactElement;
};

/** Only mounted while the tooltip is open, so the title bar height is read then and not per render. */
function TooltipBody({ content, shortcut, side }: Omit<TooltipProps, 'children'>) {
  return (
    <R.Content
      data-ui="tooltip"
      className="ui-tooltip"
      side={side}
      sideOffset={6}
      // Never over the title bar: with no room above the control, Radix flips it below.
      collisionPadding={{ top: safeTop() + EDGE, right: EDGE, bottom: EDGE, left: EDGE }}
    >
      {content}
      {shortcut && <Kbd keys={shortcut} className="ui-tooltip-kbd" />}
    </R.Content>
  );
}

/**
 * Tooltip on Radix: shows on hover and on keyboard focus, Esc closes it. The child must take a ref
 * (a DOM element or a forwardRef component). Works without a TooltipProvider above it too, so
 * primitives can use it anywhere.
 */
export function Tooltip({ content, shortcut, side = 'top', children }: TooltipProps) {
  const inProvider = useContext(InProvider);
  if (content === null || content === undefined || content === '') return children;
  const tip = (
    <R.Root>
      <R.Trigger
        asChild
        // Not when a dialog gives the focus back (focusReturn.ts).
        onFocus={(e) => {
          if (isFocusReturn(e.currentTarget)) e.preventDefault();
        }}
      >
        {children}
      </R.Trigger>
      <R.Portal container={portalContainer()}>
        <TooltipBody content={content} shortcut={shortcut} side={side} />
      </R.Portal>
    </R.Root>
  );
  return inProvider ? tip : <TooltipProvider>{tip}</TooltipProvider>;
}
