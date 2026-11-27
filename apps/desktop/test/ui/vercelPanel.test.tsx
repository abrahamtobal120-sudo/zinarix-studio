// @vitest-environment jsdom
// F4.12.3: the Vercel panel on the ui/ components, with its three states and in-place errors.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VercelPanel } from '../../src/renderer/components/VercelPanel';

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
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

const status = (extra: object = {}) => ({
  connected: true,
  offline: null,
  cli: false,
  user: 'me',
  teams: [],
  accounts: [],
  active: null,
  source: 'app',
  ...extra,
});

describe('F4.12.3 Vercel panel', () => {
  it('the token field has a visible label and a failed connect shows under it', async () => {
    setOmni({
      vercel: {
        status: vi.fn().mockResolvedValue(status({ connected: false, source: null })),
        setToken: vi.fn().mockImplementation(boom),
      },
    });
    render(<VercelPanel />);
    const field = await screen.findByLabelText(/token de acceso|access token/i);
    fireEvent.change(field, { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: /conectar|connect/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('kaput');
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('project list: loading, then empty with an action, and a named filter', async () => {
    let done: (v: unknown[]) => void = () => {};
    setOmni({
      vercel: {
        status: vi.fn().mockResolvedValue(status()),
        linked: vi.fn().mockResolvedValue(null),
        projects: vi.fn().mockReturnValue(new Promise((r) => (done = r))),
      },
    });
    render(<VercelPanel />);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: /filtrar proyectos|filter projects/i }),
    ).toBeTruthy();
    done([]);
    expect(
      await screen.findByText(/no tienes proyectos|no vercel projects|no projects/i),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the connect and picker screens have no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/desktop/src/renderer/components/VercelPanel.tsx', 'utf8');
    const end = src.indexOf('const prod = deps.find(');
    expect(end).toBeGreaterThan(0);
    expect(src.slice(0, end).match(/<(button|input|select|textarea)\b/g)).toBeNull();
  });
});
