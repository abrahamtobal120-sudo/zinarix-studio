/**
 * Switching chats (Redesign F5.3.2). Every chat session stays mounted (a hidden one keeps
 * streaming); only the one that comes on screen is animated, with a mark that turns.css reads
 * and that goes away when its animation ends, so a chat can never stay half faded.
 */

export type ChatEnter = 'left' | 'right' | 'split';

export interface ChatPanes {
  /** The chat of the main pane. */
  active: string;
  /** The chat of the second pane of the split view, if any. */
  split: string | null;
  /** The chat ids in tab order. */
  ids: readonly string[];
}

/**
 * Which sessions come on screen going from `prev` to `next`, and from where: from the side of
 * their tab next to the one that was shown, or, for a split pane that just opened, from the right.
 * A chat that was already on screen (e.g. the other half of the split) does not move.
 */
export function chatEnters(prev: ChatPanes, next: ChatPanes): { id: string; kind: ChatEnter }[] {
  const shown = new Set([prev.active, prev.split].filter(Boolean) as string[]);
  const side = (from: string, to: string): ChatEnter => {
    const a = prev.ids.indexOf(from);
    const b = next.ids.indexOf(to);
    // A closed chat is gone from `next.ids`, so compare positions in each list.
    return a !== -1 && b < a ? 'left' : 'right';
  };
  const out: { id: string; kind: ChatEnter }[] = [];
  if (next.active && next.active !== prev.active && !shown.has(next.active))
    out.push({ id: next.active, kind: side(prev.active, next.active) });
  if (next.split && next.split !== prev.split && !shown.has(next.split))
    out.push({ id: next.split, kind: prev.split ? side(prev.split, next.split) : 'split' });
  return out;
}

const MARK = 'data-chat-enter';

/** Plays the entrance of these sessions (`#chat-pane-<id>`); any other one in flight stops. */
export function playChatEnters(
  enters: { id: string; kind: ChatEnter }[],
  doc: Document = document,
) {
  if (enters.length === 0) return;
  for (const el of doc.querySelectorAll(`[${MARK}]`)) el.removeAttribute(MARK);
  for (const { id, kind } of enters) {
    const el = doc.getElementById(`chat-pane-${id}`);
    if (!el) continue;
    // Restart even when the same kind was left on it (e.g. hidden in the middle of it).
    void el.offsetWidth;
    el.setAttribute(MARK, kind);
    const done = (e: AnimationEvent) => {
      if (e.target !== el) return; // the animations of what is inside bubble up too
      el.removeEventListener('animationend', done);
      el.removeAttribute(MARK);
    };
    el.addEventListener('animationend', done);
  }
}
