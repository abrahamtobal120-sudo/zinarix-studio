// @vitest-environment jsdom
// Redesign F5.2.4: how notices come and go: errors stay, the countdown stops while hovered or
// focused, a swipe to the right dismisses, and one that leaves plays its exit before the others
// move into its place.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastViewport, clearToasts, dismissToast, pushToast } from '../../src/renderer/ui';

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.useRealTimers();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

const box = (text: string) => screen.getByText(text).closest<HTMLElement>('.ui-toast')!;

describe('notice motion', () => {
  it('an error is still there after 10 s, with its close button', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    act(() => void pushToast('Sin conexión', { kind: 'error' }));
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('Sin conexión')).toBeTruthy();
    expect(box('Sin conexión').querySelector('.ui-toast-timer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByText('Sin conexión')).toBeNull();
  });

  it('a timed notice draws its time bar with its duration', () => {
    render(<ToastViewport />);
    act(() => void pushToast('Guardado', { duration: 5000 }));
    expect(box('Guardado').querySelector('.ui-toast-timer')).toBeTruthy();
    expect(box('Guardado').style.getPropertyValue('--ui-toast-ms')).toBe('5000ms');
  });

  it('hovering or focusing stops the countdown; leaving starts it again with the time left', () => {
    vi.useFakeTimers();
    render(<ToastViewport />);
    act(() => void pushToast('Copiado'));
    act(() => vi.advanceTimersByTime(3000));
    fireEvent.pointerEnter(box('Copiado'));
    expect(box('Copiado').hasAttribute('data-paused')).toBe(true);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('Copiado')).toBeTruthy();
    fireEvent.pointerLeave(box('Copiado'));
    expect(box('Copiado').hasAttribute('data-paused')).toBe(false);
    fireEvent.focus(screen.getByRole('button', { name: 'Cerrar' }));
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText('Copiado')).toBeTruthy();
    fireEvent.blur(screen.getByRole('button', { name: 'Cerrar' }));
    act(() => vi.advanceTimersByTime(900));
    expect(screen.getByText('Copiado')).toBeTruthy();
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByText('Copiado')).toBeNull();
  });

  it('a swipe to the right dismisses; a short one springs back', () => {
    render(<ToastViewport />);
    act(() => void pushToast('Listo'));
    const el = box('Listo');
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 130 });
    expect(el.style.transform).toBe('translateX(30px)');
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 130 });
    expect(el.style.transform).toBe('');
    expect(screen.getByText('Listo')).toBeTruthy();
    fireEvent.pointerDown(el, { button: 0, pointerId: 2, clientX: 100 });
    fireEvent.pointerMove(el, { pointerId: 2, clientX: 40 });
    expect(el.style.transform).toBe('');
    fireEvent.pointerMove(el, { pointerId: 2, clientX: 200 });
    act(() => void fireEvent.pointerUp(el, { pointerId: 2, clientX: 200 }));
    expect(screen.queryByText('Listo')).toBeNull();
  });

  it('with 3 notices, closing the middle one plays its exit, then the others close up', async () => {
    // A fake Web Animations API: each animation ends when the test says so.
    const ends: (() => void)[] = [];
    const frames: Keyframe[][] = [];
    HTMLElement.prototype.animate = function (kf: Keyframe[]) {
      frames.push(kf);
      let end!: () => void;
      const finished = new Promise<void>((r) => (end = r));
      ends.push(end);
      return { finished, addEventListener() {} } as unknown as Animation;
    } as HTMLElement['animate'];
    // Each notice is drawn 40px under the one before it.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains('ui-toast')) return new DOMRect();
        const all = [...document.querySelectorAll('.ui-toast')];
        return new DOMRect(0, all.indexOf(this) * 40, 240, 32);
      });
    try {
      render(<ToastViewport />);
      let middle = 0;
      act(() => {
        pushToast('uno');
        middle = pushToast('dos');
        pushToast('tres');
      });
      frames.length = 0;
      act(() => dismissToast(middle));
      // Still drawn while it leaves, but hidden from the live region and the keyboard.
      const leaving = box('dos');
      expect(leaving.dataset.state).toBe('closed');
      expect(leaving.getAttribute('aria-hidden')).toBe('true');
      expect(frames.at(-1)!.at(-1)!.opacity).toBe(0);
      expect(String(frames.at(-1)!.at(-1)!.transform)).toMatch(/^translateX\(\d+px\)$/);
      expect(document.querySelectorAll('.ui-toast')).toHaveLength(3);
      frames.length = 0;
      await act(async () => {
        for (const end of ends.splice(0)) end();
        await Promise.resolve();
      });
      expect(screen.queryByText('dos')).toBeNull();
      expect(document.querySelectorAll('.ui-toast')).toHaveLength(2);
      // "tres" moved up from 80 to 40: it slides from its old place, with a transform only.
      expect(frames).toContainEqual([{ transform: 'translate(0px, 40px)' }, { transform: 'none' }]);
    } finally {
      rect.mockRestore();
    }
  });
});
