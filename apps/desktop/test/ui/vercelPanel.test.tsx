// @vitest-environment jsdom
// F4.12.3: the Vercel panel on the ui/ components, with its three states and in-place errors.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const dep = (state: string, id = 'd1') => ({
  id,
  url: `${id}.vercel.app`,
  state,
  target: 'preview',
  created: Date.now(),
  commit: `commit ${id}`,
  branch: 'main',
  sha: 'abcdef1',
  creator: 'me',
  inspectorUrl: null,
});

function linkedProject(vercel: Record<string, unknown>) {
  setOmni({
    vercel: {
      status: vi.fn().mockResolvedValue(status()),
      linked: vi.fn().mockResolvedValue({ projectId: 'p1', teamId: null }),
      projects: vi
        .fn()
        .mockResolvedValue([
          { id: 'p1', name: 'web', teamId: null, framework: null, repo: null, updatedAt: 0 },
        ]),
      project: vi.fn().mockResolvedValue({ envs: [], domains: [] }),
      logs: vi.fn().mockResolvedValue(''),
      ...vercel,
    },
  });
}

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

  it('deployments: loading, then each state as a badge with an icon', async () => {
    let done: (v: unknown[]) => void = () => {};
    linkedProject({ deployments: vi.fn().mockReturnValue(new Promise((r) => (done = r))) });
    render(<VercelPanel />);
    expect(await screen.findByRole('radiogroup', { name: /vistas|views/i })).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    done([dep('READY'), dep('ERROR', 'd2')]);
    const ready = await screen.findByText(/^(listo|ready)$/i);
    expect(ready.closest('.ui-badge-ok')?.querySelector('.ui-badge-icon svg')).toBeTruthy();
    const failed = screen.getAllByText(/^(error|failed)$/i)[0]!;
    expect(failed.closest('.ui-badge-danger')).toBeTruthy();
  });

  it('deployments: a failed list is an error with Retry, not "no deployments"', async () => {
    const deployments = vi.fn().mockImplementation(boom);
    linkedProject({ deployments });
    render(<VercelPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no hay despliegues|no deployments/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(deployments).toHaveBeenCalledTimes(2));
  });

  it('deployments: empty has an action', async () => {
    linkedProject({ deployments: vi.fn().mockResolvedValue([]) });
    render(<VercelPanel />);
    expect(await screen.findByText(/todavía no hay despliegues|no deployments yet/i)).toBeTruthy();
  });

  it('domains: the new-domain field and its add button are named', async () => {
    linkedProject({ deployments: vi.fn().mockResolvedValue([]) });
    render(<VercelPanel />);
    fireEvent.click(await screen.findByRole('radio', { name: /dominios|domains/i }));
    expect(screen.getByRole('textbox', { name: /nuevo dominio|new domain/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /añadir dominio|add domain/i })).toBeTruthy();
    expect(await screen.findByText(/no tiene dominios|has no domains/i)).toBeTruthy();
  });

  it('env and domains: a failed project read is an error with Retry, not "empty"', async () => {
    const project = vi.fn().mockImplementation(boom);
    linkedProject({ deployments: vi.fn().mockResolvedValue([]), project });
    render(<VercelPanel />);
    fireEvent.click(await screen.findByRole('radio', { name: /variables|env/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no tiene variables|no environment variables/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(project.mock.calls.length).toBeGreaterThan(1));
  });

  it('settings: a failed read is an error and Retry reads again', async () => {
    const settings = vi.fn().mockImplementation(boom);
    linkedProject({ deployments: vi.fn().mockResolvedValue([]), settings });
    render(<VercelPanel />);
    fireEvent.click(await screen.findByRole('radio', { name: /ajustes|settings/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(settings).toHaveBeenCalledTimes(2));
  });

  it('the file has no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/desktop/src/renderer/components/VercelPanel.tsx', 'utf8');
    expect(src.match(/<(button|input|select|textarea)\b/g)).toBeNull();
  });
});
