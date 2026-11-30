/**
 * Redesign F6.4.3: the timeline without a mouse. The clips are one tab stop (roving tabindex);
 * with a clip focused the arrows go from clip to clip and from track to track, Enter or Space
 * chooses it, Alt+arrows move it (a frame, Shift: a second) or change its track, and [ and ]
 * trim it to the playhead. The keys are local commands (localShortcuts.ts, Settings → Shortcuts);
 * useStudioKeys (VideoStudio.tsx) asks here what a key press on a clip does. Every change is said
 * with announce().
 */
import type { Clip, Track, VideoProject } from '../../../shared/video';
import { clipEnd, mediaOf, moveClips, trimClip } from '../../../shared/video';
import { rampGroup } from '../../../shared/videoRamp';
import { announce } from '../../announce';
import { lang } from '../../i18n';
import { CLIP_COMMAND_IDS, localCommandFor, localKeysById } from '../../localShortcuts';
import { toast } from '../../store';
import { ta } from './aiStrings';
import { tv } from './strings';
import { commit, getV, setV } from './videoStore';

/**
 * The caption track keeps the name it is saved with ("Subtítulos", which the agent also uses);
 * while it still has that name it is shown in the language of the app.
 */
export function trackLabel(track: Track): string {
  return track.role === 'captions' && track.name === 'Subtítulos' ? ta('capTitle') : track.name;
}

/** Name of a clip: the first line of a title, else its media's name. */
export function clipTitle(clip: Clip, mediaName: string | undefined): string {
  return clip.text ? clip.text.content.split('\n')[0] || tv('textClip') : (mediaName ?? '?');
}

/** A time the way it is said: "00:12,5" (minutes:seconds, up to hundredths, no trailing zeros). */
export function spokenTime(t: number, decimal = lang === 'en' ? '.' : ','): string {
  const cs = Math.max(0, Math.round(t * 100));
  const m = Math.floor(cs / 6000);
  const s = Math.floor(cs / 100) % 60;
  const frac = String(cs % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(m)}:${pad(s)}${frac ? decimal + frac : ''}`;
}

/** Accessible name of a clip: "Clip <name>, pista <n>, de <inicio> a <fin>". */
export function clipName(clip: Clip, track: Track, mediaName: string | undefined): string {
  return tv('clipName', {
    name: clipTitle(clip, mediaName),
    track: trackLabel(track),
    from: spokenTime(clip.start),
    to: spokenTime(clipEnd(clip)),
  });
}

const byStart = (a: Clip, b: Clip) => a.start - b.start;

function trackClips(p: VideoProject, trackId: string): Clip[] {
  return p.clips.filter((c) => c.trackId === trackId).sort(byStart);
}

/** The first clip in the order they are shown: tracks top to bottom, then by time. */
export function firstClipId(p: VideoProject): string | null {
  for (const t of p.tracks) {
    const c = trackClips(p, t.id)[0];
    if (c) return c.id;
  }
  return null;
}

/**
 * The clip next to `id`: before or after it on its track, or on the nearest track above or below
 * that has clips (the one at the same time, else the closest in time). null at the edge.
 */
export function clipNeighbor(
  p: VideoProject,
  id: string,
  dir: 'prev' | 'next' | 'up' | 'down',
): string | null {
  const c = p.clips.find((x) => x.id === id);
  if (!c) return null;
  if (dir === 'prev' || dir === 'next') {
    const list = trackClips(p, c.trackId);
    const i = list.findIndex((x) => x.id === id);
    return list[dir === 'prev' ? i - 1 : i + 1]?.id ?? null;
  }
  const rows = p.tracks;
  const step = dir === 'up' ? -1 : 1;
  for (
    let r = rows.findIndex((t) => t.id === c.trackId) + step;
    r >= 0 && r < rows.length;
    r += step
  ) {
    const list = trackClips(p, rows[r]!.id);
    if (!list.length) continue;
    const dist = (x: Clip) =>
      x.start <= c.start && clipEnd(x) > c.start
        ? 0
        : Math.min(Math.abs(x.start - c.start), Math.abs(clipEnd(x) - c.start));
    return list.reduce((best, x) => (dist(x) < dist(best) ? x : best)).id;
  }
  return null;
}

/** The one clip that takes Tab: the last one focused, else the first chosen, else the first. */
export function tabStopClip(
  p: VideoProject,
  selection: readonly string[],
  last: string | null,
): string | null {
  const has = (id: string | null | undefined): id is string =>
    !!id && p.clips.some((c) => c.id === id);
  if (has(last)) return last;
  const chosen = selection.find(has);
  return chosen ?? firstClipId(p);
}

// ---------------- focus (the timeline registers how) ----------------

let focusHandler: ((id: string) => void) | null = null;
/** Timeline.tsx: how to show a clip (it may be outside the drawn range) and focus it. */
export function setClipFocusHandler(fn: ((id: string) => void) | null): void {
  focusHandler = fn;
}
export function focusClip(id: string): void {
  focusHandler?.(id);
}

// ---------------- actions ----------------

/** The clips a key on `id` acts on: the selection when the clip is in it, else the clip (and its speed ramp). */
function actedOn(p: VideoProject, id: string): Set<string> {
  const sel = getV().selection;
  if (sel.includes(id)) return new Set(sel);
  const c = p.clips.find((x) => x.id === id);
  return new Set(c?.ramp ? rampGroup(p, id).map((x) => x.id) : [id]);
}

function say(text: string): void {
  announce(text);
}

function go(id: string, dir: 'prev' | 'next' | 'up' | 'down'): void {
  const next = clipNeighbor(getV().project, id, dir);
  if (next) focusClip(next);
  else say(tv('kbEdge'));
}

function choose(id: string): void {
  const p = getV().project;
  const c = p.clips.find((x) => x.id === id);
  if (!c) return;
  setV({ selection: c.ramp ? rampGroup(p, id).map((x) => x.id) : [id] });
  say(tv('kbChosen', { name: clipTitle(c, mediaOf(p, c.mediaId)?.name) }));
}

/** Moves the clip (or the selection it is in) by `seconds`. */
export function nudgeClip(id: string, seconds: number): void {
  const p = getV().project;
  const ids = actedOn(p, id);
  const minStart = Math.min(...p.clips.filter((c) => ids.has(c.id)).map((c) => c.start));
  const delta = Math.max(-minStart, seconds);
  if (Math.abs(delta) < 1e-9) return say(tv('kbAtStart'));
  const next = moveClips(p, ids, delta, 0);
  if (!next) {
    const locked = p.tracks.find((t) => t.id === p.clips.find((c) => c.id === id)?.trackId)?.locked;
    toast(locked ? tv('locked') : tv('noRoom'));
    return say(locked ? tv('locked') : tv('noRoom'));
  }
  commit(next, tv('editMove'));
  const moved = next.clips.find((c) => c.id === id);
  if (moved) say(tv('kbMovedTo', { time: spokenTime(moved.start) }));
  focusClip(id);
}

/** Moves the clip (or the selection it is in) to the track above (-1) or below (+1) of its kind. */
export function shiftClipTrack(id: string, shift: -1 | 1): void {
  const p = getV().project;
  const c = p.clips.find((x) => x.id === id);
  const tr = p.tracks.find((t) => t.id === c?.trackId);
  if (!c || !tr) return;
  const same = p.tracks.filter((t) => t.kind === tr.kind);
  if (!same[same.indexOf(tr) + shift]) return say(tv('kbNoTrack'));
  const next = moveClips(p, actedOn(p, id), 0, shift);
  if (!next) {
    toast(tr.locked ? tv('locked') : tv('noRoom'));
    return say(tr.locked ? tv('locked') : tv('noRoom'));
  }
  commit(next, tv('editMove'));
  const to = next.tracks.find((t) => t.id === next.clips.find((x) => x.id === id)?.trackId);
  if (to) say(tv('kbTrack', { track: trackLabel(to) }));
  // The clip is drawn in another lane now: give it the focus again.
  focusClip(id);
}

/** Trims the start or the end of the clip to the playhead. */
export function trimClipToPlayhead(id: string, edge: 'left' | 'right'): void {
  const s = getV();
  const p = s.project;
  const before = p.clips.find((x) => x.id === id);
  if (!before) return;
  if (p.tracks.find((t) => t.id === before.trackId)?.locked) {
    toast(tv('locked'));
    return say(tv('locked'));
  }
  const next = trimClip(p, id, edge, s.playhead);
  const after = next.clips.find((x) => x.id === id);
  if (
    !after ||
    next === p ||
    (Math.abs(after.start - before.start) < 1e-9 &&
      Math.abs(clipEnd(after) - clipEnd(before)) < 1e-9)
  )
    return say(tv('kbTrimNone'));
  commit(next, tv('editTrim'));
  say(
    edge === 'left'
      ? tv('kbTrimStart', { time: spokenTime(after.start) })
      : tv('kbTrimEnd', { time: spokenTime(clipEnd(after)) }),
  );
  focusClip(id);
}

const CLIP_ACTIONS: Record<string, (id: string) => void> = {
  'video.clipPrev': (id) => go(id, 'prev'),
  'video.clipNext': (id) => go(id, 'next'),
  'video.clipUp': (id) => go(id, 'up'),
  'video.clipDown': (id) => go(id, 'down'),
  'video.clipSelect': choose,
  'video.clipBack': (id) => nudgeClip(id, -1 / getV().project.fps),
  'video.clipFwd': (id) => nudgeClip(id, 1 / getV().project.fps),
  'video.clipBackSec': (id) => nudgeClip(id, -1),
  'video.clipFwdSec': (id) => nudgeClip(id, 1),
  'video.clipTrackUp': (id) => shiftClipTrack(id, -1),
  'video.clipTrackDown': (id) => shiftClipTrack(id, 1),
  'video.clipTrimStart': (id) => trimClipToPlayhead(id, 'left'),
  'video.clipTrimEnd': (id) => trimClipToPlayhead(id, 'right'),
};

/** The timeline clip a key press comes from (its element carries data-clip), or null. */
export function clipOfEvent(e: KeyboardEvent): string | null {
  const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('.vs-clip[data-clip]');
  return el?.dataset.clip ?? null;
}

/**
 * Runs the clip command of a key press on a focused clip; true when it was one. AltGr (which
 * Windows reports as Ctrl+Alt) is how [ and ] are typed on many keyboards: it counts as no
 * modifier.
 */
export function runClipKey(e: KeyboardEvent): boolean {
  const id = clipOfEvent(e);
  if (!id) return false;
  const ev =
    e.getModifierState?.('AltGraph') && e.key.length === 1
      ? new KeyboardEvent('keydown', { key: e.key, code: e.code })
      : e;
  const cmd = localCommandFor(ev, 'videoStudio', (x) => CLIP_COMMAND_IDS.has(x));
  const fn = cmd && CLIP_ACTIONS[cmd];
  if (!fn) return false;
  e.preventDefault();
  e.stopPropagation();
  fn(id);
  return true;
}

/** The keys of a command as the help says them ("←", "Alt+→"…). */
function keysOf(...ids: string[]): string {
  return ids
    .map((id) => localKeysById(id)[0] ?? '—')
    .join(' ')
    .replace(/Left/g, '←')
    .replace(/Right/g, '→')
    .replace(/Up/g, '↑')
    .replace(/Down/g, '↓');
}

/** The key help of the timeline (aria-describedby), with the keys as they are set right now. */
export function timelineHelp(): string {
  return tv('tlHelp', {
    nav: keysOf('video.clipPrev', 'video.clipNext', 'video.clipUp', 'video.clipDown'),
    select: localKeysById('video.clipSelect').join(' / ') || '—',
    move: keysOf('video.clipBack', 'video.clipFwd'),
    moveSec: keysOf('video.clipBackSec', 'video.clipFwdSec'),
    track: keysOf('video.clipTrackUp', 'video.clipTrackDown'),
    trim: keysOf('video.clipTrimStart', 'video.clipTrimEnd'),
    split: localKeysById('video.split')[0] ?? '—',
    del: localKeysById('video.delete')[0] ?? '—',
  });
}
