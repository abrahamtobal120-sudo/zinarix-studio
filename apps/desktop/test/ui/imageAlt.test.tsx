// @vitest-environment jsdom
// F6.4.4: text alternatives of images — the "Texto alternativo" field of the Panel de Edición
// (written on blur / Enter, warning while empty), the optional "Describe la imagen" field next to
// an attached thumbnail, and the image editor's canvas named by its file.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Properties } from '../../src/renderer/components/design/Properties';
import { PendingImages } from '../../src/renderer/components/chat/Composer';
import { GeneratedImages } from '../../src/renderer/components/chat/GeneratedImages';
import { setState } from '../../src/renderer/store';
import type { ToolStep } from '../../src/renderer/components/chat/types';
import { ImageEditor } from '../../src/renderer/components/image/ImageEditor';
import { t } from '../../src/renderer/i18n';
import { ti } from '../../src/renderer/components/image/imageStrings';
import type { DesignSelection } from '../../src/shared/design';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const img = (alt: string | null): DesignSelection => ({
  src: 'index.html#7',
  tag: 'img',
  text: '',
  editable: false,
  value: '',
  style: {},
  inline: {},
  rect: { x: 0, y: 0, width: 200, height: 100 },
  parents: [],
  image: 'foto.jpg',
  alt,
  outer: '<img src="foto.jpg">',
});

const props = (sel: DesignSelection, onAlt = vi.fn()) => ({
  sel,
  setStyle: vi.fn(),
  onEditText: vi.fn(),
  onParent: vi.fn(),
  onAlt,
});

describe('Panel de Edición: text alternative of an image', () => {
  it('warns while an image has no alt, linked to the field', () => {
    render(<Properties {...props(img(null))} />);
    const field = screen.getByRole('textbox', { name: t('dzAlt') });
    expect(field).toHaveProperty('value', '');
    const warn = screen.getByText(t('dzAltMissing'));
    expect(field.getAttribute('aria-describedby')).toContain(warn.parentElement!.id);
    // The help says what it is for.
    expect(field.getAttribute('aria-describedby')!.split(' ').length).toBe(2);
  });

  it('an empty alt="" is told apart as decorative', () => {
    render(<Properties {...props(img(''))} />);
    expect(screen.getByText(t('dzAltDecorative'))).toBeTruthy();
    expect(screen.queryByText(t('dzAltMissing'))).toBeNull();
  });

  it('writes on blur and on Enter, once per change, not per key', () => {
    const onAlt = vi.fn();
    render(<Properties {...props(img('Foto'), onAlt)} />);
    const field = screen.getByRole('textbox', { name: t('dzAlt') });
    expect(screen.queryByText(t('dzAltMissing'))).toBeNull();
    fireEvent.change(field, { target: { value: 'Taza  de café' } });
    expect(onAlt).not.toHaveBeenCalled();
    fireEvent.blur(field);
    expect(onAlt).toHaveBeenCalledWith('Taza de café');
    onAlt.mockClear();
    fireEvent.change(field, { target: { value: 'Pan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onAlt).toHaveBeenCalledWith('Pan');
  });

  it('leaving the field untouched writes nothing', () => {
    const onAlt = vi.fn();
    render(<Properties {...props(img('Foto'), onAlt)} />);
    fireEvent.blur(screen.getByRole('textbox', { name: t('dzAlt') }));
    expect(onAlt).not.toHaveBeenCalled();
  });

  it('only images get the field', () => {
    render(<Properties {...props({ ...img(null), tag: 'p', image: undefined, alt: undefined })} />);
    expect(screen.queryByRole('textbox', { name: t('dzAlt') })).toBeNull();
  });
});

describe('Chat: describing an attached image', () => {
  it('each thumbnail has an optional field; its text names the thumbnail', () => {
    const onDescribe = vi.fn();
    const { rerender } = render(
      <PendingImages
        images={[{ name: 'gato.png', mediaType: 'image/png', data: 'AA==' }]}
        onRemove={() => {}}
        onDescribe={onDescribe}
      />,
    );
    const field = screen.getByRole('textbox', {
      name: t('chatImageDescribeLabel', { name: 'gato.png' }),
    });
    expect(screen.getByRole('img').getAttribute('alt')).toBe('gato.png');
    fireEvent.change(field, { target: { value: 'un gato dormido' } });
    expect(onDescribe).toHaveBeenCalledWith(0, 'un gato dormido');
    rerender(
      <PendingImages
        images={[
          { name: 'gato.png', mediaType: 'image/png', data: 'AA==', desc: 'un gato dormido' },
        ]}
        onRemove={() => {}}
        onDescribe={onDescribe}
      />,
    );
    expect(screen.getByRole('img').getAttribute('alt')).toBe('gato.png: un gato dormido');
  });

  it('Enter in the field does not send the message', () => {
    render(
      <PendingImages
        images={[{ name: 'a.png', mediaType: 'image/png', data: 'AA==' }]}
        onRemove={() => {}}
        onDescribe={() => {}}
      />,
    );
    const field = screen.getByRole('textbox');
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe('Image editor: the canvas is named by its file', () => {
  it('reads "Image <file>"', () => {
    vi.stubGlobal(
      'Worker',
      class {
        onmessage: unknown = null;
        postMessage() {}
        terminate() {}
      },
    );
    // Still decoding: the canvas is in the page (hidden until drawn).
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value: () => new Promise(() => {}),
    });
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    (window as unknown as { omni: unknown }).omni = {
      bg: { status: () => Promise.resolve({ available: false, models: {} }) },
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
    const { container } = render(
      <ImageEditor
        path="C:\\fotos\\playa.png"
        url="blob:x"
        onClose={() => {}}
        onReplaced={() => {}}
      />,
    );
    const canvas = container.querySelector('.ie-canvas-wrap canvas');
    expect(canvas?.getAttribute('role')).toBe('img');
    expect(canvas?.getAttribute('aria-label')).toBe(ti('canvasName', { name: 'playa.png' }));
  });
});

describe('Chat: pictures made by generate_image', () => {
  it('shows the saved files of the project, named by the description asked for', async () => {
    const reads: string[] = [];
    (window as unknown as { omni: unknown }).omni = {
      workspace: {
        readBytes: (rel: string) => {
          reads.push(rel);
          return Promise.resolve({ bytes: new Uint8Array([1, 2, 3]), size: 3 });
        },
      },
      on: () => () => {},
    };
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:pic' }));
    act(() => setState({ workspace: { root: 'C:/proj', name: 'proj', branch: null } } as never));
    const step: ToolStep = {
      kind: 'tool',
      id: 't1',
      name: 'generate_image',
      args: { prompt: 'un faro al atardecer', count: 2 },
      status: 'ok',
      output:
        'Generated with x/y in 2 s.\nFiles:\n- C:/proj/media/generated/a.png\n- C:/otra/b.png',
    };
    render(<GeneratedImages step={step} />);
    const pic = await screen.findByRole('img');
    expect(pic.getAttribute('alt')).toBe(
      t('chatGenImageAltOf', { n: 1, of: 2, prompt: 'un faro al atardecer' }),
    );
    // Only the file inside the open folder is read (the other is not shown).
    await waitFor(() => expect(reads).toEqual(['media/generated/a.png']));
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('shows nothing while the call waits or after it failed', () => {
    const step: ToolStep = {
      kind: 'tool',
      id: 't2',
      name: 'generate_image',
      args: { prompt: 'x' },
      status: 'error',
      output: 'Generation failed: quota',
    };
    const { container } = render(<GeneratedImages step={step} />);
    expect(container.innerHTML).toBe('');
  });
});
