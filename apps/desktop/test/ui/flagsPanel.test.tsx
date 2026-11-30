// @vitest-environment jsdom
// Rediseño F7.4.6: the "Flags" view of the developer panel and the fps counter of perfOverlay.
// One switch per flag of the registry, saved in prefs.flags (only what differs from the default),
// "Restablecer todos", a mark for what changed, an alert when saving fails; and the counter, which
// only exists (and only runs its frame loop) with the flag and developer mode on.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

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

import { FlagsPanel } from '../../src/renderer/components/dev/FlagsPanel';
import { PerfOverlay } from '../../src/renderer/components/dev/PerfOverlay';
import { tdev } from '../../src/renderer/components/dev/devStrings';
import { flagOn, flagText } from '../../src/renderer/flags';
import { getState, setState } from '../../src/renderer/store';
import { FLAGS } from '../../src/shared/flags';
import type { Prefs } from '../../src/shared/api';

/** What reached the main process. */
let saved: Partial<Prefs>[];
let fail: boolean;

const setPrefs = (p: Partial<Prefs>) =>
  act(() => setState({ prefs: { ...getState().prefs, ...p } }));
const sw = (id: keyof typeof FLAGS) =>
  screen.getByRole('switch', { name: flagText(FLAGS[id].title) }) as HTMLInputElement;
const row = (id: string) => document.querySelector(`[data-flag="${id}"]`)!;

beforeEach(() => {
  saved = [];
  fail = false;
  said.length = 0;
  (window as unknown as { omni: unknown }).omni = {
    app: {
      setPrefs: async (p: Partial<Prefs>) => {
        if (fail) throw new Error('disk full');
        saved.push(p);
        return { ...getState().prefs, ...p };
      },
    },
    on: () => () => undefined,
  };
  setPrefs({ devMode: true, flags: {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FlagsPanel', () => {
  it('lists every flag with its switch, description, id and default', () => {
    render(<FlagsPanel />);
    expect(screen.getByRole('list', { name: tdev('fgList') })).toBeTruthy();
    expect(sw('viewTransitions').checked).toBe(true);
    expect(sw('chatBlockFade').checked).toBe(true);
    expect(sw('perfOverlay').checked).toBe(false);
    // The description is the switch's description for a reader.
    const s = sw('perfOverlay');
    const desc = document.getElementById(s.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toContain(flagText(FLAGS.perfOverlay.description));
    expect(desc.textContent).toContain(tdev('fgDefault', { value: tdev('fgOff') }));
    expect(row('perfOverlay').querySelector('code')!.textContent).toBe('perfOverlay');
    expect(screen.getByRole('status').textContent).toBe(tdev('fgCountNone'));
    expect(
      (screen.getByRole('button', { name: tdev('fgResetAll') }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // None of the three needs a reload today.
    expect(screen.queryByText(tdev('fgNeedsReload'))).toBeNull();
  });

  it('a switch saves only what differs from the default, marks it and announces it', async () => {
    render(<FlagsPanel />);
    fireEvent.click(sw('perfOverlay'));
    await waitFor(() => expect(saved).toEqual([{ flags: { perfOverlay: true } }]));
    expect(sw('perfOverlay').checked).toBe(true);
    expect(flagOn('perfOverlay')).toBe(true);
    expect(row('perfOverlay').textContent).toContain(tdev('fgChanged'));
    expect(row('viewTransitions').textContent).not.toContain(tdev('fgChanged'));
    expect(screen.getByRole('status').textContent).toBe(tdev('fgCount', { n: 1, total: 3 }));
    expect(said.at(-1)).toEqual({
      text: tdev('fgSet', { flag: flagText(FLAGS.perfOverlay.title), value: tdev('fgOn') }),
      urgent: false,
    });

    fireEvent.click(sw('viewTransitions'));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]).toEqual({ flags: { perfOverlay: true, viewTransitions: false } });
    expect(flagOn('viewTransitions')).toBe(false);

    // Back to the default: it leaves the saved object.
    fireEvent.click(sw('perfOverlay'));
    await waitFor(() => expect(saved).toHaveLength(3));
    expect(saved[2]).toEqual({ flags: { viewTransitions: false } });
  });

  it('works with the keyboard (Space on the switch)', async () => {
    render(<FlagsPanel />);
    const s = sw('chatBlockFade');
    s.focus();
    fireEvent.keyDown(s, { key: ' ' });
    await waitFor(() => expect(saved).toEqual([{ flags: { chatBlockFade: false } }]));
  });

  it('"Restablecer todos" puts every flag back', async () => {
    setPrefs({ flags: { perfOverlay: true, chatBlockFade: false } });
    render(<FlagsPanel />);
    expect(screen.getByRole('status').textContent).toBe(tdev('fgCount', { n: 2, total: 3 }));
    fireEvent.click(screen.getByRole('button', { name: tdev('fgResetAll') }));
    await waitFor(() => expect(saved).toEqual([{ flags: {} }]));
    expect(sw('perfOverlay').checked).toBe(false);
    expect(sw('chatBlockFade').checked).toBe(true);
    expect(screen.getByRole('status').textContent).toBe(tdev('fgCountNone'));
    expect(said.at(-1)?.text).toBe(tdev('fgResetDone'));
  });

  it('a failed save is an alert, announced as urgent', async () => {
    fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<FlagsPanel />);
    fireEvent.click(sw('perfOverlay'));
    expect((await screen.findByRole('alert')).textContent).toContain(tdev('fgSaveError'));
    expect(said.at(-1)).toEqual({ text: tdev('fgSaveError'), urgent: true });
  });

  it('turning developer mode off turns the flags back without losing them', () => {
    setPrefs({ flags: { perfOverlay: true, viewTransitions: false } });
    expect(flagOn('perfOverlay')).toBe(true);
    setPrefs({ devMode: false });
    expect(flagOn('perfOverlay')).toBe(false);
    expect(flagOn('viewTransitions')).toBe(true);
    expect(getState().prefs.flags).toEqual({ perfOverlay: true, viewTransitions: false });
    setPrefs({ devMode: true });
    expect(flagOn('perfOverlay')).toBe(true);
  });
});

describe('PerfOverlay (flag perfOverlay)', () => {
  const overlay = () => document.querySelector('[data-perf-overlay]');

  it('draws nothing and runs no frame loop while the flag is off', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    render(<PerfOverlay />);
    expect(overlay()).toBeNull();
    expect(raf).not.toHaveBeenCalled();
  });

  it('with the flag on shows the counter (hidden from readers) and stops when turned off', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    setPrefs({ flags: { perfOverlay: true } });
    render(<PerfOverlay />);
    expect(overlay()).not.toBeNull();
    expect(overlay()!.getAttribute('aria-hidden')).toBe('true');
    expect(raf).toHaveBeenCalled();
    // Developer mode off: the flag is back to its default, the counter goes and its loop stops.
    setPrefs({ devMode: false });
    expect(overlay()).toBeNull();
    expect(cancel).toHaveBeenCalled();
  });
});
