// @vitest-environment jsdom
// Rediseño F2.1.2: a Settings section that breaks shows the error view in its place; the
// navigation of Settings keeps working and another section draws normally.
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
vi.mock('../../src/renderer/components/KnowledgeSettings', () => ({
  MemoriesSection: () => {
    throw new Error('memories broke');
  },
  DocsSection: () => <p>docs section</p>,
}));

import { SettingsPanel } from '../../src/renderer/components/Settings';
import { setState } from '../../src/renderer/store';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  (window as unknown as { omni: unknown }).omni = new Proxy(
    {},
    // Every bridge call answers "nothing" (the sections under test do not need data).
    { get: () => new Proxy({}, { get: () => () => Promise.resolve(null) }) },
  );
  setState({ modal: { kind: 'settings', section: 'memories' } as never });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Settings barrier', () => {
  // Rediseño F4.11.2: sections load their code the first time they are shown, so the test waits.
  it('a broken section leaves the Settings navigation usable', async () => {
    render(<SettingsPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/ajustes|settings/i);
    expect(alert.textContent).toContain('memories broke');
    const docs = screen.getByRole('button', { name: /docs|documentaci/i });
    fireEvent.click(docs);
    expect(await screen.findByText('docs section')).toBeTruthy();
    expect(screen.queryByText('memories broke')).toBeNull();
  });
});
