// @vitest-environment jsdom
// Rediseño F4.11: the sections of Settings that live in their own files draw and work from the
// dialog as before (phone, shortcuts), and the search still finds every option of the list.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// i18n reads the saved language when it loads, before any test hook runs.
vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
});
vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import { SettingsPanel } from '../../src/renderer/components/Settings';
import { tab } from '../../src/renderer/components/settings/aboutStrings';
import { t } from '../../src/renderer/i18n';
import { getState, setState } from '../../src/renderer/store';
import { revealSetting } from '../../src/renderer/settingsSearch';
import {
  SECTIONS,
  settingEntries,
  visibleSections,
} from '../../src/renderer/components/settings/sections';

const open = (section: string) => setState({ modal: { kind: 'settings', section } as never });

beforeEach(() => {
  // jsdom does not lay out, so it has no scrolling.
  Element.prototype.scrollIntoView = () => undefined;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // Bridge calls never answer: the sections draw from the store's defaults. The namespaces are
  // real keys because the store copies the bridge with a spread.
  const never = new Proxy({}, { get: () => () => new Promise(() => undefined) });
  (window as unknown as { omni: unknown }).omni = {
    ...Object.fromEntries(
      ['workspace', 'phone', 'bots', 'app', 'ai', 'prefs', 'settings'].map((k) => [k, never]),
    ),
    // Event subscription: hands back its "unsubscribe".
    on: () => () => undefined,
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Settings sections', () => {
  it('the phone section draws its title and the on/off switch', async () => {
    open('phone');
    render(<SettingsPanel />);
    expect(await screen.findByRole('heading', { name: t('phoneTitle') })).toBeTruthy();
    expect(screen.getByText(t('phoneEnable'))).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the shortcuts section lists commands, filters them and records a key', async () => {
    open('keys');
    render(<SettingsPanel />);
    expect(await screen.findByRole('heading', { name: t('shortcuts') })).toBeTruthy();
    const rows = () => document.querySelectorAll('.keys-table tbody tr').length;
    const all = rows();
    expect(all).toBeGreaterThan(5);
    fireEvent.change(screen.getByLabelText(t('setKeysFilter')), { target: { value: 'zzzz' } });
    expect(rows()).toBe(0);
    fireEvent.change(screen.getByLabelText(t('setKeysFilter')), { target: { value: '' } });
    expect(rows()).toBe(all);
    fireEvent.click(document.querySelector<HTMLElement>('.keys-table .key-btn')!);
    expect(document.querySelector('.key-recorder')).toBeTruthy();
  });

  it('the list of sections: owner only for the owner, and search rows from every section', () => {
    const ids = (plan: string) =>
      visibleSections({ ...getState(), license: { ...getState().license, plan } as never }).map(
        (x) => x.id,
      );
    expect(ids('free')).not.toContain('owner');
    expect(ids('owner')).toContain('owner');
    expect(ids('owner')).toHaveLength(SECTIONS.length);
    const entries = settingEntries(getState());
    for (const sec of visibleSections(getState())) {
      expect(entries.some((e) => e.section === sec.id && e.sectionLabel === sec.label())).toBe(
        true,
      );
    }
    expect(entries.filter((e) => e.command).every((e) => e.section === 'keys')).toBe(true);
  });

  // Sections whose rows draw without data from the bridge: each search row is on screen.
  it.each(['appearance', 'editor', 'ai', 'keys'])(
    'the search finds every row of %s in the section',
    async (id) => {
      open(id);
      render(<SettingsPanel />);
      const sec = SECTIONS.find((x) => x.id === id)!;
      const body = document.querySelector<HTMLElement>('.settings-body')!;
      await waitFor(() => expect(body.querySelector('h3')).toBeTruthy());
      for (const [label] of sec.search!(getState())) {
        body.querySelectorAll('.settings-hit').forEach((el) => el.classList.remove('settings-hit'));
        revealSetting(body, label);
        expect(body.querySelector('.settings-hit'), label).toBeTruthy();
      }
    },
  );

  it('picking a search result opens its section and marks the row', async () => {
    open('appearance');
    render(<SettingsPanel />);
    const box = screen.getByRole('combobox', { name: t('setSearch') });
    fireEvent.change(box, { target: { value: 'minimap' } });
    expect(screen.getByRole('option', { name: new RegExp(t('setMinimap')) })).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() =>
      expect(document.querySelector('.settings-hit')?.textContent).toContain(t('setMinimap')),
    );
  });

  // Rediseño F4.11.3: the controls of Settings come from ui/.
  it('the navigation marks the open section and moves with the arrow keys', async () => {
    open('editor');
    render(<SettingsPanel />);
    const nav = screen.getByRole('navigation', { name: t('settings') });
    const current = nav.querySelector('[aria-current="page"]')!;
    expect(current.textContent).toBe(t('setEditor'));
    (current as HTMLElement).focus();
    fireEvent.keyDown(current, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe(t('setAi'));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement?.textContent).toBe(t('setAppearance'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    // F7.2.1: About is the last section.
    expect(document.activeElement?.textContent).toBe(tab('title'));
    // Moving the focus does not open a section; Enter (a click) does.
    expect(nav.querySelector('[aria-current="page"]')!.textContent).toBe(t('setEditor'));
  });

  it('every on/off setting is a named switch with its help as description', async () => {
    open('editor');
    render(<SettingsPanel />);
    const sw = await screen.findByRole('switch', { name: t('setFormatOnSave') });
    const desc = document.getElementById(sw.getAttribute('aria-describedby')!);
    expect(desc?.textContent).toBe(t('setFormatOnSaveHint'));
    expect(screen.getByRole('combobox', { name: t('setTabSize') })).toBeTruthy();
  });

  it('the theme cards are a radio group with a visible mark and translated names', async () => {
    setState({ settings: { ...getState().settings, theme: 'hc-dark' } as never });
    open('appearance');
    render(<SettingsPanel />);
    const group = await screen.findByRole('radiogroup', { name: t('setTheme') });
    const checked = group.querySelectorAll('[role="radio"][aria-checked="true"]');
    expect(checked).toHaveLength(1);
    expect(checked[0]!.textContent).toBe(t('themeHcDark'));
    expect(checked[0]!.querySelector('.theme-check')).toBeTruthy();
    expect(group.querySelectorAll('.theme-check')).toHaveLength(1);
    // One stop for Tab: only the chosen card is in the tab order.
    expect(group.querySelectorAll('[role="radio"][tabindex="0"]')).toHaveLength(1);
  });

  it('the shortcuts table has a header row', async () => {
    open('keys');
    render(<SettingsPanel />);
    expect(await screen.findByRole('columnheader', { name: t('setKeysColCommand') })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: t('setKeysColKeys') })).toBeTruthy();
  });

  it('phone: the QR has a name, LAN or anywhere is one choice and the tunnel fields have labels', async () => {
    setState({
      phone: { running: true, phones: 0, url: 'http://192.168.1.2:7000', pin: '1234' } as never,
    });
    open('phone');
    render(<SettingsPanel />);
    expect(
      await screen.findByRole('img', {
        name: t('phoneQrLabel', { url: 'http://192.168.1.2:7000' }),
      }),
    ).toBeTruthy();
    const where = screen.getByRole('radiogroup', { name: t('phoneWhere') });
    expect(where.querySelector('[aria-checked="true"]')!.textContent).toContain(t('phoneLan'));
    fireEvent.click(screen.getByRole('radio', { name: t('phoneRemote') }));
    expect(screen.getByLabelText(t('phoneFixedHost'))).toBeTruthy();
    expect(screen.getByLabelText(t('phoneFixedToken'))).toBeTruthy();
    expect(screen.getByRole('switch', { name: t('phoneEnable') })).toBeTruthy();
    setState({ phone: { running: false, phones: 0 } as never });
  });
});
