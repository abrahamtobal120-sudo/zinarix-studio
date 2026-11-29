// @vitest-environment jsdom
// F4.13.6c: the Hardware panel on the ui/ components (receta RM), with its states kept.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HardwarePanel } from '../../src/renderer/components/hardware/HardwarePanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

const FILES = ['HardwarePanel.tsx', 'LibrariesBox.tsx', 'SerialPlot.tsx'];

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = { on: () => () => undefined, ...over };
}

beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F4.13.6c Hardware panel', () => {
  it('the files have no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of FILES) {
      const src = readFileSync(`apps/desktop/src/renderer/components/hardware/${f}`, 'utf8');
      expect(src.match(/<(button|input|select|textarea)\b/g), f).toBeNull();
    }
  });

  it('"not installed" offers its actions as ui buttons', async () => {
    setState({ workspace: { root: 'C:/p' } } as never);
    setOmni({
      pio: { status: vi.fn().mockResolvedValue({ state: 'missing' }) },
    });
    render(<HardwarePanel />);
    const install = await screen.findByRole('button', { name: /terminal/i });
    expect(install.getAttribute('data-ui')).toBe('button');
    expect(
      screen.getByRole('button', { name: /actualizar|refresh/i }).getAttribute('data-ui'),
    ).toBe('button');
  });

  it('a ready project labels its fields and switches the monitor view', async () => {
    setState({ workspace: { root: 'C:/p' } } as never);
    const env = {
      name: 'uno',
      platform: 'atmelavr',
      board: 'uno',
      framework: 'arduino',
      monitorSpeed: 9600,
      uploadPort: null,
      monitorPort: null,
      libDeps: [],
    };
    setOmni({
      pio: {
        status: vi.fn().mockResolvedValue({ state: 'ready', version: '6.1', bin: 'pio' }),
        projects: vi
          .fn()
          .mockResolvedValue([{ dir: '', envs: [env], defaultEnvs: ['uno'], compileDb: false }]),
        devices: vi.fn().mockResolvedValue([]),
        serialState: vi.fn().mockResolvedValue([]),
        libraries: vi.fn().mockResolvedValue({ deps: [], installed: [] }),
        stopJob: vi.fn().mockResolvedValue(undefined),
      },
    });
    render(<HardwarePanel />);
    const envSel = (await screen.findByLabelText(/^(entorno|environment)$/i)) as HTMLSelectElement;
    expect(envSel.value).toBe('uno');
    expect(screen.getByLabelText(/^(puerto|port)$/i).tagName).toBe('SELECT');
    const plot = screen.getByRole('radio', { name: /gr[aá]fica|plot/i });
    fireEvent.click(plot);
    expect(plot.getAttribute('aria-checked')).toBe('true');
  });
});
