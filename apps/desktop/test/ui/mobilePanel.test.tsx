// @vitest-environment jsdom
// F4.13.6d: the Phone panel on the ui/ components, with a failed app list shown as an error.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobilePanel } from '../../src/renderer/components/mobile/MobilePanel';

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

const tools = {
  sdk: '/sdk',
  adb: '/sdk/adb',
  emulator: null,
  flutter: null,
  scrcpy: null,
  xcrun: null,
  platform: 'win32',
};
const phone = (serial: string, model: string) => ({
  serial,
  model,
  state: 'device',
  emulator: false,
});

describe('F4.13.6d Phone panel', () => {
  it('two phones: the target is a toggle button, not a raw radio', async () => {
    setOmni({
      on: () => () => undefined,
      mobile: {
        tools: vi.fn().mockResolvedValue(tools),
        devices: vi.fn().mockResolvedValue([phone('a1', 'Pixel'), phone('b2', 'Galaxy')]),
        avds: vi.fn().mockResolvedValue([]),
        projects: vi.fn().mockResolvedValue([]),
      },
    });
    render(<MobilePanel />);
    const galaxy = await screen.findByRole('button', { name: /galaxy/i });
    expect(galaxy.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(galaxy);
    await waitFor(() => expect(galaxy.getAttribute('aria-pressed')).toBe('true'));
  });

  it('a failed app list is an error with Retry, not "no apps"', async () => {
    const packages = vi.fn().mockImplementation(boom);
    setOmni({
      on: () => () => undefined,
      mobile: {
        tools: vi.fn().mockResolvedValue(tools),
        devices: vi.fn().mockResolvedValue([phone('a1', 'Pixel')]),
        avds: vi.fn().mockResolvedValue([]),
        projects: vi.fn().mockResolvedValue([]),
        packages,
        apks: vi.fn().mockResolvedValue([]),
      },
    });
    render(<MobilePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /^(apps)$/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('kaput');
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(packages).toHaveBeenCalledTimes(2));
  });

  it('the files have no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['MobilePanel.tsx', 'MobileScreen.tsx']) {
      const src = readFileSync(`apps/desktop/src/renderer/components/mobile/${f}`, 'utf8');
      expect(src.match(/<(button|input|select|textarea)\b/g), f).toBeNull();
    }
  });
});
