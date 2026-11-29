// @vitest-environment jsdom
// F4.13.6e: the SketchUp panel on the ui/ components; the box sizes have names.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SketchupPanel } from '../../src/renderer/components/sketchup/SketchupPanel';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F4.13.6e SketchUp panel', () => {
  it('the ask box and the box sizes have accessible names', async () => {
    setOmni({
      sketchup: {
        status: vi.fn().mockResolvedValue({
          active: { year: 2024 },
          extension: { installed: true, outdated: false },
          connected: true,
          running: { version: '24', model: '', title: '' },
        }),
      },
      workspace: { listFiles: vi.fn().mockResolvedValue([]) },
    });
    render(<SketchupPanel />);
    expect(await screen.findByRole('spinbutton', { name: /ancho|width/i })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /fondo|depth/i })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: /alto|height/i })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /pedir a la ia|ask the ai/i })).toBeTruthy();
  });

  it('the file has no raw controls left and no empty alt', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(
      'apps/desktop/src/renderer/components/sketchup/SketchupPanel.tsx',
      'utf8',
    );
    expect(src.match(/<(button|input|select|textarea)\b/g)).toBeNull();
    expect(src).not.toContain('alt=""');
  });
});
