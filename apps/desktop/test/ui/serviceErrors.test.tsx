// @vitest-environment jsdom
// F2.2.4: a failed call is an error with "Retry", never the "no projects" / "Docker missing" text.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DockerPanel } from '../../src/renderer/components/docker/DockerPanel';
import { GitPanel } from '../../src/renderer/components/GitPanel';
import { SupabasePanel } from '../../src/renderer/components/SupabasePanel';
import { VercelPanel } from '../../src/renderer/components/VercelPanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));

const boom = () => Promise.reject(new Error("Error invoking remote method 'x': Error: kaput"));
const RETRY = { name: /reintentar|retry/i };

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

const connected = (extra: object = {}) => ({
  connected: true,
  offline: null,
  cli: false,
  orgs: [],
  teams: [],
  accounts: [],
  active: null,
  source: 'app',
  ...extra,
});

describe('F2.2.4 service errors', () => {
  it('Supabase: status failure shows the error and Retry calls it again', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ supabase: { status } });
    render(<SupabasePanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('kaput')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('Supabase: a failed project list is not "no projects"', async () => {
    setOmni({
      supabase: {
        status: vi.fn().mockResolvedValue(connected()),
        linked: vi.fn().mockResolvedValue(null),
        projects: vi.fn().mockImplementation(boom),
      },
    });
    render(<SupabasePanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no tienes proyectos|no supabase projects|no projects/i)).toBeNull();
  });

  it('Vercel: status failure shows the error and Retry calls it again', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ vercel: { status } });
    render(<VercelPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('Vercel: a failed project list is not "no projects"', async () => {
    const projects = vi.fn().mockImplementation(boom);
    setOmni({
      vercel: {
        status: vi.fn().mockResolvedValue(connected()),
        linked: vi.fn().mockResolvedValue(null),
        projects,
      },
    });
    render(<VercelPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no tienes proyectos|no vercel projects|no projects/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(projects).toHaveBeenCalledTimes(2));
  });

  it('Docker: a failed status is an error, not "Docker is not installed"', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ docker: { status } });
    render(<DockerPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no está instalado|not installed/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('Docker: a failed list while running is an error', async () => {
    setOmni({
      docker: {
        status: vi.fn().mockResolvedValue({ state: 'running', server: '1' }),
        containers: vi.fn().mockImplementation(boom),
        images: vi.fn().mockResolvedValue([]),
        volumes: vi.fn().mockResolvedValue([]),
        networks: vi.fn().mockResolvedValue([]),
        stats: vi.fn().mockResolvedValue([]),
      },
    });
    render(<DockerPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('Docker: a real "missing" answer still shows the install text', async () => {
    setOmni({ docker: { status: vi.fn().mockResolvedValue({ state: 'missing' }) } });
    render(<DockerPanel />);
    expect(await screen.findByText(/no está instalado|not installed/i)).toBeTruthy();
    // F4.12.6: without Docker the panel is an error (it cannot work), never an empty state, and it
    // says how to get Docker; it is still told apart from a failed query.
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /descargar docker|get docker/i })).toBeTruthy();
    expect(screen.queryByText(/no se pudo consultar|could not query/i)).toBeNull();
  });

  it('Git: status failure shows the error and Retry calls it again', async () => {
    const status = vi.fn().mockImplementation(boom);
    setState({ workspace: { root: '/p', name: 'p' } as never });
    setOmni({
      git: { status },
      github: { status: vi.fn().mockResolvedValue(null) },
      workspace: {},
    });
    render(<GitPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });
});
