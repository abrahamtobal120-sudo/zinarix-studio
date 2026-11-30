import { AccountSwitch } from './AccountSwitch';
import { Icon, type IconName } from './Icon';
import { useCallback, useEffect, useState } from 'react';
import type {
  GCloudBucket,
  GCloudDataset,
  GCloudLogEntry,
  GCloudObject,
  GCloudProject,
  GCloudQueryResult,
  GCloudResource,
  GCloudResourceKind,
  GCloudService,
  GCloudSqlInstance,
  GCloudStatus,
  GCloudTable,
} from '../../shared/api';
import { GCLOUD_KINDS } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { pressable } from '../a11y';
import { t } from '../i18n';
import { api, toast } from '../store';
import { isWriteSql, sqlExcerpt } from '../sqlSafety';
import { Button, Checkbox, IconButton, Input, PanelState, Select, Tabs, Textarea } from '../ui';

const errText = (e: unknown) =>
  String((e as Error).message ?? e).replace(/^Error invoking[^:]*: (Error: )?/, '');

const open = (url: string) => void api().app.openExternal(url);
const CONSOLE = 'https://console.cloud.google.com';
const PROJECT_KEY = 'zinarix.gcloudProject';

/** Translated Cloud SQL instance state (falls back to the raw state for unknown ones). */
function sqlState(state: string): string {
  const map: Record<string, () => string> = {
    RUNNABLE: () => t('gcStateRunnable'),
    STOPPED: () => t('gcStateStopped'),
    SUSPENDED: () => t('gcStateSuspended'),
    PENDING_CREATE: () => t('gcStatePending'),
    MAINTENANCE: () => t('gcStateMaintenance'),
    FAILED: () => t('gcStateFailed'),
  };
  return map[state]?.() ?? state;
}

type View = 'apis' | 'bigquery' | 'storage' | 'sql' | 'logs' | GCloudResourceKind;
const VIEW_KEY = 'zinarix.gcloudView';

function size(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function when(ms: number | null): string {
  return ms ? new Date(ms).toLocaleString() : '';
}

/** A Google error, with a button for the link it brings (usually "enable this API here"). */
function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  const url = /https:\/\/[^\s"')]+/.exec(msg)?.[0];
  return (
    <>
      <PanelState kind="error" message={msg} onRetry={onRetry} />
      {url && (
        <div className="git-connect-actions gc-err-link">
          <Button start={<Icon name="external" size={13} />} onClick={() => open(url)}>
            {t('gcOpenLink')}
          </Button>
        </div>
      )}
    </>
  );
}

/** Loads something for the panel and keeps its error apart. */
function useLoad<T>(load: (() => Promise<T>) | null, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    if (!load) return;
    load()
      .then((x) => alive && setData(x))
      .catch((e: unknown) => alive && setError(errText(e)));
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1) };
}

/** Query result table; the caption (for screen readers) names the query that made it. */
function Grid({ r, sql }: { r: GCloudQueryResult; sql: string }) {
  if (!r.columns.length) return <PanelState kind="empty" title={t('gcDone', { ms: r.ms })} />;
  return (
    <>
      <div className="sb-grid">
        <table>
          <caption className="ui-sr-only">{`${t('sbSqlLabel')}: ${sqlExcerpt(sql, 120)}`}</caption>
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
        {t('gcRows', {
          n: r.rows.length,
          total: r.total,
          ms: r.ms,
          mb: (r.bytes / 1e6).toFixed(1),
        })}
      </div>
    </>
  );
}

function ApisView({ project }: { project: string }) {
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const { data, error, reload } = useLoad<GCloudService[]>(
    () => api().gcloud.services(project, all),
    [project, all],
  );
  const toggle = async (s: GCloudService) => {
    if (
      s.enabled &&
      !(await confirmDialog(t('gcDisableConfirm', { name: s.title }), { danger: true }))
    )
      return;
    setBusy(s.name);
    try {
      await api().gcloud.setService(project, s.name, !s.enabled);
      toast(s.enabled ? t('gcDisabling', { name: s.title }) : t('gcEnabling', { name: s.title }));
      setTimeout(reload, 4000);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const f = filter.toLowerCase();
  const shown = (data ?? []).filter((s) => s.title.toLowerCase().includes(f) || s.name.includes(f));
  return (
    <div className="tree git-list">
      <div className="vc-toolbar">
        <Input
          aria-label={t('gcFilterApis')}
          value={filter}
          placeholder={t('gcFilterApis')}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Checkbox
          className="gc-check"
          label={t('gcAllApis')}
          checked={all}
          onChange={(e) => setAll(e.target.checked)}
        />
      </div>
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {!data && !error && <PanelState kind="loading" />}
      <div className="git-group">
        <span>
          {all ? t('gcApisAll') : t('gcApisOn')} <span className="git-count">{shown.length}</span>
        </span>
      </div>
      {shown.slice(0, 400).map((s) => (
        <div key={s.name} className="git-row" title={s.name}>
          <span className={`git-icon ${s.enabled ? 'added' : 'git-dir'}`}>●</span>
          <span className="git-name">{s.title}</span>
          <span className="spacer" />
          <Button
            variant="ghost"
            size="sm"
            loading={busy === s.name}
            disabled={busy !== null && busy !== s.name}
            onClick={() => void toggle(s)}
          >
            {s.enabled ? t('gcDisable') : t('gcEnable')}
          </Button>
        </div>
      ))}
      {data && shown.length === 0 && (
        <PanelState kind="empty" icon={<Icon name="plug" size={20} />} title={t('gcNothing')} />
      )}
    </div>
  );
}

function BigQueryView({ project }: { project: string }) {
  const ds = useLoad<GCloudDataset[]>(() => api().gcloud.datasets(project), [project]);
  const [openDs, setOpenDs] = useState<string | null>(null);
  const [tables, setTables] = useState<GCloudTable[] | null>(null);
  const [tablesErr, setTablesErr] = useState<string | null>(null);
  const [tablesTry, setTablesTry] = useState(0);
  const [sql, setSql] = useState('');
  const [result, setResult] = useState<GCloudQueryResult | null>(null);
  const [ranSql, setRanSql] = useState('');
  const [qErr, setQErr] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setTables(null);
    setTablesErr(null);
    if (openDs)
      void api()
        .gcloud.tables(project, openDs)
        .then(setTables)
        .catch((e: unknown) => {
          toast(errText(e));
          setTablesErr(errText(e));
        });
  }, [project, openDs, tablesTry]);

  const run = async () => {
    if (!sql.trim() || running) return;
    if (
      isWriteSql(sql) &&
      !(await confirmDialog(`${t('gcWriteConfirm')}\n\n${sqlExcerpt(sql)}`, { danger: true }))
    )
      return;
    setRunning(true);
    setQErr(null);
    try {
      setResult(await api().gcloud.query(project, sql));
      setRanSql(sql);
    } catch (e) {
      setResult(null);
      setQErr(errText(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="tree git-list sb-sql">
      {ds.error && <ErrorBox msg={ds.error} onRetry={ds.reload} />}
      <div className="git-group">
        <span>
          {t('gcDatasets')} <span className="git-count">{ds.data?.length ?? '…'}</span>
        </span>
      </div>
      {!ds.data && !ds.error && <PanelState kind="loading" rows={2} />}
      {ds.data?.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="database" size={20} />}
          title={t('gcNoDatasets')}
        />
      )}
      {ds.data?.map((d) => (
        <div key={d.id}>
          <div
            className="git-row"
            title={d.location}
            {...pressable(() => setOpenDs(openDs === d.id ? null : d.id))}
          >
            <span className="git-icon">{openDs === d.id ? '▾' : '▸'}</span>
            <span className="git-name">{d.id}</span>
            <span className="git-dir vc-right">{d.location}</span>
          </div>
          {openDs === d.id && tablesErr && (
            <ErrorBox msg={tablesErr} onRetry={() => setTablesTry((n) => n + 1)} />
          )}
          {openDs === d.id && !tables && !tablesErr && <PanelState kind="loading" rows={2} />}
          {openDs === d.id &&
            (tables ?? []).map((tb) => (
              <div
                key={tb.id}
                className="git-row gc-indent"
                title={t('gcTableHint')}
                {...pressable(() =>
                  setSql(`SELECT *\nFROM \`${project}.${d.id}.${tb.id}\`\nLIMIT 100`),
                )}
              >
                <span className="git-icon">
                  <Icon name="database" size={12} />
                </span>
                <span className="git-name">{tb.id}</span>
                <span className="git-dir vc-right">{tb.type}</span>
              </div>
            ))}
        </div>
      ))}
      <Textarea
        value={sql}
        aria-label={t('sbSqlLabel')}
        spellCheck={false}
        rows={6}
        placeholder={`SELECT * FROM \`${project}.dataset.tabla\` LIMIT 100`}
        onChange={(e) => setSql(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void run();
          }
        }}
      />
      <div className="git-connect-actions">
        <Button
          variant="primary"
          start={<Icon name="play" size={14} />}
          loading={running}
          disabled={!sql.trim()}
          onClick={() => void run()}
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
      <p className="vc-hint">{t('gcBillHint')}</p>
      {qErr && <ErrorBox msg={qErr} />}
      {result && <Grid r={result} sql={ranSql} />}
    </div>
  );
}

function StorageView({ project }: { project: string }) {
  const bs = useLoad<GCloudBucket[]>(() => api().gcloud.buckets(project), [project]);
  const [bucket, setBucket] = useState<string | null>(null);
  const [prefix, setPrefix] = useState('');
  const objs = useLoad<GCloudObject[]>(bucket ? () => api().gcloud.objects(bucket, prefix) : null, [
    bucket,
    prefix,
  ]);

  if (bucket) {
    const up = () => {
      if (!prefix) return setBucket(null);
      const parts = prefix.split('/').filter(Boolean);
      parts.pop();
      setPrefix(parts.length ? `${parts.join('/')}/` : '');
    };
    return (
      <div className="tree git-list">
        <div className="git-row" {...pressable(up)}>
          <span className="git-icon">←</span>
          <span className="git-name">
            {bucket}/{prefix}
          </span>
        </div>
        {objs.error && <ErrorBox msg={objs.error} onRetry={objs.reload} />}
        {!objs.data && !objs.error && <PanelState kind="loading" />}
        {objs.data?.length === 0 && (
          <PanelState kind="empty" icon={<Icon name="folder" size={20} />} title={t('gcEmpty')} />
        )}
        {objs.data?.map((o) => (
          <div
            key={o.name}
            className="git-row"
            title={o.name}
            {...pressable(() =>
              o.folder
                ? setPrefix(o.name)
                : open(
                    `${CONSOLE}/storage/browser/_details/${bucket}/${o.name.split('/').map(encodeURIComponent).join('/')}?project=${project}`,
                  ),
            )}
          >
            <span className="git-icon">
              <Icon name={o.folder ? 'folder' : 'file'} size={12} />
            </span>
            <span className="git-name">{o.name.slice(prefix.length) || o.name}</span>
            {!o.folder && <span className="git-dir vc-right">{size(o.size)}</span>}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="tree git-list">
      {bs.error && <ErrorBox msg={bs.error} onRetry={bs.reload} />}
      <div className="git-group">
        <span>
          {t('gcBuckets')} <span className="git-count">{bs.data?.length ?? '…'}</span>
        </span>
      </div>
      {!bs.data && !bs.error && <PanelState kind="loading" />}
      {bs.data?.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="archive" size={20} />}
          title={t('gcNoBuckets')}
          action={
            <Button onClick={() => open(`${CONSOLE}/storage/browser?project=${project}`)}>
              {t('gcOpenConsole')}
            </Button>
          }
        />
      )}
      {bs.data?.map((b) => (
        <div
          key={b.name}
          className="git-row"
          title={`${b.location} · ${b.storageClass}`}
          {...pressable(() => {
            setPrefix('');
            setBucket(b.name);
          })}
        >
          <span className="git-icon">
            <Icon name="folder" size={12} />
          </span>
          <span className="git-name">{b.name}</span>
          <span className="git-dir vc-right">{b.location}</span>
        </div>
      ))}
    </div>
  );
}

function SqlView({ project }: { project: string }) {
  const is = useLoad<GCloudSqlInstance[]>(() => api().gcloud.sqlInstances(project), [project]);
  const [busy, setBusy] = useState<string | null>(null);
  const power = async (i: GCloudSqlInstance) => {
    const on = i.state === 'STOPPED';
    if (!on && !(await confirmDialog(t('gcStopConfirm', { name: i.name }), { danger: true })))
      return;
    setBusy(i.name);
    try {
      await api().gcloud.sqlPower(project, i.name, on);
      toast(on ? t('gcStarting', { name: i.name }) : t('gcStopping', { name: i.name }));
      setTimeout(is.reload, 5000);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="tree git-list">
      {is.error && <ErrorBox msg={is.error} onRetry={is.reload} />}
      <div className="git-group">
        <span>
          {t('gcInstances')} <span className="git-count">{is.data?.length ?? '…'}</span>
        </span>
      </div>
      {!is.data && !is.error && <PanelState kind="loading" />}
      {is.data?.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="database" size={20} />}
          title={t('gcNoInstances')}
          action={
            <Button onClick={() => open(`${CONSOLE}/sql/instances?project=${project}`)}>
              {t('gcOpenConsole')}
            </Button>
          }
        />
      )}
      {is.data?.map((i) => (
        <div key={i.name} className="git-commit-row">
          <div className="git-commit-subject">
            <span className={`vc-dot ${i.state === 'RUNNABLE' ? 'added' : 'git-dir'}`}>●</span>{' '}
            {i.name}
            <span className="git-refs">
              <span className="git-ref">{i.version}</span>
            </span>
          </div>
          <div className="git-commit-meta">
            {sqlState(i.state)} · {i.region} · {i.tier}
            {i.ip ? ` · ${i.ip}` : ''}
          </div>
          <div className="git-connect-actions">
            <Button
              loading={busy === i.name}
              disabled={busy !== null && busy !== i.name}
              onClick={() => void power(i)}
            >
              {i.state === 'STOPPED' ? t('gcStart') : t('gcStop')}
            </Button>
            <IconButton
              variant="secondary"
              aria-label={t('gcOpenConsole')}
              icon={<Icon name="external" size={13} />}
              onClick={() => open(`${CONSOLE}/sql/instances/${i.name}/overview?project=${project}`)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function LogsView({ project }: { project: string }) {
  const [draft, setDraft] = useState('severity>=WARNING');
  const [filter, setFilter] = useState('severity>=WARNING');
  const logs = useLoad<GCloudLogEntry[]>(
    () => api().gcloud.logs(project, filter),
    [project, filter],
  );
  const sevClass = (s: string) =>
    /ERROR|CRITICAL|ALERT|EMERGENCY/.test(s) ? 'deleted' : s === 'WARNING' ? 'modified' : 'git-dir';
  return (
    <div className="tree git-list">
      <div className="vc-toolbar">
        <Input
          value={draft}
          aria-label={t('gcLogFilter')}
          placeholder={t('gcLogFilter')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setFilter(draft);
          }}
        />
        <IconButton
          variant="secondary"
          aria-label={t('gitRefresh')}
          icon={<Icon name="refresh" size={13} />}
          onClick={() => (draft === filter ? logs.reload() : setFilter(draft))}
        />
      </div>
      {logs.error && <ErrorBox msg={logs.error} onRetry={logs.reload} />}
      {!logs.data && !logs.error && <PanelState kind="loading" />}
      {logs.data?.length === 0 && (
        <PanelState kind="empty" icon={<Icon name="scroll" size={20} />} title={t('gcNoLogs')} />
      )}
      {logs.data?.map((e, i) => (
        <div key={i} className="git-commit-row" title={e.text}>
          <div className="git-commit-meta">
            <span className={sevClass(e.severity)}>{e.severity}</span> · {when(e.time)} ·{' '}
            {e.resource}
          </div>
          <div className="git-commit-subject gc-log">{e.text}</div>
        </div>
      ))}
    </div>
  );
}

/** Compute Engine, Cloud Run, Functions, GKE, Pub/Sub, Secrets, Firestore and IAM: one list. */
function ResourceView({ project, kind }: { project: string; kind: GCloudResourceKind }) {
  const rs = useLoad<GCloudResource[]>(
    () => api().gcloud.resources(project, kind),
    [project, kind],
  );
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const power = async (r: GCloudResource) => {
    if (!r.zone) return;
    const on = r.status !== 'RUNNING';
    if (!on && !(await confirmDialog(t('gcVmStopConfirm', { name: r.name }), { danger: true })))
      return;
    setBusy(r.id);
    try {
      await api().gcloud.vmPower(project, r.zone, r.name, on);
      toast(on ? t('gcStarting', { name: r.name }) : t('gcStopping', { name: r.name }));
      setTimeout(rs.reload, 6000);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const f = filter.toLowerCase();
  const shown = (rs.data ?? []).filter(
    (r) => !f || `${r.name} ${r.status} ${r.detail}`.toLowerCase().includes(f),
  );
  const tab = GC_TABS.find((x) => x[0] === kind);
  return (
    <div className="tree git-list">
      <div className="vc-toolbar">
        <Input
          value={filter}
          aria-label={t('gcFilter')}
          placeholder={t('gcFilter')}
          onChange={(e) => setFilter(e.target.value)}
        />
        <IconButton
          variant="secondary"
          aria-label={t('gitRefresh')}
          icon={<Icon name="refresh" size={13} />}
          onClick={rs.reload}
        />
      </div>
      {rs.error && <ErrorBox msg={rs.error} onRetry={rs.reload} />}
      {!rs.data && !rs.error && <PanelState kind="loading" />}
      {rs.data && (
        <div className="git-group">
          <span>
            {tab ? tab[1]() : kind} <span className="git-count">{shown.length}</span>
          </span>
        </div>
      )}
      {rs.data?.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name={tab ? tab[2] : 'cloud'} size={20} />}
          title={t('gcNothing')}
        />
      )}
      {shown.map((r) => (
        <div key={r.id} className="git-commit-row" title={r.id}>
          <div className="git-commit-subject">
            <span
              className={`vc-dot ${r.ok === true ? 'added' : r.ok === false ? 'deleted' : 'git-dir'}`}
            >
              ●
            </span>{' '}
            {r.name}
            {r.status && (
              <span className="git-refs">
                <span className="git-ref">{r.status}</span>
              </span>
            )}
          </div>
          {r.detail && <div className="git-commit-meta gc-detail">{r.detail}</div>}
          <div className="git-connect-actions">
            {r.zone && (
              <Button
                loading={busy === r.id}
                disabled={busy !== null && busy !== r.id}
                onClick={() => void power(r)}
              >
                {r.status === 'RUNNING' ? t('gcStop') : t('gcStart')}
              </Button>
            )}
            {r.url && (
              <Button
                start={<Icon name="globe" size={13} />}
                title={r.url}
                onClick={() => open(r.url!)}
              >
                {t('gcOpenUrl')}
              </Button>
            )}
            <IconButton
              variant="secondary"
              aria-label={t('gcOpenConsole')}
              icon={<Icon name="external" size={13} />}
              onClick={() => open(r.console)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Tabs of the panel: id, label, icon. */
const GC_TABS: [View, () => string, IconName][] = [
  ['apis', () => 'APIs', 'plug'],
  ['bigquery', () => 'BigQuery', 'database'],
  ['storage', () => 'Storage', 'archive'],
  ['sql', () => 'Cloud SQL', 'database'],
  ['compute', () => 'Compute', 'cpu'],
  ['run', () => 'Cloud Run', 'play'],
  ['functions', () => 'Functions', 'bolt'],
  ['gke', () => 'Kubernetes', 'layers'],
  ['pubsub', () => 'Pub/Sub', 'send'],
  ['firestore', () => 'Firestore', 'files'],
  ['secrets', () => t('gcSecrets'), 'key'],
  ['iam', () => 'IAM', 'users'],
  ['logs', () => t('gcLogs'), 'scroll'],
];
const isView = (v: string | null): v is View => GC_TABS.some((x) => x[0] === v);

/** Google Cloud panel: "Sign in with Google" once, then every API of the user's projects. */
export function GCloudPanel() {
  const [st, setSt] = useState<GCloudStatus | null>(null);
  // A status call that failed: an error with "Retry", never an endless "loading".
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [client, setClient] = useState({ id: '', secret: '' });
  const [projects, setProjects] = useState<GCloudProject[] | null>(null);
  const [projErr, setProjErr] = useState<string | null>(null);
  const [project, setProject] = useState<string>(() => localStorage.getItem(PROJECT_KEY) ?? '');
  const [view, setView] = useState<View>(() => {
    const v = localStorage.getItem(VIEW_KEY);
    return isView(v) ? v : 'apis';
  });
  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);

  // The last action that failed, shown in place until the next one (the toast alone goes away).
  const [actErr, setActErr] = useState<{ name: string; msg: string } | null>(null);
  const act = async (name: string, f: () => Promise<void>) => {
    setBusy(name);
    setActErr(null);
    try {
      await f();
    } catch (e) {
      toast(errText(e));
      setActErr({ name, msg: errText(e) });
    } finally {
      setBusy(null);
    }
  };
  const errFor = (...names: string[]) =>
    actErr && names.includes(actErr.name) ? (
      <div className="sb-act-err" role="alert">
        <Icon name="warning" size={13} /> {actErr.msg}
      </div>
    ) : null;

  const refresh = useCallback(() => {
    setStatusErr(null);
    void api()
      .gcloud.status()
      .then(setSt)
      .catch((e: unknown) => setStatusErr(errText(e)));
  }, []);
  useEffect(refresh, [refresh]);

  const loadProjects = useCallback(() => {
    setProjects(null);
    setProjErr(null);
    api()
      .gcloud.projects()
      .then((ps) => {
        setProjects(ps);
        setProject((cur) => (ps.some((p) => p.id === cur) ? cur : (ps[0]?.id ?? '')));
      })
      .catch((e: unknown) => setProjErr(errText(e)));
  }, []);

  useEffect(() => {
    if (st?.connected && !adding) loadProjects();
  }, [st?.connected, st?.active, adding, loadProjects]);

  useEffect(() => {
    if (project) localStorage.setItem(PROJECT_KEY, project);
  }, [project]);

  // The APIs Zinarix uses switch on by themselves in the chosen project.
  const [preparing, setPreparing] = useState(false);
  useEffect(() => {
    if (!st?.connected || !projects || !project) return;
    let live = true;
    setPreparing(true);
    api()
      .gcloud.prepare(project)
      .then((on) => {
        if (live && on.length) toast(t('gcAutoOn', { n: on.length }));
      })
      // No permission to turn APIs on (a viewer role): the views still try with what is on.
      .catch((e: unknown) => live && toast(t('gcAutoFail', { msg: errText(e) })))
      .finally(() => live && setPreparing(false));
    return () => {
      live = false;
    };
  }, [st?.connected, st?.active, projects, project]);

  const title = (
    <div className="sidebar-title">
      <span className="panel-title">Google Cloud</span>
      <span className="sidebar-actions">
        {st?.connected && (
          <IconButton
            aria-label={t('gitRefresh')}
            icon={<Icon name="refresh" size={15} />}
            onClick={loadProjects}
          />
        )}
        <IconButton
          aria-label={t('gcOpenConsole')}
          hint="console.cloud.google.com"
          icon={<Icon name="external" size={15} />}
          onClick={() => open(project ? `${CONSOLE}/home/dashboard?project=${project}` : CONSOLE)}
        />
      </span>
    </div>
  );

  if (!st && statusErr) {
    return (
      <div className="explorer">
        {title}
        <PanelState
          kind="error"
          message={t('gcStatusFailed')}
          detail={statusErr}
          onRetry={refresh}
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

  // No OAuth client yet: the same one the Mail panel uses.
  if (!st.ready) {
    const save = () =>
      void act('client', async () => {
        await api().mail.setGoogleClient(client.id.trim(), client.secret.trim());
        setClient({ id: '', secret: '' });
        setSt(await api().gcloud.status());
      });
    return (
      <div className="explorer">
        {title}
        <div className="sidebar-empty vc-connect">
          <p>{t('gcIntro')}</p>
          <p className="vc-hint">{t('gcSetupHint')}</p>
          <Button variant="ghost" onClick={() => open(`${CONSOLE}/apis/credentials`)}>
            {t('mlGoogleConsole')}
          </Button>
          <Input
            value={client.id}
            aria-label={t('gcClientId')}
            placeholder={`${t('gcClientId')} (…apps.googleusercontent.com)`}
            onChange={(e) => setClient({ ...client, id: e.target.value })}
          />
          <Input
            type="password"
            value={client.secret}
            aria-label={t('gcClientSecret')}
            placeholder={`${t('gcClientSecret')} (GOCSPX-…)`}
            onChange={(e) => setClient({ ...client, secret: e.target.value })}
          />
          <Button
            variant="primary"
            loading={busy === 'client'}
            disabled={client.id.trim().length < 10 || (busy !== null && busy !== 'client')}
            onClick={save}
          >
            {t('mlGoogleSave')}
          </Button>
          {errFor('client')}
        </div>
      </div>
    );
  }

  const account = (
    <>
      <AccountSwitch
        icon={<Icon name="cloud" size={12} />}
        label={st.user ?? 'Google Cloud'}
        accounts={st.accounts}
        active={st.active}
        busy={busy !== null}
        onUse={(id) =>
          void act('use', async () => {
            setProjects(null);
            setSt(await api().gcloud.useAccount(id));
          })
        }
        onAdd={() => setAdding(true)}
        onLogout={async () => {
          if (await confirmDialog(t('gcLogoutConfirm'), { danger: true }))
            void act('logout', async () => {
              setProjects(null);
              setSt(await api().gcloud.logout());
            });
        }}
      />
      {errFor('use', 'logout')}
    </>
  );

  if (!adding && !st.connected && st.offline) {
    return (
      <div className="explorer">
        {title}
        {account}
        <div className="sidebar-empty vc-connect">
          <p>{t('svcOffline', { name: 'Google Cloud' })}</p>
          <p className="vc-hint">{st.offline}</p>
          <Button variant="primary" disabled={busy !== null} onClick={refresh}>
            {t('svcRetry')}
          </Button>
        </div>
      </div>
    );
  }

  if (!st.connected || adding) {
    const login = () =>
      void act('login', async () => {
        setSt(await api().gcloud.login());
        setAdding(false);
      });
    return (
      <div className="explorer">
        {title}
        <div className="sidebar-empty vc-connect">
          <p>{adding ? t('acctAddIntro') : st.accounts.length ? t('gcExpired') : t('gcIntro')}</p>
          <Button
            variant="primary"
            loading={busy === 'login'}
            disabled={busy !== null && busy !== 'login'}
            onClick={login}
          >
            {busy === 'login' ? t('mlGoogleWaiting') : t('gcLogin')}
          </Button>
          {errFor('login')}
          <p className="vc-hint">{t('gcLoginHint')}</p>
          {adding && (
            <Button variant="ghost" onClick={() => setAdding(false)}>
              {t('acctCancel')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="explorer git-panel">
      {title}
      {account}
      <div className="vc-toolbar gc-project">
        <Select
          value={project}
          disabled={!projects?.length}
          aria-label={t('gcProject')}
          onChange={(e) => setProject(e.target.value)}
        >
          {!projects && <option value={project}>…</option>}
          {projects?.length === 0 && <option value="">{t('gcNoProjects')}</option>}
          {projects?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name === p.id ? p.id : `${p.name} (${p.id})`}
            </option>
          ))}
        </Select>
      </div>
      {projErr && <ErrorBox msg={projErr} onRetry={loadProjects} />}
      {!projects && !projErr && <PanelState kind="loading" />}
      {projects?.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="cloud" size={20} />}
          title={t('gcNoProjects')}
          action={
            <Button onClick={() => open(`${CONSOLE}/projectcreate`)}>{t('gcOpenConsole')}</Button>
          }
        />
      )}
      {preparing && <PanelState kind="loading" label={t('gcPreparing')} />}
      {projects && project && !preparing && (
        <Tabs
          className="gc-tabs"
          label="Google Cloud"
          overflow="menu"
          value={view}
          onValueChange={(v) => setView(v as View)}
          items={GC_TABS.map(([id, label, icon]) => ({
            value: id,
            label: label(),
            icon: <Icon name={icon} size={14} />,
          }))}
        >
          {view === 'apis' && <ApisView key={project} project={project} />}
          {view === 'bigquery' && <BigQueryView key={project} project={project} />}
          {view === 'storage' && <StorageView key={project} project={project} />}
          {view === 'sql' && <SqlView key={project} project={project} />}
          {view === 'logs' && <LogsView key={project} project={project} />}
          {(GCLOUD_KINDS as readonly string[]).includes(view) && (
            <ResourceView
              key={`${project}|${view}`}
              project={project}
              kind={view as GCloudResourceKind}
            />
          )}
        </Tabs>
      )}
    </div>
  );
}
