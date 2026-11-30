// @vitest-environment jsdom
// F4.12.5: the Mail panel and the WhatsApp tab on the ui/ components, with their states.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailPanel } from '../../src/renderer/components/MailPanel';
import { WhatsAppPane } from '../../src/renderer/components/WhatsApp';
import { setState } from '../../src/renderer/store';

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

const account = {
  email: 'me@example.com',
  name: 'Me',
  user: 'me@example.com',
  imapHost: 'imap.example.com',
  imapPort: 993,
  smtpHost: 'smtp.example.com',
  smtpPort: 465,
};
const folders = [
  { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', unseen: 2, messages: 5 },
  { path: 'Sent', name: 'Sent', specialUse: '\\Sent', unseen: 0, messages: 1 },
];

function mail(over: Record<string, unknown>) {
  setOmni({
    app: { openExternal: vi.fn() },
    mail: {
      googleReady: vi.fn().mockResolvedValue(false),
      status: vi.fn().mockResolvedValue({ connected: true, account, accounts: [account] }),
      folders: vi.fn().mockResolvedValue(folders),
      list: vi.fn().mockResolvedValue({ total: 0, messages: [] }),
      ...over,
    },
  });
}

/**
 * Every button and field of the panel comes from ui/ (they carry data-ui). AccountSwitch, shared
 * with the other service panels, is not part of F4.12.5.
 */
function noRawControls(root: HTMLElement) {
  const raw = [...root.querySelectorAll('button:not([data-ui]), input:not([data-ui])')].filter(
    (el) => !el.closest('.git-branchbar:not(.ml-actions)'),
  );
  expect(raw.map((el) => el.outerHTML)).toEqual([]);
}

describe('F4.12.5 Mail panel', () => {
  it('a status that fails is an error with Retry, not an endless spinner', async () => {
    const status = vi
      .fn()
      .mockImplementationOnce(boom)
      .mockResolvedValue({ connected: false, account: null, accounts: [] });
    mail({ status });
    render(<MailPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no se pudo abrir tu correo|could not open your mail/i);
    fireEvent.click(within(alert).getByRole('button', { name: /reintentar|retry/i }));
    await screen.findByRole('button', { name: /conectar|connect/i });
    expect(screen.getByRole('textbox', { name: /correo|mail/i })).toBeTruthy();
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('connect form: fields and buttons from ui/, the servers toggle says if it is open', async () => {
    mail({ status: vi.fn().mockResolvedValue({ connected: false, account: null, accounts: [] }) });
    const { container } = render(<MailPanel />);
    const toggle = await screen.findByRole('button', { name: /servidores|servers/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    noRawControls(container);
  });

  it('a list that fails is an error with Retry; an empty folder is not', async () => {
    const list = vi.fn().mockImplementationOnce(boom).mockResolvedValue({ total: 0, messages: [] });
    mail({ list });
    const { container } = render(<MailPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no se pudieron cargar|could not load/i);
    expect(alert.textContent).toContain('kaput');
    fireEvent.click(within(alert).getByRole('button', { name: /reintentar|retry/i }));
    expect(await screen.findByText(/no hay correos|no messages|vacía|empty/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    noRawControls(container);
  });

  it('folders are pressed buttons and a search with no results offers to clear it', async () => {
    const list = vi.fn().mockResolvedValue({ total: 0, messages: [] });
    mail({ list });
    render(<MailPanel />);
    const group = await screen.findByRole('group', { name: /carpetas|folders/i });
    const inbox = await within(group).findByRole('button', { name: /bandeja|inbox/i });
    await waitFor(() => expect(inbox.getAttribute('aria-pressed')).toBe('true'));
    const sent = within(group).getByRole('button', { name: /sent/i });
    expect(sent.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(sent);
    expect(sent.getAttribute('aria-pressed')).toBe('true');

    const search = screen.getByRole('searchbox', { name: /buscar|search/i });
    fireEvent.change(search, { target: { value: 'nada' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(await screen.findByText(/ningún correo coincide|no message matches/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /quitar la búsqueda|clear the search/i }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('Sent', 0, ''));
  });
});

const waStatus = {
  logged: true,
  control: false,
  linked: true,
  unread: 0,
  pending: 0,
  current: { id: 'c1', title: 'Yo (Tú)' },
  chats: [{ id: 'c1', title: 'Yo (Tú)', who: 'me', pending: 0 }],
  log: [],
};

function whatsapp(over: Record<string, unknown>) {
  setOmni({
    whatsapp: {
      setBounds: vi.fn().mockResolvedValue(undefined),
      reload: vi.fn(),
      status: vi.fn().mockResolvedValue(waStatus),
      ...over,
    },
    phone: { start: vi.fn().mockResolvedValue({ running: true }) },
  });
  act(() => setState({ whatsapp: waStatus as never, phone: { running: true } as never }));
}

describe('F4.12.5 WhatsApp tab', () => {
  it('the side panel button is a toggle with aria-pressed', () => {
    whatsapp({});
    const { container } = render(<WhatsAppPane visible />);
    const btn = screen.getByRole('button', { name: /control/i, pressed: true });
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.wa-side')).toBeNull();
    fireEvent.click(btn);
    noRawControls(container);
    expect(container.querySelectorAll('select:not([data-ui])').length).toBe(0);
  });

  it('a failed action is shown next to the control that failed', async () => {
    whatsapp({ control: vi.fn().mockImplementation(boom) });
    render(<WhatsAppPane visible />);
    const sw = screen.getByRole('switch');
    fireEvent.click(sw);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    // Under the main card (the one with the switch), not somewhere else.
    expect(alert.closest('.wa-main')).toBeTruthy();
  });

  it('no allowed chats and no activity are empty states', () => {
    whatsapp({});
    act(() => setState({ whatsapp: { ...waStatus, chats: [], log: [] } as never }));
    render(<WhatsAppPane visible />);
    expect(screen.getByText(/todavía no hay ninguno|none yet/i)).toBeTruthy();
    expect(document.querySelectorAll('.ui-panel-state, .ui-empty').length).toBeGreaterThan(0);
  });
});
