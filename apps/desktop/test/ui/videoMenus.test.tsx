// @vitest-environment jsdom
// F4.9.2: the clip menu of the timeline is ui/ContextMenu (Shift+F10 on a chosen clip opens it,
// the empty lanes have none), the curve tabs are ui/Tabs over one drawing, and the texts that were
// written in the .tsx come from video/strings.ts (jsdom resolves the UI language to English).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newProject, type MediaItem, type VideoProject } from '../../src/shared/video';
import { Timeline } from '../../src/renderer/components/video/Timeline';
import { CurvesBlock } from '../../src/renderer/components/video/CurvesBlock';
import { Scopes } from '../../src/renderer/components/video/Scopes';
import { tv } from '../../src/renderer/components/video/strings';
import { getV, setV } from '../../src/renderer/components/video/videoStore';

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

function project(): VideoProject {
  const p = newProject({ name: 'Demo' });
  const media: MediaItem = {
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
  };
  const v1 = p.tracks.find((t) => t.name === 'V1')!;
  return {
    ...p,
    media: [media],
    clips: [{ id: 'c1', mediaId: 'm1', trackId: v1.id, start: 0, in: 0, out: 4, volume: 1 }],
  };
}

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
  setV({ project: project(), selection: [], zoom: 60, dialog: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Timeline clip menu', () => {
  it('the clip is a tab stop and Shift+F10 on it opens the clip menu', async () => {
    render(<Timeline />);
    // F6.4.3: the name says where it is, and one clip is a tab stop even before one is chosen.
    const clip = screen.getByRole('button', {
      name: tv('clipName', { name: 'clip.mp4', track: 'V1', from: '00:00', to: '00:04' }),
    });
    expect(clip.getAttribute('tabindex')).toBe('0');
    act(() => setV({ selection: ['c1'] }));
    expect(clip.getAttribute('tabindex')).toBe('0');
    expect(clip.getAttribute('aria-pressed')).toBe('true');
    clip.focus();
    fireEvent.keyDown(clip, { key: 'F10', shiftKey: true });
    const menu = await screen.findByRole('menu', { name: tv('clipMenu') });
    const items = [...menu.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);
    expect(items.join('|')).toContain(tv('split'));
    expect(items.join('|')).toContain(tv('rippleDelete'));
    // "Detach audio" only when the selection has sound.
    expect(items.join('|')).not.toContain(tv('detachAudio'));
  });

  it('choosing "Delete" runs it on the selection', async () => {
    render(<Timeline />);
    const clip = screen.getByRole('button', { name: /clip\.mp4/ });
    fireEvent.contextMenu(clip);
    expect(getV().selection).toEqual(['c1']);
    const del = await screen.findByRole('menuitem', { name: tv('delete') });
    fireEvent.click(del);
    expect(getV().project.clips).toHaveLength(0);
  });

  it('a right click on an empty lane opens nothing', () => {
    const { container } = render(<Timeline />);
    fireEvent.contextMenu(container.querySelector('.vs-lane')!);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Curve tabs', () => {
  it('are ui/Tabs: arrows move the choice and one panel follows it', async () => {
    render(<CurvesBlock grade={undefined} onChange={() => undefined} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(tabs[0]!.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]!.id);
    act(() => tabs[0]!.focus());
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    const now = screen.getAllByRole('tab');
    await waitFor(() => expect(now[1]!.getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(now[1]);
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(now[1]!.id);
  });
});

describe('Scope tabs', () => {
  it('are ui/Tabs over the one stage (the canvas stays mounted)', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        onmessage = null;
        postMessage() {}
        terminate() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    render(<Scopes source={() => null} playing={false} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.length).toBeGreaterThanOrEqual(3);
    const stage = screen.getByRole('tabpanel');
    const canvas = stage.querySelector('canvas');
    expect(tabs[0]!.getAttribute('aria-controls')).toBe(stage.id);
    act(() => tabs[0]!.focus());
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    await waitFor(() => expect(tabs[1]!.getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(tabs[1]!.id);
    expect(screen.getByRole('tabpanel').querySelector('canvas')).toBe(canvas);
  });
});

describe('Texts', () => {
  it('the labels that were written in Spanish in the .tsx have English versions', () => {
    expect(tv('editTrim')).toBe('Trim');
    expect(tv('editMove')).toBe('Move');
    expect(tv('editPaste')).toBe('Paste');
    expect(tv('editDuplicate')).toBe('Duplicate');
    expect(tv('keySpace')).toBe('Space');
    expect(tv('aiTranscribe')).toBe('AI: transcribe');
  });
});
