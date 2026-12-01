// @vitest-environment jsdom
// Rediseño F6.5.1: Settings → Accessibility. Each control changes its preference at once (and
// what <html> carries), the links lead to other sections, reset puts the nine keys back, and the
// palette commands step the text, toggle contrast and motion.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const confirmMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../src/renderer/confirm', async (orig) => ({
  ...(await orig<typeof import('../../src/renderer/confirm')>()),
  confirmDialog: confirmMock,
}));

import { a11yCommands } from '../../src/renderer/a11yCommands';
import { SettingsPanel } from '../../src/renderer/components/Settings';
import { tax } from '../../src/renderer/components/settings/a11yStrings';
import { SECTIONS } from '../../src/renderer/components/settings/sections';
import { t } from '../../src/renderer/i18n';
import { getState, setState } from '../../src/renderer/store';
import { DEFAULT_PREFS } from '../../src/shared/api';

const open = (section: string) => setState({ modal: { kind: 'settings', section } as never });
const html = document.documentElement;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  // The bridge saves what it is given and hands the preferences back, as the main process does.
  const app = new Proxy(
    {
      setPrefs: async (patch: object) => ({ ...getState().prefs, ...patch }),
      chrome: async () => ({}),
    },
    { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => new Promise(() => {})) },
  );
  const ai = new Proxy(
    { setTheme: async () => undefined },
    { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => new Promise(() => {})) },
  );
  (window as unknown as { omni: unknown }).omni = {
    ...Object.fromEntries(
      ['workspace', 'phone', 'bots', 'prefs', 'settings'].map((k) => [k, never]),
    ),
    app,
    ai,
    on: () => () => undefined,
  };
  setState((s) => ({
    prefs: { ...s.prefs, ...DEFAULT_PREFS, keybindings: {} },
    settings: { ...s.settings, theme: 'dark' },
  }));
  confirmMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Settings → Accessibility', () => {
  it('comes right after Appearance in the navigation', () => {
    const ids = SECTIONS.map((s) => s.id);
    expect(ids.indexOf('accessibility')).toBe(ids.indexOf('appearance') + 1);
  });

  it('draws the five groups and a named control for every preference', async () => {
    open('accessibility');
    render(<SettingsPanel />);
    for (const g of [
      'groupSee',
      'groupMotion',
      'groupKeyboard',
      'groupReader',
      'groupVideo',
    ] as const)
      expect(await screen.findByRole('heading', { name: tax(g) })).toBeTruthy();
    for (const label of [
      'fontScale',
      'contrast',
      'colorVision',
      'focusRing',
      'largeTargets',
      'motion',
      'singleKeys',
      'announce',
      'captions',
    ] as const)
      expect(screen.getByLabelText(tax(label))).toBeTruthy();
    // The sample of state colors says each state in words.
    const sample = screen.getByRole('list', { name: tax('sample') });
    expect(sample.textContent).toContain(tax('sampleDanger'));
    // The navigation keys, each with its keys.
    expect(screen.getByText(tax('navApproval'))).toBeTruthy();
    expect(document.querySelector('.a11y-keys kbd[aria-label="Alt+A"]')).toBeTruthy();
  });

  it('each control changes the app at once', async () => {
    open('accessibility');
    render(<SettingsPanel />);
    const slider = await screen.findByLabelText(tax('fontScale'));
    fireEvent.change(slider, { target: { value: '150' } });
    expect(getState().prefs.fontScale).toBe(150);
    expect(html.style.getPropertyValue('--font-scale')).toBe('1.5');
    expect(slider.getAttribute('aria-valuetext')).toBe(tax('fontScaleValue', { n: 150 }));

    fireEvent.change(screen.getByLabelText(tax('colorVision')), { target: { value: 'tritan' } });
    expect(html.getAttribute('data-cv')).toBe('tritan');
    fireEvent.click(screen.getByRole('switch', { name: tax('focusRing') }));
    expect(html.getAttribute('data-focus')).toBe('thick');
    fireEvent.click(screen.getByRole('switch', { name: tax('largeTargets') }));
    expect(html.getAttribute('data-targets')).toBe('large');
    fireEvent.change(screen.getByLabelText(tax('motion')), { target: { value: 'on' } });
    expect(html.getAttribute('data-motion')).toBe('reduce');
    fireEvent.click(screen.getByRole('switch', { name: tax('singleKeys') }));
    expect(getState().prefs.singleKeyShortcuts).toBe(false);
    fireEvent.change(screen.getByLabelText(tax('announce')), { target: { value: 'full' } });
    expect(getState().prefs.announce).toBe('full');
    fireEvent.click(screen.getByRole('switch', { name: tax('captions') }));
    expect(getState().prefs.captionsDefault).toBe(true);
    await waitFor(() => expect(getState().prefs.captionsDefault).toBe(true));
  });

  it('high contrast: a theme of its own, or following the system', async () => {
    open('accessibility');
    render(<SettingsPanel />);
    const select = (await screen.findByLabelText(tax('contrast'))) as HTMLSelectElement;
    expect(select.value).toBe('system');
    fireEvent.change(select, { target: { value: 'dark' } });
    await waitFor(() => expect(getState().settings.theme).toBe('hc-dark'));
    expect(getState().prefs.followSystemContrast).toBe(false);
    expect(select.value).toBe('dark');
    fireEvent.change(select, { target: { value: 'system' } });
    await waitFor(() => expect(getState().settings.theme).toBe('dark'));
    expect(getState().prefs.followSystemContrast).toBe(true);
  });

  it('"Test announcement" says when announcements are off', async () => {
    open('accessibility');
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: tax('announceTest') }));
    expect(screen.getByText(tax('announceTestSent'))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(tax('announce')), { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: tax('announceTest') }));
    expect(screen.getByText(tax('announceTestOff'))).toBeTruthy();
  });

  it('reset asks first and puts the nine keys back', async () => {
    setState((s) => ({
      prefs: { ...s.prefs, fontScale: 170, colorVision: 'protan', announce: 'off' },
    }));
    open('accessibility');
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: tax('reset') }));
    await waitFor(() => expect(getState().prefs.fontScale).toBe(100));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(getState().prefs.colorVision).toBe('none');
    expect(getState().prefs.announce).toBe('brief');
    expect(await screen.findByText(tax('resetDone'))).toBeTruthy();
    // Nothing to reset: no question.
    fireEvent.click(screen.getByRole('button', { name: tax('reset') }));
    expect(await screen.findByText(tax('resetNothing'))).toBeTruthy();
    expect(confirmMock).toHaveBeenCalledTimes(1);
  });

  it('the links go to Shortcuts and to the interface size in Appearance', async () => {
    open('accessibility');
    render(<SettingsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: tax('keysGo') }));
    expect(await screen.findByRole('heading', { name: t('shortcuts') })).toBeTruthy();
    // And back, from the palette command, with the dialog still open.
    act(
      () =>
        void a11yCommands()
          .find((c) => c.id === 'app.accessibility')!
          .run(),
    );
    expect(await screen.findByRole('heading', { name: tax('groupSee') })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: tax('uiZoomGo') }));
    expect(await screen.findByRole('heading', { name: t('setUiZoom') })).toBeTruthy();
    // Appearance leads back to Accessibility.
    const toA11y = screen
      .getAllByRole('button', { name: tax('title') })
      .find((b) => b.closest('.settings-body'))!;
    fireEvent.click(toA11y);
    expect(await screen.findByRole('heading', { name: tax('groupSee') })).toBeTruthy();
  });

  it('palette commands: text size, high contrast and reduce motion', async () => {
    const run = (id: string) =>
      a11yCommands()
        .find((c) => c.id === id)!
        .run() as Promise<void>;
    await run('a11y.textBigger');
    expect(getState().prefs.fontScale).toBe(110);
    await run('a11y.textSmaller');
    await run('a11y.textSmaller');
    expect(getState().prefs.fontScale).toBe(90);
    await run('a11y.toggleContrast');
    expect(getState().settings.theme).toBe('hc-dark');
    await run('a11y.toggleContrast');
    expect(getState().settings.theme).toBe('dark');
    // jsdom has no system preference: motion is full, so the toggle reduces it.
    await run('a11y.toggleMotion');
    expect(getState().prefs.reduceMotion).toBe('on');
    await run('a11y.toggleMotion');
    expect(getState().prefs.reduceMotion).toBe('off');
  });

  // F6.5.2: a screen reader hears the result the arrows reach, and Enter takes the focus there.
  it('the Settings search names its active result and Enter focuses the setting', async () => {
    open('appearance');
    render(<SettingsPanel />);
    const box = screen.getByRole('combobox', { name: t('setSearch') });
    fireEvent.change(box, { target: { value: tax('fontScale') } });
    const active = () => document.getElementById(box.getAttribute('aria-activedescendant') ?? '');
    expect(active()?.getAttribute('role')).toBe('option');
    expect(active()?.textContent).toContain(tax('fontScale'));
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(active()?.getAttribute('aria-selected')).toBe('true');
    expect(active()?.textContent).not.toBe(screen.getAllByRole('option')[0]!.textContent);
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'Enter' });
    const slider = await screen.findByRole('slider', { name: tax('fontScale') });
    await waitFor(() => expect(document.activeElement).toBe(slider));
  });
});
