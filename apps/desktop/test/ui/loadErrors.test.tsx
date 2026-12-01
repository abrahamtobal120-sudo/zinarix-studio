// @vitest-environment jsdom
// F2.2.3: a failed first load shows the error with "Retry", never an endless "loading".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobilePanel } from '../../src/renderer/components/mobile/MobilePanel';
import { SketchupPanel } from '../../src/renderer/components/sketchup/SketchupPanel';
import { UsagePanel } from '../../src/renderer/components/Usage';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

const boom = () => Promise.reject(new Error("Error invoking remote method 'x': Error: kaput"));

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

describe('F2.2.3 load errors', () => {
  it('UsagePanel: error, then Retry loads the report', async () => {
    const usage = vi.fn().mockImplementationOnce(boom).mockResolvedValue({
      today: [],
      month: [],
      days: [],
      budgets: {},
    });
    setOmni({ ai: { usage } });
    render(<UsagePanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('kaput')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(usage).toHaveBeenCalledTimes(2);
  });

  it('MobilePanel: tools probe failure shows the error and Retry calls it again', async () => {
    const tools = vi.fn().mockImplementation(boom);
    setOmni({
      mobile: { tools, devices: vi.fn(), avds: vi.fn(), projects: vi.fn().mockResolvedValue([]) },
    });
    render(<MobilePanel />);
    const retry = await screen.findByRole('button', { name: /reintentar|retry/i });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(tools).toHaveBeenCalledTimes(2));
  });

  it('SketchupPanel: status failure shows the error and Retry calls it again', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ sketchup: { status }, workspace: { listFiles: vi.fn().mockResolvedValue([]) } });
    render(<SketchupPanel />);
    const retry = await screen.findByRole('button', { name: /reintentar|retry/i });
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });
});
