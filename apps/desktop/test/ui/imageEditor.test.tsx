// @vitest-environment jsdom
// F4.13.1: the image editor shows its failure with "Retry" (never as empty), and an empty state
// when there is no picture.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageEditor } from '../../src/renderer/components/image/ImageEditor';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

let workers = 0;

beforeEach(() => {
  workers = 0;
  vi.stubGlobal(
    'Worker',
    class {
      onmessage: unknown = null;
      onerror: unknown = null;
      constructor() {
        workers++;
      }
      postMessage() {}
      terminate() {}
    },
  );
  // The picture cannot be decoded: the editor lands on its error state.
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: () => Promise.reject(new Error('bad')),
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  (window as unknown as { omni: unknown }).omni = {
    bg: { status: () => Promise.resolve({ available: false, models: {} }) },
    // 0C.1: the AI panel lists image models; the upscaler and the cloud option ask their state.
    media: {
      models: () => Promise.resolve([]),
      estimate: () => Promise.resolve({ usd: null, approximate: true, detail: '' }),
    },
    photo: {
      upscaleStatus: () => Promise.resolve({ available: false, ready: false, bytes: 0 }),
      cloudConnected: () => Promise.resolve(false),
    },
    on: () => () => {},
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const noop = () => {};

describe('ImageEditor states', () => {
  it('shows the load failure as an alert with Retry, which loads again', async () => {
    render(<ImageEditor path="C:/a.png" url="blob:x" onClose={noop} onReplaced={noop} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no se pudo|could not/i);
    expect(workers).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(workers).toBe(2));
    await screen.findByRole('alert');
  });

  it('shows the empty state without a picture', () => {
    render(<ImageEditor path="C:/a.png" url="" onClose={noop} onReplaced={noop} />);
    expect(screen.getByText(/ninguna imagen|no picture/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
