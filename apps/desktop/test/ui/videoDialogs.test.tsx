// @vitest-environment jsdom
// F4.9.1: the dialogs of Video Studio are ui/Modal with layer="studio": above the studio, mounted
// in place, Esc closes them (not the studio's own key cascade) and the focus goes back. The record
// dialog tells a failure ("Retry") apart from "nothing to record", and its × has a real name.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal, modalOpen } from '../../src/renderer/ui';
import { RecordDialog } from '../../src/renderer/components/video/RecordDialog';
import {
  ExportDialog,
  RenderQueue,
  RenderQueueDialog,
} from '../../src/renderer/components/video/ExportDialog';
import { getV, setV } from '../../src/renderer/components/video/videoStore';
import type { VideoJobView } from '../../src/shared/api';

// Some module of the studio reads matchMedia while it loads.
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

const RETRY = { name: /reintentar|retry/i };
const CLOSE = { name: /^(cerrar|close)$/i };

function setOmni(video: Record<string, unknown> = {}) {
  (window as unknown as { omni: unknown }).omni = {
    video: {
      recSources: vi.fn().mockResolvedValue([]),
      cancel: vi.fn(),
      reveal: vi.fn(),
      ...video,
    },
    app: {},
    on: () => () => undefined,
  };
}

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  setOmni();
  setV({ dialog: null, jobs: [] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Modal layer="studio"', () => {
  it('mounts in place with the studio layer class, and counts as open', () => {
    const { container } = render(
      <div className="vs-root">
        <Modal layer="studio" title="Hola" onClose={() => undefined}>
          <button>dentro</button>
        </Modal>
      </div>,
    );
    const veil = container.querySelector('.vs-root > .modal-backdrop');
    expect(veil).not.toBeNull();
    expect(veil!.classList.contains('ui-modal-backdrop-studio')).toBe(true);
    expect(modalOpen()).toBe(true);
    cleanup();
    expect(modalOpen()).toBe(false);
  });
});

describe('RecordDialog', () => {
  it('a failure is an error with Retry; an empty list is its own message', async () => {
    const recSources = vi
      .fn()
      .mockRejectedValueOnce(new Error('desktopCapturer kaput'))
      .mockResolvedValueOnce([]);
    setOmni({ recSources });
    render(<RecordDialog onClose={() => undefined} />);
    expect(screen.getByRole('dialog', { name: /grabar pantalla|record screen/i })).toBeTruthy();
    await screen.findByRole('button', RETRY);
    expect(screen.queryByText(/no se encontró nada|nothing to record/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    await screen.findByText(/no se encontró nada|nothing to record/i);
    expect(screen.queryByRole('button', RETRY)).toBeNull();
    expect(recSources).toHaveBeenCalledTimes(2);
  });

  it('the × has a real name, Esc closes it and the focus goes back', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const onClose = vi.fn();
    const { rerender } = render(<RecordDialog onClose={onClose} />);
    expect(screen.getByRole('button', CLOSE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✕' })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true),
    );
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<></>);
    await waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });
});

describe('Export and the render queue', () => {
  it('Export: Esc closes it through the store', () => {
    setV({ dialog: 'export' });
    render(<ExportDialog />);
    expect(screen.getByRole('dialog', { name: /exportar|export/i })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(getV().dialog).toBeNull();
  });

  const job = (over: Partial<VideoJobView>): VideoJobView =>
    ({
      id: 'j1',
      out: 'C:/v/clip.mp4',
      state: 'running',
      progress: 0.4,
      ...over,
    }) as VideoJobView;

  it('the top bar button opens the queue dialog, which lists the jobs', () => {
    setV({ jobs: [job({}), job({ id: 'j2', out: 'C:/v/old.mp4', state: 'done', progress: 1 })] });
    render(<RenderQueue />);
    fireEvent.click(screen.getByRole('button', { name: /40 %/ }));
    expect(getV().dialog).toBe('queue');
    cleanup();
    render(<RenderQueueDialog />);
    expect(screen.getByRole('dialog', { name: /cola de renderizado|render queue/i })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'clip.mp4' })).toBeTruthy();
    const remove = screen.getByRole('button', { name: /old\.mp4/ });
    act(() => remove.click());
    expect(getV().jobs.map((j) => j.id)).toEqual(['j1']);
  });

  it('an empty queue says so', () => {
    render(<RenderQueueDialog />);
    expect(screen.getByText(/no hay exportaciones|no exports/i)).toBeTruthy();
  });
});
