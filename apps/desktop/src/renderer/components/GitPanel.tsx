import { Icon } from './Icon';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  GitBranchView,
  GitCommitView,
  GitFileView,
  GitHubPrView,
  GitHubStatus,
  GitStashView,
  GitStatusView,
} from '../../shared/api';
import { confirmDialog } from '../confirm';
import { pressable } from '../a11y';
import { t, type Key } from '../i18n';
import { errText } from '../errText';
import { api, askText, openFile, setState, toast, useStore } from '../store';
import { refreshGitGutter } from '../gitGutter';
import { openLink } from '../links';
import { runInTerminal } from './Terminal';
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  Menu,
  Panel,
  PanelState,
  SegmentedControl,
  Spinner,
  Textarea,
  Tooltip,
} from '../ui';
import type { MenuItem } from '../ui';
import { fileIcon } from './icons';
import { CodeReview } from './CodeReview';
import { mountedRows, rowRange, useListWindow, useRowHeight } from '../virtualList';

/** Height of a history row in the stylesheet, used until one is on screen to be measured. */
const COMMIT_ROW = 44;

type GitView = 'changes' | 'history' | 'branches' | 'stash';

/**
 * Letter, color class and spoken word for a porcelain status. The letter (and the line through a
 * deleted name) carries the meaning on screen, the word for screen readers: never the color
 * alone (F6.3.3).
 */
function badge(f: GitFileView, staged: boolean): { letter: string; cls: string; word: string } {
  if (f.conflict) return { letter: '!', cls: 'conflict', word: t('gitStConflict') };
  if (f.untracked) return { letter: 'U', cls: 'added', word: t('gitStUntracked') };
  const c = staged ? f.index : f.work;
  const map: Record<string, [string, string]> = {
    M: ['M', 'modified'],
    A: ['A', 'added'],
    D: ['D', 'deleted'],
    R: ['R', 'renamed'],
    C: ['C', 'renamed'],
    T: ['T', 'modified'],
  };
  const [letter, cls] = map[c] ?? [c, 'modified'];
  const words: Record<string, Key> = {
    modified: 'gitStModified',
    added: 'gitStAdded',
    deleted: 'gitStDeleted',
    renamed: 'gitStRenamed',
  };
  return { letter, cls, word: t(words[cls]!) };
}

/** Translated text for the operation in progress (busy ids are internal). */
const BUSY_KEYS = {
  init: 'gitBusyInit',
  commit: 'gitBusyCommit',
  ai: 'gitBusyAi',
  stage: 'gitBusyStage',
  discard: 'gitBusyDiscard',
  sync: 'gitBusySync',
  pull: 'gitBusyPull',
  push: 'gitBusyPush',
  fetch: 'gitBusyFetch',
  stash: 'gitBusyStash',
  remote: 'gitBusyRemote',
  undo: 'gitBusyUndo',
  revert: 'gitBusyRevert',
  branch: 'gitBusyBranch',
  checkout: 'gitBusyCheckout',
  merge: 'gitBusyMerge',
} as const satisfies Record<string, Key>;
const busyText = (id: string): string =>
  id in BUSY_KEYS ? t(BUSY_KEYS[id as keyof typeof BUSY_KEYS]) : id;

/**
 * A background read that failed (GitHub session, pull request, quiet fetch): one line in the
 * panel with what failed and a retry, instead of being swallowed.
 */
function InlineError({
  message,
  detail,
  onRetry,
}: {
  message: string;
  detail: string;
  onRetry: () => void;
}) {
  return (
    <div className="git-inline-error" role="alert">
      <Icon name="warning" size={14} />
      <span className="git-inline-error-text">
        {message}
        <span className="git-inline-error-detail" title={detail}>
          {detail}
        </span>
      </span>
      <Button size="sm" variant="ghost" onClick={onRetry}>
        {t('panelRetry')}
      </Button>
    </div>
  );
}

export function GitPanel() {
  const workspace = useStore((s) => s.workspace);
  const fsVersion = useStore((s) => s.fsVersion);
  const [st, setSt] = useState<GitStatusView | null>(null);
  // `git.status()` failed before any status was read: an error with a retry, not an empty panel.
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<GitView>('changes');
  // `null` until the first answer: the list draws a skeleton, not "no commits" (M-13).
  const [log, setLog] = useState<GitCommitView[] | null>(null);
  const [branches, setBranches] = useState<GitBranchView[] | null>(null);
  const [stashes, setStashes] = useState<GitStashView[] | null>(null);
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const [amend, setAmend] = useState(false);
  const [pr, setPr] = useState<GitHubPrView | null>(null);
  const [filter, setFilter] = useState('');
  // A list (history, branches, stash) that failed to load: shown with a retry, not as empty.
  const [listErr, setListErr] = useState<string | null>(null);
  const [listTry, setListTry] = useState(0);
  // Background reads that used to be swallowed: the GitHub session, the PR and the quiet fetch.
  const [ghErr, setGhErr] = useState<string | null>(null);
  const [ghTry, setGhTry] = useState(0);
  const [prErr, setPrErr] = useState<string | null>(null);
  const [prTry, setPrTry] = useState(0);
  const [fetchErr, setFetchErr] = useState<string | null>(null);
  const [fetchTry, setFetchTry] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);

  // History: only the commits on screen are mounted (a repository can have thousands).
  const shownLog = useMemo(
    () => (log ?? []).filter((c) => matches(filter, c.subject, c.author, c.short, c.refs)),
    [log, filter],
  );
  const historyWin = useListWindow<HTMLDivElement>(COMMIT_ROW);
  const commitRowH = useRowHeight(historyWin.el, '.git-commit-row', COMMIT_ROW);
  // The commit that has the keyboard focus stays mounted however far the list is scrolled.
  const [focusedCommit, setFocusedCommit] = useState(-1);
  const mountedCommits = mountedRows(
    rowRange(historyWin.top, historyWin.height, commitRowH, shownLog.length),
    shownLog.length,
    [focusedCommit],
  );
  /** Spacer as tall as the commits `from`…`to` that are not mounted. */
  const commitGap = (from: number, to: number) =>
    to > from && <div aria-hidden="true" style={{ height: (to - from) * commitRowH }} />;

  const refresh = useCallback(async () => {
    if (!workspace) return;
    try {
      const s = await api().git.status();
      setSt(s);
      setStatusErr(null);
      setState({ gitChanges: s.files.length });
      refreshGitGutter();
    } catch (e) {
      setStatusErr(errText(e));
      toast(errText(e));
    }
  }, [workspace]);

  useEffect(() => {
    void refresh();
  }, [refresh, fsVersion]);
  // Another folder: its lists are read again from scratch.
  useEffect(() => {
    setLog(null);
    setBranches(null);
    setStashes(null);
  }, [workspace?.root]);
  useEffect(() => {
    let live = true;
    setGhErr(null);
    void api()
      .github.status()
      .then((g) => {
        if (live) setGh(g);
      })
      .catch((e: unknown) => {
        if (live) setGhErr(errText(e));
      });
    return () => {
      live = false;
    };
  }, [ghTry]);
  useEffect(() => {
    if (!st?.isRepo) return;
    // A late answer for another view (or an older request) must not land on this one.
    let live = true;
    setListErr(null);
    const fail = (e: unknown) => {
      if (live) setListErr(errText(e));
    };
    if (view === 'history')
      void api()
        .git.log()
        .then((r) => {
          if (live) setLog(r);
        })
        .catch(fail);
    if (view === 'branches')
      void api()
        .git.branches()
        .then((r) => {
          if (live) setBranches(r);
        })
        .catch(fail);
    if (view === 'stash')
      void api()
        .git.stashList()
        .then((r) => {
          if (live) setStashes(r);
        })
        .catch(fail);
    return () => {
      live = false;
    };
  }, [view, st?.isRepo, st?.branch, fsVersion, listTry]);
  useEffect(() => setFilter(''), [view]);

  // Quiet fetch when the panel opens, so "↓ behind" is real without pressing anything.
  const hasRemoteNow = (st?.remotes.length ?? 0) > 0;
  useEffect(() => {
    if (!hasRemoteNow) return;
    setFetchErr(null);
    void api()
      .git.sync('fetch')
      .then(() => refresh())
      .catch((e: unknown) => setFetchErr(errText(e)));
  }, [hasRemoteNow, refresh, fetchTry]);

  // Pull request of the current branch (needs gh signed in). "No PR" is a null answer, not an
  // error: only a real failure reaches `prErr`.
  useEffect(() => {
    setPr(null);
    setPrErr(null);
    if (!gh?.loggedIn || !st?.upstream) return;
    // Switching branches quickly: an older answer must not show the previous branch's PR.
    let cancelled = false;
    void api()
      .github.pr()
      .then((r) => {
        if (!cancelled) setPr(r);
      })
      .catch((e: unknown) => {
        if (!cancelled) setPrErr(errText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [gh?.loggedIn, st?.branch, st?.upstream, st?.ahead, prTry]);

  const act = async (label: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(label);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const refreshButton = (
    <IconButton
      size="sm"
      aria-label={t('gitRefresh')}
      icon={<Icon name="refresh" size={15} />}
      onClick={() => void refresh()}
    />
  );
  const shell = (body: ReactNode, actions?: ReactNode, toolbar?: ReactNode) => (
    <div className="explorer">
      <Panel
        className="git-panel git-scm"
        title={t('gitTitle')}
        actions={actions}
        toolbar={toolbar}
      >
        {body}
      </Panel>
    </div>
  );
  const cloneButton = (
    <Button
      variant={workspace ? 'secondary' : 'primary'}
      start={<Icon name="download" size={14} />}
      onClick={() => setState({ modal: { kind: 'clone' } })}
    >
      {t('gitClone')}
    </Button>
  );

  if (!workspace) {
    return shell(
      <PanelState
        kind="empty"
        icon={<Icon name="git" size={20} />}
        title={t('noFolder')}
        action={
          <div className="git-empty-actions">
            {cloneButton}
            <Button onClick={() => void api().workspace.openDialog()}>{t('openFolder')}</Button>
          </div>
        }
      />,
    );
  }

  if (!st && statusErr) {
    return shell(
      <PanelState
        kind="error"
        message={t('svcGitFailed')}
        detail={statusErr}
        onRetry={() => void refresh()}
      />,
      refreshButton,
    );
  }

  // First read of the status: a skeleton, not an empty commit box (M-13).
  if (!st) {
    return shell(
      <PanelState kind="loading" rows={6} label={t('gitLoadingStatus')} />,
      refreshButton,
    );
  }

  if (!st.isRepo) {
    return shell(
      <PanelState
        kind="empty"
        icon={<Icon name="git" size={20} />}
        title={t('gitNoRepo')}
        action={
          <div className="git-empty-actions">
            <Button
              variant="primary"
              disabled={busy !== null && busy !== 'init'}
              loading={busy === 'init'}
              onClick={() => void act('init', () => api().git.init(), t('gitInitDone'))}
            >
              {t('gitInit')}
            </Button>
            {cloneButton}
          </div>
        }
      />,
      refreshButton,
    );
  }

  const staged = st.files.filter((f) => !f.untracked && f.index !== ' ' && f.index !== '?');
  const unstaged = st.files.filter(
    (f) => f.untracked || (f.work !== ' ' && f.work !== '?') || f.conflict,
  );
  const hasRemote = st.remotes.length > 0;

  const commit = (push = false) =>
    act(
      'commit',
      async () => {
        if (!staged.length && !amend) await api().git.stage([]);
        await api().git.commit(message, amend);
        setMessage('');
        setAmend(false);
        if (push) await api().git.sync('push');
      },
      push ? t('gitCommittedPushed') : t('gitCommitted'),
    );

  const generate = () =>
    act('ai', async () => {
      setMessage(await api().ai.commitMessage());
    });

  const sync = (op: 'pull' | 'push' | 'fetch') =>
    act(
      op,
      async () => {
        await api().git.sync(op);
        setFetchErr(null);
      },
      t(op === 'pull' ? 'gitPulled' : op === 'push' ? 'gitPushed' : 'gitFetched'),
    );

  const stashPush = async () => {
    const msg = await askText(t('gitStashMessage'));
    if (msg === null || msg === undefined) return;
    void act('stash', () => api().git.stash('push', msg), t('gitStashed'));
  };

  const row = (f: GitFileView, isStaged: boolean) => {
    const b = badge(f, isStaged);
    const name = f.path.split('/').pop()!;
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    return (
      <div
        key={`${isStaged ? 's' : 'u'}:${f.path}`}
        className="git-row"
        data-git-row={`${isStaged ? 's' : 'u'}:${f.path}`}
        title={f.from ? `${f.from} → ${f.path}` : f.path}
        // Its own short name: read whole, the row said its three buttons too ("README.md Abrir
        // archivo Descartar cambios Preparar (stage) modificado"). They follow with Tab.
        aria-label={[name, b.word, dir].filter(Boolean).join(', ')}
        {...pressable(() => setState({ modal: { kind: 'diff', path: f.path, staged: isStaged } }))}
      >
        <span className="git-icon">{fileIcon(f.path)}</span>
        <span className={`git-name ${b.cls}`}>{name}</span>
        <span className="git-dir">{dir}</span>
        <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
          {(isStaged ? f.index : f.work) !== 'D' && (
            <IconButton
              size="sm"
              aria-label={t('gitOpenFile')}
              icon={<Icon name="file" size={15} />}
              onClick={() => void openFile(f.path)}
            />
          )}
          {!isStaged && (
            <IconButton
              size="sm"
              aria-label={t('gitDiscard')}
              icon={<Icon name="undo" size={15} />}
              onClick={async () => {
                if (!(await confirmDialog(t('gitDiscardConfirm', { name }), { danger: true })))
                  return;
                void act('discard', () => api().git.discard([f.path]));
              }}
            />
          )}
          <IconButton
            size="sm"
            aria-label={isStaged ? t('gitUnstage') : t('gitStage')}
            icon={<span aria-hidden="true">{isStaged ? '−' : '+'}</span>}
            onClick={async (e) => {
              // The button leaves with its row: the focus goes to the same file in the other
              // list (or the next row of this one), never to <body> (F8.3.1).
              const list = e.currentTarget.closest('.git-row')?.parentElement;
              const rows = [...(list?.querySelectorAll<HTMLElement>('[data-git-row]') ?? [])];
              const at = rows.findIndex((r) => r.contains(e.currentTarget));
              const next = rows[at + 1]?.dataset.gitRow ?? rows[at - 1]?.dataset.gitRow;
              await act('stage', () =>
                isStaged ? api().git.unstage([f.path]) : api().git.stage([f.path]),
              );
              requestAnimationFrame(() => {
                const q = (k?: string) =>
                  k
                    ? document.querySelector<HTMLElement>(`[data-git-row="${CSS.escape(k)}"]`)
                    : null;
                (q(`${isStaged ? 'u' : 's'}:${f.path}`) ?? q(next))?.focus();
              });
            }}
          />
        </span>
        <span className={`git-badge ${b.cls}`} title={b.word}>
          <span aria-hidden="true">{b.letter}</span>
          <span className="ui-sr-only">{b.word}</span>
        </span>
      </div>
    );
  };

  // Header: four buttons (Sync, Review with AI, Refresh, More); the rest lives in the menu.
  const moreItems: MenuItem[] = [
    ...(hasRemote
      ? ([
          {
            label: t('gitPull'),
            icon: <Icon name="pull" size={14} />,
            disabled: busy !== null,
            onSelect: () => void sync('pull'),
          },
          {
            label: t('gitPush'),
            icon: <Icon name="push" size={14} />,
            disabled: busy !== null,
            onSelect: () => void sync('push'),
          },
          {
            label: t('gitFetch'),
            icon: <Icon name="refresh" size={14} />,
            disabled: busy !== null,
            onSelect: () => void sync('fetch'),
          },
          { type: 'separator' },
        ] satisfies MenuItem[])
      : []),
    {
      label: t('gitStash'),
      icon: <Icon name="stash" size={14} />,
      disabled: !st.files.length,
      onSelect: () => void stashPush(),
    },
    ...(st.webUrl
      ? ([
          {
            label: t('gitOpenWeb'),
            icon: <Icon name="external" size={14} />,
            onSelect: () => openLink(st.webUrl!),
          },
        ] satisfies MenuItem[])
      : []),
  ];

  const actions = (
    <>
      {hasRemote && (
        <IconButton
          size="sm"
          aria-label={t('gitSyncTitle')}
          icon={<Icon name="sync" size={15} />}
          disabled={busy !== null}
          onClick={() =>
            void act(
              'sync',
              async () => {
                if (st.behind) await api().git.sync('pull');
                if (st.ahead || !st.upstream) await api().git.sync('push');
                setFetchErr(null);
              },
              t('gitSynced'),
            )
          }
        />
      )}
      <IconButton
        size="sm"
        aria-label={t('gitReviewAi')}
        icon={<Icon name="shield" size={15} />}
        onClick={() => setReviewOpen(true)}
      />
      {refreshButton}
      <Menu
        align="end"
        label={t('gitMore')}
        trigger={
          <IconButton
            size="sm"
            aria-label={t('gitMore')}
            icon={<span aria-hidden="true">⋯</span>}
          />
        }
        items={moreItems}
      />
    </>
  );

  const prMark =
    pr?.checks === 'pass' ? '✓' : pr?.checks === 'fail' ? '✗' : pr?.checks === 'pending' ? '…' : '';
  const viewLabel: Record<GitView, Key> = {
    changes: 'gitChanges',
    history: 'gitHistory',
    branches: 'gitBranches',
    stash: 'gitStashTab',
  };

  const toolbar = (
    <>
      <div className="git-branchbar">
        <Tooltip content={t('gitBranches')}>
          <Button
            size="sm"
            variant="ghost"
            className="git-branch"
            pressed={view === 'branches'}
            start={<Icon name="branch" size={13} />}
            onClick={() => setView(view === 'branches' ? 'changes' : 'branches')}
          >
            {st.branch ?? '—'}
          </Button>
        </Tooltip>
        {st.ahead || st.behind ? (
          <span className="git-track" title={st.upstream ?? ''}>
            {st.behind ? `↓${st.behind} ` : ''}
            {st.ahead ? `↑${st.ahead}` : ''}
          </span>
        ) : null}
        {pr ? (
          <Tooltip
            content={
              <>
                #{pr.number} {pr.title}
                <br />
                {prState(pr)}
              </>
            }
          >
            <Button
              size="sm"
              variant="ghost"
              className={`git-pr ${pr.checks}`}
              aria-label={t('gitPrLabel', { n: pr.number, title: pr.title, state: prState(pr) })}
              start={<Icon name="github" size={12} />}
              onClick={() => openLink(pr.url)}
            >
              #{pr.number} {prMark}
            </Button>
          </Tooltip>
        ) : (
          gh?.loggedIn &&
          st.upstream &&
          st.webUrl?.startsWith('https://github.com/') && (
            <Tooltip content={t('gitPrCreateTitle')}>
              <Button
                size="sm"
                variant="ghost"
                className="git-pr-new"
                onClick={() => {
                  setState({ panelOpen: true });
                  setTimeout(() => void runInTerminal('gh pr create --web'), 300);
                }}
              >
                {t('gitPrCreate')}
              </Button>
            </Tooltip>
          )
        )}
      </div>
      <SegmentedControl<GitView>
        className="git-views"
        size="sm"
        label={t('gitViews')}
        value={view}
        onValueChange={setView}
        options={(['changes', 'history', 'branches', 'stash'] as const).map((v) => ({
          value: v,
          label: (
            <>
              {t(viewLabel[v])}
              {v === 'changes' && st.files.length > 0 && (
                <>
                  {/* Without it a screen reader says "Cambios2". */}
                  <span className="ui-sr-only">, </span>
                  <span className="git-count">{st.files.length}</span>
                </>
              )}
            </>
          ),
        }))}
      />
    </>
  );

  const listFailed = (key: Key) => (
    <PanelState
      kind="error"
      message={t(key)}
      detail={listErr ?? ''}
      onRetry={() => setListTry((n) => n + 1)}
    />
  );
  const noMatch = <PanelState kind="empty" title={t('gitNoMatch')} />;

  const body = (
    <>
      {reviewOpen && (
        <CodeReview onClose={() => setReviewOpen(false)} branch={st.branch ?? undefined} />
      )}

      {/* Remote / GitHub connector */}
      {!hasRemote && (
        <div className="git-connect">
          <div className="git-connect-title">
            <Icon name="cloud" size={15} /> {t('gitNoRemote')}
          </div>
          <div className="git-connect-actions">
            <Button
              size="sm"
              variant="primary"
              onClick={() => setState({ modal: { kind: 'publish' } })}
            >
              {t('ghPublish')}
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                const url = (await askText(t('gitRemoteUrl')))?.trim();
                if (url) void act('remote', () => api().git.addRemote(url), t('gitRemoteAdded'));
              }}
            >
              {t('gitAddRemote')}
            </Button>
          </div>
        </div>
      )}
      {gh && !gh.loggedIn && (
        <div className="git-gh-hint">
          {gh.installed ? t('ghNotLogged') : t('ghNotInstalled')}{' '}
          {gh.installed ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setState({ panelOpen: true });
                setTimeout(() => void runInTerminal('gh auth login --web'), 300);
              }}
            >
              {t('ghLogin')}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void api().app.openExternal('https://cli.github.com/')}
            >
              cli.github.com
            </Button>
          )}
        </div>
      )}
      {ghErr && (
        <InlineError
          message={t('gitGhFailed')}
          detail={ghErr}
          onRetry={() => setGhTry((n) => n + 1)}
        />
      )}
      {prErr && (
        <InlineError
          message={t('gitPrFailed')}
          detail={prErr}
          onRetry={() => setPrTry((n) => n + 1)}
        />
      )}
      {fetchErr && (
        <InlineError
          message={t('gitFetchFailed')}
          detail={fetchErr}
          onRetry={() => setFetchTry((n) => n + 1)}
        />
      )}

      {view === 'changes' && (
        <>
          <div className="git-commit">
            <Textarea
              aria-label={t('gitMessageLabel')}
              value={message}
              rows={3}
              placeholder={t('gitMessage', { branch: st.branch ?? '' })}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void commit();
                }
              }}
            />
            <div className="git-commit-bar">
              <Tooltip
                content={staged.length || amend ? t('gitCommit') : t('gitCommitAll')}
                shortcut="Ctrl+Enter"
              >
                <Button
                  size="sm"
                  variant="primary"
                  disabled={
                    (busy !== null && busy !== 'commit') ||
                    (!message.trim() && !amend) ||
                    (!st.files.length && !amend)
                  }
                  loading={busy === 'commit'}
                  start={<Icon name="check" size={14} />}
                  onClick={() => void commit()}
                >
                  {staged.length || amend ? t('gitCommit') : t('gitCommitAll')}
                </Button>
              </Tooltip>
              {hasRemote && !amend && (
                <Tooltip content={t('gitCommitPushTitle')}>
                  <Button
                    size="sm"
                    disabled={busy !== null || !message.trim() || !st.files.length}
                    start={<Icon name="push" size={14} />}
                    onClick={() => void commit(true)}
                  >
                    {t('gitCommitPush')}
                  </Button>
                </Tooltip>
              )}
              <Tooltip content={t('gitAiMessageTitle')}>
                <Button
                  size="sm"
                  disabled={(busy !== null && busy !== 'ai') || !st.files.length}
                  loading={busy === 'ai'}
                  start={<Icon name="agent" size={14} />}
                  onClick={() => void generate()}
                >
                  {t('gitAiMessage')}
                </Button>
              </Tooltip>
              <Tooltip content={t('gitAmendTitle')}>
                <span className="git-amend">
                  <Checkbox
                    label={t('gitAmend')}
                    checked={amend}
                    disabled={!st.hasCommits}
                    onCheckedChange={setAmend}
                  />
                </span>
              </Tooltip>
            </div>
          </div>
          <div className="tree git-list">
            {busy && (
              <div className="git-busy" role="status">
                <Spinner size="sm" /> {busyText(busy)}…
              </div>
            )}
            {staged.length > 0 && (
              <>
                <div className="git-group">
                  <span>
                    {t('gitStaged')} <span className="git-count">{staged.length}</span>
                  </span>
                  <IconButton
                    size="sm"
                    aria-label={t('gitUnstageAll')}
                    icon={<span aria-hidden="true">−</span>}
                    onClick={() => void act('stage', () => api().git.unstage([]))}
                  />
                </div>
                {staged.map((f) => row(f, true))}
              </>
            )}
            <div className="git-group">
              <span>
                {t('gitUnstaged')} <span className="git-count">{unstaged.length}</span>
              </span>
              {unstaged.length > 0 && (
                <span className="git-group-actions">
                  <IconButton
                    size="sm"
                    aria-label={t('gitDiscardAll')}
                    icon={<Icon name="undo" size={15} />}
                    onClick={async () => {
                      if (
                        !(await confirmDialog(t('gitDiscardAllConfirm', { n: unstaged.length }), {
                          danger: true,
                        }))
                      )
                        return;
                      void act('discard', () => api().git.discard(unstaged.map((f) => f.path)));
                    }}
                  />
                  <IconButton
                    size="sm"
                    aria-label={t('gitStageAll')}
                    icon={<span aria-hidden="true">+</span>}
                    onClick={() => void act('stage', () => api().git.stage([]))}
                  />
                </span>
              )}
            </div>
            {unstaged.map((f) => row(f, false))}
            {st.files.length === 0 && (
              <PanelState
                kind="empty"
                icon={<Icon name="check" size={20} />}
                title={t('gitClean')}
              />
            )}
          </div>
        </>
      )}

      {view === 'history' && (
        <div className="tree git-list" ref={historyWin.ref} onScroll={historyWin.onScroll}>
          {listErr ? (
            listFailed('gitHistoryFailed')
          ) : log === null ? (
            <PanelState kind="loading" rows={6} label={t('gitLoadingHistory')} />
          ) : log.length === 0 ? (
            <PanelState
              kind="empty"
              icon={<Icon name="commit" size={20} />}
              title={t('gitNoCommits')}
            />
          ) : (
            <>
              <div className="git-filter">
                <Input
                  aria-label={t('gitFilterCommits')}
                  value={filter}
                  placeholder={t('gitFilterCommits')}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <Tooltip content={t('gitUndoCommitTitle')}>
                  <Button
                    size="sm"
                    disabled={busy !== null || (st.ahead === 0 && Boolean(st.upstream))}
                    start={<Icon name="undo" size={14} />}
                    onClick={async () => {
                      if (
                        !(await confirmDialog(
                          t('gitUndoCommitConfirm', { subject: log[0]!.subject }),
                          { danger: true },
                        ))
                      )
                        return;
                      void act(
                        'undo',
                        async () => {
                          await api().git.undoCommit();
                          setLog(await api().git.log());
                        },
                        t('gitUndoneCommit'),
                      );
                    }}
                  >
                    {t('gitUndoCommit')}
                  </Button>
                </Tooltip>
              </div>
              {shownLog.length === 0 && noMatch}
              {commitGap(0, mountedCommits[0] ?? shownLog.length)}
              {mountedCommits.map((index, k) => {
                const c = shownLog[index]!;
                return (
                  <Fragment key={c.hash}>
                    <div
                      className="git-commit-row"
                      data-row={index}
                      title={`${c.hash}\n${c.author} · ${c.date}`}
                      {...pressable(() =>
                        setState({ modal: { kind: 'commit', hash: c.hash, subject: c.subject } }),
                      )}
                      onFocus={() => setFocusedCommit(index)}
                      onBlur={(e) => {
                        // Still inside the row (one of its buttons): it must stay mounted.
                        if (!e.currentTarget.contains(e.relatedTarget))
                          setFocusedCommit((f) => (f === index ? -1 : f));
                      }}
                    >
                      <div className="git-commit-subject">
                        {c.subject}
                        {c.refs && (
                          <span className="git-refs">
                            {c.refs
                              .split(',')
                              .map((r) => r.trim().replace(/^HEAD -> /, ''))
                              .filter(Boolean)
                              .slice(0, 3)
                              .map((r) => (
                                <span key={r} className="git-ref">
                                  {r}
                                </span>
                              ))}
                          </span>
                        )}
                      </div>
                      <div className="git-commit-meta">
                        <code>{c.short}</code> · {c.author} · {c.date}
                      </div>
                      <span
                        className="git-row-actions git-commit-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <IconButton
                          size="sm"
                          aria-label={t('gitCopyHash')}
                          icon={<Icon name="copy" size={14} />}
                          onClick={() => {
                            void navigator.clipboard.writeText(c.hash);
                            toast(t('gitCopiedHash', { hash: c.short }));
                          }}
                        />
                        {st.webUrl && (
                          <IconButton
                            size="sm"
                            aria-label={t('gitOpenWeb')}
                            icon={<Icon name="external" size={14} />}
                            onClick={() => openLink(`${st.webUrl}/commit/${c.hash}`)}
                          />
                        )}
                        <IconButton
                          size="sm"
                          aria-label={t('gitRevert')}
                          icon={<Icon name="undo" size={14} />}
                          onClick={async () => {
                            if (
                              !(await confirmDialog(t('gitRevertConfirm', { subject: c.subject }), {
                                danger: true,
                              }))
                            )
                              return;
                            void act(
                              'revert',
                              async () => {
                                await api().git.revert(c.hash);
                                setLog(await api().git.log());
                              },
                              t('gitReverted'),
                            );
                          }}
                        />
                      </span>
                    </div>
                    {commitGap(index + 1, mountedCommits[k + 1] ?? shownLog.length)}
                  </Fragment>
                );
              })}
            </>
          )}
        </div>
      )}

      {view === 'branches' && (
        <div className="tree git-list">
          <div className="git-group">
            <span>{t('gitBranches')}</span>
            <IconButton
              size="sm"
              aria-label={t('gitNewBranch')}
              icon={<Icon name="plus" size={15} />}
              onClick={async () => {
                const name = (await askText(t('gitNewBranch')))?.trim();
                if (name)
                  void act('branch', async () => {
                    await api().git.checkout(name, true);
                    setBranches(await api().git.branches());
                  });
              }}
            />
          </div>
          {listErr ? (
            listFailed('gitBranchesFailed')
          ) : branches === null ? (
            <PanelState kind="loading" rows={4} label={t('gitLoadingBranches')} />
          ) : (
            <>
              {branches.length > 6 && (
                <div className="git-filter">
                  <Input
                    aria-label={t('gitFilterBranches')}
                    value={filter}
                    placeholder={t('gitFilterBranches')}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
              )}
              {branches.length > 0 && !branches.some((b) => matches(filter, b.name)) && noMatch}
              {branches
                .filter((b) => matches(filter, b.name))
                .map((b) => (
                  <div
                    key={(b.remote ? 'r:' : 'l:') + b.name}
                    className={`git-row ${b.current ? 'current' : ''}`}
                    {...pressable(() => {
                      if (b.current) return;
                      void act(
                        'checkout',
                        async () => {
                          await api().git.checkout(b.name, false);
                          setBranches(await api().git.branches());
                        },
                        t('gitSwitched', { name: b.name }),
                      );
                    })}
                  >
                    <span className="git-icon">
                      <Icon name={b.remote ? 'cloud' : 'branch'} size={14} />
                    </span>
                    <span className="git-name">{b.name}</span>
                    <span className="git-dir">{b.upstream ?? ''}</span>
                    {!b.current && (
                      <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
                        <IconButton
                          size="sm"
                          aria-label={t('gitMerge', { branch: st.branch ?? '' })}
                          icon={<Icon name="git" size={14} />}
                          onClick={async () => {
                            if (
                              !(await confirmDialog(
                                t('gitMergeConfirm', { name: b.name, branch: st.branch ?? '' }),
                              ))
                            )
                              return;
                            void act(
                              'merge',
                              () => api().git.merge(b.name),
                              t('gitMerged', { name: b.name }),
                            );
                          }}
                        />
                        {!b.remote && (
                          <IconButton
                            size="sm"
                            aria-label={t('gitDeleteBranch')}
                            icon={<Icon name="trash" size={14} />}
                            onClick={async () => {
                              if (
                                !(await confirmDialog(
                                  t('gitDeleteBranchConfirm', { name: b.name }),
                                  { danger: true },
                                ))
                              )
                                return;
                              void act('branch', async () => {
                                await api()
                                  .git.deleteBranch(b.name, false)
                                  .catch(async (e: unknown) => {
                                    // Only an unmerged branch can be forced (-D); any other
                                    // failure is shown as it is.
                                    if (!/not fully merged/i.test(errText(e))) throw e;
                                    if (
                                      !(await confirmDialog(t('gitForceDelete'), { danger: true }))
                                    )
                                      throw e;
                                    await api().git.deleteBranch(b.name, true);
                                  });
                                setBranches(await api().git.branches());
                              });
                            }}
                          />
                        )}
                      </span>
                    )}
                    {b.current && (
                      <span className="git-badge added" title={t('gitStCurrent')}>
                        <span aria-hidden="true">●</span>
                        <span className="ui-sr-only">{t('gitStCurrent')}</span>
                      </span>
                    )}
                  </div>
                ))}
            </>
          )}
          {hasRemote && (
            <Button
              size="sm"
              variant="ghost"
              className="git-fetch"
              start={<Icon name="refresh" size={13} />}
              onClick={() => void sync('fetch')}
            >
              {t('gitFetch')}
            </Button>
          )}
        </div>
      )}

      {view === 'stash' && (
        <div className="tree git-list">
          {listErr ? (
            listFailed('gitStashFailed')
          ) : stashes === null ? (
            <PanelState kind="loading" rows={3} label={t('gitLoadingStash')} />
          ) : stashes.length === 0 ? (
            <PanelState
              kind="empty"
              icon={<Icon name="stash" size={20} />}
              title={t('gitNoStash')}
            />
          ) : (
            stashes.map((x) => {
              const reload = async () => setStashes(await api().git.stashList());
              return (
                <div key={x.ref} className="git-commit-row" title={x.ref}>
                  <div className="git-commit-subject">{x.message || x.ref}</div>
                  <div className="git-commit-meta">
                    <code>{x.ref}</code> · {x.date}
                  </div>
                  <span className="git-row-actions git-commit-actions">
                    <IconButton
                      size="sm"
                      aria-label={t('gitStashPop')}
                      icon={<Icon name="download" size={14} />}
                      onClick={() =>
                        void act(
                          'stash',
                          async () => {
                            await api().git.stash('pop', x.ref);
                            await reload();
                          },
                          t('gitStashPopped'),
                        )
                      }
                    />
                    <IconButton
                      size="sm"
                      aria-label={t('gitStashApply')}
                      icon={<Icon name="copy" size={14} />}
                      onClick={() =>
                        void act(
                          'stash',
                          async () => {
                            await api().git.stash('apply', x.ref);
                            await reload();
                          },
                          t('gitStashApplied'),
                        )
                      }
                    />
                    <IconButton
                      size="sm"
                      aria-label={t('gitStashDrop')}
                      icon={<Icon name="trash" size={14} />}
                      onClick={async () => {
                        if (
                          !(await confirmDialog(
                            t('gitStashDropConfirm', { name: x.message || x.ref }),
                            { danger: true },
                          ))
                        )
                          return;
                        void act('stash', async () => {
                          await api().git.stash('drop', x.ref);
                          await reload();
                        });
                      }}
                    />
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </>
  );

  return shell(body, actions, toolbar);
}

/** Case-insensitive match of every word of `q` against any of the fields. */
function matches(q: string, ...fields: string[]): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = fields.join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

function prState(pr: GitHubPrView): string {
  const state = pr.isDraft
    ? t('gitPrDraft')
    : pr.state === 'OPEN'
      ? t('gitPrOpen')
      : pr.state === 'MERGED'
        ? t('gitPrMerged')
        : t('gitPrClosed');
  const review =
    pr.review === 'APPROVED'
      ? t('gitPrApproved')
      : pr.review === 'CHANGES_REQUESTED'
        ? t('gitPrChanges')
        : '';
  const checks =
    pr.checks === 'pass'
      ? t('gitPrChecksPass')
      : pr.checks === 'fail'
        ? t('gitPrChecksFail')
        : pr.checks === 'pending'
          ? t('gitPrChecksPending')
          : '';
  return [state, review, checks].filter(Boolean).join(' · ');
}
