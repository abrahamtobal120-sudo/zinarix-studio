// @vitest-environment jsdom
// F4.9.3: the empty timeline says what to do and has an Import button, the zoom slider has its own
// name, the media filters are toggle buttons (aria-pressed), and the studio separators are
// layout/Sash (arrow keys) with a class of their own.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newProject } from '../../src/shared/video';
import { Timeline } from '../../src/renderer/components/video/Timeline';
import { MediaLibrary } from '../../src/renderer/components/video/MediaLibrary';
import { Sash } from '../../src/renderer/layout/Sash';
import { tv } from '../../src/renderer/components/video/strings';
import { setV } from '../../src/renderer/components/video/videoStore';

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
  setV({ project: newProject({ name: 'Demo' }), selection: [], zoom: 60, dialog: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Timeline', () => {
  it('an empty timeline shows the hint and an Import button', () => {
    render(<Timeline />);
    expect(screen.getByText(tv('timelineEmpty'))).toBeTruthy();
    expect(screen.getByRole('button', { name: tv('import') })).toBeTruthy();
  });

  it('the hint goes away once there is a clip', () => {
    const p = newProject({ name: 'Demo' });
    const v1 = p.tracks.find((t) => t.name === 'V1')!;
    setV({
      project: {
        ...p,
        media: [
          {
            id: 'm1',
            path: 'C:\\demo\\clip.mp4',
            name: 'clip.mp4',
            kind: 'video',
            duration: 4,
            width: 640,
            height: 360,
            fps: 30,
            hasVideo: true,
            hasAudio: false,
            size: 1000,
          },
        ],
        clips: [{ id: 'c1', mediaId: 'm1', trackId: v1.id, start: 0, in: 0, out: 4, volume: 1 }],
      },
    });
    render(<Timeline />);
    expect(screen.queryByText(tv('timelineEmpty'))).toBeNull();
  });

  it('the zoom slider is named "Timeline zoom", not "Zoom in"', () => {
    render(<Timeline />);
    expect(screen.getByRole('slider', { name: tv('timelineZoom') })).toBeTruthy();
    expect(screen.queryByRole('slider', { name: tv('zoomIn') })).toBeNull();
  });
});

describe('Media library filters', () => {
  it('are toggle buttons in a named group: one pressed at a time', () => {
    render(<MediaLibrary />);
    const group = screen.getByRole('group', { name: tv('mediaFilter') });
    const all = screen.getByRole('button', { name: tv('all') });
    const audio = screen.getByRole('button', { name: tv('audio') });
    expect(group.contains(all)).toBe(true);
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(audio.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(audio);
    expect(all.getAttribute('aria-pressed')).toBe('false');
    expect(audio.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Studio separators (layout/Sash)', () => {
  it('keep the sash classes, add the studio one and move with the arrows', () => {
    const onStart = vi.fn();
    const onDrag = vi.fn();
    render(
      <Sash
        dir="y"
        className="vs-sash"
        label={tv('resizeTimeline')}
        onStart={onStart}
        onDrag={onDrag}
      />,
    );
    const sep = screen.getByRole('separator', { name: tv('resizeTimeline') });
    expect(sep.className).toBe('sash sash-y vs-sash');
    expect(sep.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(sep, { key: 'ArrowUp' });
    fireEvent.keyDown(sep, { key: 'ArrowDown' });
    fireEvent.keyDown(sep, { key: 'ArrowLeft' });
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(onDrag.mock.calls).toEqual([[-16], [16]]);
  });
});
