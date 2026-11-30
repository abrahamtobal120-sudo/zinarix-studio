import { useEffect, useMemo, useRef, useState } from 'react';
import type { GitHubRepoView, GitHubStatus } from '../../shared/api';
import { t } from '../i18n';
import { languageFor, monaco } from '../monaco';
import { api, openFile, setState, toast, useStore } from '../store';
import { scaledFontSize } from '../a11yPrefs';
import { openLink } from '../links';
import { monacoTheme } from '../themes';
import { Button, Field, IconButton, Input, PanelState, ProgressBar, SegmentedControl } from '../ui';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import { nameDiffSides } from '../readerTexts';
import { ModalCloseButton } from '../ui/Modal';

const close = () => setState({ modal: null });
/** Lines of a patch drawn at once; the rest behind "show all" (one <div> per line is slow). */
const PATCH_LINES = 5000;
const errText = (e: unknown) =>
  String((e as Error).message ?? e).replace(/^Error invoking[^:]*: (Error: )?/, '');

function CloseButton({ className, disabled }: { className?: string; disabled?: boolean }) {
  return (
    <IconButton
      className={className}
      aria-label={t('close')}
      icon={<Icon name="close" size={className ? 16 : 14} />}
      disabled={disabled}
      onClick={close}
    />
  );
}

/** Side-by-side diff of one changed file (index vs working tree, or HEAD vs index). */
export function GitDiff({ path, staged }: { path: string; staged: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const theme = useStore((s) => s.settings.theme);
  // Rediseño F6.3.1: the editor's size times the text size of Accessibility.
  const fontSize = useStore((s) => scaledFontSize(s.prefs.fontSize, s.prefs));
  const [data, setData] = useState<{ before: string; after: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    api()
      .git.diff(path, staged)
      .then((d) => live && setData(d))
      // A failure stays inside the dialog, with Retry, instead of closing it.
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [path, staged, attempt]);
  useEffect(() => {
    if (!host.current || !data) return;
    const lang = languageFor(path);
    const a = monaco.editor.createModel(data.before, lang);
    const b = monaco.editor.createModel(data.after, lang);
    const diff = monaco.editor.createDiffEditor(host.current, {
      readOnly: true,
      automaticLayout: true,
      renderSideBySide: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      theme: monacoTheme(theme),
      fontSize,
    });
    diff.setModel({ original: a, modified: b });
    nameDiffSides(diff, path);
    return () => {
      diff.dispose();
      a.dispose();
      b.dispose();
    };
  }, [data, path, theme, fontSize]);
  return (
    <ModalShell onClose={close} className="git-diff-modal" labelledBy="git-diff-title">
      <div className="git-diff-head">
        <b id="git-diff-title">{path}</b>
        <span className="dim">{staged ? t('gitDiffStaged') : t('gitDiffWorking')}</span>
        <span className="spacer" />
        <Button
          size="sm"
          start={<Icon name="file" size={13} />}
          onClick={() => {
            close();
            void openFile(path);
          }}
        >
          {t('gitOpenFile')}
        </Button>
        <CloseButton />
      </div>
      {error !== null ? (
        <PanelState
          kind="error"
          message={t('gitDiffFailed')}
          detail={error}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        !data && <PanelState kind="loading" rows={6} />
      )}
      <div className="git-diff-host" ref={host} hidden={!data || error !== null} />
    </ModalShell>
  );
}

/** Patch of a commit from the history. */
export function CommitView({ hash, subject }: { hash: string; subject: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    setError(null);
    api()
      .git.show(hash)
      .then((s) => live && setText(s))
      .catch((e) => live && setError(errText(e)));
    return () => {
      live = false;
    };
  }, [hash, attempt]);
  const lines = useMemo(() => (text ?? '').split('\n'), [text]);
  const shown = all ? lines : lines.slice(0, PATCH_LINES);
  return (
    <ModalShell onClose={close} className="git-diff-modal" labelledBy="git-commit-title">
      <div className="git-diff-head">
        <b id="git-commit-title">{subject}</b>
        <code className="dim">{hash.slice(0, 10)}</code>
        <span className="spacer" />
        <CloseButton />
      </div>
      {error !== null ? (
        <PanelState
          kind="error"
          message={t('gitShowFailed')}
          detail={error}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : text === null ? (
        <PanelState kind="loading" rows={6} />
      ) : (
        <pre className="git-patch">
          {shown.map((l, i) => (
            <div
              key={i}
              className={
                l.startsWith('+') && !l.startsWith('+++')
                  ? 'add'
                  : l.startsWith('-') && !l.startsWith('---')
                    ? 'del'
                    : l.startsWith('@@')
                      ? 'hunk'
                      : ''
              }
            >
              {l || ' '}
            </div>
          ))}
          {!all && lines.length > PATCH_LINES && (
            <div>
              <Button size="sm" onClick={() => setAll(true)}>
                {t('gitPatchShowAll', { n: lines.length - PATCH_LINES })}
              </Button>
            </div>
          )}
        </pre>
      )}
    </ModalShell>
  );
}

/** GitHub connector: your repositories (through `gh`) or any URL, cloned and opened. */
export function CloneRepo() {
  const [spec, setSpec] = useState('');
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const [repos, setRepos] = useState<GitHubRepoView[]>([]);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api()
      .github.status()
      .then(async (s) => {
        setGh(s);
        if (s.loggedIn)
          setRepos(
            await api()
              .github.repos()
              .catch(() => []),
          );
      });
  }, []);
  const shown = useMemo(() => {
    const q = filter.toLowerCase();
    return repos.filter(
      (r) => !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q),
    );
  }, [repos, filter]);

  const clone = async (s: string) => {
    if (!s.trim()) return;
    setBusy(true);
    try {
      const ws = await api().github.clone(s.trim());
      if (ws) {
        toast(t('gitCloned', { name: ws.name }));
        close();
      }
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      onClose={() => !busy && close()}
      onBackdrop={busy ? null : close}
      className="usage gh-modal"
      labelledBy="gh-clone-title"
    >
      <ModalCloseButton corner disabled={busy} onClick={close} />
      <h2 id="gh-clone-title">
        <Icon name="download" size={16} /> {t('gitClone')}
      </h2>
      <p className="dim">{t('gitCloneIntro')}</p>
      <div className="gh-row">
        <Input
          autoFocus
          value={spec}
          aria-label={t('phGitClone')}
          placeholder={t('phGitClone')}
          onChange={(e) => setSpec(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void clone(spec)}
        />
        <Button
          variant="primary"
          disabled={!busy && !spec.trim()}
          loading={busy}
          onClick={() => void clone(spec)}
        >
          {t('gitCloneBtn')}
        </Button>
      </div>
      {busy && <ProgressBar label={t('gitCloning')} />}
      <div className="gh-section">
        <div className="gh-section-title">
          <span>GitHub</span>
          {gh?.loggedIn && <span className="dim">@{gh.user}</span>}
        </div>
        {!gh && <PanelState kind="loading" rows={2} />}
        {gh && !gh.loggedIn && <GhMissing installed={gh.installed} />}
        {gh?.loggedIn && (
          <>
            <Input
              className="gh-filter"
              value={filter}
              aria-label={t('ghFilter', { n: repos.length })}
              placeholder={t('ghFilter', { n: repos.length })}
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="gh-repos">
              {shown.map((r) => (
                <Button
                  key={r.name}
                  variant="ghost"
                  className="gh-repo"
                  disabled={busy}
                  onClick={() => void clone(r.name)}
                >
                  <span className="gh-repo-name">
                    <Icon name={r.private ? 'lock' : 'globe'} size={13} /> {r.name}
                  </span>
                  {r.description && <span className="dim gh-repo-desc">{r.description}</span>}
                </Button>
              ))}
              {repos.length > 0 && shown.length === 0 && (
                <div className="dim">{t('noResults')}</div>
              )}
            </div>
          </>
        )}
      </div>
    </ModalShell>
  );
}

/** `gh` missing or signed out: says so, with the download link when it is not installed. */
function GhMissing({ installed }: { installed: boolean }) {
  return (
    <div className="dim">
      {installed ? t('ghNotLogged') : t('ghNotInstalled')}{' '}
      {!installed && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void api().app.openExternal('https://cli.github.com/')}
        >
          cli.github.com
        </Button>
      )}
    </div>
  );
}

/** A file that should rarely be public: secrets, keys, dependencies. */
function sensitiveKind(path: string): string | null {
  const name = path.split('/').pop() ?? path;
  if (/(^|\/)node_modules\//.test(path)) return 'node_modules/';
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name)) return '.env';
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return name;
  if (/\.(pem|key|p12|pfx)$/i.test(name)) return `*.${name.split('.').pop()!.toLowerCase()}`;
  return null;
}
const GITIGNORE: Record<string, string> = {
  'node_modules/': 'node_modules/',
  '.env': '.env\n.env.*\n!.env.example',
};

interface PublishReview {
  files: string[];
  /** Sensitive matches, grouped by pattern (node_modules counts as one). */
  sensitive: { kind: string; paths: string[] }[];
  hasGitignore: boolean;
}

/** What `git add -A` + push would upload, best effort with the existing git APIs. */
async function reviewPublish(): Promise<PublishReview> {
  let st = await api().git.status();
  // Publishing initializes the repository anyway; doing it now makes .gitignore count.
  if (!st.isRepo) {
    await api().git.init();
    st = await api().git.status();
  }
  const files = st.hasCommits
    ? await api().workspace.listFiles()
    : st.files.filter((f) => !f.work.includes('D')).map((f) => f.path);
  const groups = new Map<string, string[]>();
  for (const p of files) {
    const k = sensitiveKind(p);
    if (!k) continue;
    const arr = groups.get(k);
    if (arr) arr.push(p);
    else groups.set(k, [p]);
  }
  return {
    files,
    sensitive: [...groups].map(([kind, paths]) => ({ kind, paths })),
    hasGitignore: files.includes('.gitignore'),
  };
}

/** Creates a GitHub repository from the open folder and uploads it. */
export function PublishRepo() {
  const workspace = useStore((s) => s.workspace);
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const [name, setName] = useState(workspace?.name ?? '');
  const [desc, setDesc] = useState('');
  const [vis, setVis] = useState<'private' | 'public'>('private');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<PublishReview | null>(null);
  useEffect(() => {
    void api().github.status().then(setGh);
  }, []);

  const check = async () => {
    setBusy(true);
    try {
      setReview(await reviewPublish());
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  /** Adds the sensitive patterns found to .gitignore, then checks again. */
  const ignoreSensitive = async () => {
    if (!review) return;
    setBusy(true);
    try {
      const prev = review.hasGitignore
        ? (await api().workspace.readFile('.gitignore')).content
        : '';
      const add = review.sensitive.map((g) => GITIGNORE[g.kind] ?? g.kind).join('\n');
      const sep = prev && !prev.endsWith('\n') ? '\n' : '';
      await api().workspace.writeFile('.gitignore', `${prev}${sep}${add}\n`);
      setReview(await reviewPublish());
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    try {
      const st = await api().git.status();
      if (!st.isRepo) await api().git.init();
      const after = await api().git.status();
      if (!after.hasCommits) {
        await api().git.stage([]);
        await api().git.commit(t('gitFirstCommit'), false);
      }
      const url = await api().github.publish(name, vis, desc);
      toast(t('ghPublished', { url }));
      close();
      openLink(url);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      onClose={() => !busy && close()}
      onBackdrop={busy ? null : close}
      className="usage gh-modal"
      labelledBy="gh-publish-title"
    >
      <ModalCloseButton corner disabled={busy} onClick={close} />
      <h2 id="gh-publish-title">
        <Icon name="cloud" size={16} /> {t('ghPublish')}
      </h2>
      {gh && !gh.loggedIn ? (
        <GhMissing installed={gh.installed} />
      ) : (
        <>
          <p className="dim">{t('ghPublishIntro')}</p>
          <Field label={t('ghRepoName')} className="gh-field">
            <Input value={name} disabled={!!review} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('ghRepoDesc')} className="gh-field">
            <Input value={desc} onChange={(e) => setDesc(e.target.value)} />
          </Field>
          <SegmentedControl
            className="gh-vis"
            label={t('ghVisibility')}
            value={vis}
            onValueChange={setVis}
            options={[
              { value: 'private', label: t('ghPrivate'), icon: <Icon name="lock" size={13} /> },
              { value: 'public', label: t('ghPublic'), icon: <Icon name="globe" size={13} /> },
            ]}
          />
          {review && (
            <div className="gh-section">
              <div className="gh-section-title">
                <span>{t('ghReviewTitle', { n: review.files.length })}</span>
              </div>
              {review.sensitive.length > 0 && (
                <div className="err" role="alert">
                  <Icon name="warning" size={13} /> {t('ghReviewSensitive')}
                  <ul>
                    {review.sensitive.map((g) => (
                      <li key={g.kind}>
                        <code>{g.kind}</code>{' '}
                        {g.kind === 'node_modules/'
                          ? t('ghReviewFiles', { n: g.paths.length })
                          : g.paths.slice(0, 5).join(', ') +
                            (g.paths.length > 5 ? ` (+${g.paths.length - 5})` : '')}
                      </li>
                    ))}
                  </ul>
                  <Button size="sm" disabled={busy} onClick={() => void ignoreSensitive()}>
                    {review.hasGitignore ? t('ghReviewAddIgnore') : t('ghReviewCreateIgnore')}
                  </Button>
                </div>
              )}
              {!review.hasGitignore && review.sensitive.length === 0 && (
                <p className="dim small">{t('ghReviewNoIgnore')}</p>
              )}
              <div className="gh-repos">
                {review.files.slice(0, 300).map((p) => (
                  <div key={p} className={`dim small ${sensitiveKind(p) ? 'err' : ''}`}>
                    {p}
                  </div>
                ))}
                {review.files.length > 300 && (
                  <div className="dim small">
                    {t('ghReviewMore', { n: review.files.length - 300 })}
                  </div>
                )}
                {review.files.length === 0 && <div className="dim">{t('ghReviewEmpty')}</div>}
              </div>
            </div>
          )}
          {busy && <ProgressBar label={t('ghWorking')} />}
          <div className="gh-row end">
            <Button onClick={() => (review ? setReview(null) : close())} disabled={busy}>
              {review ? t('back') : t('cancel')}
            </Button>
            <Button
              variant={review?.sensitive.length ? 'danger' : 'primary'}
              disabled={!busy && (!gh?.loggedIn || !name.trim())}
              loading={busy}
              start={<Icon name="cloud" size={13} />}
              onClick={() => void (review ? publish() : check())}
            >
              {!review
                ? t('ghReviewBtn')
                : review.sensitive.length
                  ? t('ghPublishAnyway')
                  : t('ghPublishBtn')}
            </Button>
          </div>
        </>
      )}
    </ModalShell>
  );
}
