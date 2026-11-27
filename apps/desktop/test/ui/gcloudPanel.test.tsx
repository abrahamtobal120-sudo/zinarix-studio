// @vitest-environment jsdom
// F4.12.4: the Google Cloud panel on the ui/ components, with its three states.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GCloudPanel } from '../../src/renderer/components/GCloudPanel';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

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
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (window as unknown as { omni?: unknown }).omni;
});

const status = {
  ready: true,
  connected: true,
  offline: null,
  user: 'me',
  accounts: [],
  active: 'a',
};

function connected(gcloud: Record<string, unknown>) {
  setOmni({
    app: { openExternal: vi.fn() },
    gcloud: {
      status: vi.fn().mockResolvedValue(status),
      projects: vi.fn().mockResolvedValue([{ id: 'p1', name: 'p1' }]),
      prepare: vi.fn().mockResolvedValue([]),
      services: vi.fn().mockResolvedValue([]),
      ...gcloud,
    },
  });
}

describe('F4.12.4 Google Cloud panel', () => {
  it('APIs: the filter is named and a failed list is an error with Retry', async () => {
    const services = vi.fn().mockImplementation(boom);
    connected({ services });
    render(<GCloudPanel />);
    expect(await screen.findByRole('textbox', { name: /filtrar apis|filter apis/i })).toBeTruthy();
    expect(screen.getByRole('checkbox')).toBeTruthy();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(services).toHaveBeenCalledTimes(2));
  });

  it('APIs: loading, then empty', async () => {
    let done: (v: unknown[]) => void = () => {};
    connected({ services: vi.fn().mockReturnValue(new Promise((r) => (done = r))) });
    render(<GCloudPanel />);
    await screen.findByRole('textbox', { name: /filtrar apis|filter apis/i });
    expect(screen.getByRole('status')).toBeTruthy();
    done([]);
    expect(await screen.findByText(/no hay nada|has nothing/i)).toBeTruthy();
  });

  it('the service views have no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/desktop/src/renderer/components/GCloudPanel.tsx', 'utf8');
    const end = src.indexOf('export function GCloudPanel');
    expect(end).toBeGreaterThan(0);
    expect(src.slice(0, end).match(/<(button|input|select|textarea)\b/g)).toBeNull();
  });
});
