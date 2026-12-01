// @vitest-environment jsdom
// F4.2.2: change review, rewind and code review on ui/ controls, with the three states and the
// diff state never carried by color alone.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiffReview, RewindDialog } from '../../src/renderer/components/DiffReview';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));

const omni = (o: Record<string, unknown>) =>
  ((window as unknown as { omni: unknown }).omni = { on: () => () => {}, ...o });

const noRawControls = (root: Document) => {
  expect(root.querySelectorAll('button:not([data-ui]):not([data-ui="segment"])').length).toBe(0);
  expect(root.querySelectorAll('input:not([data-ui])').length).toBe(0);
  expect(root.querySelectorAll('select:not([data-ui])').length).toBe(0);
};

afterEach(() => cleanup());

describe('DiffReview (F4.2.2)', () => {
  it('shows a skeleton, then lines marked with + and − besides the color', async () => {
    let done: (v: unknown) => void = () => {};
    omni({ ai: { turnDiff: () => new Promise((r) => (done = r)) } });
    render(<DiffReview conversationId="c" turn="t" onClose={() => {}} />);
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () =>
      done([{ path: 'a.ts', before: 'one\ntwo\n', after: 'one\nTWO\n', changedSince: false }]),
    );
    const add = document.querySelector('.l-add')!;
    const del = document.querySelector('.l-del')!;
    expect(add.querySelector('.sign')!.textContent).toBe('+');
    expect(del.querySelector('.sign')!.textContent).toBe('−');
    noRawControls(document);
  });

  it('"Apply" shows loading while it works', async () => {
    let finish: () => void = () => {};
    omni({
      ai: {
        turnDiff: () =>
          Promise.resolve([{ path: 'a.ts', before: 'x\n', after: 'y\n', changedSince: false }]),
        applyReview: () => new Promise<void>((r) => (finish = r)),
      },
      workspace: {},
    });
    render(<DiffReview conversationId="c" turn="t" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /^(rechazar|reject)$/i }));
    const apply = screen.getByRole('button', { name: /(deshacer|undo) \d/i });
    fireEvent.click(apply);
    await waitFor(() => expect(apply.getAttribute('aria-busy')).toBe('true'));
    await act(async () => finish());
  });

  it('a failure to load is an error with "Retry", never the empty state', async () => {
    const turnDiff = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([]);
    omni({ ai: { turnDiff } });
    render(<DiffReview conversationId="c" turn="t" onClose={() => {}} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/boom/);
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(turnDiff).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText(/ya están|already/i)).toBeTruthy();
  });
});

describe('RewindDialog (F4.2.2)', () => {
  it('shows a loading state while the preview loads', async () => {
    let done: (v: unknown) => void = () => {};
    const preview = () => new Promise<never>((r) => (done = r as (v: unknown) => void));
    render(
      <RewindDialog
        edits={1}
        commands={0}
        preview={preview}
        onPick={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () => done([{ path: 'a.ts', action: 'write', edited: false }]));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('a.ts')).toBeTruthy();
    noRawControls(document);
  });
});
