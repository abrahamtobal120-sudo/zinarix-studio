// @vitest-environment jsdom
// Rediseño F7.3.2: tapping the version in Settings → About 7 times turns on developer mode.
// From the 4th tap a pill counts down ("Te faltan 3…", "2…", "1…") and is announced; the 7th
// saves prefs.devMode, announces it as urgent, shows a notice and the "Desarrollador" badge,
// with a long springy animation that is only a fade with reduced motion.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { defineTheme: () => undefined, setTheme: () => undefined } },
  languageFor: () => 'text',
}));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));
// The developer panel arrives with F7.4.1: `withPanel` decides whether `dev.open` exists.
const panel = vi.hoisted(() => ({ exists: false, opened: 0 }));
vi.mock('../../src/renderer/commands', async (load) => {
  const real = await load<typeof import('../../src/renderer/commands')>();
  const dev = { id: 'dev.open', label: 'dev', run: () => void panel.opened++ };
  return {
    ...real,
    commands: () => (panel.exists ? [...real.commands(), dev] : real.commands()),
    runCommand: async (id: string) =>
      id === 'dev.open' && panel.exists ? dev.run() : real.runCommand(id),
  };
});
const said = vi.hoisted(() => [] as { text: string; urgent: boolean }[]);
vi.mock('../../src/renderer/announce', async (load) => {
  const real = await load<typeof import('../../src/renderer/announce')>();
  return {
    ...real,
    announce: (text: string, opts: { urgent?: boolean } = {}) =>
      void said.push({ text, urgent: !!opts.urgent }),
  };
});

import { AboutSection } from '../../src/renderer/components/settings/AboutSection';
import { tab } from '../../src/renderer/components/settings/aboutStrings';
import { getState, setState } from '../../src/renderer/store';
import { clearToasts, ToastViewport } from '../../src/renderer/ui';
import type { AboutInfo, Prefs } from '../../src/shared/api';
import { RESET_MS } from '../../src/shared/devUnlock';

const INFO = {
  name: 'Zinarix Studio',
  version: '0.7.0',
  channel: 'stable',
  edition: 'latest',
  commit: 'c63f004aa11bb22cc33dd44ee55ff66778899001',
  commitShort: 'c63f004',
  dirty: false,
  builtAt: '2026-11-25T18:04:11Z',
  electron: '44.11.3',
  chromium: '140.0.0.0',
  node: '24.7.0',
  v8: '14.0.0',
  os: 'Windows 11 Pro 10.0.26300',
  arch: 'x64',
  locale: 'es-MX',
  packaged: true,
} satisfies AboutInfo;

let saved: Partial<Prefs>[];
let now: number;

const setDev = (on: boolean) => setState({ prefs: { ...getState().prefs, devMode: on } });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  saved = [];
  said.length = 0;
  panel.exists = false;
  panel.opened = 0;
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const app = new Proxy(
    {
      about: async () => INFO,
      setPrefs: async (p: Partial<Prefs>) => {
        saved.push(p);
        return { ...getState().prefs, ...p };
      },
    },
    { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => new Promise(() => {})) },
  );
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  (window as unknown as { omni: unknown }).omni = {
    ...Object.fromEntries(
      ['workspace', 'phone', 'bots', 'prefs', 'settings', 'ai'].map((k) => [k, never]),
    ),
    app,
    on: () => () => undefined,
  };
  setDev(false);
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

const version = () =>
  screen.findByRole('button', { name: tab('versionButtonName', { version: '0.7.0' }) });
const hint = () => screen.queryByTestId('about-unlock-hint')?.textContent ?? null;
const badge = () => screen.queryByText(tab('devBadge'));

/** One tap `gap` ms after the previous one; lets the async unlock settle. */
async function press(button: HTMLElement, gap = 300) {
  now += gap;
  await act(async () => void fireEvent.click(button));
}

async function mount() {
  render(
    <>
      <AboutSection />
      <ToastViewport />
    </>,
  );
  return version();
}

describe('unlocking developer mode from the version', () => {
  it('the button is named "Versión 0.7.0"', async () => {
    const b = await mount();
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('type')).toBe('button');
    expect(b.getAttribute('aria-label')).toBe(tab('versionButtonName', { version: '0.7.0' }));
  });

  it('7 clicks turn devMode on, counting down from the 4th', async () => {
    const b = await mount();
    const hints: (string | null)[] = [];
    for (let i = 0; i < 6; i++) {
      await press(b);
      hints.push(hint());
    }
    expect(hints).toEqual([
      null,
      null,
      null,
      tab('devUnlockLeft', { n: 3 }),
      tab('devUnlockLeft', { n: 2 }),
      tab('devUnlockLeftOne'),
    ]);
    // Each countdown is announced politely (not as a notice: they would pile up).
    expect(said).toEqual([
      { text: tab('devUnlockLeft', { n: 3 }), urgent: false },
      { text: tab('devUnlockLeft', { n: 2 }), urgent: false },
      { text: tab('devUnlockLeftOne'), urgent: false },
    ]);
    expect(document.querySelectorAll('.ui-toast')).toHaveLength(0);
    expect(getState().prefs.devMode).toBe(false);

    await press(b);
    expect(getState().prefs.devMode).toBe(true);
    expect(saved).toContainEqual({ devMode: true });
    expect(said.at(-1)).toEqual({ text: tab('devAnnounceOn'), urgent: true });
    expect(await screen.findByText(tab('devUnlockDone'))).toBeTruthy();
    expect(hint()).toBeNull();
    expect(badge()).toBeTruthy();
    expect(screen.getByText(tab('devRow'))).toBeTruthy();
    // The animation is switched on and the focus never leaves the version.
    expect(document.querySelector('.about-head')?.getAttribute('data-celebrate')).toBe('on');
    expect(document.querySelector('.about-shine')).toBeTruthy();
    expect(badge()?.closest('.about-dev-badge-in')).toBeTruthy();
    b.focus();
    expect(document.activeElement).toBe(await version());
  });

  it('a pause of 2 s between clicks starts the count again', async () => {
    const b = await mount();
    for (let i = 0; i < 5; i++) await press(b);
    expect(hint()).toBe(tab('devUnlockLeft', { n: 2 }));
    await press(b, 2000);
    expect(hint()).toBeNull();
    for (let i = 0; i < 5; i++) await press(b, RESET_MS - 100);
    expect(getState().prefs.devMode).toBe(false);
    expect(hint()).toBe(tab('devUnlockLeftOne'));
    expect(badge()).toBeNull();
  });

  it('keeps the focus on the version through the unlock (keyboard only)', async () => {
    const b = await mount();
    b.focus();
    for (let i = 0; i < 7; i++) await press(b);
    expect(getState().prefs.devMode).toBe(true);
    expect(document.activeElement).toBe(b);
  });

  it('the notice offers "Abrir panel de desarrollador" once the panel exists', async () => {
    panel.exists = true;
    const b = await mount();
    for (let i = 0; i < 7; i++) await press(b);
    const open = await screen.findByRole('button', { name: tab('devOpenFull') });
    await act(async () => void fireEvent.click(open));
    expect(panel.opened).toBe(1);
  });

  it('without the panel, the notice has no button to a missing panel', async () => {
    const b = await mount();
    for (let i = 0; i < 7; i++) await press(b);
    await screen.findByText(tab('devUnlockDone'));
    expect(screen.queryByRole('button', { name: tab('devOpenFull') })).toBeNull();
    expect(screen.queryByRole('button', { name: tab('devOpen') })).toBeNull();
  });
});

describe('with developer mode on', () => {
  it('shows the badge and "Modo desarrollador: activado" with "Abrir panel" and "Desactivar"', async () => {
    panel.exists = true;
    setDev(true);
    await mount();
    expect(badge()).toBeTruthy();
    // Not animated when it was already on.
    expect(badge()?.closest('.about-dev-badge-in')).toBeNull();
    expect(document.querySelector('.about-head')?.hasAttribute('data-celebrate')).toBe(false);
    expect(screen.getByText(tab('devRow'))).toBeTruthy();
    const open = await screen.findByRole('button', { name: tab('devOpen') });
    await act(async () => void fireEvent.click(open));
    expect(panel.opened).toBe(1);
  });

  it('a tap says it is already on', async () => {
    setDev(true);
    const b = await mount();
    await press(b);
    expect(hint()).toBe(tab('devUnlockAlready'));
    expect(said).toEqual([{ text: tab('devUnlockAlready'), urgent: false }]);
  });

  it('"Desactivar" turns it off, and 7 more taps turn it on again', async () => {
    setDev(true);
    const b = await mount();
    const off = screen.getByRole('button', { name: tab('devDisableName') });
    await act(async () => void fireEvent.click(off));
    expect(getState().prefs.devMode).toBe(false);
    expect(saved).toContainEqual({ devMode: false });
    expect(said.at(-1)).toEqual({ text: tab('devAnnounceOff'), urgent: false });
    expect(badge()).toBeNull();
    expect(screen.queryByText(tab('devRow'))).toBeNull();
    for (let i = 0; i < 7; i++) await press(b);
    expect(getState().prefs.devMode).toBe(true);
  });
});

describe('about.css', () => {
  const css = readFileSync(
    join(__dirname, '../../src/renderer/components/settings/about.css'),
    'utf8',
  );
  const rule = (sel: string) => {
    const at = css.indexOf(`${sel} {`);
    expect(at, sel).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('}', at));
  };

  it('gives no hint that the version can be pressed', () => {
    expect(rule('.about-version')).toContain('cursor: default');
    // The shared button hover is undone: the background stays the resting one.
    expect(rule('.about-version:hover')).toContain('background: var(--bg-2)');
    expect(rule('.about-version')).toContain('background: var(--bg-2)');
  });

  it('animates the unlock with --motion-long and --ease-spring, using transform only', () => {
    expect(rule('.about-head[data-celebrate] .about-version')).toContain(
      'm-pop var(--motion-long) var(--ease-spring)',
    );
    expect(rule('.about-shine')).toContain('m-shimmer var(--motion-long) var(--ease-spring)');
    expect(rule('.about-dev-badge-in')).toContain('m-pop var(--motion-long) var(--ease-spring)');
  });

  it('with reduced motion only fades the badge in', () => {
    expect(rule("html[data-motion='reduce'] .about-head[data-celebrate] .about-version")).toContain(
      'animation: none',
    );
    expect(rule("html[data-motion='reduce'] .about-shine")).toContain('display: none');
    expect(rule("html[data-motion='reduce'] .about-dev-badge-in")).toContain('m-fade-in');
  });
});
