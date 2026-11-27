// @vitest-environment jsdom
// F2.2.5: a failed IPC call shows the error with "Retry", never "empty"/"missing"/"0 findings".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CadPanel } from '../../src/renderer/components/cad/CadPanel';
import { GamesPanel } from '../../src/renderer/components/games/GamesPanel';
import { GraphicsPanel } from '../../src/renderer/components/graphics/GraphicsPanel';
import { HardwarePanel } from '../../src/renderer/components/hardware/HardwarePanel';
import { SecuritySection } from '../../src/renderer/components/SecuritySection';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({
  askAgent: vi.fn(),
  askInChat: vi.fn(),
}));
vi.mock('../../src/renderer/components/cad/Printers', () => ({ PrintersBox: () => null }));

const boom = () => Promise.reject(new Error("Error invoking remote method 'x': Error: kaput"));
const RETRY = /reintentar|retry/i;

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}
const workspace = { root: 'C:/proj', name: 'proj' } as never;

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
  setState({ workspace });
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  setState({ workspace: null });
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('F2.2.5 failures are not "empty"', () => {
  it('CadPanel: engines failure shows the error and Retry asks again', async () => {
    const engines = vi.fn().mockImplementation(boom);
    setOmni({ cad: { engines }, workspace: { listFiles: vi.fn().mockResolvedValue([]) } });
    render(<CadPanel />);
    const retry = await screen.findByRole('button', { name: RETRY });
    expect(screen.getByText('kaput')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(engines).toHaveBeenCalledTimes(2));
  });

  it('GamesPanel: status failure shows the error, not "Godot missing"', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({
      games: { status, scan: vi.fn().mockResolvedValue({ godot: [], others: [], web: [] }) },
    });
    render(<GamesPanel />);
    const retry = await screen.findByRole('button', { name: RETRY });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('HardwarePanel: status failure shows the error, not "not installed"', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ pio: { status, projects: vi.fn(), devices: vi.fn() } });
    render(<HardwarePanel />);
    const retry = await screen.findByRole('button', { name: RETRY });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('HardwarePanel: projects failure shows the error, not "no projects"', async () => {
    const projects = vi.fn().mockImplementation(boom);
    setOmni({
      pio: {
        status: vi.fn().mockResolvedValue({ state: 'ready', version: '6', bin: 'pio' }),
        projects,
        devices: vi.fn().mockResolvedValue([]),
      },
    });
    render(<HardwarePanel />);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    await waitFor(() => expect(projects).toHaveBeenCalledTimes(2));
  });

  it('GraphicsPanel: file listing failure shows the error, not "no files"', async () => {
    const listFiles = vi.fn().mockImplementation(boom);
    setOmni({ workspace: { listFiles } });
    render(<GraphicsPanel />);
    const retry = await screen.findByRole('button', { name: RETRY });
    fireEvent.click(retry);
    await waitFor(() => expect(listFiles).toHaveBeenCalledTimes(2));
  });

  it('SecuritySection: a failed audit shows only the error with Retry', async () => {
    const run = vi.fn().mockImplementation(boom);
    setOmni({ security: { run } });
    render(<SecuritySection />);
    fireEvent.click(screen.getByRole('button', { name: /^(mi equipo|my computer)$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^(revisar|check)/i }));
    const retry = await screen.findByRole('button', { name: RETRY });
    expect(screen.getByRole('alert').textContent).toContain('kaput');
    expect(screen.queryByText(/sin hallazgos|no findings/i)).toBeNull();
    expect(screen.queryByText(/⛔/)).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  });
});
