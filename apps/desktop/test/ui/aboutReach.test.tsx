// @vitest-environment jsdom
// Rediseño F7.2.2: reaching Settings → About from everywhere. The palette command help.about,
// Help → About in the menu (with the native dialog only when no window is open) and the
// version at the end of the status bar, shown only with prefs.showVersionInStatusBar.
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

import { SettingsPanel } from '../../src/renderer/components/Settings';
import { channelText, tab } from '../../src/renderer/components/settings/aboutStrings';
import { settingEntries } from '../../src/renderer/components/settings/sections';
import { commands, runCommand } from '../../src/renderer/commands';
import { resetVersionStatus, VersionStatus } from '../../src/renderer/layout/VersionStatus';
import { searchSettings } from '../../src/renderer/settingsSearch';
import { getState, setState } from '../../src/renderer/store';
import type { AboutInfo, Prefs } from '../../src/shared/api';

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

let info: AboutInfo;
let aboutCalls = 0;

const withVersion = (on: boolean) =>
  setState({ prefs: { ...getState().prefs, showVersionInStatusBar: on } });

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  info = INFO;
  aboutCalls = 0;
  resetVersionStatus();
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  const app = new Proxy(
    {
      about: async () => {
        aboutCalls++;
        return info;
      },
      setPrefs: async (p: Partial<Prefs>) => ({ ...getState().prefs, ...p }),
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
  setState({ modal: null });
  withVersion(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const aboutTable = () => screen.findByRole('table', { name: tab('details') });

describe('help.about', () => {
  it('is a palette command named "Acerca de Zinarix Studio"', () => {
    const cmd = commands().find((c) => c.id === 'help.about');
    expect(cmd?.label).toBe(tab('cmdOpen'));
  });

  it('opens Settings on About when Settings is closed', async () => {
    await runCommand('help.about');
    expect(getState().modal).toMatchObject({ kind: 'settings', section: 'about' });
    render(<SettingsPanel />);
    expect(await aboutTable()).toBeTruthy();
  });

  it('moves an open Settings to About', async () => {
    setState({ modal: { kind: 'settings', section: 'appearance' } as never });
    render(<SettingsPanel />);
    await act(async () => undefined);
    expect(screen.queryByRole('table', { name: tab('details') })).toBeNull();
    await act(async () => void (await runCommand('help.about')));
    expect(await aboutTable()).toBeTruthy();
  });
});

describe('Help → About in the menu', () => {
  const main = readFileSync(join(__dirname, '../../src/main/main.ts'), 'utf8');
  const item = main.slice(main.indexOf('label: `Acerca de ${APP_NAME}`'));
  const click = item.slice(0, item.indexOf('\n        },'));

  it('sends help.about to the window it was used from', () => {
    expect(click).toContain("if (w) return send(w, { type: 'command', command: 'help.about' });");
  });

  it('keeps the native dialog when no window is open', () => {
    expect(click).toContain('dialog.showMessageBox({');
    expect(click.indexOf('help.about')).toBeLessThan(click.indexOf('showMessageBox'));
  });
});

describe('the version in the status bar', () => {
  it('is not there while the preference is off', async () => {
    render(<VersionStatus />);
    await act(async () => undefined);
    expect(screen.queryByRole('button')).toBeNull();
    expect(aboutCalls).toBe(0);
  });

  it('shows "v0.7.0" with the preference on, and a click opens About', async () => {
    withVersion(true);
    render(<VersionStatus />);
    const btn = await screen.findByRole('button', {
      name: tab('statusVersion', { version: '0.7.0' }),
    });
    expect(btn.textContent).toBe('v0.7.0');
    fireEvent.click(btn);
    await act(async () => undefined);
    expect(getState().modal).toMatchObject({ kind: 'settings', section: 'about' });
  });

  it('has a dot and says the channel when it is not stable', async () => {
    info = { ...INFO, version: '0.7.0-beta.2', channel: 'beta' };
    withVersion(true);
    render(<VersionStatus />);
    const btn = await screen.findByRole('button', {
      name: tab('statusVersionChannel', { version: '0.7.0-beta.2', channel: channelText('beta') }),
    });
    expect(btn.textContent).toBe('v0.7.0-beta.2 •');
    expect(btn.querySelector('.status-version-dot')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('turning the preference off hides it again', async () => {
    withVersion(true);
    render(<VersionStatus />);
    await screen.findByRole('button');
    act(() => withVersion(false));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is the last item of the status bar', () => {
    const bar = readFileSync(join(__dirname, '../../src/renderer/layout/StatusBar.tsx'), 'utf8');
    expect(bar).toMatch(/<PlanBadge \/>\s*<VersionStatus \/>\s*<\/div>\s*<\/footer>/);
  });
});

describe('the switch in About', () => {
  it('turns prefs.showVersionInStatusBar on and off', async () => {
    setState({ modal: { kind: 'settings', section: 'about' } as never });
    render(<SettingsPanel />);
    await aboutTable();
    const sw = screen.getByRole('switch', { name: tab('showVersion') });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await act(async () => void fireEvent.click(sw));
    expect(getState().prefs.showVersionInStatusBar).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await act(async () => void fireEvent.click(sw));
    expect(getState().prefs.showVersionInStatusBar).toBe(false);
  });

  it('the search finds it', () => {
    const entries = settingEntries(getState());
    for (const q of ['barra de estado', 'status bar']) {
      const hit = searchSettings(entries, q)[0];
      expect(hit?.section, q).toBe('about');
      expect(hit?.label, q).toBe(tab('showVersion'));
    }
  });
});
