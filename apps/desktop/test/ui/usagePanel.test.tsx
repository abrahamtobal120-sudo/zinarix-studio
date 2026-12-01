// @vitest-environment jsdom
// F4.10.1: the usage chart has a text summary and a table with the same 30 values; no spending
// shows the empty state; budgets use ProgressBar and warn past 80 %.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UsagePanel } from '../../src/renderer/components/Usage';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

function day(offset: number): string {
  const d = new Date(Date.now() - offset * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const row = (provider: string, name: string, costUsd: number) => ({
  provider,
  name,
  costUsd,
  requests: 3,
  inputTokens: 1000,
  outputTokens: 500,
  unpricedRequests: 0,
});

function setUsage(report: unknown) {
  (window as unknown as { omni: unknown }).omni = {
    ai: { usage: vi.fn().mockResolvedValue(report) },
  };
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('UsagePanel (F4.10.1)', () => {
  it('summarizes the chart and shows the same 30 values as a table', async () => {
    setUsage({
      today: [row('openai', 'OpenAI', 1)],
      month: [row('openai', 'OpenAI', 4.5), row('anthropic', 'Anthropic', 2)],
      days: [
        { day: day(0), provider: 'openai', costUsd: 1 },
        { day: day(3), provider: 'openai', costUsd: 3.5 },
        { day: day(3), provider: 'anthropic', costUsd: 2 },
      ],
      budgets: { openai: { monthly: 5 } },
    });
    render(<UsagePanel />);
    const img = await screen.findByRole('img', { name: /30/ });
    expect(img.getAttribute('aria-label')).toMatch(/6[.,]50/); // total
    expect(img.getAttribute('aria-label')).toMatch(/5[.,]50/); // highest day
    fireEvent.click(screen.getByRole('button', { name: /tabla|table/i }));
    const table = screen.getAllByRole('table')[0]!;
    expect(table.querySelectorAll('thead th').length).toBe(4); // day, 2 providers, total
    expect(table.querySelectorAll('tbody tr').length).toBe(30);
    expect(table.querySelectorAll('tbody th[scope="row"]').length).toBe(30);
    // Legend: color plus the provider initial.
    expect([...document.querySelectorAll('.usage-swatch')].map((i) => i.textContent)).toEqual([
      'O',
      'A',
    ]);
    // 4.5 of 5 = 90 %: a ProgressBar and the "near the limit" warning.
    const bar = screen.getByRole('progressbar', { name: /openai/i });
    expect(bar.getAttribute('aria-valuenow')).toBe('90');
    expect(screen.getByText(/cerca del límite|near the limit/i)).toBeTruthy();
    // The period switch is a radio group.
    const today = screen.getByRole('radio', { name: /hoy|today/i });
    fireEvent.click(today);
    expect(today.getAttribute('aria-checked')).toBe('true');
  });

  it('no spending shows the empty state, not flat bars', async () => {
    setUsage({ today: [], month: [], days: [], budgets: {} });
    render(<UsagePanel />);
    expect(await screen.findByText(/sin gasto|no spending/i)).toBeTruthy();
    expect(document.querySelector('.usage-chart')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
