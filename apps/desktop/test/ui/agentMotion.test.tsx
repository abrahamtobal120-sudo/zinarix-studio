// @vitest-environment jsdom
// Rediseño F5.3.4: motion of the tool cards and of the diff review. Only the hooks the CSS keys
// on are checked here (which classes and delays each element gets, and when); the animations
// themselves are verified in the app.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { DiffReview } from '../../src/renderer/components/DiffReview';
import type { ToolStep } from '../../src/renderer/components/chat/types';

afterEach(cleanup);

const step = (status: ToolStep['status']): ToolStep => ({
  kind: 'tool',
  id: 'c1',
  name: 'read_file',
  args: { path: 'a.ts' },
  status,
});

const card = (s: ToolStep) => (
  <ToolCard step={s} rid="r1" onDecide={() => {}} onAnswer={() => {}} />
);

describe('tool card motion (F5.3.4)', () => {
  it('rises in only when it appears while the agent works', () => {
    const live = render(card(step('running')));
    expect(live.container.querySelector('.tool-card')!.classList).toContain('tool-card-in');
    cleanup();
    for (const s of ['ok', 'error'] as const) {
      const old = render(card(step(s)));
      const el = old.container.querySelector('.tool-card')!;
      expect(el.classList).not.toContain('tool-card-in');
      // Drawn already failed: no shake, and the icon does not animate either.
      expect(el.classList).not.toContain('tool-card-failed');
      expect(el.querySelector('.tool-status-in, .tool-status-out')).toBeNull();
      cleanup();
    }
  });

  it('cross-fades the state icon and pops the check on success', () => {
    const r = render(card(step('running')));
    expect(r.container.querySelector('.tool-status-in')).toBeNull();
    r.rerender(card(step('ok')));
    const ico = r.container.querySelector('.tool-status-ico')!;
    expect(ico.querySelector('.tool-status-out')).not.toBeNull();
    expect(ico.querySelector('.tool-status-in.ok')).not.toBeNull();
    expect(ico.children).toHaveLength(2);
    // When the old icon has faded out it leaves.
    // jsdom has no AnimationEvent, so React listens to the prefixed name there.
    const out = ico.querySelector('.tool-status-out')!;
    act(() => {
      out.dispatchEvent(new Event('animationend', { bubbles: true }));
      out.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true }));
    });
    expect(ico.children).toHaveLength(1);
    expect(r.container.querySelector('.tool-card')!.classList).not.toContain('tool-card-failed');
  });

  it('shakes once when it fails in front of the user', () => {
    const r = render(card(step('running')));
    r.rerender(card(step('error')));
    expect(r.container.querySelector('.tool-card')!.classList).toContain('tool-card-failed');
  });

  it('the approval row and the detail are inside the card (their animations are CSS only)', () => {
    const r = render(
      card({ ...step('approval'), name: 'run_command', preview: { command: 'ls' } }),
    );
    const el = r.container.querySelector('.tool-card')!;
    expect(el.classList).toContain('approval');
    expect(el.querySelector('.approval-row')).not.toBeNull();
    expect(el.querySelector('.tool-body')).not.toBeNull();
    // The approval row does not take the focus: the card waits for it.
    expect(el.contains(document.activeElement)).toBe(false);
  });
});

const omni = (o: Record<string, unknown>) =>
  ((window as unknown as { omni: unknown }).omni = { on: () => () => {}, ...o });

/** A file with `n` blocks: every 3rd line changes, with unchanged lines between. */
const file = (path: string, n: number) => {
  const before = Array.from({ length: n * 8 }, (_, i) => `line ${i}`);
  const after = before.map((l, i) => (i % 8 === 0 ? `${l} changed` : l));
  return {
    path,
    before: before.join('\n') + '\n',
    after: after.join('\n') + '\n',
    changedSince: false,
  };
};

describe('diff review motion (F5.3.4)', () => {
  it('staggers the blocks across files, 20 ms apart and only the first 10', async () => {
    omni({ ai: { turnDiff: () => Promise.resolve([file('a.ts', 4), file('b.ts', 9)]) } });
    render(<DiffReview conversationId="c" turn="t" onClose={() => {}} />);
    await act(async () => {});
    const hunks = [...document.querySelectorAll<HTMLElement>('.diff-review-hunk')];
    expect(hunks).toHaveLength(13);
    const order = hunks.map((h) => Number(h.style.getPropertyValue('--hunk-i')));
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9]);
  });

  it('"Reject" marks the block and "Accept" pops its check again each time', async () => {
    omni({ ai: { turnDiff: () => Promise.resolve([file('a.ts', 1)]) } });
    render(<DiffReview conversationId="c" turn="t" onClose={() => {}} />);
    await act(async () => {});
    const hunk = document.querySelector('.diff-review-hunk')!;
    expect(hunk.querySelector('.diff-keep-mark.m-pop')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^reject$/i }));
    expect(hunk.classList).toContain('rejected');
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    expect(hunk.classList).not.toContain('rejected');
    const first = hunk.querySelector('.diff-keep-mark.m-pop');
    expect(first).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^accept$/i }));
    // A new element, so the pop plays again.
    expect(hunk.querySelector('.diff-keep-mark.m-pop')).not.toBe(first);
  });
});

describe('motion CSS (F5.3.4)', () => {
  const css = (p: string) =>
    readFileSync(join(__dirname, '../../src/renderer', p), 'utf8').replace(/\r\n/g, '\n');
  const agent = css('styles/08-agent.css');
  const diff = css('components/diff-review.css');

  it('uses the motion library and tokens, never a size', () => {
    for (const k of ['m-rise-in', 'm-shake', 'm-pulse', 'm-pop', 'm-fade-in', 'm-fade-out'])
      expect(agent).toContain(k);
    expect(diff).toContain('--hunk-step: 20ms');
    expect(diff).toMatch(/animation-delay: calc\(var\(--hunk-i, 0\) \* var\(--hunk-step\)\)/);
  });

  it('turns the card and diff animations off with reduced motion', () => {
    expect(agent).toMatch(
      /html\[data-motion='reduce'\][^{]*\.tool-card-in[^{]*\{\s*animation: none/,
    );
    expect(agent).toMatch(
      /html\[data-motion='reduce'\] \.tool-card\.approval::after \{\s*animation: none/,
    );
    expect(diff).toMatch(/html\[data-motion='reduce'\] \.diff-review-hunk \{\s*animation: none/);
  });
});
