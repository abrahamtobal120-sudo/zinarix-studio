// @vitest-environment jsdom
// Rediseño F4.5.2: Settings → Navegador shows what an import or a deletion did next to its
// button (besides the toast), and a failure to list the installed browsers or to read the
// cookie status is an error with Retry instead of being swallowed.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const browser = {
    cookieInfo: vi.fn(() => Promise.resolve({ count: 3, importedAt: null, imported: 0 })),
    browserSources: vi.fn(() => Promise.resolve([{ id: 'chrome', name: 'Chrome' }])),
    importCookies: vi.fn(() => Promise.resolve({ imported: 5, sites: 2, skipped: 0 })),
    importFromBrowser: vi.fn(() =>
      Promise.resolve({ imported: 0, sites: 0, skipped: 0, appBoundBlocked: 0, locked: true }),
    ),
    clearCookies: vi.fn(() => Promise.resolve()),
    forget: vi.fn(() => Promise.resolve()),
  };
  return { browser, toasts: [] as string[] };
});

vi.mock('../../src/renderer/store', () => ({
  api: () => ({ browser: h.browser }),
  toast: (m: string) => h.toasts.push(m),
}));
vi.mock('../../src/renderer/confirm', () => ({ confirmDialog: () => Promise.resolve(true) }));

import { BrowserSection } from '../../src/renderer/components/BrowserSettings';

beforeEach(() => {
  h.toasts.length = 0;
  for (const f of Object.values(h.browser)) f.mockClear();
});
afterEach(cleanup);

describe('Settings → Navegador', () => {
  it('an import shows its result next to the button, besides the toast', async () => {
    render(<BrowserSection />);
    fireEvent.click(await screen.findByRole('button', { name: /Import cookies/ }));
    await waitFor(() => expect(h.toasts.length).toBe(1));
    const line = screen.getAllByRole('status').find((el) => el.textContent?.includes(h.toasts[0]!));
    expect(line).toBeTruthy();
  });

  it('a failed import from a browser is an alert next to its button', async () => {
    render(<BrowserSection />);
    fireEvent.click(await screen.findByRole('button', { name: /Chrome/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(h.toasts[0]!);
  });

  it('deleting the history says so next to the button', async () => {
    render(<BrowserSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all history' }));
    await waitFor(() => expect(h.browser.forget).toHaveBeenCalledWith(null));
    expect(await screen.findByText('History deleted.')).toBeTruthy();
  });

  it('a failure to list the installed browsers is an error with Retry', async () => {
    h.browser.browserSources.mockImplementationOnce(() => Promise.reject(new Error('no access')));
    render(<BrowserSection />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not check which browsers are installed.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /Chrome/ })).toBeTruthy();
  });

  it('a failure to read the cookie status is an error with Retry', async () => {
    h.browser.cookieInfo.mockImplementationOnce(() => Promise.reject(new Error('locked db')));
    render(<BrowserSection />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not read the cookie status.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
