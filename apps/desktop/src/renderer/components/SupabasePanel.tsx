import { AccountSwitch } from './AccountSwitch';
import { Icon } from './Icon';
import { useCallback, useEffect, useState } from 'react';
import type {
  SupabaseApiInfo,
  SupabaseAuthConfig,
  SupabaseBackupsView,
  SupabaseEmailConfig,
  SupabaseEmailKind,
  SupabaseSmtpConfig,
  SupabaseBucketView,
  SupabaseColumnView,
  SupabaseFunctionView,
  SupabaseMigrationView,
  SupabaseHealthView,
  SupabaseProjectView,
  SupabaseQueryResult,
  SupabaseStatus,
  SupabaseTableView,
  SupabaseUserView,
} from '../../shared/api';
import { confirmDialog } from '../confirm';
import { pressable, useRovingGroup } from '../a11y';
import { t } from '../i18n';
import { api, askText, setState, toast, useStore } from '../store';
import { openLink } from '../links';
import { isWriteSql, sqlExcerpt } from '../sqlSafety';
import { runInTerminal } from './Terminal';
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  Select,
  Tabs,
  Textarea,
} from '../ui';
import { tcap } from '../tableStrings';

const errText = (e: unknown) =>
  String((e as Error).message ?? e).replace(/^Error invoking[^:]*: (Error: )?/, '');

/** Project chosen by hand for a folder that has no supabase/.temp/project-ref. */
const PICK_KEY = 'zinarix.supabaseProject:';
const DASH = 'https://supabase.com/dashboard';

const open = (url: string) => openLink(url);

/** Last queries run from the SQL tab (shared by every project). */
const HISTORY_KEY = 'zinarix.supabaseSqlHistory';
const HISTORY_MAX = 20;

function loadHistory(): string[] {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as unknown;
    return Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Ready-made queries for the SQL tab. */
const SNIPPETS: { label: string; sql: string }[] = [
  {
    label: 'sbSnipSize',
    sql: `select relname as tabla, pg_size_pretty(pg_total_relation_size(c.oid)) as tamano, n_live_tup as filas
from pg_class c join pg_stat_user_tables s on s.relid = c.oid
order by pg_total_relation_size(c.oid) desc;`,
  },
  {
    label: 'sbSnipPolicies',
    sql: `select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies order by schemaname, tablename;`,
  },
  {
    label: 'sbSnipNoRls',
    sql: `select n.nspname as schema, c.relname as tabla
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname = 'public' and not c.relrowsecurity;`,
  },
  {
    label: 'sbSnipConnections',
    sql: `select usename, application_name, state, count(*)
from pg_stat_activity group by 1, 2, 3 order by 4 desc;`,
  },
  {
    label: 'sbSnipSlow',
    sql: `select round(mean_exec_time::numeric, 1) as ms_media, calls, left(query, 120) as consulta
from extensions.pg_stat_statements order by mean_exec_time desc limit 20;`,
  },
  {
    label: 'sbSnipExtensions',
    sql: `select name, installed_version, default_version from pg_available_extensions
order by installed_version is null, name;`,
  },
  {
    label: 'sbSnipCron',
    sql: `select jobid, schedule, command, active from cron.job order by jobid;`,
  },
];

const csvCell = (v: string | null) =>
  v === null ? '' : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

function toCsv(r: SupabaseQueryResult): string {
  return [r.columns, ...r.rows].map((row) => row.map(csvCell).join(',')).join('\n');
}

function copy(text: string, msg = t('vcCopied')) {
  void navigator.clipboard.writeText(text);
  toast(msg);
}

/** Text of the busy indicator for each `act()` label (falls back to a generic "Working…"). */
const BUSY_LABEL: Record<string, () => string> = {
  sql: () => t('sbBusySql'),
  preview: () => t('sbBusyLoading'),
  columns: () => t('sbBusyLoading'),
  files: () => t('sbBusyLoading'),
  recheck: () => t('sbBusyChecking'),
  delete: () => t('sbBusyDeleting'),
  secret: () => t('sbBusySaving'),
  auth: () => t('sbBusySaving'),
  rls: () => t('sbBusySaving'),
  mail: () => t('sbBusySending'),
  restore: () => t('sbBusyRestoring'),
  pause: () => t('sbBusyPausing'),
};

const TEMPLATE_LABEL: Record<SupabaseEmailKind, () => string> = {
  confirmation: () => t('sbTplConfirmation'),
  invite: () => t('sbTplInvite'),
  magic_link: () => t('sbTplMagic'),
  recovery: () => t('sbTplRecovery'),
  email_change: () => t('sbTplEmailChange'),
  reauthentication: () => t('sbTplReauth'),
};

function inTerminal(cli: boolean, args: string) {
  setState({ panelOpen: true });
  setTimeout(() => void runInTerminal(`${cli ? 'supabase' : 'npx supabase'} ${args}`), 300);
}

function statusClass(s: string): string {
  if (s === 'ACTIVE_HEALTHY') return 'added';
  if (s === 'INACTIVE' || s === 'PAUSED') return 'git-dir';
  if (s.includes('UNHEALTHY') || s.includes('FAILED')) return 'deleted';
  return 'modified';
}

function statusLabel(s: string): string {
  const map: Record<string, string> = {
    ACTIVE_HEALTHY: t('sbActive'),
    INACTIVE: t('sbPaused'),
    PAUSED: t('sbPaused'),
    COMING_UP: t('sbStarting'),
    RESTORING: t('sbStarting'),
    PAUSING: t('sbPausing'),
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

/** The message of an action that failed, drawn beside what failed (the toast goes away). */
function ActError({ msg }: { msg: string }) {
  return (
    <div className="sb-act-err" role="alert">
      <Icon name="warning" size={13} /> {msg}
    </div>
  );
}

/** Query result as a small scrollable grid. */
function Grid({ r }: { r: SupabaseQueryResult }) {
  if (!r.columns.length) return <PanelState kind="empty" title={t('sbNoRows', { ms: r.ms })} />;
  return (
    <>
      <div className="sb-grid">
        <table>
          <caption className="ui-sr-only">{tcap('queryResult', { n: r.total })}</caption>
          <thead>
            <tr>
              {r.columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j} className={v === null ? 'null' : ''} title={v ?? 'NULL'}>
                    {v ?? 'NULL'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="git-commit-meta sb-grid-meta">
        {r.total > r.rows.length
          ? t('sbRowsOf', { n: r.rows.length, total: r.total, ms: r.ms })
          : t('sbRows', { n: r.total, ms: r.ms })}
        {r.rows.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => copy(toCsv(r), t('sbCsvCopied'))}>
            {t('sbCopyCsv')}
          </Button>
        )}
      </div>
    </>
  );
}

export function SupabasePanel() {
  // A new body per account: switching leaves nothing of the previous one on screen.
  const [gen, setGen] = useState(0);
  return <SupabaseBody key={gen} reset={() => setGen((g) => g + 1)} />;
}

function SupabaseBody({ reset }: { reset: () => void }) {
  const subtabKeys = useRovingGroup('toolbar');
  const workspace = useStore((s) => s.workspace);
  const root = workspace?.root;
  const [st, setSt] = useState<SupabaseStatus | null>(null);
  // A status or project-list call that failed: shown as an error with a retry, never as "empty".
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [projectsErr, setProjectsErr] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [ref, setRef] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  const [projects, setProjects] = useState<SupabaseProjectView[] | null>(null);
  const [org, setOrg] = useState('');
  const [filter, setFilter] = useState('');
  const [health, setHealth] = useState<SupabaseHealthView[]>([]);
  const [view, setView] = useState<
    'tables' | 'sql' | 'auth' | 'email' | 'functions' | 'secrets' | 'storage' | 'migrations' | 'api'
  >('tables');
  const [tables, setTables] = useState<SupabaseTableView[] | null>(null);
  const [tableFilter, setTableFilter] = useState('');
  const [preview, setPreview] = useState<{
    key: string;
    mode: 'rows' | 'columns';
    page: number;
    r?: SupabaseQueryResult;
    cols?: SupabaseColumnView[];
  } | null>(null);
  const [history, setHistory] = useState<string[]>(loadHistory);
  const [users, setUsers] = useState<{ n: number; list: SupabaseUserView[] } | null>(null);
  const [migrations, setMigrations] = useState<SupabaseMigrationView[] | null>(null);
  const [apiInfo, setApiInfo] = useState<SupabaseApiInfo | null>(null);
  const [files, setFiles] = useState<{ bucket: string; r: SupabaseQueryResult } | null>(null);
  const [sql, setSql] = useState('select now();');
  const [result, setResult] = useState<SupabaseQueryResult | null>(null);
  const [fns, setFns] = useState<SupabaseFunctionView[] | null>(null);
  const [buckets, setBuckets] = useState<SupabaseBucketView[] | null>(null);
  const [secrets, setSecrets] = useState<string[] | null>(null);
  const [secretForm, setSecretForm] = useState<{ name: string; value: string } | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [userFilter, setUserFilter] = useState('');
  const [authCfg, setAuthCfg] = useState<SupabaseAuthConfig | null>(null);
  const [authDraft, setAuthDraft] = useState<SupabaseAuthConfig | null>(null);
  const [backups, setBackups] = useState<SupabaseBackupsView | null>(null);
  const [emailCfg, setEmailCfg] = useState<SupabaseEmailConfig | null>(null);
  const [smtpDraft, setSmtpDraft] = useState<
    (SupabaseSmtpConfig & { on: boolean; rate: string }) | null
  >(null);
  const [tplKind, setTplKind] = useState<SupabaseEmailKind>('confirmation');
  const [tplDraft, setTplDraft] = useState<{ subject: string; content: string } | null>(null);
  const [mailTo, setMailTo] = useState({ email: '', redirect: '' });
  // The last action that failed, shown in place until the next one (the toast alone goes away).
  const [actErr, setActErr] = useState<{ label: string; target?: string; msg: string } | null>(
    null,
  );
  // The selected tab could not load: an error with "Retry", never an endless "loading".
  const [tabErr, setTabErr] = useState<string | null>(null);

  const act = async (label: string, fn: () => Promise<unknown>, target?: string) => {
    setBusy(label);
    setActErr(null);
    try {
      await fn();
    } catch (e) {
      toast(errText(e));
      setActErr({ label, target, msg: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const loadStatus = useCallback(() => {
    setStatusErr(null);
    return api()
      .supabase.status()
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

  // Project of the open folder: the `supabase link` file first, then a project picked here.
  useEffect(() => {
    setRef(null);
    setLinked(false);
    if (!st?.connected) return;
    void api()
      .supabase.linked()
      .then((l) => {
        if (l) {
          setLinked(true);
          setRef(l);
          return;
        }
        const saved = root && localStorage.getItem(PICK_KEY + root);
        if (saved) setRef(saved);
      });
  }, [st?.connected, root]);

  // The projects list gives name, region and status (also of the chosen one).
  const loadProjects = useCallback(() => {
    if (!st?.connected) return;
    void api()
      .supabase.projects()
      .then((p) => {
        setProjects(p);
        setProjectsErr(null);
      })
      .catch((e: unknown) => {
        toast(errText(e));
        setProjectsErr(errText(e));
      });
  }, [st?.connected]);
  useEffect(loadProjects, [loadProjects]);

  const project = projects?.find((p) => p.ref === ref) ?? null;
  const paused = project ? project.status !== 'ACTIVE_HEALTHY' : false;

  const loadTab = useCallback(async () => {
    if (!ref) return;
    setTabErr(null);
    try {
      if (view === 'tables') setTables(await api().supabase.tables(ref));
      else if (view === 'functions') setFns(await api().supabase.functions(ref));
      else if (view === 'storage') setBuckets(await api().supabase.buckets(ref));
      else if (view === 'auth') {
        const [n, list] = await Promise.all([
          api().supabase.userCount(ref),
          api().supabase.users(ref),
        ]);
        setUsers({ n, list });
      } else if (view === 'email') setEmailCfg(await api().supabase.emailConfig(ref));
      else if (view === 'secrets') setSecrets(await api().supabase.secrets(ref));
      else if (view === 'migrations') {
        setMigrations(await api().supabase.migrations(ref));
        setBackups(
          await api()
            .supabase.backups(ref)
            .catch(() => null),
        );
      } else if (view === 'api') setApiInfo(await api().supabase.apiInfo(ref));
    } catch (e) {
      toast(errText(e));
      setTabErr(errText(e));
    }
  }, [ref, view]);

  useEffect(() => {
    setTables(null);
    setFns(null);
    setBuckets(null);
    setUsers(null);
    setMigrations(null);
    setBackups(null);
    setSecrets(null);
    setAuthCfg(null);
    setAuthDraft(null);
    setEmailCfg(null);
    setSmtpDraft(null);
    setTplDraft(null);
    setApiInfo(null);
    setFiles(null);
    setPreview(null);
    setResult(null);
    setHealth([]);
    setActErr(null);
    if (!ref) return;
    void api()
      .supabase.health(ref)
      .then(setHealth)
      .catch(() => setHealth([]));
  }, [ref]);

  useEffect(() => {
    if (!paused) void loadTab();
  }, [loadTab, paused]);

  // While the project starts or pauses, its status refreshes by itself.
  const changing = project ? !['ACTIVE_HEALTHY', 'INACTIVE'].includes(project.status) : false;
  useEffect(() => {
    if (!changing) return;
    const h = setInterval(loadProjects, 8000);
    return () => clearInterval(h);
  }, [changing, loadProjects]);

  const choose = (p: SupabaseProjectView) => {
    if (root) localStorage.setItem(PICK_KEY + root, p.ref);
    setRef(p.ref);
  };

  const unpick = () => {
    if (root) localStorage.removeItem(PICK_KEY + root);
    setRef(null);
  };

  const runSql = async () => {
    if (!ref || !sql.trim() || busy) return;
    const write = isWriteSql(sql);
    if (
      write &&
      !(await confirmDialog(`${t('sbWriteConfirm')}\n\n${sqlExcerpt(sql)}`, { danger: true }))
    )
      return;
    const q = sql.trim();
    void act('sql', async () => {
      setResult(await api().supabase.query(ref, q));
      // Writes are not kept: the history is stored in plain text and is easy to re-run by mistake.
      if (write) return;
      const next = [q, ...history.filter((h) => h !== q)].slice(0, HISTORY_MAX);
      setHistory(next);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    });
  };

  const clearHistory = async () => {
    if (!(await confirmDialog(t('sbHistoryClearConfirm'), { danger: true }))) return;
    setHistory([]);
    localStorage.removeItem(HISTORY_KEY);
  };

  /** Opens a table's rows or structure under its row (clicking the open one closes it). */
  const showTable = (tb: SupabaseTableView, mode: 'rows' | 'columns', page = 0) => {
    if (!ref) return;
    const key = `${tb.schema}.${tb.name}`;
    void act(
      mode === 'rows' ? 'preview' : 'columns',
      async () =>
        setPreview(
          mode === 'rows'
            ? { key, mode, page, r: await api().supabase.preview(ref, tb.schema, tb.name, page) }
            : {
                key,
                mode,
                page: 0,
                cols: await api().supabase.columns(ref, tb.schema, tb.name),
              },
        ),
      key,
    );
  };

  /** Opens the SQL tab with an INSERT for the table's columns (defaults left out). */
  const insertTemplate = (tb: SupabaseTableView) => {
    if (!ref) return;
    void act(
      'columns',
      async () => {
        const cols = (await api().supabase.columns(ref, tb.schema, tb.name)).filter(
          (c) => !c.default,
        );
        const names = cols.map((c) => `"${c.name}"`).join(', ');
        const values = cols.map((c) => (c.nullable ? 'null' : `/* ${c.type} */ ''`)).join(', ');
        toSql(
          cols.length
            ? `insert into "${tb.schema}"."${tb.name}" (${names})\nvalues (${values})\nreturning *;`
            : `insert into "${tb.schema}"."${tb.name}" default values returning *;`,
        );
      },
      `${tb.schema}.${tb.name}`,
    );
  };

  const loadAuthConfig = () => {
    if (!ref) return;
    if (authDraft) {
      setAuthDraft(null);
      return;
    }
    void act('auth', async () => {
      const c = await api().supabase.authConfig(ref);
      setAuthCfg(c);
      setAuthDraft(c);
    });
  };

  const saveAuthConfig = async () => {
    if (!ref || !authDraft) return;
    const c = authDraft;
    if (
      c.disableSignup &&
      !authCfg?.disableSignup &&
      !(await confirmDialog(t('sbAuthSignupConfirm')))
    )
      return;
    void act('auth', async () => {
      await api().supabase.setAuthConfig(ref, c);
      const fresh = await api().supabase.authConfig(ref);
      setAuthCfg(fresh);
      setAuthDraft(fresh);
      toast(t('vcSettingsSaved'));
    });
  };

  const sendEmail = async (
    kind: 'invite' | 'magiclink' | 'recovery',
    email: string,
    redirect = '',
    target = 'send',
  ) => {
    if (!ref || !email.trim()) return;
    if (kind === 'invite' && !(await confirmDialog(t('sbMailInviteConfirm', { email })))) return;
    void act(
      'mail',
      async () => {
        await api().supabase.sendEmail(ref, kind, email.trim(), redirect);
        toast(t('sbMailSent', { email: email.trim() }));
      },
      target,
    );
  };

  const editSmtp = () => {
    if (!emailCfg) return;
    if (smtpDraft) {
      setSmtpDraft(null);
      return;
    }
    const c = emailCfg.smtp;
    setSmtpDraft({
      on: !!c,
      host: c?.host ?? '',
      port: c?.port || '587',
      user: c?.user ?? '',
      pass: '',
      senderEmail: c?.senderEmail ?? '',
      senderName: c?.senderName ?? '',
      rate: emailCfg.rateLimit ? String(emailCfg.rateLimit) : '',
    });
  };

  const saveSmtp = async () => {
    if (!ref || !smtpDraft) return;
    const { on, rate, ...d } = smtpDraft;
    const smtp = {
      ...d,
      host: d.host.trim(),
      user: d.user.trim(),
      senderEmail: d.senderEmail.trim(),
      senderName: d.senderName.trim(),
    };
    if (!on && emailCfg?.smtp && !(await confirmDialog(t('sbSmtpOffConfirm'), { danger: true })))
      return;
    void act(
      'mail',
      async () => {
        await api().supabase.setSmtp(ref, on ? smtp : null, on && rate ? Number(rate) : null);
        setEmailCfg(await api().supabase.emailConfig(ref));
        setSmtpDraft(null);
        toast(t('vcSettingsSaved'));
      },
      'smtp',
    );
  };

  const saveTemplate = () => {
    if (!ref || !tplDraft) return;
    const d = tplDraft;
    void act(
      'mail',
      async () => {
        await api().supabase.setEmailTemplate(ref, tplKind, d.subject, d.content);
        setEmailCfg(await api().supabase.emailConfig(ref));
        setTplDraft(null);
        toast(t('vcSettingsSaved'));
      },
      'template',
    );
  };

  const saveSecret = () => {
    if (!ref || !secretForm?.name.trim()) return;
    const f = secretForm;
    void act(
      'secret',
      async () => {
        await api().supabase.setSecret(ref, f.name.trim(), f.value);
        setSecretForm(null);
        toast(t('vcEnvSaved', { key: f.name.trim() }));
        setSecrets(await api().supabase.secrets(ref));
      },
      'form',
    );
  };

  const toggleRls = async (tb: SupabaseTableView) => {
    if (!ref) return;
    const key = `${tb.schema}.${tb.name}`;
    if (
      !(await confirmDialog(tb.rls ? t('sbRlsOffConfirm', { key }) : t('sbRlsOnConfirm', { key }), {
        danger: true,
      }))
    )
      return;
    void act(
      'rls',
      async () => {
        await api().supabase.setRls(ref, tb.schema, tb.name, !tb.rls);
        setTables(await api().supabase.tables(ref));
      },
      key,
    );
  };

  const toSql = (text: string) => {
    setSql(text);
    setResult(null);
    setView('sql');
  };

  /** The failure of one of these actions (on this target, when given), drawn in place. */
  const errFor = (labels: string[], target?: string) =>
    actErr &&
    labels.includes(actErr.label) &&
    (target === undefined || actErr.target === target) ? (
      <ActError msg={actErr.msg} />
    ) : null;

  const title = (
    <div className="sidebar-title">
      <span className="panel-title">Supabase</span>
      <span className="sidebar-actions">
        {ref && (
          <IconButton
            aria-label={t('gitRefresh')}
            icon={<Icon name="refresh" size={15} />}
            onClick={() => {
              loadProjects();
              void loadTab();
            }}
          />
        )}
        {st?.connected && (
          <IconButton
            aria-label="supabase.com"
            icon={<Icon name="external" size={15} />}
            onClick={() => open(ref ? `${DASH}/project/${ref}` : `${DASH}/projects`)}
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
          message={t('svcSupabaseFailed')}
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
        <PanelState kind="loading" label={t('sbLoading')} />
      </div>
    );
  }

  const account = (
    <>
      <AccountSwitch
        icon={<Icon name="supabase" size={12} />}
        label={
          st.orgs.map((o) => o.name).join(', ') ||
          st.accounts.find((a) => a.id === st.active)?.label ||
          'Supabase'
        }
        title={st.source === 'cli' ? t('sbFromCli') : t('vcFromApp')}
        accounts={st.accounts}
        active={st.active}
        busy={busy !== null}
        onUse={(id) =>
          void act('use', async () => {
            await api().supabase.useAccount(id);
            reset();
          })
        }
        onAdd={() => setAdding(true)}
        onLogout={
          st.source === 'app'
            ? async () => {
                if (await confirmDialog(t('sbLogoutConfirm'), { danger: true }))
                  void act('logout', async () => {
                    await api().supabase.logout();
                    reset();
                  });
              }
            : undefined
        }
      />
      {errFor(['use', 'logout'])}
    </>
  );

  if (!adding && !st.connected && st.offline) {
    return (
      <div className="explorer">
        {title}
        {st.accounts.length > 1 && account}
        <div className="sidebar-empty vc-connect">
          <p>{t('svcOffline', { name: 'Supabase' })}</p>
          <p className="vc-hint">{st.offline}</p>
          <Button
            variant="primary"
            loading={busy === 'recheck'}
            disabled={busy !== null && busy !== 'recheck'}
            onClick={() => void act('recheck', async () => setSt(await api().supabase.status()))}
          >
            {t('svcRetry')}
          </Button>
          {errFor(['recheck'])}
        </div>
      </div>
    );
  }

  if (!st.connected || adding) {
    const connect = () =>
      void act('token', async () => {
        await api().supabase.setToken(token);
        setToken('');
        reset();
      });
    return (
      <div className="explorer">
        {title}
        {!adding && st.accounts.length > 1 && account}
        <div className="sidebar-empty vc-connect">
          <p>{adding ? t('acctAddIntro') : st.source ? t('sbTokenRejected') : t('sbIntro')}</p>
          <Field
            label={t('sbTokenLabel')}
            error={actErr?.label === 'token' ? actErr.msg : undefined}
          >
            <Input
              type="password"
              value={token}
              placeholder="sbp_…"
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
          <Button variant="ghost" onClick={() => open(`${DASH}/account/tokens`)}>
            {t('vcCreateToken')}
          </Button>
          {!adding && (
            <>
              <p className="vc-hint">{st.cli ? t('sbCliHint') : t('sbCliMissing')}</p>
              <Button onClick={() => inTerminal(st.cli, 'login')}>{t('sbCliLogin')}</Button>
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
  if (!ref) {
    const shown = (projects ?? []).filter(
      (p) => (!org || p.orgId === org) && p.name.toLowerCase().includes(filter.toLowerCase()),
    );
    return (
      <div className="explorer">
        {title}
        {account}
        <div className="git-connect">
          <div className="git-connect-title">
            <Icon name="supabase" size={15} /> {workspace ? t('sbNotLinked') : t('vcNoFolder')}
          </div>
          <div className="git-connect-actions">
            <Button variant="primary" onClick={() => open(`${DASH}/new`)}>
              {t('sbNewProject')}
            </Button>
            {workspace && <Button onClick={() => inTerminal(st.cli, 'link')}>{t('sbLink')}</Button>}
          </div>
        </div>
        <div className="vc-toolbar">
          {st.orgs.length > 1 && (
            <Select
              aria-label={t('sbOrg')}
              value={org}
              onChange={(e) => setOrg(e.target.value)}
              options={[
                { value: '', label: t('sbAllOrgs') },
                ...st.orgs.map((o) => ({ value: o.id, label: o.name })),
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
          {projectsErr && !projects && (
            <PanelState
              kind="error"
              message={t('svcSupabaseFailed')}
              detail={projectsErr}
              onRetry={loadProjects}
            />
          )}
          {projects === null && !projectsErr && <PanelState kind="loading" />}
          {projects?.length === 0 && (
            <PanelState
              kind="empty"
              icon={<Icon name="supabase" size={20} />}
              title={t('sbNoProjects')}
              action={
                <Button variant="primary" onClick={() => open(`${DASH}/new`)}>
                  {t('sbNewProject')}
                </Button>
              }
            />
          )}
          {shown.map((p) => (
            <div
              key={p.ref}
              className="git-row"
              title={`${p.ref} · ${p.region}`}
              {...pressable(() => choose(p))}
            >
              <span className={`git-icon ${statusClass(p.status)}`}>●</span>
              <span className="git-name">{p.name}</span>
              <span className="git-dir">{p.region}</span>
              <span className="git-dir vc-right">{statusLabel(p.status)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const dash = `${DASH}/project/${ref}`;
  const shownTables = (tables ?? []).filter((x) =>
    `${x.schema}.${x.name}`.toLowerCase().includes(tableFilter.toLowerCase()),
  );
  const schemas = [...new Set(shownTables.map((x) => x.schema))];

  const newMigration = async () => {
    const name = await askText(t('sbNewMigrationPrompt'), '');
    if (!name?.trim()) return;
    inTerminal(st.cli, `migration new ${name.trim().replace(/[^\w-]+/g, '_')}`);
  };

  const tabs: { value: typeof view; label: string; badge?: number }[] = [
    { value: 'tables', label: t('sbTables'), badge: tables?.length },
    { value: 'sql', label: 'SQL' },
    { value: 'auth', label: 'Auth', badge: users?.n },
    { value: 'email', label: 'Email' },
    { value: 'functions', label: t('sbFunctions') },
    { value: 'secrets', label: t('sbSecrets'), badge: secrets?.length },
    { value: 'storage', label: 'Storage' },
    { value: 'migrations', label: t('sbMigrations') },
    { value: 'api', label: 'API' },
  ];

  return (
    <div className="explorer git-panel">
      {title}
      {account}
      <div className="vc-project">
        <div className="vc-project-name">
          <strong>
            <Icon name="supabase" size={13} /> {project?.name ?? ref}
          </strong>
          {project && (
            <span className={`git-ref ${statusClass(project.status)}`}>
              {statusLabel(project.status)}
            </span>
          )}
          <span className="spacer" />
          {!linked && (
            <Button variant="ghost" size="sm" aria-label={t('vcChangeTitle')} onClick={unpick}>
              {t('vcChange')}
            </Button>
          )}
        </div>
        <div className="git-commit-meta">
          <code>{ref}</code>
          {project && ` · ${project.region}`}
          {project?.dbVersion && ` · Postgres ${project.dbVersion}`}
        </div>
        {health.length > 0 && (
          <div className="sb-health">
            {health.map((h) => (
              <span key={h.name} className={h.healthy ? 'added' : 'deleted'} title={h.status}>
                ● {h.name}
              </span>
            ))}
          </div>
        )}
        <div className="git-connect-actions vc-actions">
          {project?.status === 'INACTIVE' ? (
            <Button
              variant="primary"
              start={<Icon name="play" size={14} />}
              loading={busy === 'restore'}
              onClick={() =>
                void act('restore', async () => {
                  await api().supabase.restore(ref);
                  toast(t('sbRestoring'));
                  loadProjects();
                })
              }
            >
              {t('sbRestore')}
            </Button>
          ) : (
            <>
              <Button
                variant="primary"
                start={<Icon name="push" size={14} />}
                disabled={!workspace}
                title={t('sbPushTitle')}
                onClick={async () => {
                  if (await confirmDialog(t('sbPushConfirm'))) inTerminal(st.cli, 'db push');
                }}
              >
                {t('sbPush')}
              </Button>
              <Button
                start={<Icon name="code" size={14} />}
                disabled={!workspace}
                title={t('sbTypesTitle')}
                onClick={() =>
                  inTerminal(
                    st.cli,
                    `gen types typescript --project-id ${ref} --schema public > database.types.ts`,
                  )
                }
              >
                {t('sbTypes')}
              </Button>
            </>
          )}
          {workspace && project?.status === 'ACTIVE_HEALTHY' && (
            <IconButton
              variant="secondary"
              aria-label={t('sbNewMigrationTitle')}
              icon={<Icon name="filePlus" size={14} />}
              onClick={newMigration}
            />
          )}
          {project?.status === 'ACTIVE_HEALTHY' && (
            <IconButton
              variant="secondary"
              aria-label={t('sbPause')}
              icon={<Icon name="pause" size={14} />}
              loading={busy === 'pause'}
              onClick={async () => {
                if (!(await confirmDialog(t('sbPauseConfirm'), { danger: true }))) return;
                void act('pause', async () => {
                  await api().supabase.pause(ref);
                  toast(t('sbPausingToast'));
                  loadProjects();
                });
              }}
            />
          )}
          {!linked && workspace && (
            <IconButton
              variant="secondary"
              aria-label={t('sbLinkTitle')}
              icon={<Icon name="link" size={14} />}
              onClick={() => inTerminal(st.cli, `link --project-ref ${ref}`)}
            />
          )}
          <IconButton
            variant="secondary"
            aria-label={t('sbDashboard')}
            icon={<Icon name="external" size={14} />}
            onClick={() => open(dash)}
          />
        </div>
        {errFor(['restore', 'pause'])}
      </div>

      {paused ? (
        <PanelState
          kind="empty"
          icon={<Icon name={project?.status === 'INACTIVE' ? 'pause' : 'clock'} size={20} />}
          title={project?.status === 'INACTIVE' ? t('sbPausedHint') : t('sbStartingHint')}
        />
      ) : (
        <Tabs
          className="sb-tabs"
          label={t('sbTabsLabel')}
          overflow="menu"
          value={view}
          onValueChange={(v) => setView(v as typeof view)}
          items={tabs}
        >
          {tabErr && (
            <PanelState
              kind="error"
              message={t('sbTabFailed')}
              detail={tabErr}
              onRetry={() => void loadTab()}
            />
          )}

          {view === 'tables' && (
            <div className="tree git-list">
              {tables === null && !tabErr && <PanelState kind="loading" label={t('sbLoading')} />}
              {tables?.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="hash" size={20} />}
                  title={t('sbNoTables')}
                  action={
                    <Button onClick={() => open(`${dash}/editor`)}>{t('sbOpenEditor')}</Button>
                  }
                />
              )}
              {tables && tables.length > 8 && (
                <div className="vc-toolbar">
                  <Input
                    aria-label={t('sbFilterTables')}
                    value={tableFilter}
                    placeholder={t('sbFilterTables')}
                    onChange={(e) => setTableFilter(e.target.value)}
                  />
                </div>
              )}
              {schemas.map((schema) => (
                <div key={schema}>
                  <div className="git-group">
                    <span>{schema}</span>
                  </div>
                  {shownTables
                    .filter((x) => x.schema === schema)
                    .map((tb) => {
                      const key = `${tb.schema}.${tb.name}`;
                      return (
                        <div key={key}>
                          <div
                            className={`git-row ${preview?.key === key ? 'on' : ''}`}
                            title={tb.rls ? key : `${key}\n${t('sbNoRlsTitle')}`}
                            {...pressable(() =>
                              preview?.key === key ? setPreview(null) : showTable(tb, 'rows'),
                            )}
                          >
                            <span className="git-icon">
                              <Icon name="hash" size={12} />
                            </span>
                            <span className="git-name">{tb.name}</span>
                            {!tb.rls && <span className="git-ref deleted">{t('sbNoRls')}</span>}
                            <span className="git-dir vc-right">~{tb.rows.toLocaleString()}</span>
                          </div>
                          {errFor(['preview', 'columns', 'rls'], key)}
                          {preview?.key === key && (
                            <>
                              <div
                                className="sb-subtabs"
                                role="toolbar"
                                {...subtabKeys}
                                aria-label={key}
                              >
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  pressed={preview.mode === 'rows'}
                                  onClick={() => showTable(tb, 'rows')}
                                >
                                  {t('sbRowsTab')}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  pressed={preview.mode === 'columns'}
                                  onClick={() => showTable(tb, 'columns')}
                                >
                                  {t('sbColumnsTab')}
                                </Button>
                                <IconButton
                                  size="sm"
                                  aria-label={t('sbInsertTitle')}
                                  icon={<Icon name="plus" size={11} />}
                                  onClick={() => insertTemplate(tb)}
                                />
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={t('sbQueryTitle')}
                                  onClick={() =>
                                    toSql(
                                      `select * from "${tb.schema}"."${tb.name}"\nwhere true\norder by 1 desc\nlimit 100;`,
                                    )
                                  }
                                >
                                  SQL
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className={tb.rls ? '' : 'sb-warn'}
                                  title={tb.rls ? t('sbRlsOff') : undefined}
                                  start={<Icon name={tb.rls ? 'lock' : 'shield'} size={11} />}
                                  onClick={() => toggleRls(tb)}
                                >
                                  {tb.rls ? 'RLS ✓' : t('sbRlsOn')}
                                </Button>
                                <IconButton
                                  size="sm"
                                  aria-label={t('sbOpenEditor')}
                                  icon={<Icon name="external" size={11} />}
                                  onClick={() => open(`${dash}/editor`)}
                                />
                              </div>
                              {preview.r && <Grid r={preview.r} />}
                              {preview.r && (preview.page > 0 || preview.r.total >= 100) && (
                                <div className="git-commit-meta sb-pager">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={preview.page === 0 || busy !== null}
                                    onClick={() => showTable(tb, 'rows', preview.page - 1)}
                                  >
                                    ‹ {t('sbPrev')}
                                  </Button>
                                  <span>{t('sbPage', { n: preview.page + 1 })}</span>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={preview.r.total < 100 || busy !== null}
                                    onClick={() => showTable(tb, 'rows', preview.page + 1)}
                                  >
                                    {t('sbNext')} ›
                                  </Button>
                                </div>
                              )}
                              {preview.cols && (
                                <div className="sb-grid">
                                  <table>
                                    <caption className="ui-sr-only">
                                      {tcap('columns', { table: `${tb.schema}.${tb.name}` })}
                                    </caption>
                                    <thead>
                                      <tr>
                                        <th scope="col">{t('sbColName')}</th>
                                        <th scope="col">{t('sbColType')}</th>
                                        <th scope="col">{t('sbColNullable')}</th>
                                        <th scope="col">{t('sbColDefault')}</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {preview.cols.map((c) => (
                                        <tr key={c.name}>
                                          <td title={c.name}>
                                            {c.pk && (
                                              <>
                                                <Icon name="key" size={11} />{' '}
                                              </>
                                            )}
                                            {c.name}
                                          </td>
                                          <td>{c.type}</td>
                                          <td>{c.nullable ? '✓' : ''}</td>
                                          <td
                                            className={c.default ? '' : 'null'}
                                            title={c.default ?? ''}
                                          >
                                            {c.default ?? '—'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                </div>
              ))}
              {tables && tables.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="git-fetch"
                  onClick={() => open(`${dash}/editor`)}
                >
                  {t('sbOpenEditor')}
                </Button>
              )}
            </div>
          )}

          {view === 'sql' && (
            <div className="tree git-list sb-sql">
              <div className="vc-toolbar sb-sql-tools">
                <Select
                  value=""
                  aria-label={t('sbSnippets')}
                  onChange={(e) => {
                    if (e.target.value) toSql(e.target.value);
                  }}
                  options={[
                    { value: '', label: `${t('sbSnippets')}…` },
                    ...SNIPPETS.map((x) => ({ value: x.sql, label: t(x.label as 'sbSnipSize') })),
                  ]}
                />
                <Select
                  value=""
                  aria-label={t('sbHistory')}
                  disabled={!history.length}
                  onChange={(e) => {
                    if (e.target.value) toSql(e.target.value);
                  }}
                  options={[
                    { value: '', label: `${t('sbHistory')} (${history.length})` },
                    ...history.map((h) => ({
                      value: h,
                      label: h.replace(/\s+/g, ' ').slice(0, 70),
                    })),
                  ]}
                />
                {history.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => void clearHistory()}>
                    {t('sbHistoryClear')}
                  </Button>
                )}
              </div>
              <Textarea
                value={sql}
                aria-label={t('sbSqlLabel')}
                spellCheck={false}
                rows={6}
                placeholder="select * from …"
                onChange={(e) => setSql(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    runSql();
                  }
                }}
              />
              <div className="git-connect-actions">
                <Button
                  variant="primary"
                  start={<Icon name="play" size={14} />}
                  loading={busy === 'sql'}
                  disabled={!sql.trim() || (busy !== null && busy !== 'sql')}
                  onClick={runSql}
                >
                  {t('sbRun')} (Ctrl+Enter)
                </Button>
                {result && (
                  <IconButton
                    variant="secondary"
                    aria-label={t('sbClear')}
                    icon={<Icon name="x" size={14} />}
                    onClick={() => setResult(null)}
                  />
                )}
              </div>
              {errFor(['sql'])}
              {result && <Grid r={result} />}
            </div>
          )}

          {view === 'functions' && (
            <div className="tree git-list">
              {fns === null && !tabErr && <PanelState kind="loading" />}
              {fns?.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="code" size={20} />}
                  title={t('sbNoFunctions')}
                  action={
                    <Button onClick={() => open(`${dash}/functions`)}>{t('sbDashboard')}</Button>
                  }
                />
              )}
              {fns?.map((f) => (
                <div
                  key={f.slug}
                  className="git-row"
                  title={`${f.slug} · v${f.version}`}
                  {...pressable(() => open(`${dash}/functions/${f.slug}`))}
                >
                  <span className={`git-icon ${f.status === 'ACTIVE' ? 'added' : 'modified'}`}>
                    ●
                  </span>
                  <span className="git-name">{f.name}</span>
                  <span className="git-dir">v{f.version}</span>
                  <span className="git-dir vc-right">{ago(f.updated)}</span>
                  <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      size="sm"
                      aria-label={t('sbFnLogs')}
                      icon={<Icon name="scroll" size={13} />}
                      onClick={() => open(`${dash}/functions/${f.slug}/logs`)}
                    />
                    <IconButton
                      size="sm"
                      aria-label={t('sbFnUrl')}
                      icon={<Icon name="copy" size={13} />}
                      onClick={() => copy(`https://${ref}.supabase.co/functions/v1/${f.slug}`)}
                    />
                    {workspace && (
                      <IconButton
                        size="sm"
                        aria-label={t('sbFnDeploy')}
                        icon={<Icon name="push" size={13} />}
                        onClick={() => inTerminal(st.cli, `functions deploy ${f.slug}`)}
                      />
                    )}
                    <IconButton
                      size="sm"
                      aria-label={t('sbFnDelete')}
                      icon={<Icon name="trash" size={13} />}
                      onClick={async () => {
                        if (
                          !(await confirmDialog(t('sbFnDeleteConfirm', { name: f.name }), {
                            danger: true,
                          }))
                        )
                          return;
                        void act('delete', async () => {
                          await api().supabase.deleteFunction(ref, f.slug);
                          setFns(await api().supabase.functions(ref));
                        });
                      }}
                    />
                  </span>
                </div>
              ))}
              {errFor(['delete'])}
              {workspace && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="git-fetch"
                    onClick={() => inTerminal(st.cli, 'functions deploy')}
                  >
                    {t('sbDeployFunctions')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="git-fetch"
                    onClick={async () => {
                      const name = await askText(t('sbFnNewPrompt'), '');
                      if (name?.trim())
                        inTerminal(
                          st.cli,
                          `functions new ${name
                            .trim()
                            .toLowerCase()
                            .replace(/[^a-z0-9-]+/g, '-')}`,
                        );
                    }}
                  >
                    {t('sbFnNew')}
                  </Button>
                </>
              )}
            </div>
          )}

          {view === 'email' && (
            <div className="tree git-list">
              {emailCfg === null && !tabErr && <PanelState kind="loading" label={t('sbLoading')} />}
              {emailCfg && (
                <>
                  <div className="git-connect-actions ml-open-inbox">
                    <Button
                      start={<Icon name="mail" size={14} />}
                      onClick={() => setState({ sidebar: 'mail' })}
                    >
                      {t('mlOpenInbox')}
                    </Button>
                  </div>
                  <div className="git-group">
                    <span>{t('sbMailSend')}</span>
                  </div>
                  <div className="vc-form">
                    <Field label={t('sbMailToLabel')}>
                      <Input
                        type="email"
                        value={mailTo.email}
                        placeholder={t('phPersonEmail')}
                        spellCheck={false}
                        onChange={(e) => setMailTo({ ...mailTo, email: e.target.value })}
                      />
                    </Field>
                    <Field label={t('sbMailRedirect')}>
                      <Input
                        value={mailTo.redirect}
                        spellCheck={false}
                        onChange={(e) => setMailTo({ ...mailTo, redirect: e.target.value })}
                      />
                    </Field>
                    <div className="git-connect-actions">
                      {(
                        [
                          ['invite', t('sbMailInvite')],
                          ['magiclink', t('sbMailMagic')],
                          ['recovery', t('sbMailRecovery')],
                        ] as const
                      ).map(([kind, label]) => (
                        <Button
                          key={kind}
                          variant={kind === 'invite' ? 'primary' : 'secondary'}
                          start={<Icon name="mail" size={14} />}
                          disabled={
                            busy !== null || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mailTo.email.trim())
                          }
                          onClick={() => sendEmail(kind, mailTo.email, mailTo.redirect)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                    {errFor(['mail'], 'send')}
                  </div>

                  <div className="git-group">
                    <span>SMTP</span>
                    <span className="git-dir">
                      {emailCfg.smtp
                        ? `${emailCfg.smtp.host}:${emailCfg.smtp.port}`
                        : t('sbSmtpBuiltIn')}
                    </span>
                  </div>
                  {!emailCfg.smtp && <div className="git-gh-hint">{t('sbSmtpHint')}</div>}
                  {emailCfg.smtp && (
                    <div
                      className="git-row"
                      title={t('sbSmtpSender')}
                      {...pressable(() => copy(emailCfg.smtp!.senderEmail))}
                    >
                      <span className="git-icon added">●</span>
                      <span className="git-name">
                        {emailCfg.smtp.senderName
                          ? `${emailCfg.smtp.senderName} <${emailCfg.smtp.senderEmail}>`
                          : emailCfg.smtp.senderEmail}
                      </span>
                      {emailCfg.rateLimit !== null && (
                        <span className="git-dir vc-right">
                          {t('sbSmtpRateShort', { n: emailCfg.rateLimit })}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="git-connect-actions vc-env-actions">
                    <Button
                      variant={smtpDraft ? 'primary' : 'secondary'}
                      start={<Icon name="settings" size={14} />}
                      onClick={editSmtp}
                    >
                      {t('sbSmtpEdit')}
                    </Button>
                  </div>
                  {smtpDraft && (
                    <div className="vc-form vc-settings">
                      <Checkbox
                        className="vc-check"
                        label={t('sbSmtpOn')}
                        checked={smtpDraft.on}
                        onChange={(e) => setSmtpDraft({ ...smtpDraft, on: e.target.checked })}
                      />
                      {smtpDraft.on && (
                        <>
                          <Field label={t('sbSmtpHost')}>
                            <Input
                              value={smtpDraft.host}
                              placeholder="smtp.resend.com"
                              spellCheck={false}
                              onChange={(e) => setSmtpDraft({ ...smtpDraft, host: e.target.value })}
                            />
                          </Field>
                          <Field label={t('sbSmtpPort')}>
                            <Input
                              value={smtpDraft.port}
                              placeholder="587"
                              inputMode="numeric"
                              onChange={(e) =>
                                setSmtpDraft({
                                  ...smtpDraft,
                                  port: e.target.value.replace(/\D/g, ''),
                                })
                              }
                            />
                          </Field>
                          <Field label={t('sbSmtpUser')}>
                            <Input
                              value={smtpDraft.user}
                              placeholder="resend"
                              spellCheck={false}
                              onChange={(e) => setSmtpDraft({ ...smtpDraft, user: e.target.value })}
                            />
                          </Field>
                          <Field label={t('sbSmtpPass')}>
                            <Input
                              type="password"
                              value={smtpDraft.pass}
                              placeholder={emailCfg.hasPass ? t('sbSmtpPassKeep') : ''}
                              autoComplete="off"
                              onChange={(e) => setSmtpDraft({ ...smtpDraft, pass: e.target.value })}
                            />
                          </Field>
                          <Field label={t('sbSmtpSender')}>
                            <Input
                              type="email"
                              value={smtpDraft.senderEmail}
                              placeholder={t('phNoReplyEmail')}
                              spellCheck={false}
                              onChange={(e) =>
                                setSmtpDraft({ ...smtpDraft, senderEmail: e.target.value })
                              }
                            />
                          </Field>
                          <Field label={t('sbSmtpSenderName')}>
                            <Input
                              value={smtpDraft.senderName}
                              placeholder={t('phAppName')}
                              onChange={(e) =>
                                setSmtpDraft({ ...smtpDraft, senderName: e.target.value })
                              }
                            />
                          </Field>
                          <Field label={t('sbSmtpRate')}>
                            <Input
                              value={smtpDraft.rate}
                              placeholder="30"
                              inputMode="numeric"
                              onChange={(e) =>
                                setSmtpDraft({
                                  ...smtpDraft,
                                  rate: e.target.value.replace(/\D/g, ''),
                                })
                              }
                            />
                          </Field>
                        </>
                      )}
                      {errFor(['mail'], 'smtp')}
                      <div className="git-connect-actions">
                        <Button
                          variant="primary"
                          disabled={
                            busy !== null ||
                            (smtpDraft.on &&
                              (!smtpDraft.host.trim() ||
                                !smtpDraft.port ||
                                !smtpDraft.senderEmail.includes('@') ||
                                (!emailCfg.hasPass && !smtpDraft.pass)))
                          }
                          loading={busy === 'mail'}
                          onClick={saveSmtp}
                        >
                          {t('vcEnvSave')}
                        </Button>
                        <Button onClick={() => setSmtpDraft(null)}>{t('vcEnvCancel')}</Button>
                      </div>
                    </div>
                  )}

                  <div className="git-group">
                    <span>{t('sbMailTemplates')}</span>
                  </div>
                  {(Object.keys(emailCfg.templates) as SupabaseEmailKind[]).map((k) => (
                    <div
                      key={k}
                      className={`git-row${tplDraft && tplKind === k ? ' on' : ''}`}
                      title={t('vcEnvEdit')}
                      {...pressable(() => {
                        if (tplDraft && tplKind === k) {
                          setTplDraft(null);
                          return;
                        }
                        setTplKind(k);
                        setTplDraft({ ...emailCfg.templates[k] });
                      })}
                    >
                      <span className="git-icon">
                        <Icon name="mail" size={13} />
                      </span>
                      <span className="git-name">{TEMPLATE_LABEL[k]()}</span>
                      <span className="git-dir">{emailCfg.templates[k].subject}</span>
                    </div>
                  ))}
                  {tplDraft && (
                    <div className="vc-form vc-settings">
                      <Field label={t('sbMailSubject')}>
                        <Input
                          value={tplDraft.subject}
                          onChange={(e) => setTplDraft({ ...tplDraft, subject: e.target.value })}
                        />
                      </Field>
                      <Field label="HTML" hint={t('sbMailVars')}>
                        <Textarea
                          value={tplDraft.content}
                          spellCheck={false}
                          rows={10}
                          onChange={(e) => setTplDraft({ ...tplDraft, content: e.target.value })}
                        />
                      </Field>
                      {errFor(['mail'], 'template')}
                      <div className="git-connect-actions">
                        <Button
                          variant="primary"
                          disabled={
                            busy !== null ||
                            JSON.stringify(tplDraft) === JSON.stringify(emailCfg.templates[tplKind])
                          }
                          loading={busy === 'mail'}
                          onClick={saveTemplate}
                        >
                          {t('vcEnvSave')}
                        </Button>
                        <Button onClick={() => setTplDraft(null)}>{t('vcEnvCancel')}</Button>
                      </div>
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="git-fetch"
                    onClick={() => open(`${dash}/auth/templates`)}
                  >
                    {t('sbMailDash')}
                  </Button>
                </>
              )}
            </div>
          )}

          {view === 'secrets' && (
            <div className="tree git-list">
              <div className="git-gh-hint">{t('sbSecretsHint')}</div>
              <div className="git-connect-actions vc-env-actions">
                <Button
                  variant="primary"
                  start={<Icon name="plus" size={14} />}
                  onClick={() => setSecretForm(secretForm ? null : { name: '', value: '' })}
                >
                  {t('sbSecretAdd')}
                </Button>
                {workspace && (
                  <Button
                    start={<Icon name="insert" size={14} />}
                    title={t('sbSecretsFileTitle')}
                    onClick={async () => {
                      if (await confirmDialog(t('sbSecretsFileConfirm')))
                        inTerminal(st.cli, 'secrets set --env-file supabase/functions/.env');
                    }}
                  >
                    .env
                  </Button>
                )}
              </div>
              {secretForm && (
                <div className="vc-form">
                  <Input
                    value={secretForm.name}
                    placeholder={t('phSecretName')}
                    aria-label={t('phSecretName')}
                    spellCheck={false}
                    autoFocus
                    onChange={(e) =>
                      setSecretForm({ ...secretForm, name: e.target.value.replace(/[^\w]/g, '_') })
                    }
                  />
                  <div className="sb-secret-value">
                    <Input
                      type={showSecret ? 'text' : 'password'}
                      value={secretForm.value}
                      placeholder={t('vcEnvValue')}
                      aria-label={t('vcEnvValue')}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => setSecretForm({ ...secretForm, value: e.target.value })}
                    />
                    <IconButton
                      variant="secondary"
                      aria-label={showSecret ? t('uiSecretHide') : t('uiSecretShow')}
                      pressed={showSecret}
                      icon={<Icon name={showSecret ? 'eyeOff' : 'eye'} size={14} />}
                      onClick={() => setShowSecret((v) => !v)}
                    />
                  </div>
                  {errFor(['secret'], 'form')}
                  <div className="git-connect-actions">
                    <Button
                      variant="primary"
                      disabled={!secretForm.name.trim() || (busy !== null && busy !== 'secret')}
                      loading={busy === 'secret'}
                      onClick={saveSecret}
                    >
                      {t('vcEnvSave')}
                    </Button>
                    <Button onClick={() => setSecretForm(null)}>{t('vcEnvCancel')}</Button>
                  </div>
                </div>
              )}
              {secrets === null && !tabErr && <PanelState kind="loading" />}
              {secrets?.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="key" size={20} />}
                  title={t('sbNoSecrets')}
                  action={
                    <Button onClick={() => setSecretForm({ name: '', value: '' })}>
                      {t('sbSecretAdd')}
                    </Button>
                  }
                />
              )}
              {secrets?.map((name) => {
                const builtIn = /^SUPABASE_/.test(name);
                return (
                  <div key={name} className="git-row" title={builtIn ? t('sbSecretBuiltIn') : name}>
                    <span className="git-icon">
                      <Icon name={builtIn ? 'lock' : 'key'} size={13} />
                    </span>
                    <span className="git-name">{name}</span>
                    {!builtIn && (
                      <span className="git-row-actions">
                        <IconButton
                          size="sm"
                          aria-label={t('vcEnvEdit')}
                          icon={<Icon name="edit" size={13} />}
                          onClick={() => setSecretForm({ name, value: '' })}
                        />
                        <IconButton
                          size="sm"
                          aria-label={t('vcEnvDelete')}
                          icon={<Icon name="trash" size={13} />}
                          onClick={async () => {
                            if (
                              !(await confirmDialog(t('vcEnvDeleteConfirm', { key: name }), {
                                danger: true,
                              }))
                            )
                              return;
                            void act(
                              'secret',
                              async () => {
                                await api().supabase.deleteSecret(ref, name);
                                setSecrets(await api().supabase.secrets(ref));
                              },
                              'delete',
                            );
                          }}
                        />
                      </span>
                    )}
                  </div>
                );
              })}
              {errFor(['secret'], 'delete')}
              <Button
                variant="ghost"
                size="sm"
                className="git-fetch"
                onClick={() => open(`${dash}/functions/secrets`)}
              >
                {t('sbSecretsDash')}
              </Button>
            </div>
          )}

          {view === 'storage' && (
            <div className="tree git-list">
              {buckets === null && !tabErr && <PanelState kind="loading" />}
              {buckets?.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="folder" size={20} />}
                  title={t('sbNoBuckets')}
                  action={
                    <Button onClick={() => open(`${dash}/storage/buckets`)}>
                      {t('sbDashboard')}
                    </Button>
                  }
                />
              )}
              {buckets?.map((b) => (
                <div key={b.id}>
                  <div
                    className={`git-row ${files?.bucket === b.id ? 'on' : ''}`}
                    {...pressable(() =>
                      files?.bucket === b.id
                        ? setFiles(null)
                        : void act(
                            'files',
                            async () =>
                              setFiles({ bucket: b.id, r: await api().supabase.files(ref, b.id) }),
                            b.id,
                          ),
                    )}
                  >
                    <span className="git-icon">
                      <Icon name="folder" size={13} />
                    </span>
                    <span className="git-name">{b.name}</span>
                    <span className="git-dir vc-right">
                      {b.public ? t('sbPublic') : t('sbPrivate')}
                    </span>
                    <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
                      {b.public && (
                        <IconButton
                          size="sm"
                          aria-label={t('sbBucketUrl')}
                          icon={<Icon name="copy" size={13} />}
                          onClick={() =>
                            copy(
                              `https://${ref}.supabase.co/storage/v1/object/public/${encodeURIComponent(b.name)}/`,
                            )
                          }
                        />
                      )}
                      <IconButton
                        size="sm"
                        aria-label={t('sbDashboard')}
                        icon={<Icon name="external" size={13} />}
                        onClick={() =>
                          open(`${dash}/storage/buckets/${encodeURIComponent(b.name)}`)
                        }
                      />
                    </span>
                  </div>
                  {errFor(['files'], b.id)}
                  {files?.bucket === b.id && <Grid r={files.r} />}
                </div>
              ))}
            </div>
          )}

          {view === 'auth' && (
            <div className="tree git-list">
              {users === null && !tabErr && <PanelState kind="loading" label={t('sbLoading')} />}
              {users?.list.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="users" size={20} />}
                  title={t('sbNoUsers')}
                  action={
                    <Button onClick={() => open(`${dash}/auth/users`)}>{t('sbManageUsers')}</Button>
                  }
                />
              )}
              <div className="git-connect-actions vc-env-actions">
                <Button
                  variant={authDraft ? 'primary' : 'secondary'}
                  start={<Icon name="settings" size={14} />}
                  loading={busy === 'auth' && !authDraft}
                  onClick={loadAuthConfig}
                >
                  {t('sbAuthSettings')}
                </Button>
              </div>
              {authDraft && (
                <div className="vc-form vc-settings">
                  <Field label={t('sbSiteUrl')}>
                    <Input
                      value={authDraft.siteUrl}
                      placeholder={t('phAppUrl')}
                      spellCheck={false}
                      onChange={(e) => setAuthDraft({ ...authDraft, siteUrl: e.target.value })}
                    />
                  </Field>
                  <Field label={t('sbRedirectUrls')}>
                    <Textarea
                      value={authDraft.redirectUrls.join('\n')}
                      placeholder={`http://localhost:3000/**\n${t('phAppUrl')}/auth/callback`}
                      spellCheck={false}
                      rows={3}
                      onChange={(e) =>
                        setAuthDraft({ ...authDraft, redirectUrls: e.target.value.split('\n') })
                      }
                    />
                  </Field>
                  <Checkbox
                    className="vc-check"
                    label={t('sbAllowSignup')}
                    checked={!authDraft.disableSignup}
                    onChange={(e) =>
                      setAuthDraft({ ...authDraft, disableSignup: !e.target.checked })
                    }
                  />
                  <Checkbox
                    className="vc-check"
                    label={t('sbConfirmEmail')}
                    checked={!authDraft.autoconfirm}
                    onChange={(e) => setAuthDraft({ ...authDraft, autoconfirm: !e.target.checked })}
                  />
                  <div className="git-connect-actions">
                    <Button
                      variant="primary"
                      disabled={
                        busy !== null || JSON.stringify(authDraft) === JSON.stringify(authCfg)
                      }
                      onClick={saveAuthConfig}
                    >
                      {t('vcEnvSave')}
                    </Button>
                    <Button onClick={() => setAuthDraft(null)}>{t('vcEnvCancel')}</Button>
                  </div>
                </div>
              )}
              {errFor(['auth'])}
              {users && users.list.length > 8 && (
                <div className="vc-toolbar">
                  <Input
                    aria-label={t('sbFilterUsers')}
                    value={userFilter}
                    placeholder={t('sbFilterUsers')}
                    onChange={(e) => setUserFilter(e.target.value)}
                  />
                </div>
              )}
              {users && users.list.length > 0 && (
                <div className="git-group">
                  <span>
                    {t('sbUsers')} <span className="git-count">{users.n}</span>
                  </span>
                  {users.n > users.list.length && (
                    <span className="git-dir">{t('sbLatest', { n: users.list.length })}</span>
                  )}
                </div>
              )}
              {users?.list
                .filter((u) =>
                  `${u.email ?? ''} ${u.id} ${u.provider}`
                    .toLowerCase()
                    .includes(userFilter.toLowerCase()),
                )
                .map((u) => (
                  <div
                    key={u.id}
                    className="git-row"
                    title={`${u.id}\n${t('sbUserCreated')}: ${new Date(u.created).toLocaleString()}${
                      u.lastSignIn
                        ? `\n${t('sbUserLastSignIn')}: ${new Date(u.lastSignIn).toLocaleString()}`
                        : ''
                    }`}
                    {...pressable(() => copy(u.id, t('sbIdCopied')))}
                  >
                    <span className={`git-icon ${u.confirmed ? 'added' : 'modified'}`}>●</span>
                    <span className="git-name">{u.email ?? u.id}</span>
                    <span className="git-dir">{u.provider}</span>
                    <span className="git-dir vc-right">
                      {u.lastSignIn ? ago(u.lastSignIn) : t('sbNever')}
                    </span>
                    <span className="git-row-actions" onClick={(e) => e.stopPropagation()}>
                      {u.email?.includes('@') && (
                        <IconButton
                          size="sm"
                          aria-label={t('sbMailRecoveryTitle')}
                          icon={<Icon name="mail" size={13} />}
                          onClick={async () => {
                            if (
                              await confirmDialog(t('sbMailRecoveryConfirm', { email: u.email! }))
                            )
                              sendEmail('recovery', u.email!, '', 'users');
                          }}
                        />
                      )}
                      <IconButton
                        size="sm"
                        aria-label={t('sbUserDelete')}
                        icon={<Icon name="trash" size={13} />}
                        onClick={async () => {
                          if (
                            !(await confirmDialog(
                              t('sbUserDeleteConfirm', { name: u.email ?? u.id }),
                              { danger: true },
                            ))
                          )
                            return;
                          void act(
                            'delete',
                            async () => {
                              await api().supabase.deleteUser(ref, u.id);
                              setUsers(
                                (prev) =>
                                  prev && {
                                    n: prev.n - 1,
                                    list: prev.list.filter((x) => x.id !== u.id),
                                  },
                              );
                            },
                            'users',
                          );
                        }}
                      />
                    </span>
                  </div>
                ))}
              {errFor(['delete', 'mail'], 'users')}
              <Button
                variant="ghost"
                size="sm"
                className="git-fetch"
                onClick={() => open(`${dash}/auth/users`)}
              >
                {t('sbManageUsers')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="git-fetch"
                onClick={() => open(`${dash}/auth/providers`)}
              >
                {t('sbProviders')}
              </Button>
            </div>
          )}

          {view === 'migrations' && (
            <div className="tree git-list">
              {workspace && (
                <div className="git-connect-actions vc-env-actions">
                  <Button
                    variant="primary"
                    start={<Icon name="filePlus" size={14} />}
                    onClick={newMigration}
                  >
                    {t('sbNewMigration')}
                  </Button>
                  <Button title={t('sbDiffTitle')} onClick={() => inTerminal(st.cli, 'db diff')}>
                    diff
                  </Button>
                  <Button
                    start={<Icon name="pull" size={14} />}
                    title={t('sbPullTitle')}
                    onClick={async () => {
                      if (await confirmDialog(t('sbPullConfirm'))) inTerminal(st.cli, 'db pull');
                    }}
                  >
                    pull
                  </Button>
                  <IconButton
                    variant="secondary"
                    aria-label={t('sbListTitle')}
                    icon={<Icon name="terminal" size={14} />}
                    onClick={() => inTerminal(st.cli, 'migration list')}
                  />
                </div>
              )}
              {migrations === null && !tabErr && <PanelState kind="loading" />}
              {migrations?.length === 0 && (
                <PanelState
                  kind="empty"
                  icon={<Icon name="scroll" size={20} />}
                  title={t('sbNoMigrations')}
                  action={
                    workspace ? (
                      <Button onClick={newMigration}>{t('sbNewMigration')}</Button>
                    ) : undefined
                  }
                />
              )}
              {migrations && migrations.length > 0 && (
                <div className="git-group">
                  <span>
                    {t('sbApplied')} <span className="git-count">{migrations.length}</span>
                  </span>
                </div>
              )}
              {migrations?.map((m) => (
                <div key={m.version} className="git-row" title={m.version}>
                  <span className="git-icon added">✓</span>
                  <span className="git-name">{m.name ?? m.version}</span>
                  <span className="git-dir vc-right">{m.version}</span>
                </div>
              ))}
              {backups && (
                <>
                  <div className="git-group">
                    <span>
                      {t('sbBackups')} <span className="git-count">{backups.list.length}</span>
                    </span>
                    {backups.pitr && <span className="git-ref added">PITR</span>}
                  </div>
                  {backups.list.length === 0 && (
                    <PanelState
                      kind="empty"
                      icon={<Icon name="clock" size={20} />}
                      title={t('sbNoBackups')}
                    />
                  )}
                  {backups.list.slice(0, 14).map((b) => (
                    <div key={b.at} className="git-row" title={b.status}>
                      <span
                        className={`git-icon ${b.status === 'COMPLETED' ? 'added' : 'modified'}`}
                      >
                        ●
                      </span>
                      <span className="git-name">{new Date(b.at).toLocaleString()}</span>
                      <span className="git-dir vc-right">{ago(b.at)}</span>
                    </div>
                  ))}
                  {workspace && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="git-fetch"
                      title={t('sbDumpTitle')}
                      onClick={() =>
                        inTerminal(
                          st.cli,
                          `db dump --linked -f backup-${new Date().toISOString().slice(0, 10)}.sql`,
                        )
                      }
                    >
                      {t('sbDump')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="git-fetch"
                    onClick={() => open(`${dash}/database/backups/scheduled`)}
                  >
                    {t('sbBackupsDash')}
                  </Button>
                </>
              )}
            </div>
          )}

          {view === 'api' && (
            <div className="tree git-list">
              {apiInfo === null && !tabErr && <PanelState kind="loading" />}
              {apiInfo && (
                <>
                  <div
                    className="git-row"
                    {...pressable(() => copy(apiInfo.url))}
                    title={t('vcCopyUrl')}
                  >
                    <span className="git-icon">
                      <Icon name="globe" size={13} />
                    </span>
                    <span className="git-name">{apiInfo.url}</span>
                    <span className="git-dir vc-right">
                      <Icon name="copy" size={12} />
                    </span>
                  </div>
                  {apiInfo.keys.map((k) => (
                    <div
                      key={k.name}
                      className="git-row"
                      title={t('sbCopyKey')}
                      {...pressable(() => copy(k.key, t('sbKeyCopied')))}
                    >
                      <span className="git-icon">
                        <Icon name="key" size={13} />
                      </span>
                      <span className="git-name">{k.name}</span>
                      <span className="git-dir">{`${k.key.slice(0, 14)}…`}</span>
                      <span className="git-dir vc-right">
                        <Icon name="copy" size={12} />
                      </span>
                    </div>
                  ))}
                  <div className="git-gh-hint">{t('sbApiHint')}</div>
                  <div className="git-connect-actions vc-env-actions">
                    {(['NEXT_PUBLIC', 'VITE'] as const).map((prefix) => (
                      <Button
                        key={prefix}
                        start={<Icon name="copy" size={14} />}
                        onClick={() =>
                          copy(
                            `${prefix}_SUPABASE_URL=${apiInfo.url}\n${prefix}_SUPABASE_ANON_KEY=${
                              apiInfo.keys.find((k) => k.name === 'anon')?.key ??
                              apiInfo.keys[0]?.key ??
                              ''
                            }\n`,
                            t('sbEnvCopied'),
                          )
                        }
                      >
                        .env {prefix}
                      </Button>
                    ))}
                  </div>
                </>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="git-fetch"
                onClick={() => open(`${dash}/settings/api-keys`)}
              >
                {t('sbSecretKeys')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="git-fetch"
                onClick={() => open(`${dash}/settings/database`)}
              >
                {t('sbConnString')}
              </Button>
            </div>
          )}

          {busy && (
            <div className="git-busy">
              <Icon name="clock" size={13} className="spin-slow" />{' '}
              {(BUSY_LABEL[busy] ?? (() => t('sbBusyWorking')))()}
            </div>
          )}
        </Tabs>
      )}
    </div>
  );
}
