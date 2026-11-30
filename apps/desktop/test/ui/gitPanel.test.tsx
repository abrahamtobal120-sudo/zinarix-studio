// @vitest-environment jsdom
// F4.6.1: the source control panel on ui/ — views as a SegmentedControl, skeletons until each
// list answers (never "no commits"), four header buttons plus a menu, status letters, and the
// GitHub / fetch failures that used to be swallowed shown in line with a retry.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitPanel } from '../../src/renderer/components/GitPanel';
import { setState } from '../../src/renderer/store';
import type { GitFileView, GitStatusView } from '../../src/shared/api';

vi.mock('../../src/renderer/monaco', () => ({}));
vi.mock('monaco-editor', () => ({}));
vi.mock('../../src/renderer/components/Terminal', () => ({ runInTerminal: vi.fn() }));
vi.mock('../../src/renderer/components/Chat', () => ({ askAgent: vi.fn(), askInChat: vi.fn() }));
vi.mock('../../src/renderer/gitGutter', () => ({ refreshGitGutter: vi.fn() }));

const boom = () => Promise.reject(new Error('kaput'));
const RETRY = { name: /reintentar|retry/i };
const never = () => new Promise<never>(() => {});

const file = (path: string, index: string, work: string, extra: Partial<GitFileView> = {}) =>
  ({ path, index, work, untracked: false, conflict: false, ...extra }) as GitFileView;

const status = (over: Partial<GitStatusView> = {}): GitStatusView => ({
  isRepo: true,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  files: [
    file('src/a.ts', ' ', 'M'),
    file('b.txt', '?', '?', { untracked: true }),
    file('old.md', ' ', 'D'),
  ],
  hasCommits: true,
  remotes: ['origin'],
  webUrl: 'https://github.com/me/repo',
  ...over,
});

function setOmni(git: Record<string, unknown>, github: Record<string, unknown> = {}) {
  (window as unknown as { omni: unknown }).omni = {
    git: {
      status: vi.fn().mockResolvedValue(status()),
      sync: vi.fn().mockResolvedValue(undefined),
      log: vi.fn().mockResolvedValue([]),
      branches: vi.fn().mockResolvedValue([]),
      stashList: vi.fn().mockResolvedValue([]),
      ...git,
    },
    github: {
      status: vi.fn().mockResolvedValue({ installed: true, loggedIn: true, user: 'me' }),
      pr: vi.fn().mockResolvedValue(null),
      ...github,
    },
    workspace: {},
    app: {},
  };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  setState({ workspace: { root: '/p', name: 'p' } as never });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { omni?: unknown }).omni;
});

describe('GitPanel (F4.6.1)', () => {
  it('shows a skeleton while the first status is read, not an empty commit box', async () => {
    setOmni({ status: vi.fn().mockImplementation(never) });
    render(<GitPanel />);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('region', { name: /git/i })).toBeTruthy();
  });

  it('switches views with the arrows of a radio group and shows a skeleton until the log answers', async () => {
    let answer: (v: unknown) => void = () => {};
    const log = vi.fn().mockImplementation(() => new Promise((r) => (answer = r)));
    setOmni({ log });
    render(<GitPanel />);
    const group = await screen.findByRole('radiogroup', { name: /git/i });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(4);
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
    expect(radios[0]!.textContent).toMatch(/3/);
    radios[0]!.focus();
    fireEvent.keyDown(radios[0]!, { key: 'ArrowRight' });
    await waitFor(() => expect(radios[1]!.getAttribute('aria-checked')).toBe('true'));
    expect(document.activeElement).toBe(radios[1]);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.queryByText(/no commits|no hay commits/i)).toBeNull();
    await act(async () => {
      answer([
        { hash: 'abc1234567', short: 'abc1234', subject: 'First', author: 'me', date: 'today' },
      ]);
    });
    expect(await screen.findByText('First')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /filt/i })).toBeTruthy();
  });

  it('a history that fails is an error with Retry, not "no commits"', async () => {
    const log = vi.fn().mockImplementation(boom);
    setOmni({ log });
    render(<GitPanel />);
    const group = await screen.findByRole('radiogroup');
    fireEvent.click(within(group).getAllByRole('radio')[1]!);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/no commits|no hay commits/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', RETRY));
    await waitFor(() => expect(log).toHaveBeenCalledTimes(2));
  });

  it('an empty stash is the empty state once the list answers', async () => {
    setOmni({});
    render(<GitPanel />);
    const group = await screen.findByRole('radiogroup');
    fireEvent.click(within(group).getAllByRole('radio')[3]!);
    expect(await screen.findByText(/no stashed|no hay cambios guardados/i)).toBeTruthy();
  });

  it('the header keeps four buttons; pull, push and stash live in the "more" menu', async () => {
    const sync = vi.fn().mockResolvedValue(undefined);
    setOmni({ sync });
    render(<GitPanel />);
    const head = (await screen.findByRole('region', { name: /git/i })).querySelector('header')!;
    const names = within(head)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toHaveLength(4);
    expect(within(head).queryByRole('button', { name: /^(pull|traer)/i })).toBeNull();
    const more = within(head).getByRole('button', { name: /more|más/i });
    fireEvent.keyDown(more, { key: 'Enter' });
    const pull = await screen.findByRole('menuitem', { name: /pull/i });
    expect(screen.getByRole('menuitem', { name: /push/i })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /stash/i })).toBeTruthy();
    fireEvent.click(pull);
    await waitFor(() => expect(sync).toHaveBeenCalledWith('pull'));
  });

  it('every file status has a letter and a word, not only a color', async () => {
    setOmni({});
    render(<GitPanel />);
    await screen.findByText('a.ts');
    const badge = (name: string) =>
      screen.getByText(name).closest('.git-row')!.querySelector('.git-badge')!;
    expect(badge('a.ts').textContent).toMatch(/^M/);
    expect(badge('b.txt').textContent).toMatch(/^U/);
    expect(badge('old.md').textContent).toMatch(/^D/);
    expect(badge('old.md').querySelector('.ui-sr-only')!.textContent).toMatch(/delet|borrad/i);
  });

  it('a commit message box with a name and ui/ buttons only', async () => {
    setOmni({});
    const { container } = render(<GitPanel />);
    expect(await screen.findByRole('textbox', { name: /commit/i })).toBeTruthy();
    const plain = [...container.querySelectorAll('button')].filter(
      (b) => !b.classList.contains('ui-btn') && !b.classList.contains('ui-segment'),
    );
    expect(plain).toEqual([]);
  });

  it('a GitHub session check that fails is shown in line with Retry', async () => {
    const gh = vi.fn().mockImplementationOnce(boom).mockResolvedValue(null);
    setOmni({}, { status: gh });
    render(<GitPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/github/i);
    expect(alert.textContent).toMatch(/kaput/);
    fireEvent.click(within(alert).getByRole('button', RETRY));
    await waitFor(() => expect(gh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('a pull request read and a quiet fetch that fail are shown in line too', async () => {
    const pr = vi.fn().mockImplementation(boom);
    const sync = vi.fn().mockImplementation(boom);
    setOmni({ sync }, { pr });
    render(<GitPanel />);
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    const texts = screen.getAllByRole('alert').map((a) => a.textContent ?? '');
    expect(texts.some((x) => /pull request/i.test(x))).toBe(true);
    expect(texts.some((x) => /remot/i.test(x))).toBe(true);
  });
});
