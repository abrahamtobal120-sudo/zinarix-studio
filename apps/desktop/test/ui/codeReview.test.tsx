// @vitest-environment jsdom
// F4.2.2: code review on ui/ controls: severity as a Badge with an icon, progress as a ProgressBar.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeReview } from '../../src/renderer/components/CodeReview';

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

describe('CodeReview (F4.2.2)', () => {
  const finding = {
    id: 'f1',
    file: 'a.ts',
    line: 3,
    severity: 'high',
    category: 'bug',
    title: 'Off by one',
    detail: '',
    models: ['m'],
    source: 'ai',
    verdict: 'confirmed',
  };
  it('runs with a ProgressBar and shows the severity as a Badge with an icon', async () => {
    let emit: (ev: unknown) => void = () => {};
    let finish: (v: unknown) => void = () => {};
    omni({
      on: (fn: (ev: unknown) => void) => {
        emit = fn;
        return () => {};
      },
      git: { branches: () => Promise.resolve([]) },
      review: {
        history: () => Promise.resolve([]),
        run: (id: string) =>
          new Promise((r) => {
            finish = r;
            emit({
              type: 'review:progress',
              requestId: id,
              progress: { phase: 'review', done: 1, total: 4 },
            });
          }),
        abort: vi.fn(),
      },
    });
    render(<CodeReview onClose={() => {}} />);
    noRawControls(document);
    expect(screen.getByRole('radiogroup')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /revisar|review/i, pressed: undefined }));
    const bar = await screen.findByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('25');
    await act(async () =>
      finish({
        id: 'r',
        source: { kind: 'local' },
        title: 'Local',
        findings: [finding],
        stats: {
          files: 1,
          reviewedFiles: 1,
          skippedFiles: [],
          raw: 1,
          offDiff: 0,
          merged: 0,
          falsePositives: 0,
        },
        errors: [],
        models: ['m'],
        usd: 0,
        files: [],
      }),
    );
    const badge = document.querySelector('.cr-finding .ui-badge')!;
    expect(badge.querySelector('.ui-badge-icon svg')).toBeTruthy();
    expect(badge.textContent).toMatch(/alta|high/i);
  });

  it('a failed review is an error with "Retry"', async () => {
    omni({
      git: { branches: () => Promise.resolve([]) },
      review: {
        history: () => Promise.resolve([]),
        run: () => Promise.reject(new Error('no model')),
        abort: vi.fn(),
      },
    });
    render(<CodeReview onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /revisar|review/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/no model/);
    expect(screen.getByRole('button', { name: /reintentar|retry/i })).toBeTruthy();
  });
});
