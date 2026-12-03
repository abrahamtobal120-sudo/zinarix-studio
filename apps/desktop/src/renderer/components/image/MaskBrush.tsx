import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { PointerEvent as RPointerEvent } from 'react';

/** What the editor can ask of the brush layer. */
export interface MaskBrushHandle {
  clear(): void;
  /** The painted zone, 0…255 per pixel of the preview (null when nothing is painted). */
  mask(): { data: Uint8Array; width: number; height: number } | null;
  /** The zone as a canvas (for the PNG mask sent to the model). */
  canvas(): HTMLCanvasElement | null;
}

/**
 * Fase 1C: a brush to mark the zone an AI edit may change, painted over the preview. The canvas
 * has the preview's pixel size; the paint is opaque and the element is shown half transparent.
 */
export const MaskBrush = forwardRef<
  MaskBrushHandle,
  {
    width: number;
    height: number;
    /** Size on screen, CSS pixels. */
    viewW: number;
    viewH: number;
    /** Brush diameter in CSS pixels. */
    size: number;
    erase: boolean;
    onChange: (painted: boolean) => void;
    label: string;
  }
>(function MaskBrush({ width, height, viewW, viewH, size, erase, onChange, label }, ref) {
  const c = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const painted = useRef(false);

  // A new preview size starts a new zone (the old one would not line up any more).
  useEffect(() => {
    const el = c.current;
    if (!el) return;
    el.width = Math.max(1, width);
    el.height = Math.max(1, height);
    painted.current = false;
    onChange(false);
  }, [width, height, onChange]);

  useImperativeHandle(ref, () => ({
    clear() {
      const el = c.current;
      el?.getContext('2d')?.clearRect(0, 0, el.width, el.height);
      painted.current = false;
      onChange(false);
    },
    mask() {
      const el = c.current;
      const g = el?.getContext('2d', { willReadFrequently: true });
      if (!el || !g || !painted.current) return null;
      const d = g.getImageData(0, 0, el.width, el.height).data;
      const m = new Uint8Array(el.width * el.height);
      let any = false;
      for (let i = 0; i < m.length; i++) {
        m[i] = d[i * 4 + 3]!;
        if (m[i]) any = true;
      }
      return any ? { data: m, width: el.width, height: el.height } : null;
    },
    canvas: () => c.current,
  }));

  const at = (e: RPointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * width,
      y: ((e.clientY - r.top) / r.height) * height,
    };
  };
  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const g = c.current?.getContext('2d');
    if (!g) return;
    g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    g.strokeStyle = g.fillStyle = 'rgb(255, 64, 64)';
    g.lineCap = g.lineJoin = 'round';
    // Brush size is on screen; the canvas is in preview pixels.
    g.lineWidth = Math.max(1, (size * width) / Math.max(1, viewW));
    g.beginPath();
    g.moveTo(from.x, from.y);
    g.lineTo(to.x + 0.01, to.y);
    g.stroke();
    if (!erase && !painted.current) {
      painted.current = true;
      onChange(true);
    }
  };

  return (
    <canvas
      ref={c}
      className="ie-mask"
      role="img"
      aria-label={label}
      style={{ width: viewW, height: viewH }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        last.current = p;
        stroke(p, p);
      }}
      onPointerMove={(e) => {
        if (!last.current) return;
        const p = at(e);
        stroke(last.current, p);
        last.current = p;
      }}
      onPointerUp={() => (last.current = null)}
      onPointerCancel={() => (last.current = null)}
    />
  );
});
