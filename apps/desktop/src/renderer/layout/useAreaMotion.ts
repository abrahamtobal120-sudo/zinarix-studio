import { useEffect, useState } from 'react';
import { motionMs, usePresence, type PresenceState } from '../motion';

/** What the content of an area is doing: entering after it opened, or a new view fading in. */
export type AreaAnim = 'open' | 'swap';

export interface AreaMotion {
  /** Render the area (it stays while its content fades out). */
  mounted: boolean;
  /** data-state of the area: 'closed' plays the fade out of its content. */
  state: PresenceState;
  /** data-anim of the area, or undefined when nothing is entering. */
  anim: AreaAnim | undefined;
}

/**
 * Rediseño F5.2.1: how the side bar, the bottom panel and the chat open and close. The size of
 * the area changes at once (nothing animates layout); only its content moves: it enters with
 * the area's own keyframes (layout.css, `data-anim="open"`), leaves with a short fade
 * (`data-state="closed"`, kept mounted by usePresence) and then the gap goes. A new view in an
 * open area (`view`) fades in (`data-anim="swap"`).
 *
 * `quietKey` changes with Zen, maximizing and the design panel: those changes run in a View
 * Transition, so the area appears or goes at once with no motion of its own.
 */
export function useAreaMotion(open: boolean, view: string, quietKey: string): AreaMotion {
  const [seen, setSeen] = useState({ open, view, quietKey });
  const [anim, setAnim] = useState<{ kind: AreaAnim } | null>(null);
  // Closed by Zen / maximize: leave at once instead of fading.
  const [instant, setInstant] = useState(false);
  if (seen.open !== open || seen.view !== view || seen.quietKey !== quietKey) {
    const quiet = seen.quietKey !== quietKey;
    setSeen({ open, view, quietKey });
    if (open !== seen.open) setInstant(!open && quiet);
    setAnim(
      quiet || !open
        ? null
        : !seen.open
          ? { kind: 'open' }
          : seen.view !== view
            ? { kind: 'swap' }
            : anim,
    );
  }
  const presence = usePresence(open, instant ? 0 : motionMs('short'));
  // Once its keyframes are over the attribute goes, so a later re-render cannot replay them.
  useEffect(() => {
    if (!anim) return;
    const ms = motionMs(anim.kind === 'open' ? 'medium' : 'short') + 60;
    const t = setTimeout(() => setAnim(null), ms);
    return () => clearTimeout(t);
  }, [anim]);
  return {
    mounted: open || (presence.mounted && !instant),
    state: presence.state,
    anim: anim?.kind,
  };
}
