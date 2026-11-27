// @vitest-environment jsdom
// Redesign F5.2.3b: the modal leaves with a short animation, without orphan veils.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalShell } from '../../src/renderer/components/ModalShell';
import { Modal } from '../../src/renderer/ui/Modal';

type Call = { frames: Keyframe[]; opts: KeyframeAnimationOptions };
let calls: Call[] = [];
const proto = Element.prototype as unknown as Record<string, unknown>;

beforeAll(() => {
  Element.prototype.getClientRects = function () {
    return [{ width: 1, height: 1 }] as unknown as DOMRectList;
  };
  // jsdom has no Web Animations: a fake one that ends after its duration.
  proto.animate = function (frames: Keyframe[], opts: KeyframeAnimationOptions) {
    calls.push({ frames, opts });
    const finished = new Promise<void>((r) => setTimeout(r, Number(opts.duration)));
    return { finished, addEventListener() {}, cancel() {} };
  };
  proto.getAnimations = () => [];
});

afterAll(() => {
  delete proto.animate;
  delete proto.getAnimations;
});

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

/** Lets the exit animations and their removal run. */
async function settle(ms = 400) {
  await act(async () => {
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const veils = () => document.querySelectorAll('.modal-backdrop').length;

function Settings() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Ajustes</button>
      {open && (
        <ModalShell className="settings" labelledBy="settings-title" onClose={() => setOpen(false)}>
          <h2 id="settings-title">Ajustes</h2>
          <button>Dentro</button>
        </ModalShell>
      )}
    </>
  );
}

describe('Modal way out', () => {
  it('opening and closing Settings 10 times fast leaves no veil behind', async () => {
    render(<Settings />);
    const opener = screen.getByRole('button', { name: 'Ajustes' });
    for (let i = 0; i < 10; i++) {
      opener.focus();
      fireEvent.click(opener);
      expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await act(async () => {
        await Promise.resolve();
      });
      // The focus is back at once, and the leaving copy is not a dialog any more.
      expect(document.activeElement).toBe(opener);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    const leaving = document.querySelectorAll<HTMLElement>('.modal-backdrop');
    expect(leaving.length).toBeGreaterThan(0);
    for (const v of leaving) {
      expect(v.dataset.state).toBe('closed');
      expect(v.getAttribute('aria-hidden')).toBe('true');
      expect(v.inert).toBe(true);
      expect(v.querySelector('[id]')).toBeNull();
    }
    await settle();
    expect(veils()).toBe(0);
  });

  it('leaves in 70 % of the entry with --ease-exit', async () => {
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.opts.duration).toBe(Math.round(220 * 0.7));
      expect(c.opts.easing).toBe('cubic-bezier(0.3, 0, 1, 1)');
    }
    expect(veils()).toBe(0);
  });

  it('with reduced motion it only fades, in --motion-micro', async () => {
    document.documentElement.dataset.motion = 'reduce';
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Ajustes' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    // The box only moved, so it has nothing left to play; the veil fades.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.opts.duration).toBe(80);
    expect(calls[0]!.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(veils()).toBe(0);
  });

  it('open={false} keeps it mounted while it leaves, then unmounts it', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <button>Abrir</button>
        <Modal open onClose={onClose} title="Título">
          <button>Dentro</button>
        </Modal>
      </>,
    );
    const opener = screen.getByRole('button', { name: 'Abrir' });
    opener.focus();
    rerender(
      <>
        <button>Abrir</button>
        <Modal open={false} onClose={onClose} title="Título">
          <button>Dentro</button>
        </Modal>
      </>,
    );
    expect(veils()).toBe(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Esc no longer belongs to it.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await settle();
    expect(veils()).toBe(0);
  });
});
