// @vitest-environment jsdom
// F4.12.6: the Docker and Automations panels on the ui/ components, with their states.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationsPanel } from '../../src/renderer/components/automations/AutomationsPanel';
import { DockerPanel } from '../../src/renderer/components/docker/DockerPanel';
import { setState } from '../../src/renderer/store';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: vi.fn().mockResolvedValue(true) }));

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
  setState({ workspace: null, automations: null } as never);
});

/** Native controls left outside ui/ (Radix' own tab buttons excepted). */
function rawControls(root: HTMLElement): Element[] {
  return [...root.querySelectorAll('button, input, select, textarea')].filter(
    (el) => !el.closest('[data-ui]') && el.getAttribute('role') !== 'tab',
  );
}

const container = (over: Record<string, unknown>) => ({
  id: 'abc123',
  name: 'web',
  image: 'nginx:1',
  state: 'running',
  status: 'Up 2 minutes',
  ports: '0.0.0.0:8080->80/tcp',
  command: 'nginx',
  ...over,
});

function docker(over: Record<string, unknown> = {}) {
  setOmni({
    workspace: { open: vi.fn() },
    docker: {
      status: vi.fn().mockResolvedValue({ state: 'running', server: '27.0' }),
      containers: vi
        .fn()
        .mockResolvedValue([
          container({}),
          container({ id: 'def456', name: 'db', state: 'exited', ports: '' }),
        ]),
      images: vi.fn().mockResolvedValue([]),
      volumes: vi.fn().mockResolvedValue([]),
      networks: vi.fn().mockResolvedValue([]),
      stats: vi.fn().mockResolvedValue([]),
      dockerfiles: vi.fn().mockResolvedValue([]),
      composeFiles: vi.fn().mockResolvedValue([]),
      ...over,
    },
  });
}

describe('F4.12.6 Docker', () => {
  it('shows a skeleton while asking Docker for the first time', () => {
    setOmni({ docker: { status: () => new Promise(() => undefined) } });
    render(<DockerPanel />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(document.querySelector('.ui-skeleton-group, .ui-skeleton')).toBeTruthy();
  });

  it('without Docker: an error with Retry and the download, not an empty state', async () => {
    const status = vi.fn().mockResolvedValue({ state: 'missing' });
    setOmni({ docker: { status }, app: { openExternal: vi.fn() } });
    render(<DockerPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no está instalado|not installed/i);
    expect(screen.getByRole('button', { name: /descargar docker|get docker/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('each container state is a word with an icon, and the tabs are ui/Tabs', async () => {
    docker();
    const { container: root } = render(<DockerPanel />);
    expect(await screen.findByText(/^(en marcha|running)$/i)).toBeTruthy();
    expect(screen.getByText(/^(detenido|stopped)$/i)).toBeTruthy();
    expect(document.querySelectorAll('.dk-state .ui-badge-icon').length).toBe(2);
    expect(screen.getAllByRole('tab').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('tabpanel')).toBeTruthy();
    expect(screen.getByRole('button', { name: /puerto :?8080|port :?8080/i })).toBeTruthy();
    expect(rawControls(root)).toEqual([]);
  });

  it('a search with no match offers to clear it', async () => {
    docker();
    render(<DockerPanel />);
    await screen.findByText('web');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    fireEvent.click(screen.getByRole('button', { name: /quitar la búsqueda|clear the search/i }));
    expect(await screen.findByText('web')).toBeTruthy();
  });

  it('a failed search for compose files is an error with Retry, not "no compose files"', async () => {
    const composeFiles = vi.fn().mockImplementation(boom);
    docker({ composeFiles });
    setState({ workspace: { root: 'C:/proj', name: 'proj' } } as never);
    render(<DockerPanel />);
    await screen.findByText('web');
    // Radix tabs select on mouse down.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /compose/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/compose/i);
    expect(screen.queryByText(/no hay archivos compose|no compose files/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(composeFiles).toHaveBeenCalledTimes(2));
  });
});

const task = {
  id: 't1',
  name: 'Resumen',
  prompt: 'Resume',
  schedule: { kind: 'daily', time: '09:00', days: [] },
  enabled: true,
  tools: 'read',
  deliver: [],
  createdAt: 1,
  nextRun: null,
};

function automations(over: Record<string, unknown> = {}) {
  const status = { tasks: [task], runs: [], bots: [], running: [] };
  const setEnabled = vi.fn().mockResolvedValue(status);
  setOmni({
    automations: {
      status: vi.fn().mockResolvedValue(status),
      deliveries: vi.fn().mockResolvedValue({ telegram: false, discord: false, whatsapp: false }),
      setEnabled,
      ...over,
    },
    knowledge: { docs: vi.fn().mockResolvedValue([]) },
    vercel: { status: vi.fn().mockResolvedValue({ connected: false }) },
  });
  return { setEnabled };
}

describe('F4.12.6 Automations', () => {
  it('a failed load is an error with Retry', async () => {
    const status = vi.fn().mockImplementation(boom);
    setOmni({ automations: { status } });
    render(<AutomationsPanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
  });

  it('the switch of a task is named after it and turns it off', async () => {
    const { setEnabled } = automations();
    const { container: root } = render(<AutomationsPanel />);
    const sw = await screen.findByRole('switch', { name: /resumen/i });
    fireEvent.click(sw);
    await waitFor(() => expect(setEnabled).toHaveBeenCalledWith('t1', false));
    expect(rawControls(root)).toEqual([]);
  });

  it('every field of the schedule has its own label', async () => {
    automations();
    const { container: root } = render(<AutomationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /editar|edit/i }));
    // Daily: the time is labelled "a las" / "at"; days are pressed buttons with the whole name.
    expect(screen.getByLabelText(/^(a las|at)$/i)).toHaveProperty('type', 'time');
    const day = screen.getAllByRole('button', { pressed: false })[1]!;
    expect(day.getAttribute('aria-label')?.length).toBeGreaterThan(1);
    fireEvent.click(day);
    expect(day.getAttribute('aria-pressed')).toBe('true');
    // Every N: the number is labelled "Cada" / "Every"; the unit has its own name.
    const when = screen.getByLabelText(/^(cuándo|when)/i) as HTMLSelectElement;
    fireEvent.change(when, { target: { value: 'every' } });
    expect(screen.getByLabelText(/^(cada|every)$/i)).toHaveProperty('type', 'number');
    expect(screen.getByRole('combobox', { name: /unidad|unit/i })).toBeTruthy();
    // Once: the date is labelled.
    fireEvent.change(when, { target: { value: 'once' } });
    expect(screen.getByLabelText(/fecha y hora|date and time/i)).toHaveProperty(
      'type',
      'datetime-local',
    );
    expect(rawControls(root)).toEqual([]);
  });
});
