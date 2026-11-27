import { AccountSwitch } from './AccountSwitch';
import { Icon } from './Icon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type {
  VercelDeploymentView,
  VercelProjectInfo,
  VercelProjectView,
  VercelSettings,
  VercelStatus,
} from '../../shared/api';
import { confirmDialog } from '../confirm';
import { pressable } from '../a11y';
import { t } from '../i18n';
import { api, setState, toast, useStore } from '../store';
import { openLink } from '../links';
import { askAgent } from './Chat';
import { runInTerminal } from './Terminal';
import {
  Badge,
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  SegmentedControl,
  Select,
  Textarea,
} from '../ui';
import type { BadgeTone } from '../ui';

const errText = (e: unknown) =>
  String((e as Error).message ?? e).replace(/^Error invoking[^:]*: (Error: )?/, '');

/** Project chosen by hand for a folder that has no .vercel/project.json. */
const PICK_KEY = 'zinarix.vercelProject:';
interface Pick {
  projectId: string;
  teamId: string | null;
}

const LIVE = new Set(['QUEUED', 'INITIALIZING', 'BUILDING']);

function stateClass(s: string): string {
  if (s === 'READY') return 'added';
  if (s === 'ERROR') return 'deleted';
  if (s === 'CANCELED') return 'git-dir';
  return 'modified';
}

/** Tone and icon of a deployment state: never color alone. */
function stateBadge(s: string): { tone: BadgeTone; icon: 'check' | 'warning' | 'x' | 'clock' } {
  if (s === 'READY') return { tone: 'ok', icon: 'check' };
  if (s === 'ERROR') return { tone: 'danger', icon: 'warning' };
  if (s === 'CANCELED') return { tone: 'neutral', icon: 'x' };
  return { tone: 'info', icon: 'clock' };
}

function stateLabel(s: string): string {
  const map: Record<string, string> = {
    READY: t('vcReady'),
    ERROR: t('vcError'),
    CANCELED: t('vcCanceled'),
    BUILDING: t('vcBuildingState'),
    QUEUED: t('vcQueued'),
    INITIALIZING: t('vcQueued'),
  };
  return map[s] ?? s;
}

function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return t('vcNow');
  if (s < 3600) return t('vcMinutes', { n: Math.floor(s / 60) });
  if (s < 86400) return t('vcHours', { n: Math.floor(s / 3600) });
  return t('vcDays', { n: Math.floor(s / 86400) });
}

const open = (url: string) => openLink(url);

function inTerminal(cli: boolean, args: string) {
  setState({ panelOpen: true });
  setTimeout(() => void runInTerminal(`${cli ? 'vercel' : 'npx vercel'} ${args}`), 300);
}

async function deploy(prod: boolean, cli: boolean) {
  if (prod && !(await confirmDialog(t('vcProdConfirm'), { danger: true }))) return;
  inTerminal(cli, `deploy${prod ? ' --prod' : ''}`);
}

/** Build log lines that point at the failure (shown in red) or at a warning (yellow). */
const ERR_LINE = /\b(error|err!|failed|fatal|cannot find|not found|exited with)\b/i;
const WARN_LINE = /\b(warn(ing)?|deprecated)\b/i;
/** End of the log handed to the AI: the failure is almost always at the bottom. */
const AI_LOG_TAIL = 8000;

/** Hands a failed build to the agent: the end of its log and what to do with it. */
async function fixWithAi(d: VercelDeploymentView, teamId: string | null, project: string) {
  const log = (await api().vercel.logs(d.id, teamId)) || t('vcNoLogs');
  askAgent(
    t('vcFixPrompt', {
      url: d.url,
      project,
      branch: [d.branch, d.sha?.slice(0, 7)].filter(Boolean).join(' · ') || d.target,
      log: log.length > AI_LOG_TAIL ? `…\n${log.slice(-AI_LOG_TAIL)}` : log,
    }),
  );
}

/** Build log of one deployment; follows the build while it runs. */
function DeployLog({
  dep,
  teamId,
  onClose,
  onFix,
}: {
  dep: VercelDeploymentView;
  teamId: string | null;
  onClose: () => void;
  onFix: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLPreElement>(null);
  const live = LIVE.has(dep.state);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api()
        .vercel.logs(dep.id, teamId)
        .then((x) => alive && setText(x || t('vcNoLogs')))
        .catch((e: unknown) => alive && setText(errText(e)));
    void load();
    // One more read when the build ends, so the last lines show up.
    if (!live) return () => void (alive = false);
    const h = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(h);
    };
  }, [dep.id, teamId, live]);

  // Stay at the bottom while it grows (where the news and the errors are).
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text]);

  return (
    <div className="vc-logbox">
      <div className="vc-log-bar">
        {live && (
          <span className="git-track">
            <Icon name="clock" size={11} className="spin-slow" /> {t('vcLiveLog')}
          </span>
        )}
        <span className="spacer" />
        {dep.state === 'ERROR' && (
          <Button
            variant="primary"
            size="sm"
            start={<Icon name="wrench" size={12} />}
            title={t('vcFixAiTitle')}
            onClick={onFix}
          >
            {t('vcFixAi')}
          </Button>
        )}
        <IconButton
          size="sm"
          aria-label={t('vcCopyLog')}
          icon={<Icon name="copy" size={12} />}
          disabled={!text}
          onClick={() => {
            void navigator.clipboard.writeText(text ?? '');
            toast(t('vcLogCopied'));
          }}
        />
        <IconButton
          size="sm"
          aria-label={t('vcCloseLog')}
          icon={<Icon name="x" size={12} />}
          onClick={onClose}
        />
      </div>
      {text === null && <PanelState kind="loading" rows={2} />}
      <pre className="vc-logs" ref={box} hidden={text === null}>
        {text === null
          ? null
          : text.split('\n').map((line, i) => (
              <div
                key={i}
                className={
                  ERR_LINE.test(line) ? 'vc-log-err' : WARN_LINE.test(line) ? 'vc-log-warn' : ''
                }
              >
                {line || ' '}
              </div>
            ))}
      </pre>
    </div>
  );
}

const ENV_TARGETS = ['production', 'preview', 'development'] as const;

/** KEY=value lines of a .env file (comments, blanks and `export` are skipped). */
function parseDotenv(text: string): { key: string; value: string }[] {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2]!.trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.endsWith(q) && v.length > 1) {
      v = v.slice(1, -1);
      if (q === '"') v = v.replace(/\\n/g, '\n');
    } else {
      v = v.replace(/\s+#.*$/, '');
    }
    out.set(m[1]!, v);
  }
  return [...out].map(([key, value]) => ({ key, value }));
}

const SETTING_FIELDS: { key: keyof VercelSettings; label: () => string; ph: string }[] = [
  { key: 'framework', label: () => t('vcSetFramework'), ph: 'nextjs, vite, astro…' },
  { key: 'rootDirectory', label: () => t('vcSetRootDir'), ph: 'apps/web' },
  { key: 'installCommand', label: () => t('vcSetInstallCmd'), ph: 'npm install' },
  { key: 'buildCommand', label: () => t('vcSetBuildCmd'), ph: 'npm run build' },
  { key: 'devCommand', label: () => t('vcSetDevCmd'), ph: 'npm run dev' },
  { key: 'outputDirectory', label: () => t('vcSetOutputDir'), ph: 'dist' },
];

/** Translated name of a Vercel environment ("production", "preview", "development"). */
function targetName(tg: string): string {
  return tg === 'production'
    ? t('vcTargetProduction')
    : tg === 'preview'
      ? t('vcTargetPreview')
      : tg === 'development'
        ? t('vcTargetDevelopment')
        : tg;
}

/** Text of the busy indicator for each `act()` label (falls back to a generic "Working…"). */
const BUSY_LABEL: Record<string, () => string> = {
  env: () => t('sbBusySaving'),
  settings: () => t('sbBusySaving'),
  domain: () => t('sbBusySaving'),
  verify: () => t('sbBusyChecking'),
  recheck: () => t('sbBusyChecking'),
  cancel: () => t('vcBusyCancel'),
  redeploy: () => t('vcBusyRedeploy'),
  promote: () => t('vcBusyPromote'),
  delete: () => t('sbBusyDeleting'),
  ai: () => t('vcBusyAi'),
};
const busyText = (id: string) => (BUSY_LABEL[id] ?? (() => t('sbBusyWorking')))();

/** The message of an action that failed, drawn beside what failed (the toast goes away). */
function ActError({ msg }: { msg: string }) {
  return (
    <div className="sb-act-err" role="alert">
      <Icon name="warning" size={13} /> {msg}
    </div>
  );
}

/** Placeholder of a hidden secret value. */
const MASK = '••••';
/** Hides what is typed in a textarea (Chromium honours it like a password field). */
const HIDDEN_TEXT = { WebkitTextSecurity: 'disc' } as CSSProperties;
const NODE_VERSIONS = ['24.x', '22.x', '20.x'];

export function VercelPanel() {
  // A new body per account: switching leaves nothing of the previous one on screen.
  const [gen, setGen] = useState(0);
  return <VercelBody key={gen} reset={() => setGen((g) => g + 1)} />;
}

function VercelBody({ reset }: { reset: () => void }) {
  const workspace = useStore((s) => s.workspace);
  const root = workspace?.root;
  const [st, setSt] = useState<VercelStatus | null>(null);
  // A status or project-list call that failed: shown as an error with a retry, never as "empty".
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [projectsErr, setProjectsErr] = useState<string | null>(null);
  const [projTry, setProjTry] = useState(0);
  const [token, setToken] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [linked, setLinked] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [projects, setProjects] = useState<VercelProjectView[] | null>(null);
  const [filter, setFilter] = useState('');
  const [deps, setDeps] = useState<VercelDeploymentView[]>([]);
  const [info, setInfo] = useState<VercelProjectInfo | null>(null);
  const [view, setView] = useState<'deploys' | 'env' | 'domains' | 'settings'>('deploys');
  const [logsFor, setLogsFor] = useState<string | null>(null);
  const [target, setTarget] = useState<'' | 'production' | 'preview'>('');
  const [envForm, setEnvForm] = useState<{ key: string; value: string; targets: string[] } | null>(
    null,
  );
  const [newDomain, setNewDomain] = useState('');
  const [envImport, setEnvImport] = useState<{ text: string; targets: string[] } | null>(null);
  /** Secret values (env form and .env import) are hidden until asked. */
  const [showValues, setShowValues] = useState(false);
  const eye = (
    <IconButton
      variant="secondary"
      aria-label={showValues ? t('uiSecretHide') : t('uiSecretShow')}
      pressed={showValues}
      icon={<Icon name={showValues ? 'eyeOff' : 'eye'} size={14} />}
      onClick={() => setShowValues((v) => !v)}
    />
  );
  const [envFilter, setEnvFilter] = useState('');
  const [depFilter, setDepFilter] = useState('');
  const [settings, setSettings] = useState<VercelSettings | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<VercelSettings | null>(null);
  // The deployment list: not loaded yet, loaded, or failed (an error, never "no deployments").
  const [depsReady, setDepsReady] = useState(false);
  const [depsErr, setDepsErr] = useState<string | null>(null);
  // Env vars and domains come with the project info; settings are read on their own.
  const [infoErr, setInfoErr] = useState<string | null>(null);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);
  const [settingsTry, setSettingsTry] = useState(0);

  // The last action that failed, shown in place until the next one (the toast alone goes away).
  const [actErr, setActErr] = useState<{ label: string; msg: string } | null>(null);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setActErr(null);
    try {
      await fn();
    } catch (e) {
      toast(errText(e));
      setActErr({ label, msg: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  /** The failure of one of these actions, drawn in place. */
  const errFor = (...labels: string[]) =>
    actErr && labels.includes(actErr.label) ? <ActError msg={actErr.msg} /> : null;

  const loadStatus = useCallback(() => {
    setStatusErr(null);
    return api()
      .vercel.status()
      .then(setSt)
      .catch((e: unknown) => setStatusErr(errText(e)));
  }, []);
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Saved login but no answer (offline, startup): keep retrying instead of asking for a token.
  useEffect(() => {
    if (!st?.offline) return;
    const id = setInterval(() => void loadStatus(), 20_000);
    return () => clearInterval(id);
  }, [st?.offline, loadStatus]);

  // Project of the open folder: the `vercel link` file first, then a project picked here.
  useEffect(() => {
    setPick(null);
    setLinked(false);
    setDeps([]);
    setDepsReady(false);
    setDepsErr(null);
    setInfo(null);
    setSettings(null);
    if (!st?.connected) return;
    void api()
      .vercel.linked()
      .then((l) => {
        if (l) {
          setLinked(true);
          setPick(l);
          return;
        }
        const saved = root && localStorage.getItem(PICK_KEY + root);
        if (saved) setPick(JSON.parse(saved) as Pick);
      });
  }, [st?.connected, root]);

  const project = useMemo(
    () => projects?.find((p) => p.id === pick?.projectId) ?? null,
    [projects, pick],
  );

  const loadDeps = useCallback(async () => {
    if (!pick) return;
    try {
      setDeps(await api().vercel.deployments(pick.projectId, pick.teamId));
      setDepsReady(true);
      setDepsErr(null);
    } catch (e) {
      toast(errText(e));
      setDepsErr(errText(e));
    }
  }, [pick]);

  const loadInfo = useCallback(() => {
    if (!pick) return;
    setInfoErr(null);
    void api()
      .vercel.project(pick.projectId, pick.teamId)
      .then(setInfo)
      .catch((e: unknown) => {
        setInfo(null);
        setInfoErr(errText(e));
      });
  }, [pick]);

  useEffect(() => {
    if (!pick || view !== 'settings' || settings) return;
    setSettingsErr(null);
    api()
      .vercel.settings(pick.projectId, pick.teamId)
      .then((x) => {
        setSettings(x);
        setSettingsDraft(x);
      })
      .catch((e: unknown) => {
        toast(errText(e));
        setSettingsErr(errText(e));
      });
  }, [pick, view, settings, settingsTry]);

  useEffect(() => {
    if (!pick) return;
    void loadDeps();
    loadInfo();
    // Name and repo of the project come from the list of its scope.
    void api()
      .vercel.projects(pick.teamId)
      .then(setProjects)
      .catch(() => {});
  }, [pick, loadDeps, loadInfo]);

  // Live builds refresh by themselves.
  const building = deps.some((d) => LIVE.has(d.state));
  useEffect(() => {
    if (!building) return;
    const h = setInterval(() => void loadDeps(), 5000);
    return () => clearInterval(h);
  }, [building, loadDeps]);

  const loadProjects = (team: string | null) => {
    setScope(team);
    setProjects(null);
  };

  // Without a project for this folder, list the projects of the chosen scope to pick from.
  useEffect(() => {
    if (!st?.connected || pick || projects !== null) return;
    api()
      .vercel.projects(scope)
      .then((p) => {
        setProjects(p);
        setProjectsErr(null);
      })
      .catch((e: unknown) => {
        toast(errText(e));
        setProjectsErr(errText(e));
      });
  }, [st?.connected, pick, projects, scope, projTry]);

  const choose = (p: VercelProjectView) => {
    const next = { projectId: p.id, teamId: p.teamId };
    if (workspace) localStorage.setItem(PICK_KEY + workspace.root, JSON.stringify(next));
    setPick(next);
  };

  const unpick = () => {
    if (workspace) localStorage.removeItem(PICK_KEY + workspace.root);
    setScope(pick?.teamId ?? scope);
    setProjects(null);
    setPick(null);
  };

  const title = (
    <div className="sidebar-title">
      <span className="panel-title">Vercel</span>
      <span className="sidebar-actions">
        {pick && (
          <IconButton
            aria-label={t('gitRefresh')}
            icon={<Icon name="refresh" size={15} />}
            onClick={() => {
              void loadDeps();
              loadInfo();
            }}
          />
        )}
        {st?.connected && (
          <IconButton
            aria-label="vercel.com"
            icon={<Icon name="external" size={15} />}
            onClick={() => open('https://vercel.com/dashboard')}
          />
        )}
      </span>
    </div>
  );

  if (!st && statusErr) {
    return (
      <div className="explorer">
        {title}
        <PanelState
          kind="error"
          message={t('svcVercelFailed')}
          detail={statusErr}
          onRetry={() => void loadStatus()}
        />
      </div>
    );
  }

  if (!st) {
    return (
      <div className="explorer">
        {title}
        <PanelState kind="loading" label={t('vcLoading')} />
      </div>
    );
  }

  const account = (
    <>
      <AccountSwitch
        icon={<Icon name="vercel" size={12} />}
        label={st.user ?? st.accounts.find((a) => a.id === st.active)?.label ?? 'Vercel'}
        title={st.source === 'cli' ? t('vcFromCli') : t('vcFromApp')}
        accounts={st.accounts}
        active={st.active}
        busy={busy !== null}
        onUse={(id) =>
          void act('use', async () => {
            await api().vercel.useAccount(id);
            reset();
          })
        }
        onAdd={() => setAdding(true)}
        onLogout={
          st.source === 'app'
            ? async () => {
                if (await confirmDialog(t('vcLogoutConfirm'), { danger: true }))
                  void act('logout', async () => {
                    await api().vercel.logout();
                    reset();
                  });
              }
            : undefined
        }
      />
      {errFor('use', 'logout')}
    </>
  );

  if (!adding && !st.connected && st.offline) {
    return (
      <div className="explorer">
        {title}
        {st.accounts.length > 1 && account}
        <div className="sidebar-empty vc-connect">
          <p>{t('svcOffline', { name: 'Vercel' })}</p>
          <p className="vc-hint">{st.offline}</p>
          <Button
            variant="primary"
            loading={busy === 'recheck'}
            disabled={busy !== null && busy !== 'recheck'}
            onClick={() => void act('recheck', async () => setSt(await api().vercel.status()))}
          >
            {t('svcRetry')}
          </Button>
          {errFor('recheck')}
        </div>
      </div>
    );
  }

  if (!st.connected || adding) {
    const connect = () =>
      void act('token', async () => {
        await api().vercel.setToken(token);
        setToken('');
        reset();
      });
    return (
      <div className="explorer">
        {title}
        {!adding && st.accounts.length > 1 && account}
        <div className="sidebar-empty vc-connect">
          <p>{adding ? t('acctAddIntro') : st.source ? t('vcTokenRejected') : t('vcIntro')}</p>
          <Field
            label={t('sbTokenLabel')}
            error={actErr?.label === 'token' ? actErr.msg : undefined}
          >
            <Input
              type="password"
              value={token}
              placeholder={t('vcTokenPh')}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && token.trim()) connect();
              }}
            />
          </Field>
          <Button
            variant="primary"
            loading={busy === 'token'}
            disabled={!token.trim() || (busy !== null && busy !== 'token')}
            onClick={connect}
          >
            {t('vcConnect')}
          </Button>
          {adding && (
            <Button variant="ghost" onClick={() => setAdding(false)}>
              {t('acctCancel')}
            </Button>
          )}
          <Button variant="ghost" onClick={() => open('https://vercel.com/account/tokens')}>
            {t('vcCreateToken')}
          </Button>
          {!adding && (
            <>
              <p className="vc-hint">{st.cli ? t('vcCliHint') : t('vcCliMissing')}</p>
              <Button onClick={() => inTerminal(st.cli, 'login')}>{t('vcCliLogin')}</Button>
              <Button variant="ghost" onClick={() => void loadStatus()}>
                {t('vcRecheck')}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  // No project for this folder yet: pick one (or link it with the CLI).
  if (!pick) {
    const shown = (projects ?? []).filter((p) =>
      p.name.toLowerCase().includes(filter.toLowerCase()),
    );
    return (
      <div className="explorer">
        {title}
        {account}
        <div className="git-connect">
          <div className="git-connect-title">
            <Icon name="cloud" size={15} /> {workspace ? t('vcNotLinked') : t('vcNoFolder')}
          </div>
          <div className="git-connect-actions">
            {workspace && (
              <>
                <Button variant="primary" onClick={() => void deploy(false, st.cli)}>
                  {t('vcDeployNew')}
                </Button>
                <Button onClick={() => inTerminal(st.cli, 'link')}>{t('vcLink')}</Button>
              </>
            )}
          </div>
        </div>
        <div className="vc-toolbar">
          {st.teams.length > 0 && (
            <Select
              aria-label={t('vcScope')}
              value={scope ?? ''}
              onChange={(e) => loadProjects(e.target.value || null)}
              options={[
                { value: '', label: st.user ?? '' },
                ...st.teams.map((tm) => ({ value: tm.id, label: tm.name })),
              ]}
            />
          )}
          <Input
            aria-label={t('vcFilter')}
            value={filter}
            placeholder={t('vcFilter')}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="tree git-list">
          <div className="git-group">
            <span>
              {t('vcProjects')} <span className="git-count">{projects?.length ?? '…'}</span>
            </span>
          </div>
          {projectsErr && projects === null && (
            <PanelState
              kind="error"
              message={t('svcVercelFailed')}
              detail={projectsErr}
              onRetry={() => {
                setProjectsErr(null);
                setProjTry((n) => n + 1);
              }}
            />
          )}
          {projects === null && !projectsErr && <PanelState kind="loading" />}
          {projects?.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="vercel" size={20} />}
              title={t('vcNoProjects')}
              action={
                workspace ? (
                  <Button variant="primary" onClick={() => void deploy(false, st.cli)}>
                    {t('vcDeployNew')}
                  </Button>
                ) : (
                  <Button onClick={() => open('https://vercel.com/dashboard')}>
                    {t('vcDashboard')}
                  </Button>
                )
              }
            />
          )}
          {shown.map((p) => (
            <div
              key={p.id}
              className="git-row"
              title={p.repo ?? p.name}
              {...pressable(() => choose(p))}
            >
              <span className="git-icon">▲</span>
              <span className="git-name">{p.name}</span>
              <span className="git-dir">{p.framework ?? ''}</span>
              <span className="git-dir vc-right">{ago(p.updatedAt)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const prod = deps.find((d) => d.target === 'production' && d.state === 'READY');
  const latest = deps[0];
  const failed = latest?.state === 'ERROR' ? latest : null;
  const depQuery = depFilter.trim().toLowerCase();
  const shownDeps = deps.filter(
    (d) =>
      (!target || d.target === target) &&
      (!depQuery ||
        [d.commit, d.branch, d.sha, d.url, d.creator].some((x) =>
          x?.toLowerCase().includes(depQuery),
        )),
  );
  const shownEnvs = (info?.envs ?? []).filter((e) =>
    e.key.toLowerCase().includes(envFilter.toLowerCase()),
  );
  const { projectId, teamId } = pick;

  const saveEnv = () => {
    if (!envForm || !envForm.key.trim() || !envForm.value || !envForm.targets.length) return;
    const f = envForm;
    void act('env', async () => {
      await api().vercel.setEnv(projectId, teamId, f.key.trim(), f.value, f.targets);
      setEnvForm(null);
      toast(t('vcEnvSaved', { key: f.key.trim() }));
      loadInfo();
    });
  };

  const importEnv = async () => {
    if (!envImport) return;
    const vars = parseDotenv(envImport.text);
    if (!vars.length) return toast(t('vcImportEmpty'));
    const { targets } = envImport;
    const existing = new Set(info?.envs.map((e) => e.key));
    const replaced = vars.filter((v) => existing.has(v.key)).length;
    if (
      !(await confirmDialog(
        t('vcImportConfirm', { n: vars.length, replaced, targets: targets.join(', ') }),
      ))
    )
      return;
    void act('env', async () => {
      const failed: string[] = [];
      for (const v of vars) {
        try {
          await api().vercel.setEnv(projectId, teamId, v.key, v.value, targets);
        } catch {
          failed.push(v.key);
        }
      }
      setEnvImport(null);
      toast(
        failed.length
          ? t('vcImportPartial', { n: vars.length - failed.length, failed: failed.join(', ') })
          : t('vcImported', { n: vars.length }),
      );
      loadInfo();
    });
  };

  const readLocalEnv = async () => {
    if (!root || !envImport) return;
    for (const name of ['.env.local', '.env', '.env.production']) {
      try {
        const f = await api().workspace.readFile(`${root}/${name}`);
        if (f.binary || f.tooLarge) continue;
        setEnvImport({ ...envImport, text: f.content });
        toast(t('vcImportRead', { name }));
        return;
      } catch {
        /* next */
      }
    }
    toast(t('vcImportNoFile'));
  };

  const settingsChanged =
    !!settings &&
    !!settingsDraft &&
    (Object.keys(settings) as (keyof VercelSettings)[]).some(
      (k) => (settings[k] ?? '') !== (settingsDraft[k] ?? ''),
    );

  const saveSettings = () => {
    if (!settings || !settingsDraft) return;
    const patch: Partial<VercelSettings> = {};
    for (const k of Object.keys(settings) as (keyof VercelSettings)[])
      if ((settings[k] ?? '') !== (settingsDraft[k] ?? '')) patch[k] = settingsDraft[k] ?? '';
    void act('settings', async () => {
      await api().vercel.updateSettings(projectId, teamId, patch);
      const fresh = await api().vercel.settings(projectId, teamId);
      setSettings(fresh);
      setSettingsDraft(fresh);
      toast(t('vcSettingsSaved'));
    });
  };

  const addDomain = () => {
    const name = newDomain.trim();
    if (!name) return;
    void act('domain', async () => {
      await api().vercel.addDomain(projectId, teamId, name);
      setNewDomain('');
      toast(t('vcDomainAdded', { name }));
      loadInfo();
    });
  };
  const dashboard = project
    ? `https://vercel.com/${st.teams.find((x) => x.id === project.teamId)?.slug ?? st.user}/${project.name}`
    : null;

  const fix = (d: VercelDeploymentView) =>
    void act('ai', () => fixWithAi(d, teamId, project?.name ?? projectId));
  const showLog = (d: VercelDeploymentView) => {
    setView('deploys');
    setLogsFor(d.id);
  };

  return (
    <div className="explorer git-panel">
      {title}
      {account}
      <div className="vc-project">
        <div className="vc-project-name">
          <strong>▲ {project?.name ?? pick.projectId}</strong>
          {project?.framework && <span className="git-ref">{project.framework}</span>}
          <span className="spacer" />
          {!linked && (
            <Button variant="ghost" size="sm" aria-label={t('vcChangeTitle')} onClick={unpick}>
              {t('vcChange')}
            </Button>
          )}
        </div>
        {info && info.domains.length > 0 && (
          <div className="vc-domains">
            {info.domains.slice(0, 4).map((d) => (
              <Button
                key={d.name}
                variant="ghost"
                size="sm"
                start={d.verified ? undefined : <Icon name="warning" size={12} />}
                title={d.verified ? undefined : t('vcUnverified')}
                onClick={() => open(`https://${d.name}`)}
              >
                {d.name}
              </Button>
            ))}
          </div>
        )}
        {prod && (
          <div className="git-commit-meta" title={prod.url}>
            <span className="added">●</span> {t('vcProdNow')} · {ago(prod.created)}
            {prod.commit ? ` · ${prod.commit.split('\n')[0]}` : ''}
          </div>
        )}
        {project?.repo && (
          <div className="git-commit-meta">
            <Icon name="github" size={12} /> {project.repo}
          </div>
        )}
        <div className="git-connect-actions vc-actions">
          <Button
            variant="primary"
            start={<Icon name="push" size={14} />}
            disabled={!workspace}
            onClick={() => void deploy(false, st.cli)}
            title={t('vcPreviewTitle')}
          >
            {t('vcPreview')}
          </Button>
          <Button
            start={<Icon name="bolt" size={14} />}
            disabled={!workspace}
            onClick={() => void deploy(true, st.cli)}
          >
            {t('vcProduction')}
          </Button>
          {prod && (
            <Button
              start={<Icon name="globe" size={14} />}
              onClick={() => open(`https://${prod.url}`)}
              title={prod.url}
            >
              {t('vcVisit')}
            </Button>
          )}
          {dashboard && (
            <IconButton
              variant="secondary"
              aria-label={t('vcDashboard')}
              icon={<Icon name="external" size={14} />}
              onClick={() => open(dashboard)}
            />
          )}
        </div>
      </div>

      {failed && (
        <div className="vc-alert">
          <div>
            <Icon name="warning" size={13} /> <strong>{t('vcLastFailed')}</strong> ·{' '}
            {ago(failed.created)}
          </div>
          {failed.commit && <div className="vc-alert-sub">{failed.commit.split('\n')[0]}</div>}
          <div className="git-connect-actions">
            <Button
              variant="primary"
              start={<Icon name="wrench" size={13} />}
              loading={busy === 'ai'}
              disabled={busy !== null && busy !== 'ai'}
              onClick={() => fix(failed)}
            >
              {t('vcFixAi')}
            </Button>
            <Button start={<Icon name="scroll" size={13} />} onClick={() => showLog(failed)}>
              {t('vcLogs')}
            </Button>
          </div>
          {errFor('ai')}
        </div>
      )}

      <div className="git-branchbar">
        <SegmentedControl
          size="sm"
          label={t('vcViewsLabel')}
          value={view}
          onValueChange={setView}
          options={[
            { value: 'deploys', label: t('vcDeploys') },
            { value: 'env', label: `${t('vcEnv')}${info ? ` (${info.envs.length})` : ''}` },
            {
              value: 'domains',
              label: `${t('vcDomains')}${info ? ` (${info.domains.length})` : ''}`,
            },
            { value: 'settings', label: t('vcSettings') },
          ]}
        />
        <span className="spacer" />
        {view === 'deploys' && (
          <Select
            className="vc-filter"
            value={target}
            aria-label={t('vcFilterTarget')}
            onChange={(e) => setTarget(e.target.value as typeof target)}
            options={[
              { value: '', label: t('vcAll') },
              { value: 'production', label: t('vcProd') },
              { value: 'preview', label: t('vcPrev') },
            ]}
          />
        )}
        {building && (
          <span className="git-track">
            <Icon name="clock" size={12} className="spin-slow" /> {t('vcBuilding')}
          </span>
        )}
      </div>

      {view === 'deploys' && (
        <div className="tree git-list">
          {deps.length > 8 && (
            <div className="vc-toolbar">
              <Input
                aria-label={t('vcDepFilter')}
                value={depFilter}
                placeholder={t('vcDepFilter')}
                onChange={(e) => setDepFilter(e.target.value)}
              />
            </div>
          )}
          {depsErr && (
            <PanelState
              kind="error"
              message={t('svcVercelFailed')}
              detail={depsErr}
              onRetry={() => void loadDeps()}
            />
          )}
          {!depsReady && !depsErr && <PanelState kind="loading" />}
          {depsReady && !depsErr && shownDeps.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="push" size={20} />}
              title={t('vcNoDeploys')}
              action={
                workspace ? (
                  <Button onClick={() => void deploy(false, st.cli)}>{t('vcPreview')}</Button>
                ) : undefined
              }
            />
          )}
          {shownDeps.map((d) => (
            <div key={d.id}>
              <div
                className="git-commit-row vc-deploy"
                title={`${d.url}\n${d.state}`}
                {...pressable(() => open(`https://${d.url}`))}
              >
                <div className="git-commit-subject">
                  <span className={`vc-dot ${stateClass(d.state)}`}>●</span>{' '}
                  {d.commit?.split('\n')[0] ?? d.url}
                  <span className="git-refs">
                    <span className={`git-ref ${d.target === 'production' ? 'vc-prod' : ''}`}>
                      {d.target === 'production' ? t('vcProd') : t('vcPrev')}
                    </span>
                    {d.id === prod?.id && <span className="git-ref vc-prod">{t('vcCurrent')}</span>}
                  </span>
                </div>
                <div className="git-commit-meta">
                  <Badge
                    tone={stateBadge(d.state).tone}
                    icon={<Icon name={stateBadge(d.state).icon} size={10} />}
                  >
                    {stateLabel(d.state)}
                  </Badge>
                  {d.branch && (
                    <>
                      {' · '}
                      <Icon name="branch" size={11} /> {d.branch}
                    </>
                  )}
                  {d.sha && <code> {d.sha.slice(0, 7)}</code>} · {ago(d.created)}
                  {d.creator ? ` · ${d.creator}` : ''}
                </div>
                <span
                  className="git-row-actions vc-row-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <IconButton
                    size="sm"
                    aria-label={t('vcLogs')}
                    pressed={logsFor === d.id}
                    icon={<Icon name="scroll" size={14} />}
                    onClick={() => setLogsFor(logsFor === d.id ? null : d.id)}
                  />
                  {d.inspectorUrl && (
                    <IconButton
                      size="sm"
                      aria-label={t('vcInspect')}
                      icon={<Icon name="external" size={14} />}
                      onClick={() => open(d.inspectorUrl!)}
                    />
                  )}
                  <IconButton
                    size="sm"
                    aria-label={t('vcCopyUrl')}
                    icon={<Icon name="copy" size={14} />}
                    onClick={() => {
                      void navigator.clipboard.writeText(`https://${d.url}`);
                      toast(t('vcCopied'));
                    }}
                  />
                  {LIVE.has(d.state) ? (
                    <IconButton
                      size="sm"
                      aria-label={t('vcCancel')}
                      icon={<Icon name="stop" size={14} />}
                      onClick={async () => {
                        if (!(await confirmDialog(t('vcCancelConfirm'), { danger: true }))) return;
                        void act('cancel', async () => {
                          await api().vercel.cancel(d.id, pick.teamId);
                          await loadDeps();
                        });
                      }}
                    />
                  ) : (
                    <IconButton
                      size="sm"
                      aria-label={t('vcRedeploy')}
                      icon={<Icon name="sync" size={14} />}
                      onClick={async () => {
                        const toProd = d.target === 'production';
                        if (
                          !(await confirmDialog(
                            toProd ? t('vcRedeployProdConfirm') : t('vcRedeployConfirm'),
                            { danger: toProd },
                          ))
                        )
                          return;
                        void act('redeploy', async () => {
                          await api().vercel.redeploy(d.id, pick.teamId, toProd);
                          toast(t('vcRedeployed'));
                          await loadDeps();
                        });
                      }}
                    />
                  )}
                  {d.state === 'READY' && d.id !== prod?.id && (
                    <IconButton
                      size="sm"
                      aria-label={d.target === 'production' ? t('vcRollback') : t('vcPromote')}
                      icon={<Icon name={d.target === 'production' ? 'undo' : 'bolt'} size={14} />}
                      onClick={async () => {
                        const msg =
                          d.target === 'production'
                            ? t('vcRollbackConfirm')
                            : t('vcPromoteConfirm');
                        // Either way it changes what production serves.
                        if (!(await confirmDialog(msg, { danger: true }))) return;
                        void act('promote', async () => {
                          await api().vercel.promote(projectId, d.id, teamId);
                          toast(t('vcPromoted'));
                          await loadDeps();
                        });
                      }}
                    />
                  )}
                  {d.id !== prod?.id && !LIVE.has(d.state) && (
                    <IconButton
                      size="sm"
                      aria-label={t('vcDeleteDeploy')}
                      icon={<Icon name="trash" size={14} />}
                      onClick={async () => {
                        if (
                          !(await confirmDialog(t('vcDeleteDeployConfirm', { url: d.url }), {
                            danger: true,
                          }))
                        )
                          return;
                        void act('delete', async () => {
                          await api().vercel.removeDeployment(d.id, teamId);
                          await loadDeps();
                        });
                      }}
                    />
                  )}
                </span>
              </div>
              {logsFor === d.id && (
                <DeployLog
                  dep={d}
                  teamId={teamId}
                  onClose={() => setLogsFor(null)}
                  onFix={() => fix(d)}
                />
              )}
            </div>
          ))}
          {errFor('cancel', 'redeploy', 'promote', 'delete')}
          {busy && (
            <div className="git-busy">
              <Icon name="clock" size={13} className="spin-slow" /> {busyText(busy)}
            </div>
          )}
        </div>
      )}

      {view === 'env' && (
        <div className="tree git-list">
          <div className="git-gh-hint">{t('vcEnvHint')}</div>
          <div className="git-connect-actions vc-env-actions">
            <Button
              variant="primary"
              start={<Icon name="plus" size={14} />}
              onClick={() =>
                setEnvForm(envForm ? null : { key: '', value: '', targets: [...ENV_TARGETS] })
              }
            >
              {t('vcEnvAdd')}
            </Button>
            <Button
              start={<Icon name="insert" size={14} />}
              title={t('vcImportTitle')}
              onClick={() =>
                setEnvImport(envImport ? null : { text: '', targets: [...ENV_TARGETS] })
              }
            >
              {t('vcImport')}
            </Button>
            {workspace && (
              <Button
                start={<Icon name="download" size={14} />}
                title={t('vcEnvPullTitle')}
                onClick={async () => {
                  if (await confirmDialog(t('vcEnvPullConfirm')))
                    inTerminal(st.cli, 'env pull .env.local');
                }}
              >
                .env.local
              </Button>
            )}
          </div>
          {envForm && (
            <div className="vc-form">
              <Input
                value={envForm.key}
                aria-label={t('phEnvName')}
                placeholder={t('phEnvName')}
                spellCheck={false}
                autoFocus
                onChange={(e) =>
                  setEnvForm({ ...envForm, key: e.target.value.replace(/[^\w]/g, '_') })
                }
              />
              <div className="vc-secret-row">
                <Input
                  type={showValues ? 'text' : 'password'}
                  value={envForm.value}
                  placeholder={t('vcEnvValue')}
                  aria-label={t('vcEnvValue')}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setEnvForm({ ...envForm, value: e.target.value })}
                />
                {eye}
              </div>
              <div className="vc-targets">
                {ENV_TARGETS.map((tg) => (
                  <Checkbox
                    key={tg}
                    label={targetName(tg)}
                    checked={envForm.targets.includes(tg)}
                    onChange={(e) =>
                      setEnvForm({
                        ...envForm,
                        targets: e.target.checked
                          ? [...envForm.targets, tg]
                          : envForm.targets.filter((x) => x !== tg),
                      })
                    }
                  />
                ))}
              </div>
              {errFor('env')}
              <div className="git-connect-actions">
                <Button
                  variant="primary"
                  disabled={
                    !envForm.key.trim() ||
                    !envForm.value ||
                    !envForm.targets.length ||
                    (busy !== null && busy !== 'env')
                  }
                  loading={busy === 'env'}
                  title={!envForm.value ? t('vcEnvValueRequired') : undefined}
                  onClick={saveEnv}
                >
                  {t('vcEnvSave')}
                </Button>
                <Button onClick={() => setEnvForm(null)}>{t('vcEnvCancel')}</Button>
              </div>
            </div>
          )}
          {envImport && (
            <div className="vc-form">
              <div className="vc-secret-row">
                <Textarea
                  value={envImport.text}
                  placeholder={'API_URL=https://…\nSECRET_KEY=…'}
                  aria-label={t('vcImport')}
                  spellCheck={false}
                  autoFocus
                  rows={6}
                  style={showValues ? undefined : HIDDEN_TEXT}
                  onChange={(e) => setEnvImport({ ...envImport, text: e.target.value })}
                />
                {eye}
              </div>
              {!showValues && parseDotenv(envImport.text).length > 0 && (
                <div className="vc-hint">
                  {parseDotenv(envImport.text).map((v) => (
                    <div key={v.key}>
                      <code>
                        {v.key} = {v.value ? MASK : '∅'}
                      </code>
                    </div>
                  ))}
                </div>
              )}
              <div className="vc-targets">
                {ENV_TARGETS.map((tg) => (
                  <Checkbox
                    key={tg}
                    label={targetName(tg)}
                    checked={envImport.targets.includes(tg)}
                    onChange={(e) =>
                      setEnvImport({
                        ...envImport,
                        targets: e.target.checked
                          ? [...envImport.targets, tg]
                          : envImport.targets.filter((x) => x !== tg),
                      })
                    }
                  />
                ))}
              </div>
              <div className="git-connect-actions">
                <Button
                  variant="primary"
                  disabled={
                    !envImport.text.trim() ||
                    !envImport.targets.length ||
                    (busy !== null && busy !== 'env')
                  }
                  loading={busy === 'env'}
                  onClick={importEnv}
                >
                  {t('vcImportRun', { n: parseDotenv(envImport.text).length })}
                </Button>
                {workspace && (
                  <Button
                    start={<Icon name="file" size={14} />}
                    title={t('vcImportReadTitle')}
                    onClick={() => void readLocalEnv()}
                  >
                    .env
                  </Button>
                )}
                <Button onClick={() => setEnvImport(null)}>{t('vcEnvCancel')}</Button>
              </div>
            </div>
          )}
          {info && info.envs.length > 8 && (
            <div className="vc-toolbar">
              <Input
                value={envFilter}
                aria-label={t('vcFilter')}
                placeholder={t('vcFilter')}
                onChange={(e) => setEnvFilter(e.target.value)}
              />
            </div>
          )}
          {infoErr && (
            <PanelState
              kind="error"
              message={t('svcVercelFailed')}
              detail={infoErr}
              onRetry={loadInfo}
            />
          )}
          {info === null && !infoErr && <PanelState kind="loading" />}
          {info?.envs.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="key" size={20} />}
              title={t('vcNoEnv')}
              action={
                <Button
                  onClick={() => setEnvForm({ key: '', value: '', targets: [...ENV_TARGETS] })}
                >
                  {t('vcEnvAdd')}
                </Button>
              }
            />
          )}
          {shownEnvs.map((e) => (
            <div
              key={e.id}
              className="git-row"
              title={`${e.type}${e.branch ? ` · ${e.branch}` : ''}`}
            >
              <span className="git-icon">
                <Icon name="key" size={13} />
              </span>
              <span className="git-name">{e.key}</span>
              <span className="git-dir vc-right">{e.targets.join(' · ')}</span>
              <span className="git-row-actions">
                <IconButton
                  size="sm"
                  aria-label={t('vcEnvEdit')}
                  icon={<Icon name="edit" size={13} />}
                  onClick={() => setEnvForm({ key: e.key, value: '', targets: e.targets })}
                />
                <IconButton
                  size="sm"
                  aria-label={t('vcEnvDelete')}
                  icon={<Icon name="trash" size={13} />}
                  onClick={async () => {
                    if (
                      !(await confirmDialog(t('vcEnvDeleteConfirm', { key: e.key }), {
                        danger: true,
                      }))
                    )
                      return;
                    void act('env', async () => {
                      await api().vercel.deleteEnv(projectId, teamId, e.id);
                      loadInfo();
                    });
                  }}
                />
              </span>
            </div>
          ))}
          {!envForm && errFor('env')}
          {dashboard && (
            <Button
              variant="ghost"
              size="sm"
              className="git-fetch"
              onClick={() => open(`${dashboard}/settings/environment-variables`)}
            >
              {t('vcEditEnv')}
            </Button>
          )}
        </div>
      )}

      {view === 'domains' && (
        <div className="tree git-list">
          <div className="vc-toolbar vc-domain-add">
            <Input
              aria-label={t('vcDomainNewLabel')}
              value={newDomain}
              placeholder={t('vcDomainPh')}
              spellCheck={false}
              onChange={(e) => setNewDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addDomain();
              }}
            />
            <IconButton
              variant="primary"
              aria-label={t('vcDomainAddBtn')}
              icon={<Icon name="plus" size={14} />}
              disabled={!newDomain.trim() || (busy !== null && busy !== 'domain')}
              loading={busy === 'domain'}
              onClick={addDomain}
            />
          </div>
          {errFor('domain', 'verify')}
          {infoErr && (
            <PanelState
              kind="error"
              message={t('svcVercelFailed')}
              detail={infoErr}
              onRetry={loadInfo}
            />
          )}
          {info === null && !infoErr && <PanelState kind="loading" />}
          {info?.domains.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="globe" size={20} />}
              title={t('vcNoDomains')}
            />
          )}
          {info?.domains.map((d) => (
            <div
              key={d.name}
              className="git-row"
              title={d.verified ? d.name : t('vcUnverified')}
              {...pressable(() => open(`https://${d.name}`))}
            >
              <span className={`git-icon ${d.verified ? 'added' : 'modified'}`}>●</span>
              <span className="git-name">{d.name}</span>
              <span className="git-dir">
                {d.redirect ? `→ ${d.redirect}` : d.branch ? d.branch : ''}
              </span>
              <span className="git-dir vc-right">
                {d.verified ? t('vcVerified') : t('vcPending')}
              </span>
              <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
                {!d.verified && (
                  <IconButton
                    size="sm"
                    aria-label={t('vcVerify')}
                    icon={<Icon name="refresh" size={13} />}
                    onClick={() =>
                      void act('verify', async () => {
                        const ok = await api().vercel.verifyDomain(projectId, teamId, d.name);
                        toast(ok ? t('vcVerifiedNow') : t('vcStillPending'));
                        loadInfo();
                      })
                    }
                  />
                )}
                <IconButton
                  size="sm"
                  aria-label={t('vcCopyUrl')}
                  icon={<Icon name="copy" size={13} />}
                  onClick={() => {
                    void navigator.clipboard.writeText(`https://${d.name}`);
                    toast(t('vcCopied'));
                  }}
                />
                <IconButton
                  size="sm"
                  aria-label={t('vcDomainRemove')}
                  icon={<Icon name="trash" size={13} />}
                  onClick={async () => {
                    if (
                      !(await confirmDialog(t('vcDomainRemoveConfirm', { name: d.name }), {
                        danger: true,
                      }))
                    )
                      return;
                    void act('domain', async () => {
                      await api().vercel.removeDomain(projectId, teamId, d.name);
                      loadInfo();
                    });
                  }}
                />
              </span>
            </div>
          ))}
          {dashboard && (
            <Button
              variant="ghost"
              size="sm"
              className="git-fetch"
              onClick={() => open(`${dashboard}/settings/domains`)}
            >
              {t('vcDomainsDns')}
            </Button>
          )}
        </div>
      )}

      {view === 'settings' && (
        <div className="tree git-list">
          {settingsErr && (
            <PanelState
              kind="error"
              message={t('svcVercelFailed')}
              detail={settingsErr}
              onRetry={() => setSettingsTry((n) => n + 1)}
            />
          )}
          {!settingsDraft && !settingsErr && <PanelState kind="loading" label={t('vcLoading')} />}
          {settingsDraft && (
            <div className="vc-form vc-settings">
              <div className="git-gh-hint">{t('vcSettingsHint')}</div>
              {SETTING_FIELDS.map((f) => (
                <Field key={f.key} label={f.label()}>
                  <Input
                    value={settingsDraft[f.key] ?? ''}
                    placeholder={f.ph}
                    spellCheck={false}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, [f.key]: e.target.value })
                    }
                  />
                </Field>
              ))}
              <Field label="Node.js">
                <Select
                  value={settingsDraft.nodeVersion ?? ''}
                  onChange={(e) =>
                    setSettingsDraft({ ...settingsDraft, nodeVersion: e.target.value || null })
                  }
                  options={[
                    ...(settingsDraft.nodeVersion ? [] : [{ value: '', label: '—' }]),
                    ...[
                      ...new Set([
                        ...NODE_VERSIONS,
                        ...(settingsDraft.nodeVersion ? [settingsDraft.nodeVersion] : []),
                      ]),
                    ].map((v) => ({ value: v, label: v })),
                  ]}
                />
              </Field>
              {errFor('settings')}
              <div className="git-connect-actions">
                <Button
                  variant="primary"
                  disabled={!settingsChanged || (busy !== null && busy !== 'settings')}
                  loading={busy === 'settings'}
                  onClick={saveSettings}
                >
                  {t('vcEnvSave')}
                </Button>
                {settingsChanged && (
                  <Button onClick={() => setSettingsDraft(settings)}>{t('vcEnvCancel')}</Button>
                )}
              </div>
              <div className="git-gh-hint">{t('vcSettingsRedeploy')}</div>
            </div>
          )}
          {dashboard && (
            <Button
              variant="ghost"
              size="sm"
              className="git-fetch"
              onClick={() => open(`${dashboard}/settings`)}
            >
              {t('vcAllSettings')}
            </Button>
          )}
        </div>
      )}

      {busy && view !== 'deploys' && (
        <div className="git-busy">
          <Icon name="clock" size={13} className="spin-slow" /> {busyText(busy)}
        </div>
      )}
    </div>
  );
}
