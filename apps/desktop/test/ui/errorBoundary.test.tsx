// @vitest-environment jsdom
// Rediseño F2.1.1: the error view (PanelState), retry and reload, silent areas, onError.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { ErrorBoundary, MAX_RETRIES } from '../../src/renderer/components/ErrorBoundary';
import { ToastViewport, clearToasts } from '../../src/renderer/ui';

const RETRY = /^(reintentar|retry)$/i;
const RELOAD = /recargar la ventana|reload the window/i;

/** Throws while `broken.on` is true. */
const broken = { on: true, renders: 0 };
function Fragile() {
  broken.renders++;
  if (broken.on) throw new Error('kaput');
  return <p>fine</p>;
}

beforeEach(() => {
  broken.on = true;
  broken.renders = 0;
  // React logs every caught error to the console; keep the output readable.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  (window as unknown as { omni: unknown }).omni = {
    app: {
      logError: () => Promise.resolve(),
      about: () => Promise.resolve({ version: '9.8.7' }),
      exportDiagnostics: () => Promise.resolve(null),
    },
  };
});

afterEach(() => {
  cleanup();
  act(() => clearToasts());
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('shows the error view with role="alert" and puts the focus on "Retry"', () => {
    render(
      <ErrorBoundary scope="chat">
        <Fragile />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/el chat|the chat/);
    expect(alert.textContent).toContain('kaput');
    const retry = screen.getByRole('button', { name: RETRY });
    expect(document.activeElement).toBe(retry);
    expect(screen.getByRole('button', { name: /copiar detalle|copy detail/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /diagn/i })).toBeTruthy();
  });

  it('"Retry" mounts the child again', () => {
    render(
      <ErrorBoundary scope="editor">
        <Fragile />
      </ErrorBoundary>,
    );
    broken.on = false;
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    expect(screen.getByText('fine')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it(`after ${MAX_RETRIES} failed retries it offers to reload the window`, () => {
    render(
      <ErrorBoundary scope="editor">
        <Fragile />
      </ErrorBoundary>,
    );
    for (let i = 0; i < MAX_RETRIES; i++) {
      expect(screen.queryByRole('button', { name: RELOAD })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: RETRY }));
    }
    expect(screen.queryByRole('button', { name: RETRY })).toBeNull();
    const reload = screen.getByRole('button', { name: RELOAD });
    expect(document.activeElement).toBe(reload);
  });

  it('a silent boundary draws nothing in place but raises an error notice with "Retry"', () => {
    render(
      <>
        <ToastViewport />
        <ErrorBoundary scope="statusbar" silent>
          <Fragile />
        </ErrorBoundary>
      </>,
    );
    const notices = document.querySelector('.ui-toasts-assertive')!;
    expect(notices.textContent).toMatch(/la barra de estado|the status bar/);
    broken.on = false;
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    expect(screen.getByText('fine')).toBeTruthy();
  });

  it('a hidden area (a chat not on screen) keeps its error view hidden and the focus alone', () => {
    render(
      <ErrorBoundary scope="chat:x" hidden className="chat-session" style={{ order: 1 }}>
        <Fragile />
      </ErrorBoundary>,
    );
    const view = document.querySelector<HTMLElement>('.error-boundary.chat-session')!;
    expect(view.style.display).toBe('none');
    expect(view.style.order).toBe('1');
    expect(document.activeElement).toBe(document.body);
  });

  it('calls onError with the error', () => {
    const onError = vi.fn();
    render(
      <ErrorBoundary scope="panel" onError={onError}>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'kaput' }));
  });

  it('the root boundary shows the version, "Copy detail" and "Reload"', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <ErrorBoundary scope="app" root>
        <Fragile />
      </ErrorBoundary>,
    );
    expect(await screen.findByText(/9\.8\.7/)).toBeTruthy();
    expect(screen.getByRole('button', { name: RELOAD })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /copiar detalle|copy detail/i }));
    const text = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(text).toContain('kaput');
    expect(text).toContain('scope: app');
    expect(text).toContain('version: 9.8.7');
    expect(text).toContain('Fragile');
  });
});
