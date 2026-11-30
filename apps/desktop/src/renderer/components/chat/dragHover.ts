import type { DragEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DROP_IDLE_MS } from '../../layout/DropOverlay';

/**
 * "A drag that this target accepts is over it" (F5.4.2), for the highlight of a drop target.
 * `over` comes from the target's dragover (it fires again and again while the drag stays), so a
 * lost dragleave or a drag cancelled with Esc clears it after DROP_IDLE_MS, as the window veil.
 */
export function useDragHover(accepts: (e: DragEvent) => boolean) {
  const [over, setOver] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const end = useCallback(() => {
    clearTimeout(idle.current);
    setOver(false);
  }, []);
  useEffect(() => () => clearTimeout(idle.current), []);
  return {
    over,
    end,
    /** For onDragOver: true when the drag is accepted (the caller then calls preventDefault). */
    onOver: (e: DragEvent): boolean => {
      if (!accepts(e)) return false;
      clearTimeout(idle.current);
      idle.current = setTimeout(end, DROP_IDLE_MS);
      setOver(true);
      return true;
    },
    onLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) end();
    },
  };
}

/** The drag carries at least one picture (types are readable during the drag, names are not). */
export function dragHasImage(e: DragEvent): boolean {
  return [...e.dataTransfer.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'));
}
