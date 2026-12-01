// @vitest-environment jsdom
// F4.6.2: Git dialogs on ui/ controls. A diff that fails keeps the dialog open with the error and
// Retry; clone and publish show a ProgressBar and a busy button while they work.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { createDiffEditor } = vi.hoisted(() => ({
  createDiffEditor: vi.fn((..._args: unknown[]) => ({ setModel: () => {}, dispose: () => {} })),
}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/monaco', () => ({
  languageFor: () => 'plaintext',
  monaco: {
    editor: {
      createModel: () => ({ dispose: () => {} }),
      createDiffEditor,
      defineTheme: () => {},
    },
  },
}));

import { CloneRepo, CommitView, GitDiff } from '../../src/renderer/components/GitModals';
import { getState, setState } from '../../src/renderer/store';

const boom = () => Promise.reject(new Error("Error invoking remote method 'x': Error: kaput"));
function setOmni(over: Record<string, unknown>) {
  (window as unknown as { omni: unknown }).omni = over;
}
afterEach(() => {
  cleanup();
  setState({ modal: null });
});

describe('GitDiff (F4.6.2)', () => {
  it('a failed diff stays open with the error; Retry loads it', async () => {
    const diff = vi
      .fn()
      .mockImplementationOnce(boom)
      .mockResolvedValue({ before: 'a', after: 'b' });
    setOmni({ git: { diff } });
    setState({ modal: { kind: 'gitDiff', path: 'a.ts', staged: false } as never });
    render(<GitDiff path="a.ts" staged={false} />);
    // Loading first: a skeleton.
    expect(screen.getByRole('status')).toBeTruthy();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('kaput');
    expect(getState().modal).not.toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /reintentar|retry/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(diff).toHaveBeenCalledTimes(2);
    // Monaco takes the font size from the preferences.
    await waitFor(() => expect(createDiffEditor).toHaveBeenCalled());
    const opts = (createDiffEditor.mock.calls[0] as unknown as [unknown, { fontSize: number }])[1];
    expect(opts.fontSize).toBe(getState().prefs.fontSize);
  });

  it('a failed commit patch shows the error, not the error as patch text', async () => {
    setOmni({ git: { show: vi.fn().mockImplementation(boom) } });
    render(<CommitView hash="abcdef1234567" subject="Fix" />);
    expect((await screen.findByRole('alert')).textContent).toContain('kaput');
    expect(document.querySelector('.git-patch')).toBeNull();
  });
});

describe('CloneRepo (F4.6.2)', () => {
  it('shows a ProgressBar and a busy button while cloning', async () => {
    let done: (v: unknown) => void = () => {};
    const clone = vi.fn(() => new Promise((res) => (done = res)));
    setOmni({
      github: {
        status: vi.fn().mockResolvedValue({ installed: true, loggedIn: false }),
        clone,
      },
    });
    render(<CloneRepo />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'me/repo' } });
    const btn = screen.getByRole('button', { name: /clonar|clone/i });
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    fireEvent.click(btn); // swallowed while busy
    expect(clone).toHaveBeenCalledTimes(1);
    await act(async () => done(null));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(document.querySelectorAll('button:not([data-ui]), input:not([data-ui])').length).toBe(0);
  });
});
