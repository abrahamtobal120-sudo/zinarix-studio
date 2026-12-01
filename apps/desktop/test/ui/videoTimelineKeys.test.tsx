// @vitest-environment jsdom
// F6.4.3: the timeline without a mouse. The clips are one tab stop with a name that says where
// they are; on a focused clip the arrows go from clip to clip and track to track, Enter / Space
// choose it, Alt+arrows move it or change its track, [ and ] trim it to the playhead, and every
// change is announced. The playhead is a slider and the markers are buttons.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newProject, type VideoProject } from '../../src/shared/video';
import {
  addMarkerAtPlayhead,
  deleteSelection,
  Timeline,
} from '../../src/renderer/components/video/Timeline';
import { tv } from '../../src/renderer/components/video/strings';
import { getV, setV } from '../../src/renderer/components/video/videoStore';
import {
  clipNeighbor,
  firstClipId,
  runClipKey,
  spokenTime,
  tabStopClip,
} from '../../src/renderer/components/video/timelineKeys';
import {
  CLIP_COMMAND_IDS,
  localCommandFor,
  localShortcuts,
} from '../../src/renderer/localShortcuts';

const said = vi.hoisted(() => [] as string[]);
vi.hoisted(() => {
  window.matchMedia ??= (() => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/announce', async (orig) => ({
  ...(await orig<typeof import('../../src/renderer/announce')>()),
  announce: (text: string) => void said.push(text),
}));

const media = {
  id: 'm1',
  path: 'C:\\demo\\clip.mp4',
  name: 'clip.mp4',
  kind: 'video' as const,
  duration: 20,
  width: 640,
  height: 360,
  fps: 30,
  hasVideo: true,
  hasAudio: false,
  size: 1000,
};

/** Two video tracks (V2 above V1): V1 has c1 [0, 4) and c2 [5, 8); V2 has c3 [1, 3). */
function project(): VideoProject {
  const p = newProject({ name: 'Demo' });
  const v1 = p.tracks.find((t) => t.name === 'V1')!.id;
  const v2 = p.tracks.find((t) => t.name === 'V2')!.id;
  return {
    ...p,
    media: [media],
    clips: [
      { id: 'c1', mediaId: 'm1', trackId: v1, start: 0, in: 0, out: 4, volume: 1 },
      { id: 'c2', mediaId: 'm1', trackId: v1, start: 5, in: 5, out: 8, volume: 1 },
      { id: 'c3', mediaId: 'm1', trackId: v2, start: 1, in: 10, out: 12, volume: 1 },
    ],
  };
}
const trackOf = (id: string) => {
  const p = getV().project;
  return p.tracks.find((t) => t.id === p.clips.find((c) => c.id === id)?.trackId)?.name;
};
const clipOf = (id: string) => getV().project.clips.find((c) => c.id === id)!;
const clipEl = (id: string) => document.querySelector<HTMLElement>(`.vs-clip[data-clip="${id}"]`)!;
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  (window as unknown as { omni: unknown }).omni = { video: {}, app: {}, on: () => () => undefined };
  setV({ project: project(), selection: [], zoom: 60, playhead: 0, dialog: null, past: [] });
  said.length = 0;
  // jsdom lays nothing out: give the timeline a width so the clips in view are drawn.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 1200,
  });
  // What useStudioKeys does for a key on a clip (it listens on window, in the capture phase).
  window.addEventListener('keydown', runClipKey, true);
});
afterEach(() => {
  window.removeEventListener('keydown', runClipKey, true);
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  cleanup();
  vi.unstubAllGlobals();
});

describe('pure helpers', () => {
  it('say times as minutes:seconds with up to hundredths', () => {
    expect(spokenTime(12.5, ',')).toBe('00:12,5');
    expect(spokenTime(65.25, '.')).toBe('01:05.25');
    expect(spokenTime(3, ',')).toBe('00:03');
    expect(spokenTime(1 / 30, ',')).toBe('00:00,03');
  });

  it('find the clip before, after, above and below', () => {
    const p = project();
    expect(clipNeighbor(p, 'c1', 'next')).toBe('c2');
    expect(clipNeighbor(p, 'c2', 'prev')).toBe('c1');
    expect(clipNeighbor(p, 'c1', 'prev')).toBeNull();
    // V2 is above V1: from c1 (at 0 s) up is c3, the closest in time; from c3 down is c1 (under it).
    expect(clipNeighbor(p, 'c2', 'up')).toBe('c3');
    expect(clipNeighbor(p, 'c3', 'down')).toBe('c1');
    expect(clipNeighbor(p, 'c3', 'up')).toBeNull();
    expect(firstClipId(p)).toBe('c3');
  });

  it('give the tab stop to the last focused clip, else the chosen one, else the first', () => {
    const p = project();
    expect(tabStopClip(p, [], null)).toBe('c3');
    expect(tabStopClip(p, ['c2'], null)).toBe('c2');
    expect(tabStopClip(p, ['c2'], 'c1')).toBe('c1');
    expect(tabStopClip(p, ['gone'], 'gone')).toBe('c3');
  });

  it('the clip keys are local commands of Video Studio and do not hide the others', () => {
    const ids = localShortcuts()
      .filter((s) => s.when === 'videoStudio')
      .map((s) => s.id);
    for (const id of CLIP_COMMAND_IDS) expect(ids).toContain(id);
    expect(ids).toContain('video.marker');
    const left = new KeyboardEvent('keydown', { key: 'ArrowLeft' });
    const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space' });
    const onClip = (id: string) => CLIP_COMMAND_IDS.has(id);
    expect(localCommandFor(left, 'videoStudio', onClip)).toBe('video.clipPrev');
    expect(localCommandFor(left, 'videoStudio', (id) => !onClip(id))).toBeNull();
    expect(localCommandFor(space, 'videoStudio', onClip)).toBe('video.clipSelect');
    expect(localCommandFor(space, 'videoStudio', (id) => !onClip(id))).toBe('video.playPause');
  });
});

describe('Timeline by keyboard', () => {
  it('is a named application with its key help, and the clips are one tab stop', () => {
    render(<Timeline />);
    const app = screen.getByRole('application', { name: tv('tlApp') });
    const help = document.getElementById(app.getAttribute('aria-describedby')!)!;
    expect(help.textContent).toContain('Alt+');
    expect(help.textContent).toContain('[');
    const stops = [...document.querySelectorAll<HTMLElement>('.vs-clip')].filter(
      (c) => c.tabIndex === 0,
    );
    expect(stops.map((c) => c.dataset.clip)).toEqual(['c3']);
    expect(clipEl('c1').getAttribute('aria-label')).toBe(
      tv('clipName', { name: 'clip.mp4', track: 'V1', from: spokenTime(0), to: spokenTime(4) }),
    );
  });

  it('arrows move the focus from clip to clip and track to track, and it keeps the tab stop', () => {
    render(<Timeline />);
    act(() => clipEl('c1').focus());
    press('ArrowRight');
    expect(document.activeElement).toBe(clipEl('c2'));
    expect(clipEl('c2').tabIndex).toBe(0);
    expect(clipEl('c1').tabIndex).toBe(-1);
    press('ArrowRight');
    expect(said.at(-1)).toBe(tv('kbEdge'));
    press('ArrowUp');
    expect(document.activeElement).toBe(clipEl('c3'));
    press('ArrowDown');
    expect(document.activeElement).toBe(clipEl('c1'));
  });

  it('Enter or Space choose the clip; Alt+arrows move it a frame or a second', () => {
    render(<Timeline />);
    act(() => clipEl('c2').focus());
    press(' ', { code: 'Space' });
    expect(getV().selection).toEqual(['c2']);
    expect(said.at(-1)).toBe(tv('kbChosen', { name: 'clip.mp4' }));
    press('ArrowRight', { altKey: true });
    expect(clipOf('c2').start).toBeCloseTo(5 + 1 / 30, 6);
    press('ArrowRight', { altKey: true, shiftKey: true });
    expect(clipOf('c2').start).toBeCloseTo(6 + 1 / 30, 6);
    expect(said.at(-1)).toBe(tv('kbMovedTo', { time: spokenTime(6 + 1 / 30) }));
    // Two seconds back fit; the third would go over c1 (ends at 4): it stays and says why.
    for (let i = 0; i < 3; i++) press('ArrowLeft', { altKey: true, shiftKey: true });
    expect(clipOf('c2').start).toBeCloseTo(4 + 1 / 30, 6);
    expect(said.at(-1)).toBe(tv('noRoom'));
    expect(document.activeElement).toBe(clipEl('c2'));
    // Each move is one step of the history (Ctrl+Z undoes it).
    expect(getV().past.length).toBe(4);
  });

  it('Alt+Up and Alt+Down change the track and keep the focus on the clip', () => {
    render(<Timeline />);
    act(() => clipEl('c2').focus());
    press('ArrowUp', { altKey: true });
    expect(trackOf('c2')).toBe('V2');
    expect(said.at(-1)).toBe(tv('kbTrack', { track: 'V2' }));
    expect(document.activeElement).toBe(clipEl('c2'));
    press('ArrowUp', { altKey: true });
    expect(trackOf('c2')).toBe('V2');
    expect(said.at(-1)).toBe(tv('kbNoTrack'));
    press('ArrowDown', { altKey: true });
    expect(trackOf('c2')).toBe('V1');
  });

  it('[ and ] trim the start or the end to the playhead', () => {
    render(<Timeline />);
    act(() => clipEl('c2').focus());
    act(() => setV({ playhead: 6 }));
    press('[');
    expect(clipOf('c2').start).toBe(6);
    expect(clipOf('c2').in).toBe(6);
    expect(said.at(-1)).toBe(tv('kbTrimStart', { time: spokenTime(6) }));
    act(() => setV({ playhead: 7 }));
    press(']');
    expect(clipOf('c2').out).toBe(7);
    expect(said.at(-1)).toBe(tv('kbTrimEnd', { time: spokenTime(7) }));
    // AltGr+[ (Ctrl+Alt on Windows) is how many keyboards type it: it trims too.
    act(() => setV({ playhead: 6.5 }));
    act(() => {
      const e = new KeyboardEvent('keydown', {
        key: '[',
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(e, 'getModifierState', { value: (k: string) => k === 'AltGraph' });
      document.activeElement!.dispatchEvent(e);
    });
    expect(clipOf('c2').start).toBe(6.5);
  });

  it('deleting the focused clip hands the focus to its neighbour', () => {
    render(<Timeline />);
    act(() => clipEl('c2').focus());
    press('Enter');
    act(() => deleteSelection(false));
    expect(getV().project.clips.some((c) => c.id === 'c2')).toBe(false);
    expect(document.activeElement).toBe(clipEl('c1'));
    expect(said.at(-1)).toBe(tv('kbDeleted', { n: 1 }));
  });

  it('the playhead is a slider that moves with the keys', () => {
    render(<Timeline />);
    const ph = screen.getByRole('slider', { name: tv('playhead') });
    expect(ph.tabIndex).toBe(0);
    act(() => ph.focus());
    fireEvent.keyDown(ph, { key: 'ArrowRight' });
    expect(getV().playhead).toBeCloseTo(1 / 30, 6);
    fireEvent.keyDown(ph, { key: 'ArrowRight', shiftKey: true });
    expect(getV().playhead).toBeCloseTo(1 + 1 / 30, 6);
    fireEvent.keyDown(ph, { key: 'End' });
    expect(getV().playhead).toBe(8);
    expect(ph.getAttribute('aria-valuetext')).toBe(spokenTime(8));
  });

  it('M adds a marker that is a button: Enter goes to it, Delete removes it', () => {
    render(<Timeline />);
    act(() => setV({ playhead: 2 }));
    act(() => addMarkerAtPlayhead());
    expect(said.at(-1)).toBe(tv('kbMarker', { time: spokenTime(2) }));
    const mk = screen.getByRole('button', { name: tv('markerBtn', { name: '1', time: '00:02' }) });
    act(() => setV({ playhead: 0 }));
    fireEvent.click(mk);
    expect(getV().playhead).toBe(2);
    fireEvent.keyDown(mk, { key: 'Delete' });
    expect(getV().project.markers.length).toBe(0);
  });
});
