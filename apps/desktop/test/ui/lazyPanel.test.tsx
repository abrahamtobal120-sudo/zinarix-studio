// @vitest-environment jsdom
// Rediseño F2.1.3: a deferred panel shows a skeleton while its code loads, and a chunk that fails
// to load can be retried (React's lazy() would keep the failure forever).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { ErrorBoundary } from '../../src/renderer/components/ErrorBoundary';
import { lazyNamed } from '../../src/renderer/lazy';

const module = { Panel: () => <p>docker panel</p> };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  (window as unknown as { omni: unknown }).omni = {
    app: { logError: () => Promise.resolve(), about: () => Promise.resolve({ version: '1' }) },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('lazyNamed', () => {
  it('shows a loading skeleton, not an empty area, while the code arrives', async () => {
    let arrive: (m: typeof module) => void = () => undefined;
    const Panel = lazyNamed(() => new Promise<typeof module>((r) => (arrive = r)), 'Panel');
    render(<Panel />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('data-ui')).toBe('panel-state');
    expect(status.querySelector('.ui-skeleton-group, .ui-skeleton')).toBeTruthy();
    arrive(module);
    expect(await screen.findByText('docker panel')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a load that fails shows "Could not load this panel" and offers to restart the app', async () => {
    const load = vi
      .fn<() => Promise<typeof module>>()
      .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
      .mockResolvedValue(module);
    const Panel = lazyNamed(load, 'Panel');
    render(
      <ErrorBoundary scope="sidebar:docker">
        <Panel />
      </ErrorBoundary>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no se pudo cargar este panel|could not load this panel/i);
    // The panel's code file is missing (app rebuilt or updated while open): retrying would ask
    // for the same file, so the boundary offers to restart instead.
    expect(screen.getByRole('button', { name: /^(reiniciar|restart) varen$/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(reintentar|retry)$/i })).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
