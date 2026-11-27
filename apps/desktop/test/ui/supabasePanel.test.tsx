// @vitest-environment jsdom
// F4.12.1: the Supabase panel on the ui/ components, with its three states and in-place errors.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabasePanel } from '../../src/renderer/components/SupabasePanel';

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
  orgs: [],
  accounts: [],
  active: null,
  source: 'app',
  ...extra,
});
const project = { ref: 'abc', name: 'Demo', region: 'eu', status: 'ACTIVE_HEALTHY', orgId: 'o' };
const table = { schema: 'public', name: 'items', rows: 3, rls: true };

function linked(supabase: Record<string, unknown>) {
  setOmni({
    supabase: {
      status: vi.fn().mockResolvedValue(status()),
      linked: vi.fn().mockResolvedValue('abc'),
      projects: vi.fn().mockResolvedValue([project]),
      health: vi.fn().mockResolvedValue([]),
      ...supabase,
    },
  });
}

describe('F4.12.1 Supabase panel', () => {
  it('the token field has a visible label and a failed connect shows under it', async () => {
    setOmni({
      supabase: {
        status: vi.fn().mockResolvedValue(status({ connected: false, source: null })),
        setToken: vi.fn().mockImplementation(boom),
      },
    });
    render(<SupabasePanel />);
    const field = await screen.findByLabelText(/token de acceso|access token/i);
    fireEvent.change(field, { target: { value: 'sbp_x' } });
    fireEvent.click(screen.getByRole('button', { name: /conectar|connect/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('kaput')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('tables: loading, then empty with an action', async () => {
    let done: (v: unknown[]) => void = () => {};
    linked({ tables: vi.fn().mockReturnValue(new Promise((r) => (done = r))) });
    render(<SupabasePanel />);
    expect(await screen.findByRole('tab', { name: /tablas|tables/i })).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    done([]);
    expect(await screen.findByText(/no hay tablas|no tables/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tables: a failed load is an error with Retry, not "no tables"', async () => {
    const tables = vi.fn().mockImplementation(boom);
    linked({ tables });
    render(<SupabasePanel />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no hay tablas|no tables/i)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(tables).toHaveBeenCalledTimes(2));
  });

  it('a failed table preview is shown beside that table', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([table]),
      preview: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    fireEvent.click(await screen.findByText('items'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    expect(alert.previousElementSibling?.textContent).toContain('items');
  });

  it('a failed query is shown under the SQL box', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      query: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    const sqlTab = await screen.findByRole('tab', { name: 'SQL' });
    fireEvent.mouseDown(sqlTab);
    fireEvent.click(sqlTab);
    const box = await screen.findByLabelText(/consulta sql|sql query/i);
    fireEvent.click(screen.getByRole('button', { name: /ejecutar|run/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    expect(box.closest('[role="tabpanel"]')?.contains(alert)).toBe(true);
  });

  it('the file has no raw controls left', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/desktop/src/renderer/components/SupabasePanel.tsx', 'utf8');
    expect(src.match(/<(button|input|select|textarea)\b/g)).toBeNull();
  });
});

/** Opens a tab the way a pointer does (Radix selects on mouse down). */
async function openTab(name: RegExp | string) {
  const tab = await screen.findByRole('tab', { name });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
}

const emailCfg = {
  smtp: null,
  hasPass: false,
  rateLimit: null,
  templates: { confirmation: { subject: 'Hola', content: '<p>x</p>' } },
};

describe('F4.12.2 Supabase panel', () => {
  it('functions: loading, then empty with an action', async () => {
    let done: (v: unknown[]) => void = () => {};
    linked({
      tables: vi.fn().mockResolvedValue([]),
      functions: vi.fn().mockReturnValue(new Promise((r) => (done = r))),
    });
    render(<SupabasePanel />);
    await openTab(/funciones|functions/i);
    expect(await screen.findByRole('status')).toBeTruthy();
    done([]);
    expect(await screen.findByText(/no hay edge functions|no edge functions/i)).toBeTruthy();
  });

  it('email: the send fields have labels and a failed send shows beside them', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      emailConfig: vi.fn().mockResolvedValue(emailCfg),
      sendEmail: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    await openTab('Email');
    const to = await screen.findByLabelText(/correo de destino|recipient email/i);
    expect(screen.getByLabelText(/url a la que vuelve|return url/i)).toBeTruthy();
    fireEvent.change(to, { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: /enlace mágico|magic link/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    expect(to.closest('.vc-form')?.contains(alert)).toBe(true);
  });

  it('email: a failed load is an error, not an endless "loading"', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      emailConfig: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    await openTab('Email');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('secrets: empty has an action that opens the labelled form', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      secrets: vi.fn().mockResolvedValue([]),
    });
    render(<SupabasePanel />);
    await openTab(/secretos|secrets/i);
    expect(await screen.findByText(/no hay secretos|no secrets/i)).toBeTruthy();
    const adds = screen.getAllByRole('button', { name: /nuevo secreto|new secret/i });
    fireEvent.click(adds[adds.length - 1]!);
    expect(screen.getByLabelText(/se guarda cifrado|stored encrypted/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /mostrar valor|show value/i })).toBeTruthy();
  });

  it('storage: a failed file list is shown under that bucket', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      buckets: vi.fn().mockResolvedValue([{ id: 'b1', name: 'media', public: false }]),
      files: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    await openTab('Storage');
    fireEvent.click(await screen.findByText('media'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    expect(alert.previousElementSibling?.textContent).toContain('media');
  });

  it('result grids name their columns with scope="col"', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      query: vi
        .fn()
        .mockResolvedValue({ columns: ['a', 'b'], rows: [['1', null]], total: 1, ms: 2 }),
    });
    render(<SupabasePanel />);
    await openTab('SQL');
    fireEvent.click(await screen.findByRole('button', { name: /ejecutar|run/i }));
    const headers = await screen.findAllByRole('columnheader');
    expect(headers.map((h) => h.getAttribute('scope'))).toEqual(['col', 'col']);
  });

  it('auth: the settings form is labelled and a failed delete shows under the users', async () => {
    linked({
      tables: vi.fn().mockResolvedValue([]),
      userCount: vi.fn().mockResolvedValue(1),
      users: vi
        .fn()
        .mockResolvedValue([
          {
            id: 'u1',
            email: 'a@b.co',
            provider: 'email',
            confirmed: true,
            created: 0,
            lastSignIn: null,
          },
        ]),
      authConfig: vi.fn().mockResolvedValue({
        siteUrl: 'https://x.dev',
        redirectUrls: [],
        disableSignup: false,
        autoconfirm: false,
      }),
      deleteUser: vi.fn().mockImplementation(boom),
    });
    render(<SupabasePanel />);
    await openTab(/auth/i);
    fireEvent.click(await screen.findByRole('button', { name: /ajustes de auth|auth settings/i }));
    expect(await screen.findByLabelText(/url del sitio|site url/i)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /registros nuevos|new sign-ups/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /eliminar usuario|delete user/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
  });

  it('migrations: loading, then empty', async () => {
    let done: (v: unknown[]) => void = () => {};
    linked({
      tables: vi.fn().mockResolvedValue([]),
      migrations: vi.fn().mockReturnValue(new Promise((r) => (done = r))),
      backups: vi.fn().mockResolvedValue(null),
    });
    render(<SupabasePanel />);
    await openTab(/migraciones|migrations/i);
    expect(await screen.findByRole('status')).toBeTruthy();
    done([]);
    expect(await screen.findByText(/no hay migraciones|no migrations/i)).toBeTruthy();
  });
});
