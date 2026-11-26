/**
 * Real-time preview: a master clock drives one media element per clip near the playhead
 * (seeked and played in sync), and every frame the visible video tracks are composited on a
 * canvas, bottom track first. Elements live off-DOM and are recycled when far from the playhead.
 */
import type { Clip, VideoProject } from '../../../shared/video';
import {
  clipEnd,
  compositeOrder,
  fadeAt,
  leadOf,
  mediaOf,
  projectDuration,
  sourceAt,
  speedOf,
  tailOf,
  trackAudible,
  trackOf,
  trackVolume,
  visualAt,
  visualClipsAt,
} from '../../../shared/video';
import type { Look } from '../../../shared/videoFx';
import { cssFilter } from '../../../shared/videoFx';
import { duckGainAt } from '../../../shared/videoEasy';
import { gradedLayer, gradePending, onLutLoaded } from './colorGrade';
import { textCanvas, textStops } from './textDraw';
import { layerPlacement } from '../../../shared/videoPreview';
import { usesTypewriter } from '../../../shared/videoTypewriter';
import { getV, playUrl, setV, subscribeV } from './videoStore';

type El = HTMLVideoElement | HTMLAudioElement;

/** Hover preview loop: the animation plays in PREVIEW_PLAY ms, then holds in place a moment. */
const PREVIEW_PLAY = 1100;
const PREVIEW_LOOP = 1700;
const previewK = (ms: number) => Math.min(1, (ms % PREVIEW_LOOP) / PREVIEW_PLAY);

/** Seconds of drift tolerated while playing before re-seeking an element. */
const DRIFT = 0.2;
/** Clips this close ahead get their element ready (seeked) before the playhead reaches them. */
const PRELOAD = 2;
const MAX_ELEMENTS = 24;
/** While a layer waits for its frame, keep polling this long; after that only events wake the loop. */
const PENDING_POLL = 2000;
/** Media element events after which a paused frame may need its elements synced or repainted. */
const MEDIA_EVENTS = ['loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'error'] as const;

export class Player {
  private els = new Map<string, { el: El; mediaId: string; url: string; used: number }>();
  private images = new Map<string, HTMLImageElement>();
  private raf = 0;
  private clockStart = 0;
  private clockFrom = 0;
  private canvas: HTMLCanvasElement | null = null;
  private lastDrawKey = '';
  /** Edits (transform, fades…) repaint a paused frame too. */
  private lastProject: VideoProject | null = null;
  private stopped = true;
  /** Since when a layer has been waiting for its frame (seek / load), 0 when none is. */
  private waitingSince = 0;
  /** Since when the loop has been kept alive only to poll a waiting layer, 0 when it is not. */
  private pendingSince = 0;
  private offStore: (() => void) | null = null;

  /**
   * The loop runs on demand: one frame per wake, and it keeps itself going only while playing,
   * while an animation preview loops or (for a moment) while a layer waits for its picture.
   * Paused and settled, nothing runs until the store, a media element or a LUT wakes it.
   */
  private wake = (): void => {
    if (this.stopped || this.raf) return;
    this.raf = requestAnimationFrame(this.loop);
  };

  private loop = (): void => {
    this.raf = 0;
    if (this.stopped) return;
    this.tick();
  };

  /** Repaint when a LUT finishes loading (its clips were drawn ungraded meanwhile). */
  private offLut = onLutLoaded(() => {
    this.lastDrawKey = '';
    this.wake();
  });

  attach(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    this.lastDrawKey = '';
    this.wake();
  }

  start(): void {
    this.stopped = false;
    this.offStore?.();
    // Any change (seek, edit, quality, a proxy getting ready…) may need a new frame.
    this.offStore = subscribeV(() => {
      this.pendingSince = 0;
      this.wake();
    });
    this.wake();
  }

  dispose(): void {
    this.stopped = true;
    this.offStore?.();
    this.offStore = null;
    this.offLut();
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const { el } of this.els.values()) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    this.els.clear();
  }

  /** Restarts the clock from the current playhead (after play, seek or a rate change). */
  resync(): void {
    this.clockStart = performance.now();
    this.clockFrom = getV().playhead;
  }

  private element(c: Clip, url: string, kind: 'video' | 'audio'): El {
    let e = this.els.get(c.id);
    if (e && e.mediaId !== c.mediaId) {
      e.el.pause();
      this.els.delete(c.id);
      e = undefined;
    }
    if (!e) {
      const el = document.createElement(kind);
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      if (el instanceof HTMLVideoElement) el.playsInline = true;
      for (const ev of MEDIA_EVENTS) el.addEventListener(ev, this.wake);
      el.src = url;
      e = { el, mediaId: c.mediaId, url, used: performance.now() };
      this.els.set(c.id, e);
    } else if (e.url !== url) {
      // Fase 4C: the proxy got ready (or proxies were switched off): same picture, other file.
      const at = e.el.currentTime;
      e.el.src = url;
      e.el.currentTime = at;
      e.url = url;
    }
    e.used = performance.now();
    return e.el;
  }

  private image(mediaId: string, url: string): HTMLImageElement {
    let img = this.images.get(mediaId);
    if (!img) {
      img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      img.onload = () => {
        this.lastDrawKey = '';
        this.wake();
      };
      this.images.set(mediaId, img);
    }
    return img;
  }

  private tick(): void {
    const s = getV();
    const p = s.project;
    let t = s.playhead;
    const end = projectDuration(p);
    if (s.playing) {
      t = this.clockFrom + ((performance.now() - this.clockStart) / 1000) * s.rate;
      // Stop at the end going forwards, at 0 going backwards (not at 0 on the first frame of play).
      if ((s.rate > 0 && t >= end) || (s.rate < 0 && t <= 0) || end <= 0) {
        t = Math.min(Math.max(0, t), end);
        setV({ playing: false, playhead: t, rate: 1 });
      } else setV({ playhead: t });
    }
    this.syncElements(p, t, s.playing && s.rate > 0 ? s.rate : 0);
    const pending = this.draw(p, t);
    const now = performance.now();
    if (!pending) this.pendingSince = 0;
    else if (!this.pendingSince) this.pendingSince = now;
    const live = getV();
    if (live.playing || live.fxPreview || (pending && now - this.pendingSince < PENDING_POLL))
      this.wake();
  }

  private syncElements(p: VideoProject, t: number, rate: number): void {
    const s = getV();
    const live = new Set<string>();
    for (const c of p.clips) {
      const m = mediaOf(p, c.mediaId);
      const url = playUrl(s, c.mediaId);
      if (c.text || !m || !url || m.missing || m.kind === 'image') continue;
      // Pictures run on before / after the clip during transitions; the sound does not.
      const lead = m.kind === 'video' ? leadOf(p, c) : 0;
      const tail = m.kind === 'video' ? tailOf(p, c) : 0;
      const from = c.start - lead;
      const ahead = from - t;
      const active = t >= from && t < clipEnd(c) + tail;
      if (!active && !(ahead > 0 && ahead < PRELOAD)) continue;
      const track = trackOf(p, c.trackId);
      const el = this.element(c, url, m.kind === 'audio' ? 'audio' : 'video');
      live.add(c.id);
      const last = Math.max(0, (m.duration || Infinity) - 0.5 / p.fps);
      const target = Math.min(Math.max(0, sourceAt(c, active ? t : from)), last);
      const inside = t >= c.start && t < clipEnd(c);
      el.muted = !trackAudible(p, track) || !m.hasAudio || c.volume <= 0;
      el.volume = Math.min(
        1,
        Math.max(
          0,
          c.volume * trackVolume(track) * duckGainAt(p, track, t) * (inside ? fadeAt(c, t) : 0),
        ),
      );
      if (active && rate > 0) {
        // HTML media plays forward only, up to 16×.
        const r = Math.min(16, Math.max(0.0625, rate * speedOf(c)));
        if (el.playbackRate !== r) el.playbackRate = r;
        if (Math.abs(el.currentTime - target) > DRIFT * Math.max(1, r)) el.currentTime = target;
        if (el.paused) void el.play().catch(() => undefined);
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.5 / p.fps) el.currentTime = target;
      }
    }
    for (const [id, e] of this.els) {
      if (live.has(id)) continue;
      if (!e.el.paused) e.el.pause();
    }
    // Recycle the oldest idle elements.
    if (this.els.size > MAX_ELEMENTS) {
      const idle = [...this.els.entries()]
        .filter(([id]) => !live.has(id))
        .sort((a, b) => a[1].used - b[1].used);
      for (const [id, e] of idle.slice(0, this.els.size - MAX_ELEMENTS)) {
        e.el.removeAttribute('src');
        e.el.load();
        this.els.delete(id);
      }
    }
  }

  /** Paints the frame at `t`. True when some layer was not ready (the frame must be retried). */
  private draw(p: VideoProject, t: number): boolean {
    const cv = this.canvas;
    if (!cv) return false;
    const s = getV();
    const W = Math.max(2, Math.round(p.width * s.quality));
    const H = Math.max(2, Math.round(p.height * s.quality));
    let resized = false;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
      this.lastDrawKey = '';
      resized = true;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return false;
    // Paused on the same frame with every layer ready: nothing to repaint.
    const layers: {
      c: Clip;
      src: CanvasImageSource;
      w: number;
      h: number;
      ready: boolean;
      look: Look;
    }[] = [];
    const pv = s.fxPreview;
    const pk = pv ? previewK(performance.now() - pv.since) : 1;
    for (const track of compositeOrder(p)) {
      if (track.hidden) continue;
      for (const c of visualClipsAt(p, track.id, t)) {
        const look = pv?.ids.includes(c.id) ? pv.look(pk) : visualAt(p, c, t)!;
        if (c.text) {
          layers.push({ c, src: textCanvas(c.text, W, H), w: W, h: H, ready: true, look });
          continue;
        }
        const m = mediaOf(p, c.mediaId);
        const url = s.urls[c.mediaId];
        if (!m || !url || (!m.hasVideo && m.kind !== 'image')) continue;
        if (m.kind === 'image') {
          const img = this.image(m.id, url);
          layers.push({
            c,
            src: img,
            w: img.naturalWidth,
            h: img.naturalHeight,
            ready: img.complete && img.naturalWidth > 0,
            look,
          });
        } else {
          const e = this.els.get(c.id);
          if (!e || !(e.el instanceof HTMLVideoElement)) continue;
          const v = e.el;
          layers.push({
            c,
            src: v,
            w: v.videoWidth,
            h: v.videoHeight,
            ready: v.readyState >= 2 && !v.seeking,
            look,
          });
        }
      }
    }
    const key = `${pv ? `pv${pk.toFixed(3)}|` : ''}${t.toFixed(4)}|${W}x${H}|${layers.map((l) => `${l.c.id}:${l.ready}:${gradePending(l.c.color)}`).join(',')}`;
    if (!s.playing && key === this.lastDrawKey && p === this.lastProject) return false;
    this.lastProject = p;
    const allReady = layers.every((l) => l.ready);
    this.lastDrawKey = allReady ? key : '';
    // While a video is seeking (scrubbing, stepping frames) keep the last picture instead of
    // flashing black; give up after a moment so a file that never loads does not freeze the view.
    if (!allReady) {
      const now = performance.now();
      if (!this.waitingSince) this.waitingSince = now;
      if (now - this.waitingSince < 400 && !resized) return true;
    } else this.waitingSince = 0;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    for (const l of layers) {
      if (!l.ready || !l.w || !l.h) continue;
      // Fit inside the frame, centred, then the clip's transform (same maths as the export,
      // shared/videoPreview.ts; typewriter titles uncover up to the letter due).
      const stops = l.c.text && usesTypewriter(l.c) ? textStops(l.c.text, W, H) : undefined;
      const pl = layerPlacement(l.c, t, l.look, W, H, l.w, l.h, stops);
      if (!pl) continue;
      const { dw, dh } = pl;
      ctx.save();
      ctx.globalAlpha = pl.alpha;
      ctx.translate(pl.cx, pl.cy);
      if (pl.rotation) ctx.rotate((pl.rotation * Math.PI) / 180);
      if (pl.flipH || pl.flipV) ctx.scale(pl.flipH ? -1 : 1, pl.flipV ? -1 : 1);
      if (pl.reveal < 1) {
        // Wipes uncover the picture from its left edge (the same as the export).
        ctx.beginPath();
        ctx.rect(pl.flipH ? dw / 2 - dw * pl.reveal : -dw / 2, -dh / 2, dw * pl.reveal, dh);
        ctx.clip();
      }
      // Colour grade (Fase 12): graded on the CPU at the drawn size (capped while playing).
      const cap = s.playing ? Math.min(1, 960 / Math.max(dw, 1)) : 1;
      const graded = l.c.color ? gradedLayer(l.src, l.c.color, dw * cap, dh * cap) : null;
      const filter = cssFilter(l.c.effects, H / 1080);
      if (filter !== 'none') ctx.filter = filter;
      ctx.drawImage(graded ?? l.src, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    }
    return !allReady;
  }
}
