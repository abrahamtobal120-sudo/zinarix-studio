import { useLayoutEffect, useRef, useState } from 'react';

/** Pixels a separator moves per arrow key press. */
const SASH_STEP = 16;

/**
 * Drag handle that resizes a neighbour. `onStart` runs when a drag (or a key press) begins,
 * so the owner can sync its stored size with the size actually shown; `onDrag` then gets
 * the movement since the previous call (the owner adds it with a functional setState, so
 * every move builds on the latest size). Focusable: ←/→ (or ↑/↓) move it SASH_STEP px.
 */
export function Sash({
  dir,
  label,
  onStart,
  onDrag,
  className,
}: {
  dir: 'x' | 'y';
  label: string;
  /** Extra class, for a place that draws its separators its own way (Video Studio). */
  className?: string;
  onStart?: () => void;
  onDrag: (delta: number) => void;
}) {
  const last = useRef(0);
  const self = useRef<HTMLDivElement>(null);
  // A focusable separator must say where it is (ARIA 1.2, axe "aria-required-attr"): its
  // position along its container, in %, measured whenever the container or the layout changes.
  const [now, setNow] = useState(50);
  useLayoutEffect(() => {
    const el = self.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const measure = () => {
      const b = box.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const span = dir === 'x' ? b.width : b.height;
      const at = dir === 'x' ? r.left - b.left : r.top - b.top;
      setNow(span > 0 ? Math.max(0, Math.min(100, Math.round((at / span) * 100))) : 50);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    for (const sib of [el.previousElementSibling, el.nextElementSibling]) if (sib) ro.observe(sib);
    return () => ro.disconnect();
  }, [dir]);
  return (
    <div
      ref={self}
      className={`sash sash-${dir}${className ? ` ${className}` : ''}`}
      role="separator"
      // A vertical bar (between columns) resizes horizontally, and the other way round.
      aria-orientation={dir === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
      title={label}
      tabIndex={0}
      onKeyDown={(e) => {
        const back = dir === 'x' ? 'ArrowLeft' : 'ArrowUp';
        const fwd = dir === 'x' ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== fwd) return;
        e.preventDefault();
        onStart?.();
        onDrag(e.key === fwd ? SASH_STEP : -SASH_STEP);
      }}
      // Pointer capture: the separator keeps getting the moves (and the release) even when the
      // cursor passes over an iframe (mail, design) or leaves the window, so the drag neither
      // stops halfway nor stays stuck after letting go.
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        onStart?.();
        last.current = dir === 'x' ? e.clientX : e.clientY;
        const cls = dir === 'x' ? 'dragging' : 'dragging-y';
        const move = (ev: PointerEvent) => {
          const now = dir === 'x' ? ev.clientX : ev.clientY;
          if (now === last.current) return;
          onDrag(now - last.current);
          last.current = now;
        };
        const up = () => {
          el.classList.remove('is-dragging');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          el.removeEventListener('lostpointercapture', up);
          document.body.classList.remove(cls);
        };
        document.body.classList.add(cls);
        // The line stays wide and accent-coloured while it is held (styles/20-a11y.css).
        el.classList.add('is-dragging');
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
        el.addEventListener('lostpointercapture', up);
      }}
    />
  );
}
