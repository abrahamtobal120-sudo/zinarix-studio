// @vitest-environment jsdom
// Rediseño F4.2.1: the tool card has a fixed head (icon, name, one-line summary, status badge with
// icon and word, foldable detail) and its Approve / Always / Deny row is ApprovalRow, the same one
// the background tasks use. The row shows the risk as text and icon; on the focused card Enter
// approves and Esc denies. What is approved does not change: the same decisions reach onDecide.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

vi.mock('../../src/renderer/monaco', () => ({ monaco: { editor: {} }, languageFor: () => 'text' }));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Markdown', () => ({
  Markdown: ({ text }: { text: string }) => <p>{text}</p>,
}));

import { ToolCard } from '../../src/renderer/components/chat/ToolCard';
import { ApprovalRow } from '../../src/renderer/components/chat/ApprovalRow';
import type { ToolStep } from '../../src/renderer/components/chat/types';

afterEach(cleanup);

function step(over: Partial<ToolStep> = {}): ToolStep {
  return {
    kind: 'tool',
    id: 'c1',
    name: 'run_command',
    args: { command: 'npm test' },
    status: 'approval',
    preview: { command: 'npm test' },
    ...over,
  };
}

function mount(s: ToolStep) {
  const onDecide = vi.fn();
  const r = render(<ToolCard step={s} rid="r1" onDecide={onDecide} onAnswer={() => {}} />);
  return { onDecide, card: r.container.querySelector('.tool-card') as HTMLElement };
}

describe('ToolCard', () => {
  it('names each of the four states with a word and its own icon', () => {
    const words = {
      running: /running/i,
      approval: /waiting for you/i,
      ok: /done/i,
      error: /failed/i,
    } as const;
    const icons = new Set<string>();
    for (const status of ['running', 'approval', 'ok', 'error'] as const) {
      const { card } = mount(step({ status }));
      const badge = card.querySelector('.tool-status') as HTMLElement;
      expect(badge.className).toContain('ui-badge');
      expect(badge.textContent).toMatch(words[status]);
      icons.add(badge.querySelector('svg')?.innerHTML ?? '');
      cleanup();
    }
    // Different icons, so the states read apart in grayscale too.
    expect(icons.size).toBe(4);
  });

  it('keeps the head as a disclosure button with no raw <button> left', () => {
    const { card } = mount(step({ status: 'ok', output: 'all green' }));
    const head = within(card).getByRole('button', { name: /run_command/ });
    expect(head.getAttribute('data-ui')).toBe('button');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(card.textContent).toContain('all green');
    for (const b of card.querySelectorAll('button'))
      expect(b.getAttribute('data-ui')).toBe('button');
  });

  it('approves, always-approves and denies through the same decisions as before', () => {
    const { onDecide, card } = mount(step());
    // F6.2.3: a group, not an alert (the announcer says what is asked, once).
    const row = within(card).getByRole('group', { name: /approval needed: run_command/i });
    fireEvent.click(within(row).getByRole('button', { name: /^approve$/i }));
    fireEvent.click(within(row).getByRole('button', { name: /always this command/i }));
    fireEvent.click(within(row).getByRole('button', { name: /reject/i }));
    expect(onDecide.mock.calls).toEqual([
      ['c1', 'approve', 'r1'],
      ['c1', 'always', 'r1'],
      ['c1', 'deny', 'r1'],
    ]);
  });

  it('shows the risk as text and icon and drops "always" when it is not offered', () => {
    const { card } = mount(
      step({
        name: 'write_system_file',
        args: { path: '/etc/hosts' },
        preview: { risk: 'high', warning: 'Changes a system file', noAlways: true },
      }),
    );
    const risk = card.querySelector('.approval-risk') as HTMLElement;
    expect(risk.textContent).toMatch(/high risk/i);
    expect(risk.querySelector('svg')).not.toBeNull();
    expect(within(card).queryByRole('button', { name: /always/i })).toBeNull();
  });

  it('on the focused card Enter approves and Esc denies, and says so', () => {
    const { onDecide, card } = mount(step());
    expect(card.tabIndex).toBe(0);
    // F6.2.3 (A-06): named by what is asked and its risk, not by a fixed text.
    expect(card.getAttribute('aria-label')).toBe(
      'The agent asks for permission to run command: npm test. Risk low.',
    );
    expect(card.querySelector('.approval-hint')?.textContent).toMatch(/approves.*denies/i);
    card.focus();
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: 'Escape' });
    expect(onDecide.mock.calls).toEqual([
      ['c1', 'approve', 'r1'],
      ['c1', 'deny', 'r1'],
    ]);
  });

  it('Enter on a focused button keeps its own meaning (Reject does not approve)', () => {
    const { onDecide, card } = mount(step());
    const deny = within(card).getByRole('button', { name: /reject/i });
    fireEvent.keyDown(deny, { key: 'Enter' });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('takes no keys and no focus when nothing waits for approval', () => {
    const { onDecide, card } = mount(step({ status: 'running' }));
    expect(card.hasAttribute('tabindex')).toBe(false);
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: 'Escape' });
    expect(onDecide).not.toHaveBeenCalled();
    expect(within(card).queryByRole('alert')).toBeNull();
  });
});

describe('ApprovalRow (tasks)', () => {
  it('is a named group with the task "always" label', () => {
    const onDecide = vi.fn();
    render(
      <ApprovalRow
        label="Fix tests: run_command"
        always={{ label: 'Always (this task)' }}
        onDecide={onDecide}
      />,
    );
    const row = screen.getByRole('group', { name: 'Fix tests: run_command' });
    fireEvent.click(within(row).getByRole('button', { name: /always \(this task\)/i }));
    expect(onDecide).toHaveBeenCalledWith('always');
  });
});
