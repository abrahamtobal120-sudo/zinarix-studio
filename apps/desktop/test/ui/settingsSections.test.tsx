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
  (window as unknown as { omni: unknown }).omni = Object.fromEntries(
    ['workspace', 'phone', 'bots', 'app', 'ai', 'prefs', 'settings'].map((k) => [k, never]),
  );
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
    const rows = () => document.querySelectorAll('.keys-table tr').length;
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
});
