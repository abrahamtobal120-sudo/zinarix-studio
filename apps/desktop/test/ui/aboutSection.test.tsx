// @vitest-environment jsdom
// Rediseño F7.2.1: Settings → About. The 11 data of app.about() in a table whose values copy
// themselves, "Copy details" with the four lines of formatAbout, loading and error states, the
// update check, and the search of the dialog leading to the section.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

import { SettingsPanel } from '../../src/renderer/components/Settings';
import { aboutRows, localBuildDate } from '../../src/renderer/components/settings/AboutSection';
import { tab } from '../../src/renderer/components/settings/aboutStrings';
import { SECTIONS, settingEntries } from '../../src/renderer/components/settings/sections';
import { t } from '../../src/renderer/i18n';
import { searchSettings } from '../../src/renderer/settingsSearch';
import { getState, setState } from '../../src/renderer/store';
import type { AboutInfo } from '../../src/shared/api';

const INFO: AboutInfo = {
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
};

let about: () => Promise<AboutInfo>;
let checkUpdates: () => Promise<boolean>;
let relaunched = 0;
const clipboard: string[] = [];
const external: string[] = [];

const open = () => setState({ modal: { kind: 'settings', section: 'about' } as never });

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  clipboard.length = 0;
  external.length = 0;
  about = async () => INFO;
  relaunched = 0;
  checkUpdates = async () => false;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (s: string) => void clipboard.push(s) },
  });
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  const app = new Proxy(
    {
      about: () => about(),
      checkUpdates: () => checkUpdates(),
      relaunch: async () => void (relaunched += 1),
      openExternal: async (url: string) => void external.push(url),
      chrome: async () => ({}),
    },
    { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => new Promise(() => {})) },
  );
  (window as unknown as { omni: unknown }).omni = {
    ...Object.fromEntries(
      ['workspace', 'phone', 'bots', 'prefs', 'settings', 'ai'].map((k) => [k, never]),
    ),
    app,
    on: () => () => undefined,
  };
  setState({ update: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const table = async () => {
  open();
  render(<SettingsPanel />);
  return screen.findByRole('table', { name: tab('details') });
};

describe('Settings → About', () => {
  it('is the last section of the navigation', () => {
    expect(SECTIONS.at(-1)!.id).toBe('about');
  });

  it('shows the 11 data with their real values', async () => {
    const tbl = await table();
    const rows = within(tbl).getAllByRole('row');
    expect(rows).toHaveLength(11);
    const text = rows.map((r) => r.textContent);
    for (const v of [
      '0.7.0',
      tab('channelStable'),
      `${tab('editionLatest')} (latest)`,
      'c63f004',
      '44.11.3',
      '140.0.0.0',
      '24.7.0',
      '14.0.0',
      'Windows 11 Pro 10.0.26300',
      'x64',
    ])
      expect(text.some((r) => r?.includes(v))).toBe(true);
    // The commit shows 7 characters and has the whole hash as its tooltip.
    const commit = within(tbl).getByRole('button', { name: new RegExp(tab('rowCommit')) });
    expect(commit.textContent).toBe('c63f004');
    expect(commit.getAttribute('title')).toBe(INFO.commit);
    // The date is the local one, with the ISO date as its tooltip.
    const built = within(tbl).getByRole('button', { name: new RegExp(tab('rowBuilt')) });
    expect(built.getAttribute('title')).toBe(INFO.builtAt);
    expect(built.textContent).toBe(localBuildDate(INFO.builtAt));
    // Header: name, plan and the version as a big button.
    expect(screen.getByRole('heading', { name: 'Zinarix Studio' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: tab('versionButtonName', { version: '0.7.0' }) }),
    ).toBeTruthy();
  });

  it('"Copy details" puts the four lines of the format on the clipboard', async () => {
    await table();
    fireEvent.click(screen.getByRole('button', { name: tab('copyAll') }));
    await waitFor(() => expect(clipboard).toHaveLength(1));
    expect(clipboard[0]).toBe(
      [
        'Zinarix Studio 0.7.0 (stable, latest)',
        'Commit: c63f004 · Build: 2026-11-25T18:04:11Z',
        'Electron 44.11.3 · Chromium 140.0.0.0 · Node 24.7.0 · V8 14.0.0',
        'Windows 11 Pro 10.0.26300 · x64',
      ].join('\n'),
    );
  });

  it('a click on a value copies that row alone and says so', async () => {
    const tbl = await table();
    fireEvent.click(within(tbl).getByRole('button', { name: new RegExp(tab('rowCommit')) }));
    fireEvent.click(within(tbl).getByRole('button', { name: new RegExp(tab('rowNode')) }));
    await waitFor(() => expect(clipboard).toEqual([INFO.commit, '24.7.0']));
    await waitFor(() =>
      expect(
        within(tbl).getByRole('button', { name: new RegExp(tab('rowNode')) }).dataset.feedback,
      ).toBe('ok'),
    );
  });

  it('marks a build with local changes and an unknown commit', () => {
    const dirty = aboutRows({ ...INFO, dirty: true });
    expect(dirty.find((r) => r.key === 'rowCommit')!.value).toBe(`c63f004 ${tab('dirty')}`);
    const none = aboutRows({ ...INFO, commit: 'unknown', commitShort: 'unknown', builtAt: '' });
    expect(none.find((r) => r.key === 'rowCommit')).toMatchObject({
      value: tab('unknown'),
      title: undefined,
    });
    expect(none.find((r) => r.key === 'rowBuilt')!.value).toBe(tab('unknown'));
    expect(aboutRows(INFO)).toHaveLength(11);
  });

  it('shows a skeleton while loading and an error with "Retry"', async () => {
    let fail = true;
    about = () => (fail ? Promise.reject(new Error('sin puente')) : Promise.resolve(INFO));
    open();
    render(<SettingsPanel />);
    expect(await screen.findByText(tab('loadFailed'))).toBeTruthy();
    expect(screen.getByText('sin puente')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: t('panelRetry') }));
    expect(await screen.findByRole('table', { name: tab('details') })).toBeTruthy();
  });

  it('an app older than its window asks for a restart instead of showing the raw error', async () => {
    about = () =>
      Promise.reject(
        new Error(
          "Error invoking remote method 'app:about': Error: No handler registered for 'app:about'",
        ),
      );
    open();
    render(<SettingsPanel />);
    expect(await screen.findByText(tab('restartBody'))).toBeTruthy();
    expect(screen.queryByText(/No handler registered/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: tab('restartNow') }));
    await waitFor(() => expect(relaunched).toBe(1));
  });

  it('the skeleton says it is loading', async () => {
    about = () => new Promise(() => undefined);
    open();
    render(<SettingsPanel />);
    expect(await screen.findByText(tab('loading'))).toBeTruthy();
  });

  it('"Check for updates" says when this is the latest, and shows a new version', async () => {
    await table();
    const btn = screen.getByRole('button', { name: tab('checkUpdates') });
    fireEvent.click(btn);
    expect(await screen.findByText(tab('upToDate', { version: '0.7.0' }))).toBeTruthy();
    checkUpdates = async () => {
      setState({ update: { state: 'available', version: '0.7.1', url: 'https://x/dl' } });
      return true;
    };
    fireEvent.click(btn);
    expect(await screen.findByText(t('updAvailable', { v: '0.7.1' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('updDownload') }));
    expect(external).toEqual(['https://x/dl']);
  });

  it('a failed check is an alert', async () => {
    checkUpdates = () => Promise.reject(new Error('sin red'));
    await table();
    fireEvent.click(screen.getByRole('button', { name: tab('checkUpdates') }));
    expect((await screen.findByRole('alert')).textContent).toContain('sin red');
  });

  it('the actions open What is new, Licenses and the website', async () => {
    await table();
    fireEvent.click(screen.getByRole('button', { name: tab('website') }));
    expect(external).toHaveLength(1);
    expect(screen.getByRole('button', { name: t('exportDiagnostics') })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('licensesTitle') }));
    expect(getState().modal).toEqual({ kind: 'licenses' });
  });

  it('"versión" and "acerca" lead to the section', () => {
    const entries = settingEntries(getState());
    for (const q of ['acerca', 'versión', 'version', 'commit', 'actualizaciones', 'diagnóstico']) {
      const hit = searchSettings(entries, q)[0];
      expect(hit?.section, q).toBe('about');
    }
  });

  it('typing "acerca" in the search and Enter shows the section', async () => {
    setState({ modal: { kind: 'settings', section: 'appearance' } as never });
    render(<SettingsPanel />);
    const box = screen.getByRole('combobox', { name: t('setSearch') });
    fireEvent.change(box, { target: { value: 'acerca' } });
    await act(async () => undefined);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('table', { name: tab('details') })).toBeTruthy();
  });
});
