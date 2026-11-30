// @vitest-environment jsdom
// Rediseño F4.4.1: the terminal sessions are ui/Tabs (closable, Delete closes), the shell picker is
// ui/Menu with a spinner while the shells load, an ended shell keeps its tab with "Exited (code N)",
// "Restart" and "Close", and xterm takes its 16 ANSI colors from the --term-* tokens.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { domRoleProblems } from './ariaRoles';

const h = vi.hoisted(() => {
  type Ev = { type: string; id: number; code?: number; data?: string };
  const listeners: ((ev: Ev) => void)[] = [];
  const xterms: { options: Record<string, unknown>; disposed: boolean }[] = [];
  let next = 1;
  const terminal = {
    create: vi.fn((_c: number, _r: number, admin?: boolean, _p?: string) =>
      Promise.resolve({ id: next++, name: admin ? 'PowerShell (admin)' : 'PowerShell' }),
    ),
    profiles: vi.fn(() =>
      Promise.resolve([
        { id: 'pwsh', name: 'PowerShell' },
        { id: 'bash', name: 'Git Bash' },
      ]),
    ),
    write: vi.fn(() => Promise.resolve()),
    resize: vi.fn(() => Promise.resolve()),
    kill: vi.fn((_id: number) => Promise.resolve()),
  };
  return {
    listeners,
    xterms,
    terminal,
    reset: () => {
      next = 1;
    },
    emit: (ev: Ev) => listeners.forEach((l) => l(ev)),
    state: {
      settings: { theme: 'dark' },
      maximized: null,
      panelView: 'terminal',
      prefs: { fontScale: 100 },
    },
  };
});

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options: Record<string, unknown>;
    disposed = false;
    cols = 80;
    rows = 24;
    buffer = { active: { length: 0, getLine: () => undefined } };
    constructor(opts: Record<string, unknown>) {
      this.options = { ...opts };
      h.xterms.push(this);
    }
    loadAddon() {}
    open() {}
    write() {}
    focus() {}
    dispose() {
      this.disposed = true;
    }
    getSelection() {
      return '';
    }
    onData() {}
    onResize() {}
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
vi.mock('../../src/renderer/themes', () => ({ THEME_EVENT: 'zs-theme-change' }));
vi.mock('../../src/renderer/store', () => ({
  api: () => ({
    on: (cb: (ev: { type: string; id: number }) => void) => {
      h.listeners.push(cb);
      return () => undefined;
    },
    terminal: h.terminal,
  }),
  attachToChat: () => undefined,
  getState: () => h.state,
  setState: () => undefined,
  toast: () => undefined,
  toggleMaximized: () => undefined,
  useStore: (sel: (s: typeof h.state) => unknown) => sel(h.state),
}));
vi.mock('../../src/renderer/components/Problems', () => ({
  DebugConsole: () => null,
  ProblemsView: () => null,
  useProblemCounts: () => ({ errors: 0, warnings: 0 }),
}));
vi.mock('../../src/renderer/debug', () => ({
  useDebug: (sel: (v: { state: string; console: unknown[] }) => unknown) =>
    sel({ state: 'idle', console: [] }),
}));

import {
  TerminalPanel,
  termToken,
  xtermMinContrast,
  xtermTheme,
} from '../../src/renderer/components/Terminal';

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  h.reset();
  h.xterms.length = 0;
  h.terminal.create.mockClear();
  h.terminal.kill.mockClear();
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
});

const sessionTab = (name: RegExp) => screen.getByRole('tab', { name });

describe('terminal colors from tokens (M-09)', () => {
  it('names the 16 ANSI tokens --term-black … --term-bright-white', () => {
    expect(termToken('black')).toBe('--term-black');
    expect(termToken('brightWhite')).toBe('--term-bright-white');
  });

  it('reads the ANSI colors, background and selection from the theme', () => {
    const root = document.documentElement.style;
    root.setProperty('--term-red', '#aa0000');
    root.setProperty('--term-bright-cyan', '#00eeee');
    root.setProperty('--bg', '#101010');
    root.setProperty('--term-selection', '#334455');
    const th = xtermTheme();
    expect(th.red).toBe('#aa0000');
    expect(th.brightCyan).toBe('#00eeee');
    expect(th.background).toBe('#101010');
    expect(th.selectionBackground).toBe('#334455');
    // A missing token leaves xterm's own color.
    expect('blue' in th).toBe(false);
  });

  it('reads the contrast xterm keeps from --term-min-contrast (F6.3.5)', () => {
    expect(xtermMinContrast()).toBe(4.5);
    document.documentElement.style.setProperty('--term-min-contrast', '7');
    expect(xtermMinContrast()).toBe(7);
    document.documentElement.style.setProperty('--term-min-contrast', 'x');
    expect(xtermMinContrast()).toBe(4.5);
  });
});

describe('TerminalPanel (F4.4.1)', () => {
  it('opens a session as a closable tab; Delete on the tab closes it', async () => {
    render(<TerminalPanel />);
    const tab = await waitFor(() => sessionTab(/1: PowerShell/));
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('button', { name: /Close terminal 1: PowerShell/ })).toBeTruthy();
    fireEvent.keyDown(tab, { key: 'Delete' });
    expect(h.terminal.kill).toHaveBeenCalledWith(1);
    expect(screen.queryByRole('tab', { name: /1: PowerShell/ })).toBeNull();
  });

  it('the roles nest right: the close button sits beside the tab, not in it (F6.2.5, M-11)', async () => {
    render(<TerminalPanel />);
    const tab = await waitFor(() => sessionTab(/1: PowerShell/));
    expect(domRoleProblems(document.body)).toEqual([]);
    // Sessions outlive the panel: close it so the next test starts from none.
    fireEvent.keyDown(tab, { key: 'Delete' });
  });

  it('an ended shell keeps its tab with "Exited (code 3)", Restart and Close', async () => {
    render(<TerminalPanel />);
    await waitFor(() => sessionTab(/1: PowerShell/));
    act(() => h.emit({ type: 'term:exit', id: 1, code: 3 }));
    const bar = screen.getByRole('status');
    expect(bar.textContent).toContain('Exited (code 3)');
    // The tab stays, and says how it ended to screen readers.
    expect(sessionTab(/1: PowerShell, Exited \(code 3\)/)).toBeTruthy();
    expect(h.xterms[0]!.options.disableStdin).toBe(true);

    // Restart: a new shell in the same place, with the same number.
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(h.terminal.create).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(sessionTab(/^1: PowerShell$/)).toBeTruthy();
    expect(h.xterms[0]!.disposed).toBe(true);
    // An ended shell is not killed again; the new one is.
    act(() => h.emit({ type: 'term:exit', id: 2, code: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(h.terminal.kill).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: /PowerShell/ })).toBeNull();
  });

  it('the text size of Accessibility sizes the terminal, and a change reaches open ones (F6.3.1)', async () => {
    h.state.prefs.fontScale = 150;
    const { rerender } = render(<TerminalPanel />);
    const tab = await waitFor(() => sessionTab(/1: PowerShell/));
    expect(h.xterms[0]!.options.fontSize).toBe(20); // 13 px × 1.5, rounded
    h.state.prefs.fontScale = 200;
    rerender(<TerminalPanel />);
    expect(h.xterms[0]!.options.fontSize).toBe(26);
    // No new session: the open one changed in place.
    expect(h.terminal.create).toHaveBeenCalledTimes(1);
    h.state.prefs.fontScale = 100;
    fireEvent.keyDown(tab, { key: 'Delete' });
  });

  it('a theme change repaints open terminals with the tokens', async () => {
    render(<TerminalPanel />);
    await waitFor(() => sessionTab(/1: PowerShell/));
    document.documentElement.style.setProperty('--term-green', '#00aa00');
    act(() => {
      window.dispatchEvent(new Event('zs-theme-change'));
    });
    expect((h.xterms[0]!.options.theme as Record<string, string>).green).toBe('#00aa00');
  });

  it('the shell menu shows a spinner until the shells arrive', async () => {
    let resolve!: (p: { id: string; name: string }[]) => void;
    h.terminal.profiles.mockImplementation(
      () => new Promise<{ id: string; name: string }[]>((r) => (resolve = r)),
    );
    render(<TerminalPanel />);
    await waitFor(() => sessionTab(/1: PowerShell/));
    const picker = screen.getByRole('button', { name: /Shells/ });
    fireEvent.keyDown(picker, { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(menu.textContent).toContain('Looking for installed shells');
    expect(menu.querySelector('[data-ui="spinner"]')).toBeTruthy();
    await act(async () => resolve([{ id: 'bash', name: 'Git Bash' }]));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /Git Bash/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('menuitem', { name: /Git Bash/ }));
    await waitFor(() => expect(h.terminal.create).toHaveBeenLastCalledWith(80, 24, false, 'bash'));
  });
});
