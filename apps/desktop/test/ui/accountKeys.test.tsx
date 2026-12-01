// @vitest-environment jsdom
// F4.11.3 (found in the Phase 4 VA pass): Account and owner keys on the ui/ components, and a
// failed read is an error with "Retry", never an endless "Loading…".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountSection } from '../../src/renderer/components/AccountSection';
import { OwnerKeysSection } from '../../src/renderer/components/OwnerKeys';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}
afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

const signedOut = { signedIn: false, user: null, licenses: [], messages: [] };

describe('F4.11.3 account and owner keys', () => {
  it('no raw controls are left', () => {
    for (const f of ['AccountSection.tsx', 'OwnerKeys.tsx']) {
      const src = readFileSync(`apps/desktop/src/renderer/components/${f}`, 'utf8');
      expect(src.match(/<(button|input|select|textarea)\b/g), f).toBeNull();
    }
  });

  it('a failed account read shows an error with Retry, and Retry reads it again', async () => {
    const status = vi
      .fn()
      .mockRejectedValueOnce(new Error('disco lleno'))
      .mockResolvedValue(signedOut);
    setOmni({ account: { status, sync: vi.fn(() => new Promise(() => {})) } });
    render(<AccountSection />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/cuenta|account/i);
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
    // Signed out: the two forms are tabs and every field has a label.
    expect(
      await screen.findByRole('tablist', { name: /crear cuenta|create an account/i }),
    ).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByLabelText(/^(correo|email)$/i)).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /crear cuenta|create account/i }));
    fireEvent.click(screen.getByRole('tab', { name: /crear cuenta|create account/i }));
    expect(await screen.findByLabelText(/repite la contraseña|repeat the password/i)).toBeTruthy();
  });

  it('a failed key read shows an error with Retry; the key rows are named', async () => {
    const issuer = vi
      .fn()
      .mockRejectedValueOnce(new Error('sin llave'))
      .mockResolvedValue({
        available: true,
        keyPath: 'C:/k/keys.json',
        keys: [
          {
            id: '1',
            key: 'K-1',
            plan: 'proai',
            email: 'a@b.c',
            name: 'Ana',
            gift: true,
            given: false,
          },
        ],
      });
    setOmni({ license: { issuer } });
    render(<OwnerKeysSection />);
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    expect(await screen.findByRole('checkbox', { name: /entregada|handed out/i })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /ana/i })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: /plan/i })).toBeTruthy();
  });
});
