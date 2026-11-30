// @vitest-environment jsdom
// F4.13.6f: the graphics panel on the ui/ components, with its states.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GraphicsPanel } from '../../src/renderer/components/graphics/GraphicsPanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/components/paint/PaintView', () => ({ newPaintFile: vi.fn() }));

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  setState({ workspace: { root: 'C:/proj', name: 'proj' } as never });
});
afterEach(() => {
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F4.13.6f graphics panel', () => {
  it('no raw controls and no empty alt are left', () => {
    const src = readFileSync(
      'apps/desktop/src/renderer/components/graphics/GraphicsPanel.tsx',
      'utf8',
    );
    expect(src.match(/<(button|input|select|textarea)\b/g)).toBeNull();
    expect(src).not.toContain('alt=""');
  });

  it('controls have names and no designs is an empty state', async () => {
    setOmni({ workspace: { listFiles: vi.fn().mockResolvedValue([]) } });
    render(<GraphicsPanel />);
    expect(await screen.findByText(/todavía no hay diseños|no designs/i)).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /ancho|width/i })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /alto|height/i })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /dibuje la ia|ai to draw/i })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: /lienzo|canvas/i })).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /vista previa|preview/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /actualizar|refresh/i })).toBeTruthy();
  });

  it('a failed listing never guesses a name and overwrites a design', async () => {
    const writeFile = vi.fn().mockResolvedValue(undefined);
    let calls = 0;
    const listFiles = vi
      .fn()
      .mockImplementation(() =>
        ++calls === 1 ? Promise.resolve([]) : Promise.reject(new Error('kaput')),
      );
    setOmni({
      workspace: { listFiles, writeFile, createDir: vi.fn().mockResolvedValue(undefined) },
    });
    render(<GraphicsPanel />);
    await screen.findByText(/todavía no hay diseños|no designs/i);
    fireEvent.click(screen.getByRole('button', { name: /^(crear|create)$/i }));
    await waitFor(() => expect(listFiles).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(writeFile).not.toHaveBeenCalled();
  });
});
