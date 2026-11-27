// @vitest-environment jsdom
// Rediseño F4.11: the sections of Settings that live in their own files draw and work from the
// dialog as before (phone, shortcuts).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { setState } from '../../src/renderer/store';

const open = (section: string) => setState({ modal: { kind: 'settings', section } as never });

beforeEach(() => {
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
});
