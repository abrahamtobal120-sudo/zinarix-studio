// @vitest-environment jsdom
// Rediseño F7.4.8: "Simular errores" at the end of the "Herramientas" view. A crash aimed at a
// zone fails only that zone's error boundary (one boundary, even when several match), "Retry"
// brings it back and clears it, the log marks it `simulated`, nothing happens with developer
// mode off, and the other failures (handler, promise, chunk, IPC) and the forced panel states
// show what their row says.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Monaco does not load outside the app (the store imports it).
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { getModels: () => [], setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
const said = vi.hoisted(() => [] as { text: string; urgent: boolean }[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return {
    ...real,
    announce: (text: string, o?: { urgent?: boolean }) =>
      void said.push({ text, urgent: !!o?.urgent }),
  };
});

import { ConfirmDialog } from '../../src/renderer/components/ConfirmDialog';
import { ErrorBoundary } from '../../src/renderer/components/ErrorBoundary';
import { ErrorSimulator } from '../../src/renderer/components/dev/ErrorSimulator';
import {
  getDevFaults,
  resetDevFaults,
  simulateCrash,
} from '../../src/renderer/components/dev/devFaults';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import { t } from '../../src/renderer/i18n';
import { getState, setState } from '../../src/renderer/store';

/** `[scope, text]` of every app.logError call. */
let logged: [string, string][];
let simulate: ReturnType<typeof vi.fn>;

const crashBtn = (zone: Parameters<typeof tdev>[0]) =>
  screen.getByRole('button', { name: `${tdev('esCrash')}: ${tdev(zone)}` });
const rowBtn = (button: Parameters<typeof tdev>[0], label: Parameters<typeof tdev>[0]) =>
  screen.getByRole('button', { name: `${tdev(button)}: ${tdev(label)}` });

function setDevMode(on: boolean) {
  act(() => setState({ prefs: { ...getState().prefs, devMode: on } }));
}

beforeEach(() => {
  logged = [];
  said.length = 0;
  simulate = vi.fn(async () => undefined);
  (window as unknown as { omni: unknown }).omni = {
    app: {
      logError: async (scope: string, text: string) => void logged.push([scope, text]),
      about: async () => ({ version: '0.6.9' }),
      exportDiagnostics: async () => undefined,
    },
    dev: { simulate },
    on: () => () => undefined,
  };
  setDevMode(true);
  // React logs every caught render error to the console; keep the output readable.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  act(() => resetDevFaults());
  vi.restoreAllMocks();
});

/** A small app: side bar, chat with three messages, and the simulator in the editor. */
function renderApp() {
  return render(
    <>
      <div data-testid="side">
        <ErrorBoundary scope="sidebar:git">
          <p>side content</p>
        </ErrorBoundary>
      </div>
      <div data-testid="chat">
        <ErrorBoundary scope="chat">
          {[1, 2, 3].map((n) => (
            <ErrorBoundary key={n} scope="turn" compact copyText={() => `msg ${n}`}>
              <p>message {n}</p>
            </ErrorBoundary>
          ))}
        </ErrorBoundary>
      </div>
      <div data-testid="editor">
        <ErrorBoundary scope="editor">
          <ErrorBoundary scope="editor:dev">
            <ErrorSimulator />
          </ErrorBoundary>
        </ErrorBoundary>
      </div>
      <ConfirmDialog />
    </>,
  );
}

describe('error boundaries', () => {
  it('a crash fails only its zone, is logged as simulated, and Retry brings it back', async () => {
    renderApp();
    fireEvent.click(crashBtn('esZoneSidebar'));
    const side = screen.getByTestId('side');
    await waitFor(() =>
      expect(within(side).getByText(t('ebAreaFailed', { area: t('ebAreaSidebar') }))).toBeTruthy(),
    );
    expect(within(side).queryByText('side content')).toBeNull();
    // The other zones keep drawing.
    expect(screen.getByText('message 1')).toBeTruthy();
    expect(screen.getByText(tdev('esTitle'))).toBeTruthy();
    // The error view takes the focus, on its "Retry".
    const retry = within(side).getByRole('button', { name: t('panelRetry') });
    expect(document.activeElement).toBe(retry);
    await waitFor(() => expect(logged.length).toBe(1));
    expect(logged[0]![0]).toBe('sidebar:git:simulated');
    expect(logged[0]![1]).toContain('SimulatedError: [simulated] render of sidebar:git');
    fireEvent.click(retry);
    expect(within(side).getByText('side content')).toBeTruthy();
    expect(getDevFaults().crash).toBeNull();
  });

  it('only one boundary takes it: the outer one when nested, the first message of the chat', async () => {
    renderApp();
    fireEvent.click(crashBtn('esZoneEditor'));
    const editor = screen.getByTestId('editor');
    await waitFor(() =>
      expect(within(editor).getByText(t('ebAreaFailed', { area: t('ebAreaEditor') }))).toBeTruthy(),
    );
    expect(logged.map(([s]) => s)).toEqual(['editor:simulated']);
    fireEvent.click(within(editor).getByRole('button', { name: t('panelRetry') }));
    expect(screen.getByText(tdev('esTitle'))).toBeTruthy();

    fireEvent.click(crashBtn('esZoneTurn'));
    const chat = screen.getByTestId('chat');
    await waitFor(() => expect(within(chat).getAllByRole('alert')).toHaveLength(1));
    expect(within(chat).getByText(t('ebItemFailed'))).toBeTruthy();
    expect(within(chat).queryByText('message 1')).toBeNull();
    expect(within(chat).getByText('message 2')).toBeTruthy();
    expect(within(chat).getByText('message 3')).toBeTruthy();
    // A compact item has no "Retry" for real errors, but a simulated one can be undone.
    fireEvent.click(within(chat).getByRole('button', { name: t('panelRetry') }));
    expect(within(chat).getByText('message 1')).toBeTruthy();
    expect(getDevFaults().crash).toBeNull();
  });

  it('a zone that is not on screen fails nothing, and says so', async () => {
    renderApp();
    fireEvent.click(crashBtn('esZonePanel'));
    expect(getDevFaults().crash).toBe('panel');
    await waitFor(
      () =>
        expect(screen.getByTestId('dev-sim-result').textContent).toContain(
          tdev('esNotOnScreen', { zone: tdev('esZonePanel') }),
        ),
      { timeout: 3000 },
    );
    expect(getDevFaults().crash).toBeNull();
    expect(said.at(-1)).toEqual({
      text: tdev('esNotOnScreen', { zone: tdev('esZonePanel') }),
      urgent: true,
    });
    // Opening the panel later does not fail it.
    render(
      <ErrorBoundary scope="panel">
        <p>panel content</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('panel content')).toBeTruthy();
  });

  it('does nothing with developer mode off', async () => {
    renderApp();
    setDevMode(false);
    await expect(simulateCrash('sidebar')).resolves.toBe(false);
    expect(getDevFaults().crash).toBeNull();
    expect(screen.getByText('side content')).toBeTruthy();
    // A crash already set is ignored once the mode goes off.
    setDevMode(true);
    void simulateCrash('chat');
    setDevMode(false);
    act(() => setState({ prefs: { ...getState().prefs } }));
    render(
      <ErrorBoundary scope="chat">
        <p>other chat</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('other chat')).toBeTruthy();
  });

  it('"Toda la app" asks first, then shows the root view with the version and "Copy detail"', async () => {
    act(() => setState({ settings: { ...getState().settings, version: '0.6.9' } }));
    render(
      <ErrorBoundary scope="app" root>
        <ErrorSimulator />
        <ConfirmDialog />
      </ErrorBoundary>,
    );
    fireEvent.click(crashBtn('esZoneApp'));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(tdev('esAppAsk'));
    fireEvent.click(within(dialog).getByRole('button', { name: tdev('esCrash') }));
    await waitFor(() => expect(screen.getByText(t('appCrash'))).toBeTruthy());
    expect(screen.getByText(t('ebVersion', { version: '0.6.9' }))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('ebCopyDetail') })).toBeTruthy();
    expect(screen.getByRole('button', { name: t('panelReload') })).toBeTruthy();
    expect(logged.map(([s]) => s)).toEqual(['app:simulated']);
  });

  it('cancelling "Toda la app" fails nothing', async () => {
    render(
      <ErrorBoundary scope="app" root>
        <ErrorSimulator />
        <ConfirmDialog />
      </ErrorBoundary>,
    );
    fireEvent.click(crashBtn('esZoneApp'));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(getDevFaults().crash).toBeNull();
    expect(screen.getByText(tdev('esTitle'))).toBeTruthy();
  });
});

describe('other errors', () => {
  it('a chunk that does not load shows the load error, and Retry loads it', async () => {
    renderApp();
    fireEvent.click(rowBtn('esLoad', 'esChunk'));
    await screen.findByText(t('lazyLoadFailed'));
    await waitFor(() => expect(logged.map(([s]) => s)).toEqual(['editor:dev-chunk:simulated']));
    // Only the chunk's slot failed: the simulator is still there.
    expect(screen.getByText(tdev('esTitle'))).toBeTruthy();
    const row = screen.getByText(t('lazyLoadFailed')).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: t('panelRetry') }));
    await screen.findByText(tdev('esChunkLoaded'));
  });

  it('a rejected promise nobody catches is a SimulatedError', async () => {
    const seen: unknown[] = [];
    const onRejection = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      renderApp();
      fireEvent.click(rowBtn('esReject', 'esPromise'));
      await waitFor(() => expect(seen).toHaveLength(1));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect((seen[0] as Error).name).toBe('SimulatedError');
    expect(screen.getByTestId('dev-sim-result').textContent).toContain(
      tdev('esSent', { what: tdev('esPromise') }),
    );
  });

  it('an error thrown by a click handler reaches the window, not a boundary', () => {
    const seen: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      seen.push(e.error);
      e.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      renderApp();
      fireEvent.click(rowBtn('esThrow', 'esHandler'));
    } finally {
      window.removeEventListener('error', onError);
    }
    expect((seen[0] as Error | undefined)?.name).toBe('SimulatedError');
    // No boundary caught it: everything still draws.
    expect(screen.getByText('side content')).toBeTruthy();
    expect(screen.getByText(tdev('esTitle'))).toBeTruthy();
  });

  it('the main-process failures go through dev:simulate and say what happened', async () => {
    renderApp();
    fireEvent.click(rowBtn('esThrow', 'esMainError'));
    fireEvent.click(rowBtn('esReject', 'esMainRejection'));
    await waitFor(() =>
      expect(simulate.mock.calls.map(([k]) => k)).toEqual(['main-error', 'main-rejection']),
    );
    await screen.findByText(tdev('esSent', { what: tdev('esMainRejection') }));

    simulate.mockRejectedValueOnce(new Error('[simulated] the IPC call failed'));
    fireEvent.click(rowBtn('esCall', 'esIpcError'));
    await screen.findByText(tdev('esIpcFailed', { what: tdev('esIpcError') }));
    expect(said.at(-1)?.urgent).toBe(true);
  });

  it('slow IPC keeps the button busy, then says how long it took', async () => {
    let answer!: () => void;
    simulate.mockImplementationOnce(() => new Promise<void>((r) => (answer = r)));
    renderApp();
    const btn = rowBtn('esCall', 'esSlow');
    fireEvent.click(btn);
    expect(simulate).toHaveBeenCalledWith('slow-ipc');
    await waitFor(() => expect(btn.getAttribute('aria-busy')).toBe('true'));
    expect(screen.getByText(tdev('esSlowWaiting'))).toBeTruthy();
    await act(async () => answer());
    await waitFor(() => expect(btn.getAttribute('aria-busy')).not.toBe('true'));
    expect(screen.getByTestId('dev-sim-result').textContent).toMatch(
      new RegExp(tdev('esSlowDone', { ms: '\\d+' }).replace(/\./g, '\\.')),
    );
  });
});

describe('forced panel states', () => {
  it('loading, empty and error replace the side panel; Retry and the button end it', async () => {
    renderApp();
    const side = screen.getByTestId('side');
    fireEvent.click(rowBtn('esForce', 'esLoading'));
    expect(side.querySelector('[data-forced="loading"]')).toBeTruthy();
    expect(within(side).queryByText('side content')).toBeNull();
    // Only the side bar: the chat is untouched.
    expect(screen.getByText('message 1')).toBeTruthy();

    fireEvent.click(rowBtn('esForce', 'esEmpty'));
    expect(within(side).getByText(tdev('esForcedEmpty'))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: tdev('esUnforce') }));
    expect(within(side).getByText('side content')).toBeTruthy();

    fireEvent.click(rowBtn('esForce', 'esError'));
    expect(within(side).getByRole('alert').textContent).toContain(tdev('esForcedError'));
    fireEvent.click(within(side).getByRole('button', { name: t('panelRetry') }));
    expect(within(side).getByText('side content')).toBeTruthy();
    expect(getDevFaults().panel).toBeNull();
  });

  it('a forced state ends by itself after 10 s', async () => {
    vi.useFakeTimers();
    try {
      renderApp();
      fireEvent.click(rowBtn('esForce', 'esEmpty'));
      expect(getDevFaults().panel).toBe('empty');
      act(() => void vi.advanceTimersByTime(9_999));
      expect(getDevFaults().panel).toBe('empty');
      act(() => void vi.advanceTimersByTime(1));
      expect(getDevFaults().panel).toBeNull();
      expect(screen.getByText('side content')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cannot be forced with developer mode off', () => {
    renderApp();
    setDevMode(false);
    fireEvent.click(rowBtn('esForce', 'esError'));
    expect(getDevFaults().panel).toBeNull();
    expect(screen.getByText('side content')).toBeTruthy();
    expect(screen.getByTestId('dev-sim-result').textContent).toContain(tdev('esModeOff'));
  });
});
