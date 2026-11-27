// @vitest-environment jsdom
// F4.7.1: the security center on ui/ controls; severities carry an icon and a word, not color only.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecuritySection } from '../../src/renderer/components/SecuritySection';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn() }));

const report = {
  notes: [],
  findings: [
    { severity: 'crítico', title: 'Leaked key', where: 'a.ts', category: 'Secretos' },
    { severity: 'alto', title: 'Old lib', category: 'Deps' },
    { severity: 'bajo', title: 'Minor', category: 'Deps' },
  ],
};

beforeEach(() => {
  const mem = new Map<string, string>([
    ['zs.security.v2', JSON.stringify({ system: { report, at: 1, prev: [] } })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  });
  (window as unknown as { omni: unknown }).omni = { security: {} };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SecuritySection (F4.7.1)', () => {
  it('has no hard-coded colors', () => {
    const src = readFileSync(
      join(__dirname, '../../src/renderer/components/SecuritySection.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(src).not.toMatch(/<(button|input|select|textarea)\b/);
  });

  it('severity badges show an icon and a word, colored by --sev-* tokens', () => {
    const { container } = render(<SecuritySection />);
    const badges = [...container.querySelectorAll('.sv-badge')];
    expect(badges.length).toBeGreaterThan(0);
    for (const b of badges) {
      expect(b.querySelector('.sv-sev-icon svg')).toBeTruthy();
      expect(b.textContent).toMatch(/crítico|alto|bajo|critical|high|low/);
      expect((b as HTMLElement).style.borderColor).toMatch(/var\(--sev-(critical|high|low)\)/);
    }
  });

  it('category menu items are named buttons; the filters are toggle buttons', () => {
    render(<SecuritySection />);
    // 1 critical + 1 high in "my computer": the count is part of the name.
    fireEvent.click(screen.getByRole('button', { name: /^(mi equipo|my computer) \(2\)$/i }));
    const all = screen.getByRole('button', { name: /^(todos|all) \(3\)/i });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    const crit = screen.getByRole('button', { name: /^(crítico|critical) \(1\)/i });
    fireEvent.click(crit);
    expect(crit.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Old lib')).toBeNull();
    expect(screen.getByText('Leaked key')).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /que la ia|have the ai/i }).length,
    ).toBeGreaterThan(0);
  });
});
