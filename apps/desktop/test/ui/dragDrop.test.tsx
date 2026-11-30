// @vitest-environment jsdom
// Rediseño F5.4.2: drag and drop. The phases of the window veil (over, dropped, leaving, gone),
// that it never stays stuck, the highlight of a drop target, the lifted chat row and the
// separator line. The animations themselves are verified in the app.
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DragEvent as ReactDragEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened = vi.hoisted(() => {
  // jsdom has no AnimationEvent, and without it React listens to a vendor-prefixed name.
  const g = globalThis as { AnimationEvent?: unknown };
  g.AnimationEvent ??= class extends Event {
    animationName: string;
    constructor(type: string, init: EventInit & { animationName?: string } = {}) {
      super(type, init);
      this.animationName = init.animationName ?? '';
    }
  };
  return [] as string[];
});
vi.mock('../../src/renderer/store', () => ({
  api: () => ({ app: { pathForFile: (f: File) => `C:/x/${f.name}` } }),
  openDropped: (p: string) => void opened.push(p),
}));
vi.mock('../../src/renderer/components/video/videoStore', () => ({
  getV: () => ({ open: false, minimized: false }),
  openStudio: () => undefined,
}));
vi.mock('../../src/renderer/components/video/videoCommands', () => ({
  isStudioFile: () => false,
}));

import { DROP_IDLE_MS, DropOverlay, leftWindow } from '../../src/renderer/layout/DropOverlay';
import { Sash } from '../../src/renderer/layout/Sash';
import { dragHasImage, useDragHover } from '../../src/renderer/components/chat/dragHover';
import { startChatDrag } from '../../src/renderer/components/chat/ChatList';

const RENDERER = join(__dirname, '../../src/renderer');
const css = (f: string) => readFileSync(join(RENDERER, f), 'utf8');

/** jsdom has no DragEvent / DataTransfer: a plain event with the fields the code reads. */
function drag(
  type: string,
  opts: { files?: File[]; types?: string[]; x?: number; y?: number; target?: EventTarget } = {},
) {
  const files = opts.files ?? [new File(['x'], 'proj')];
  const ev = new Event(type, { bubbles: true, cancelable: true });
  const dt = {
    types: opts.types ?? ['Files'],
    files,
    items: files.map((f) => ({ kind: 'file', type: f.type })),
    dropEffect: 'none',
  };
  Object.assign(ev, { dataTransfer: dt, clientX: opts.x ?? 200, clientY: opts.y ?? 200 });
  (opts.target ?? document.body).dispatchEvent(ev);
  return ev;
}

const overlay = () => document.querySelector('.drop-overlay');

/** An animationend that carries its name (the class is defined above for jsdom). */
function animEnd(el: Element, animationName: string) {
  el.dispatchEvent(new AnimationEvent('animationend', { bubbles: true, animationName }));
}

beforeEach(() => {
  vi.useFakeTimers();
  opened.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('window drop veil (F5.4.2)', () => {
  it('shows while files are over the window and fades out when the drag leaves', () => {
    render(<DropOverlay />);
    expect(overlay()).toBeNull();
    act(() => void drag('dragenter'));
    expect(overlay()?.className).toContain('is-over');
    act(() => void drag('dragleave'));
    expect(overlay()?.className).toContain('is-leaving');
    // The fade-out ends the overlay.
    act(() => {
      animEnd(overlay()!, 'm-fade-out');
    });
    expect(overlay()).toBeNull();
  });

  it('leaving through the edge of the window hides it even when the count is off', () => {
    render(<DropOverlay />);
    act(() => {
      drag('dragenter');
      drag('dragenter'); // a child: depth 2
    });
    act(() => void drag('dragleave', { x: 0, y: 300 }));
    expect(overlay()?.className).toContain('is-leaving');
  });

  it('never stays: without dragover the veil goes after DROP_IDLE_MS, then the timer removes it', () => {
    render(<DropOverlay />);
    act(() => {
      drag('dragenter');
      drag('dragenter');
    });
    // A dragover keeps it.
    act(() => {
      vi.advanceTimersByTime(DROP_IDLE_MS - 100);
      drag('dragover');
      vi.advanceTimersByTime(DROP_IDLE_MS - 100);
    });
    expect(overlay()?.className).toContain('is-over');
    // A lost dragleave (Esc, release elsewhere): no more dragover.
    act(() => void vi.advanceTimersByTime(DROP_IDLE_MS + 10));
    expect(overlay()?.className).toContain('is-leaving');
    // Even if the fade never ends (hidden window), the backup timer removes it.
    act(() => void vi.advanceTimersByTime(900));
    expect(overlay()).toBeNull();
  });

  it('a drop pops the box, opens the folder and then goes', () => {
    render(<DropOverlay />);
    act(() => void drag('dragenter'));
    let ev: Event | undefined;
    act(() => {
      ev = drag('drop');
    });
    expect(ev?.defaultPrevented).toBe(true);
    expect(overlay()?.className).toContain('is-dropped');
    expect(opened).toEqual(['C:/x/proj']);
    // The box's pop does not end the overlay; the veil's fade does.
    act(() => {
      animEnd(overlay()!.querySelector('.drop-box')!, 'm-pop');
    });
    expect(overlay()).not.toBeNull();
    act(() => {
      animEnd(overlay()!, 'm-fade-out');
    });
    expect(overlay()).toBeNull();
  });

  it('a dragover after the veil started fading brings it back', () => {
    render(<DropOverlay />);
    act(() => void drag('dragenter'));
    act(() => void drag('dragleave'));
    expect(overlay()?.className).toContain('is-leaving');
    act(() => void drag('dragover'));
    expect(overlay()?.className).toContain('is-over');
  });

  it('a picture over the chat box is not the veil (the box takes it)', () => {
    render(
      <>
        <DropOverlay />
        <div className="chat-input">
          <textarea />
        </div>
      </>,
    );
    const box = document.querySelector('.chat-input textarea')!;
    const img = [new File(['x'], 'a.png', { type: 'image/png' })];
    act(() => {
      drag('dragenter', { files: img, target: box });
      drag('dragover', { files: img, target: box });
    });
    expect(overlay()).toBeNull();
  });

  it('leftWindow is true only on or past the edges', () => {
    expect(leftWindow(0, 50, 800, 600)).toBe(true);
    expect(leftWindow(50, 0, 800, 600)).toBe(true);
    expect(leftWindow(800, 50, 800, 600)).toBe(true);
    expect(leftWindow(50, 600, 800, 600)).toBe(true);
    expect(leftWindow(400, 300, 800, 600)).toBe(false);
  });

  it('CSS: fade in, scale in, breath, pop, fade out, and fades only with reduced motion', () => {
    const s = css('styles/09-start.css');
    expect(s).toMatch(/\.drop-overlay \{[^}]*animation: m-fade-in/);
    expect(s).toMatch(/\.drop-box \{[^}]*animation: m-scale-in/);
    expect(s).toMatch(/\.is-over \.drop-box::after \{[^}]*animation: m-pulse[^;]*infinite/);
    expect(s).toMatch(/\.is-dropped \.drop-box \{[^}]*animation: m-pop[^;]*--ease-spring/);
    expect(s).toMatch(/\.drop-overlay\.is-leaving \{[^}]*animation: m-fade-out/);
    expect(s).toMatch(/html\[data-motion='reduce'\] \.drop-overlay\.is-over \.drop-box::after/);
  });
});

describe('drop targets (F5.4.2)', () => {
  const ev = (types: string[], items: { kind: string; type: string }[] = [], inside = false) =>
    ({
      dataTransfer: { types, items },
      currentTarget: { contains: () => inside },
      relatedTarget: null,
    }) as unknown as ReactDragEvent;

  it('useDragHover: on while an accepted drag is over, off on leave, drop or silence', () => {
    const { result } = renderHook(() => useDragHover((e) => e.dataTransfer.types.includes('X')));
    act(() => void result.current.onOver(ev(['Files'])));
    expect(result.current.over).toBe(false);
    act(() => void result.current.onOver(ev(['X'])));
    expect(result.current.over).toBe(true);
    // Leaving into a child keeps it; leaving the target clears it.
    act(() => result.current.onLeave(ev(['X'], [], true)));
    expect(result.current.over).toBe(true);
    act(() => result.current.onLeave(ev(['X'])));
    expect(result.current.over).toBe(false);
    // A lost dragleave: cleared after DROP_IDLE_MS without dragover.
    act(() => void result.current.onOver(ev(['X'])));
    act(() => void vi.advanceTimersByTime(DROP_IDLE_MS + 10));
    expect(result.current.over).toBe(false);
  });

  it('dragHasImage looks at the item types', () => {
    expect(dragHasImage(ev(['Files'], [{ kind: 'file', type: 'image/png' }]))).toBe(true);
    expect(dragHasImage(ev(['Files'], [{ kind: 'file', type: 'text/plain' }]))).toBe(false);
  });

  it('the chat row lifts while dragged and drops back on dragend', () => {
    const row = document.createElement('div');
    const e = {
      currentTarget: row,
      dataTransfer: { setData: () => undefined, effectAllowed: '' },
    } as unknown as ReactDragEvent;
    startChatDrag(e, { chat: 'c1', from: undefined });
    expect(row.classList.contains('is-dragged')).toBe(true);
    row.dispatchEvent(new Event('dragend'));
    expect(row.classList.contains('is-dragged')).toBe(false);
  });

  it('CSS: the targets are told apart by shape, not only colour', () => {
    const cloud = css('styles/16-cloud.css');
    expect(cloud).toMatch(/\.chat-list-group \{[^}]*outline: 1px dashed transparent/);
    expect(cloud).toMatch(/\.chat-list-group\.drop \{[^}]*box-shadow: inset 3px 0 0/);
    expect(cloud).toMatch(
      /\.is-dragged\[draggable\] \{[^}]*transform: scale\(1\.02\)[^}]*box-shadow/,
    );
    const comp = css('components/chat/composer.css');
    expect(comp).toMatch(/\.is-drop-target \{[^}]*border-style: dashed/);
    expect(comp).toMatch(/\.is-drop-target::after \{[^}]*content: attr\(data-drop-label\)/);
    expect(comp).toMatch(/\.is-drop-target::after \{[^}]*var\(--scrim-soft\)/);
    expect(comp).toMatch(/\.chat-input \.chat-image \{[^}]*animation: m-pop/);
  });
});

describe('separator line (F5.4.2)', () => {
  it('is marked while held and unmarked on release', () => {
    const { container } = render(<Sash dir="x" label="Ancho" onDrag={() => undefined} />);
    const el = container.querySelector('.sash') as HTMLElement;
    el.setPointerCapture = () => undefined;
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 10 });
    expect(el.classList.contains('is-dragging')).toBe(true);
    expect(document.body.classList.contains('dragging')).toBe(true);
    fireEvent.pointerUp(el, { pointerId: 1 });
    expect(el.classList.contains('is-dragging')).toBe(false);
    expect(document.body.classList.contains('dragging')).toBe(false);
  });

  it('CSS: the line widens with transform and takes the accent on hover, focus and drag', () => {
    const s = css('styles/20-a11y.css');
    expect(s).toMatch(/\.sash-x::after \{\s*transform: scaleX\(0\.5\)/);
    expect(s).toMatch(
      /\.sash:is\(:hover, :focus-visible, \.is-dragging\)::after \{[^}]*opacity: 1/,
    );
    expect(s).toMatch(/\.sash-x\.is-dragging::after \{\s*transform: scaleX\(1\.5\)/);
    expect(s).toMatch(/\.sash-y\.is-dragging::after \{\s*transform: scaleY\(1\.5\)/);
    // No separator paints its own hover background any more.
    expect(css('styles/03-layout.css')).not.toMatch(/\.sash:hover/);
  });
});
