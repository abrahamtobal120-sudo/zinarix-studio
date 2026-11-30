import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { confirmDialog } from '../../confirm';
import { openLink } from '../../links';
import { api, toast, useStore } from '../../store';
import { Icon } from '../Icon';
import {
  Badge,
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  Select,
  Spinner,
  Tabs,
  Textarea,
  Tooltip,
  type BadgeTone,
} from '../../ui';
import { runInTerminal } from '../Terminal';
import { AnsiText } from '../notebook/Ansi';
import type {
  DockerContainer,
  DockerDetails,
  DockerDiskRow,
  DockerImage,
  DockerJob,
  DockerNetwork,
  DockerPrune,
  DockerRunSpec,
  DockerStats,
  DockerStatus,
  DockerVolume,
} from '../../../shared/docker';
import { hostMounts, secretKey } from '../../../shared/docker';
import { tk, type KeyDk } from './dockerStrings';
import './docker.css';

/**
 * Docker panel (Fase 2B del plan de funciones): containers grouped by compose project with
 * start / stop / restart / delete, CPU and memory, details, live logs and a terminal inside;
 * images (pull, build from the project's Dockerfiles, create a container), volumes, networks,
 * the compose files of the open folder and the disk Docker uses (with clean-up). Everything
 * goes through the docker CLI in main.
 */

type Tab = 'containers' | 'images' | 'volumes' | 'networks' | 'compose' | 'disk';

type View =
  | { kind: 'list' }
  | { kind: 'logs'; name: string }
  | { kind: 'details'; name: string }
  | { kind: 'run'; image: string }
  | { kind: 'job'; title: string; job: DockerJob };

type Act = (label: string, fn: () => Promise<unknown>) => Promise<void>;

const errText = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

export function DockerPanel() {
  const [status, setStatus] = useState<DockerStatus | null>(null);
  // A failed query (not "Docker is missing"): shown as an error with a retry, never as empty.
  const [queryErr, setQueryErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('containers');
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [images, setImages] = useState<DockerImage[]>([]);
  const [volumes, setVolumes] = useState<DockerVolume[]>([]);
  const [networks, setNetworks] = useState<DockerNetwork[]>([]);
  const [stats, setStats] = useState<Map<string, DockerStats>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  const [starting, setStarting] = useState(false);
  const [query, setQuery] = useState('');

  const refresh = useCallback(async () => {
    let st: DockerStatus;
    try {
      st = await api().docker.status();
    } catch (e) {
      setQueryErr(errText(e));
      return;
    }
    setStatus(st);
    if (st.state !== 'running') {
      setQueryErr(null);
      return;
    }
    setStarting(false);
    let failure: string | null = null;
    const list = <T,>(p: Promise<T[]>): Promise<T[] | null> =>
      p.catch((e: unknown) => {
        failure ??= errText(e);
        return null;
      });
    const [c, i, v, n] = await Promise.all([
      list(api().docker.containers()),
      list(api().docker.images()),
      list(api().docker.volumes()),
      list(api().docker.networks()),
    ]);
    setQueryErr(failure);
    // A list that failed keeps its last good value.
    if (c) setContainers(c);
    if (i) setImages(i);
    if (v) setVolumes(v);
    if (n) setNetworks(n);
  }, []);

  // Every 5 s while running (state changes from outside: compose, the terminal, the AI);
  // every 3 s while waiting for Docker Desktop to start.
  useEffect(() => {
    void refresh();
    const timer = setInterval(
      () => {
        if (document.visibilityState === 'visible') void refresh();
      },
      starting ? 3000 : 5000,
    );
    return () => clearInterval(timer);
  }, [refresh, starting]);

  // CPU / memory of the running containers while their list is in view (docker stats takes
  // ~2 s, so one at a time, never piling up).
  const anyRunning = containers.some((c) => c.state === 'running');
  const showingList = view.kind === 'list' && tab === 'containers';
  useEffect(() => {
    if (status?.state !== 'running' || !anyRunning || !showingList) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        const list = await api()
          .docker.stats()
          .catch(() => null);
        if (!alive) return;
        if (list) setStats(new Map(list.map((s) => [s.name, s])));
      }
      if (alive) timer = setTimeout(() => void tick(), 4000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [status?.state, anyRunning, showingList]);

  const act: Act = async (label, fn) => {
    setBusy(label);
    try {
      await fn();
      toast(tk('done', { what: label }));
    } catch (e) {
      toast(tk('failed', { err: errText(e) }));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const back = () => {
    setView({ kind: 'list' });
    void refresh();
  };
  if (view.kind === 'logs') return <LogsView container={view.name} onBack={back} />;
  if (view.kind === 'details')
    return (
      <DetailsView
        name={view.name}
        onBack={back}
        onLogs={() => setView({ kind: 'logs', name: view.name })}
      />
    );
  if (view.kind === 'run') return <RunView image={view.image} onBack={back} />;
  if (view.kind === 'job') return <JobView title={view.title} job={view.job} onBack={back} />;

  const q = query.trim().toLowerCase();
  const has = (...xs: string[]) => !q || xs.some((x) => x.toLowerCase().includes(q));
  const searchable = tab === 'containers' || tab === 'images' || tab === 'volumes';
  const cs = containers.filter((c) => has(c.name, c.image, c.project ?? '', c.ports));
  const is = images.filter((i) => has(i.repository, i.tag, i.id));
  const vs = volumes.filter((v) => has(v.name));

  return (
    <div className="explorer docker-panel">
      <div className="sidebar-title">
        <span className="panel-title">
          DOCKER
          {status?.state === 'running' && (
            <span className="dk-version">{tk('version', { v: status.server })}</span>
          )}
        </span>
        <span className="sidebar-actions">
          <IconButton
            label={tk('refresh')}
            icon={<Icon name="refresh" size={15} />}
            onClick={() => void refresh()}
          />
        </span>
      </div>
      {queryErr !== null && (!status || status.state === 'running') ? (
        <PanelState
          kind="error"
          message={tk('queryFailed')}
          detail={queryErr}
          onRetry={() => void refresh()}
        />
      ) : !status ? (
        <PanelState kind="loading" label={tk('loading')} />
      ) : status.state === 'missing' ? (
        // Without Docker the panel cannot work: an error with what to do, never "nothing here".
        <PanelState
          kind="error"
          message={tk('missing')}
          onRetry={() => void refresh()}
          action={
            <Button
              variant="primary"
              start={<Icon name="external" size={13} />}
              onClick={() => openLink('https://www.docker.com/products/docker-desktop/')}
            >
              {tk('getDocker')}
            </Button>
          }
        />
      ) : status.state === 'stopped' && starting ? (
        <div className="dk-starting" role="status">
          <Spinner size="sm" /> {tk('starting')}
        </div>
      ) : status.state === 'stopped' ? (
        <PanelState
          kind="error"
          message={tk('stopped')}
          onRetry={() => void refresh()}
          action={
            status.canStart && (
              <Button
                variant="primary"
                onClick={() =>
                  void api()
                    .docker.startDesktop()
                    .then(() => setStarting(true))
                    .catch((e) => toast(errText(e)))
                }
              >
                {tk('startDesktop')}
              </Button>
            )
          }
        />
      ) : (
        <>
          <Tabs
            className="dk-tabs"
            label={tk('title')}
            value={tab}
            onValueChange={(v) => setTab(v as Tab)}
            panelId="dk-body"
            items={(
              ['containers', 'images', 'volumes', 'networks', 'compose', 'disk'] as Tab[]
            ).map((k) => ({
              value: k,
              id: `dk-tab-${k}`,
              label: tk(k),
              ...(k === 'containers' && containers.length
                ? {
                    badge: (
                      <span
                        className="dk-count"
                        aria-label={tk('runningOf', {
                          n: containers.filter((c) => c.state === 'running').length,
                          total: containers.length,
                        })}
                      >
                        {containers.filter((c) => c.state === 'running').length}/{containers.length}
                      </span>
                    ),
                  }
                : {}),
            }))}
          />
          {searchable && (
            <div className="dk-search">
              <Icon name="search" size={13} />
              <Input
                type="search"
                value={query}
                placeholder={tk('search')}
                aria-label={tk('search')}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
              />
            </div>
          )}
          {busy && (
            <div className="dk-busy" role="status">
              <Spinner size="sm" /> {tk('working')} {busy}
            </div>
          )}
          <div className="dk-body" id="dk-body" role="tabpanel" aria-labelledby={`dk-tab-${tab}`}>
            {tab === 'containers' &&
              (containers.length && !cs.length ? (
                <NoMatch onClear={() => setQuery('')} />
              ) : (
                <Containers
                  list={cs}
                  stats={stats}
                  act={act}
                  onLogs={(name) => setView({ kind: 'logs', name })}
                  onDetails={(name) => setView({ kind: 'details', name })}
                  disabled={!!busy}
                />
              ))}
            {tab === 'images' && (
              <Images
                list={is}
                total={images.length}
                act={act}
                disabled={!!busy}
                onRun={(image) => setView({ kind: 'run', image })}
                onJob={(title, job) => setView({ kind: 'job', title, job })}
                onClearSearch={() => setQuery('')}
              />
            )}
            {tab === 'volumes' &&
              (vs.length ? (
                vs.map((v) => (
                  <div className="dk-row" key={v.name}>
                    <Icon name="database" size={14} />
                    <div className="dk-main">
                      <div className="dk-name" title={v.name}>
                        {v.name}
                      </div>
                      <div className="dk-sub">{v.driver}</div>
                    </div>
                    <RowBtn
                      icon="trash"
                      label={tk('remove')}
                      disabled={!!busy}
                      onClick={async () => {
                        if (
                          await confirmDialog(tk('confirmVolume', { name: v.name }), {
                            danger: true,
                          })
                        )
                          await act(`${tk('remove')} ${v.name}`, () =>
                            api().docker.action('volume-rm', v.name),
                          );
                      }}
                    />
                  </div>
                ))
              ) : volumes.length ? (
                <NoMatch onClear={() => setQuery('')} />
              ) : (
                <PanelState
                  kind="empty"
                  icon={<Icon name="database" size={20} />}
                  title={tk('noVolumes')}
                />
              ))}
            {tab === 'networks' && !networks.length && (
              <PanelState
                kind="empty"
                icon={<Icon name="link" size={20} />}
                title={tk('noNetworks')}
              />
            )}
            {tab === 'networks' &&
              networks.map((n) => (
                <div className="dk-row" key={n.id}>
                  <Icon name="link" size={14} />
                  <div className="dk-main">
                    <div className="dk-name">{n.name}</div>
                    <div className="dk-sub">
                      {n.driver} · {n.scope}
                    </div>
                  </div>
                </div>
              ))}
            {tab === 'compose' && <Compose act={act} disabled={!!busy} />}
            {tab === 'disk' && <Disk act={act} disabled={!!busy} />}
          </div>
        </>
      )}
    </div>
  );
}

function RowBtn({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <IconButton
      size="sm"
      className="dk-btn"
      label={label}
      icon={<Icon name={icon} size={14} />}
      disabled={disabled}
      onClick={onClick}
    />
  );
}

function NoMatch({ onClear }: { onClear: () => void }) {
  return (
    <PanelState
      kind="empty"
      icon={<Icon name="search" size={20} />}
      title={tk('noMatch')}
      action={<Button onClick={onClear}>{tk('clearSearch')}</Button>}
    />
  );
}

/** State of a container as a word with an icon and a tone: never color alone. */
const STATE_LOOK: Record<string, { tone: BadgeTone; icon: Parameters<typeof Icon>[0]['name'] }> = {
  running: { tone: 'ok', icon: 'play' },
  paused: { tone: 'warn', icon: 'pause' },
  restarting: { tone: 'warn', icon: 'refresh' },
  dead: { tone: 'danger', icon: 'warning' },
  exited: { tone: 'neutral', icon: 'stop' },
  created: { tone: 'neutral', icon: 'plus' },
  removing: { tone: 'warn', icon: 'trash' },
};
const STATE_KEY: Record<string, KeyDk> = {
  running: 'stRunning',
  paused: 'stPaused',
  restarting: 'stRestarting',
  dead: 'stDead',
  exited: 'stExited',
  created: 'stCreated',
  removing: 'stRemoving',
};

function StateBadge({ state }: { state: string }) {
  const look = STATE_LOOK[state] ?? { tone: 'neutral' as const, icon: 'info' as const };
  const key = STATE_KEY[state];
  return (
    <Badge tone={look.tone} icon={<Icon name={look.icon} size={10} />} className="dk-state">
      {key ? tk(key) : state}
    </Badge>
  );
}

const HEALTH_LOOK: Record<string, { tone: BadgeTone; icon: Parameters<typeof Icon>[0]['name'] }> = {
  healthy: { tone: 'ok', icon: 'check' },
  unhealthy: { tone: 'danger', icon: 'warning' },
  starting: { tone: 'warn', icon: 'clock' },
};
const HEALTH_KEY: Record<string, KeyDk> = {
  healthy: 'hHealthy',
  unhealthy: 'hUnhealthy',
  starting: 'hStarting',
};

/** "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp" → [8080]. */
function hostPorts(ports: string): number[] {
  const out = new Set<number>();
  for (const m of ports.matchAll(/:(\d+)->\d+\/tcp/g)) out.add(Number(m[1]));
  return [...out];
}

/** "24.5MiB / 7.6GiB" → "24.5MiB". */
const memUsed = (mem: string) => mem.split('/')[0]?.trim() ?? mem;

function Containers({
  list,
  stats,
  act,
  onLogs,
  onDetails,
  disabled,
}: {
  list: DockerContainer[];
  stats: Map<string, DockerStats>;
  act: Act;
  onLogs: (name: string) => void;
  onDetails: (name: string) => void;
  disabled: boolean;
}) {
  if (!list.length)
    return (
      <PanelState
        kind="empty"
        icon={<Icon name="package" size={20} />}
        title={tk('noContainers')}
      />
    );
  const groups = new Map<string, DockerContainer[]>();
  for (const c of list) {
    const k = c.project ?? '';
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const keys = [...groups.keys()].sort((a, b) => (a ? (b ? a.localeCompare(b) : -1) : 1));
  const action = (
    c: DockerContainer,
    a: 'start' | 'stop' | 'restart' | 'pause' | 'unpause',
    key: KeyDk,
  ) => act(`${tk(key)} ${c.name}`, () => api().docker.action(a, c.name));
  return (
    <>
      {keys.map((k) => (
        <div key={k || '-'} className="dk-group">
          {(keys.length > 1 || k) && (
            <div className="dk-group-title">
              <Icon name="layers" size={12} /> {k || tk('noProject')}
            </div>
          )}
          {groups.get(k)!.map((c) => {
            const running = c.state === 'running';
            const paused = c.state === 'paused';
            const st = running ? stats.get(c.name) : undefined;
            const cpu = st ? Number.parseFloat(st.cpu) : NaN;
            return (
              <div className="dk-row" key={c.id}>
                <div className="dk-main">
                  <div className="dk-name-row">
                    <Tooltip content={`${tk('details')}: ${c.name} (${c.id})`}>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="dk-name dk-link"
                        onClick={() => onDetails(c.name)}
                      >
                        {c.name}
                      </Button>
                    </Tooltip>
                    <StateBadge state={c.state} />
                  </div>
                  <div className="dk-sub" title={c.command}>
                    {c.image} · {c.status}
                  </div>
                  {st && (
                    <div
                      className="dk-stats"
                      title={`${st.mem} · net ${st.net} · disk ${st.block}`}
                    >
                      <span className="dk-meter" aria-hidden>
                        <span
                          style={{ width: `${Math.min(100, Number.isFinite(cpu) ? cpu : 0)}%` }}
                        />
                      </span>
                      {tk('cpu')} {st.cpu} · {tk('mem')} {memUsed(st.mem)}
                    </div>
                  )}
                  {hostPorts(c.ports).length > 0 && (
                    <div className="dk-ports">
                      {hostPorts(c.ports).map((p) => (
                        <Tooltip key={p} content={tk('openPort')}>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="dk-port"
                            aria-label={tk('openPortN', { port: p })}
                            onClick={() => openLink(`http://localhost:${p}`)}
                          >
                            :{p}
                          </Button>
                        </Tooltip>
                      ))}
                    </div>
                  )}
                </div>
                <div className="dk-actions">
                  {running ? (
                    <RowBtn
                      icon="stop"
                      label={tk('stop')}
                      disabled={disabled}
                      onClick={() => void action(c, 'stop', 'stop')}
                    />
                  ) : paused ? (
                    <RowBtn
                      icon="play"
                      label={tk('unpause')}
                      disabled={disabled}
                      onClick={() => void action(c, 'unpause', 'unpause')}
                    />
                  ) : (
                    <RowBtn
                      icon="play"
                      label={tk('start')}
                      disabled={disabled}
                      onClick={() => void action(c, 'start', 'start')}
                    />
                  )}
                  <RowBtn
                    icon="refresh"
                    label={tk('restart')}
                    disabled={disabled}
                    onClick={() => void action(c, 'restart', 'restart')}
                  />
                  <RowBtn icon="scroll" label={tk('logs')} onClick={() => onLogs(c.name)} />
                  {running && (
                    <RowBtn
                      icon="terminal"
                      label={tk('terminal')}
                      onClick={() => void runInTerminal(`docker exec -it ${c.name} sh`)}
                    />
                  )}
                  <RowBtn
                    icon="trash"
                    label={tk('remove')}
                    disabled={disabled}
                    onClick={async () => {
                      if (await confirmDialog(tk('confirmRm', { name: c.name }), { danger: true }))
                        await act(`${tk('remove')} ${c.name}`, () =>
                          api().docker.action('rm', c.name),
                        );
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ images

function Images({
  list,
  total,
  act,
  disabled,
  onRun,
  onJob,
  onClearSearch,
}: {
  list: DockerImage[];
  total: number;
  act: Act;
  disabled: boolean;
  onRun: (image: string) => void;
  onJob: (title: string, job: DockerJob) => void;
  onClearSearch: () => void;
}) {
  const [pull, setPull] = useState('');
  const root = useStore((s) => s.workspace?.root);
  const fsVersion = useStore((s) => s.fsVersion);
  const [files, setFiles] = useState<string[]>([]);
  const [file, setFile] = useState('');
  const [tag, setTag] = useState('');
  useEffect(() => {
    if (!root) return setFiles([]);
    void api()
      .docker.dockerfiles()
      .then((f) => {
        setFiles(f);
        setFile((cur) => (f.includes(cur) ? cur : (f[0] ?? '')));
      })
      .catch(() => setFiles([]));
  }, [root, fsVersion]);
  // A sensible default tag: the folder's name.
  useEffect(() => {
    if (tag || !root) return;
    const base = root.split(/[\\/]/).pop() ?? 'app';
    setTag(
      `${
        base
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-')
          .replace(/^[^a-z0-9]+/, '') || 'app'
      }:dev`,
    );
  }, [root, tag]);
  const doPull = () => {
    const image = pull.trim();
    if (!image) return;
    onJob(`${tk('pull1')} ${image}`, { kind: 'pull', image });
  };
  return (
    <>
      <div className="dk-form-row">
        <Input
          value={pull}
          placeholder={tk('pullPlaceholder')}
          aria-label={tk('pullImage')}
          onChange={(e) => setPull(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && doPull()}
        />
        <Button disabled={!pull.trim()} start={<Icon name="download" size={12} />} onClick={doPull}>
          {tk('pull1')}
        </Button>
      </div>
      {root && files.length > 0 && (
        <details className="dk-build">
          <summary>{tk('build')}</summary>
          <div className="dk-build-body">
            <Field label="Dockerfile">
              <Select value={file} onChange={(e) => setFile(e.target.value)}>
                {files.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tk('buildTag')}>
              <Input value={tag} onChange={(e) => setTag(e.target.value)} spellCheck={false} />
            </Field>
            <Button
              disabled={!file || !tag.trim()}
              start={<Icon name="package" size={12} />}
              onClick={() =>
                onJob(`${tk('build1')} ${tag.trim()}`, {
                  kind: 'build',
                  dockerfile: file,
                  tag: tag.trim(),
                })
              }
            >
              {tk('build1')}
            </Button>
          </div>
        </details>
      )}
      {!list.length ? (
        total ? (
          <NoMatch onClear={onClearSearch} />
        ) : (
          <PanelState
            kind="empty"
            icon={<Icon name="package" size={20} />}
            title={tk('noImages')}
          />
        )
      ) : (
        list.map((i) => {
          const ref = i.repository === '<none>' ? i.id : `${i.repository}:${i.tag}`;
          return (
            <div className="dk-row" key={i.id + ref}>
              <Icon name="package" size={14} />
              <div className="dk-main">
                <div className="dk-name">{ref}</div>
                <div className="dk-sub">
                  {i.size} · {i.created}
                </div>
              </div>
              <div className="dk-actions">
                {i.repository !== '<none>' && (
                  <RowBtn icon="play" label={tk('runImage')} onClick={() => onRun(ref)} />
                )}
                <RowBtn
                  icon="trash"
                  label={tk('remove')}
                  disabled={disabled}
                  onClick={async () => {
                    if (await confirmDialog(tk('confirmRmi', { name: ref }), { danger: true }))
                      await act(`${tk('remove')} ${ref}`, () => api().docker.action('rmi', ref));
                  }}
                />
              </div>
            </div>
          );
        })
      )}
    </>
  );
}

/** Form of `docker run -d` for an image; main checks every value again. */
function RunView({ image, onBack }: { image: string; onBack: () => void }) {
  const [name, setName] = useState('');
  const [ports, setPorts] = useState('');
  const [env, setEnv] = useState('');
  const [vols, setVols] = useState('');
  const [restart, setRestart] = useState<NonNullable<DockerRunSpec['restart']>>('no');
  const [rm, setRm] = useState(false);
  const [command, setCommand] = useState('');
  const [working, setWorking] = useState(false);
  const split = (s: string, by: RegExp) =>
    s
      .split(by)
      .map((x) => x.trim())
      .filter(Boolean);
  const volumes = split(vols, /\r?\n/);
  const mounts = hostMounts(volumes);
  const start = async () => {
    const spec: DockerRunSpec = {
      image,
      ...(name.trim() ? { name: name.trim() } : {}),
      ports: split(ports, /[,\s]+/),
      env: split(env, /\r?\n/),
      volumes,
      ...(restart !== 'no' ? { restart } : {}),
      ...(rm ? { rm: true } : {}),
      ...(command.trim() ? { command: split(command, /\s+/) } : {}),
    };
    setWorking(true);
    try {
      const id = await api().docker.run(spec);
      toast(tk('rStarted', { id: id.slice(0, 12) }));
      onBack();
    } catch (e) {
      toast(tk('failed', { err: errText(e) }));
    } finally {
      setWorking(false);
    }
  };
  return (
    <SubView title={tk('runTitle', { image })} onBack={onBack}>
      <div className="dk-form">
        <Field label={tk('rName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="mi-servicio" />
        </Field>
        <Field label={tk('rPorts')}>
          <Input
            value={ports}
            onChange={(e) => setPorts(e.target.value)}
            placeholder={tk('rPortsPh')}
          />
        </Field>
        <Field label={tk('rEnv')}>
          <Textarea
            className="dk-mono"
            rows={3}
            value={env}
            onChange={(e) => setEnv(e.target.value)}
            placeholder="POSTGRES_PASSWORD=dev"
            spellCheck={false}
          />
        </Field>
        <Field
          label={tk('rVolumes')}
          hint={
            mounts.length > 0 && (
              <span className="dk-warn">
                <Icon name="warning" size={12} /> {tk('rHostWarn', { list: mounts.join(', ') })}
              </span>
            )
          }
        >
          <Textarea
            className="dk-mono"
            rows={2}
            value={vols}
            onChange={(e) => setVols(e.target.value)}
            placeholder="datos:/var/lib/data"
            spellCheck={false}
          />
        </Field>
        <Field label={tk('rCommand')}>
          <Input value={command} onChange={(e) => setCommand(e.target.value)} spellCheck={false} />
        </Field>
        <Field label={tk('rRestart')}>
          <Select
            value={restart}
            onChange={(e) => setRestart(e.target.value as typeof restart)}
            options={(['no', 'always', 'unless-stopped', 'on-failure'] as const).map((r) => ({
              value: r,
              label: r,
            }))}
          />
        </Field>
        <Checkbox label={tk('rRm')} checked={rm} onCheckedChange={setRm} />
        <div className="dk-form-btns">
          <Button
            variant="primary"
            loading={working}
            start={<Icon name="play" size={12} />}
            onClick={() => void start()}
          >
            {working ? tk('working') : tk('rStart')}
          </Button>
          <Button variant="ghost" onClick={onBack}>
            {tk('rCancel')}
          </Button>
        </div>
      </div>
    </SubView>
  );
}

// ------------------------------------------------------------------ details

function DetailsView({
  name,
  onBack,
  onLogs,
}: {
  name: string;
  onBack: () => void;
  onLogs: () => void;
}) {
  const [d, setD] = useState<DockerDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void api()
        .docker.inspect(name)
        .then((x) => alive && (setD(x), setError(null)))
        .catch((e) => alive && setError(errText(e)));
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [name, attempt]);
  const row = (label: string, value: ReactNode) => (
    <div className="dk-kv">
      <span className="dk-k">{label}</span>
      <span className="dk-v">{value}</span>
    </div>
  );
  const none = <span className="dk-dim">{tk('dNone')}</span>;
  return (
    <SubView
      title={tk('detailsOf', { name })}
      onBack={onBack}
      extra={
        <>
          <IconButton label={tk('logs')} icon={<Icon name="scroll" size={15} />} onClick={onLogs} />
          {d?.state === 'running' && (
            <IconButton
              label={tk('terminal')}
              icon={<Icon name="terminal" size={15} />}
              onClick={() => void runInTerminal(`docker exec -it ${name} sh`)}
            />
          )}
        </>
      }
    >
      {error && !d ? (
        <PanelState
          kind="error"
          message={tk('detailsFailed')}
          detail={error}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : !d ? (
        <PanelState kind="loading" label={tk('loading')} rows={6} />
      ) : (
        <div className="dk-details">
          {row(tk('dImage'), d.image)}
          {row(
            tk('dState'),
            <>
              <StateBadge state={d.state} />
              {d.state !== 'running' && d.exitCode != null ? ` · ${tk('dExit')} ${d.exitCode}` : ''}
            </>,
          )}
          {d.health &&
            row(
              tk('dHealth'),
              <Badge
                tone={HEALTH_LOOK[d.health]?.tone ?? 'neutral'}
                icon={<Icon name={HEALTH_LOOK[d.health]?.icon ?? 'info'} size={10} />}
              >
                {HEALTH_KEY[d.health] ? tk(HEALTH_KEY[d.health]!) : d.health}
              </Badge>,
            )}
          {d.startedAt &&
            !d.startedAt.startsWith('0001') &&
            row(tk('dStarted'), new Date(d.startedAt).toLocaleString())}
          {row(tk('dCommand'), d.command ? <code>{d.command}</code> : none)}
          {d.workdir && row(tk('dWorkdir'), <code>{d.workdir}</code>)}
          {row(tk('dRestart'), d.restart)}
          {d.project && row(tk('dCompose'), `${d.project}${d.service ? ` / ${d.service}` : ''}`)}
          <h4>{tk('dPorts')}</h4>
          {d.ports.length
            ? d.ports.map((p) => {
                const host = /(\d+)$/.exec(p.host)?.[1];
                return (
                  <div className="dk-kv" key={p.container + p.host}>
                    <span className="dk-v">
                      {p.host ? (
                        <Tooltip content={tk('openPort')}>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="dk-port"
                            aria-label={tk('openPortN', { port: p.host })}
                            onClick={() => openLink(`http://localhost:${host}`)}
                          >
                            {p.host}
                          </Button>
                        </Tooltip>
                      ) : (
                        <span className="dk-dim">—</span>
                      )}{' '}
                      → {p.container}
                    </span>
                  </div>
                );
              })
            : none}
          <h4>{tk('dMounts')}</h4>
          {d.mounts.length
            ? d.mounts.map((m) => (
                <div className="dk-kv" key={m.destination}>
                  <span className="dk-v">
                    <span className="dk-dim">{m.type}</span>{' '}
                    <code title={m.source}>{m.source}</code> → <code>{m.destination}</code>
                    {!m.rw && <span className="dk-dim"> ({tk('readOnly')})</span>}
                  </span>
                </div>
              ))
            : none}
          <h4>{tk('dNetworks')}</h4>
          {d.networks.length
            ? d.networks.map((n) => row(n.name, n.ip ? <code>{n.ip}</code> : none))
            : none}
          <h4>
            {tk('dEnv')}
            {d.env.some((e) => secretKey(e.key)) && (
              <Button
                variant="ghost"
                size="sm"
                className="dk-mini-btn"
                start={<Icon name="eye" size={12} />}
                onClick={() => setReveal((r) => !r)}
              >
                {reveal ? tk('hideValues') : tk('showValues')}
              </Button>
            )}
          </h4>
          {d.env.length
            ? d.env.map((e) => (
                <div className="dk-kv dk-env" key={e.key}>
                  <span className="dk-k" title={e.key}>
                    {e.key}
                  </span>
                  <span className="dk-v">
                    <code>{reveal || !secretKey(e.key) ? e.value : '••••••'}</code>
                  </span>
                </div>
              ))
            : none}
        </div>
      )}
    </SubView>
  );
}

// ------------------------------------------------------------------ disk

const DISK_KEY: Record<string, KeyDk> = {
  Images: 'diskTypeImages',
  Containers: 'diskTypeContainers',
  'Local Volumes': 'diskTypeVolumes',
  'Build Cache': 'diskTypeBuild',
};

function Disk({ act, disabled }: { act: Act; disabled: boolean }) {
  const [rows, setRows] = useState<DockerDiskRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    void api()
      .docker.diskUsage()
      .then((r) => (setRows(r), setError(null)))
      .catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  const prune = async (kind: DockerPrune, key: KeyDk) => {
    const what = tk(key).toLowerCase();
    const ok = await confirmDialog(
      kind === 'volumes' ? tk('pruneAskVolumes') : tk('pruneAsk', { what }),
      {
        danger: true,
      },
    );
    if (!ok) return;
    await act(`${tk('pruneTitle')}: ${what}`, async () => {
      const out = await api().docker.prune(kind);
      const freed = /reclaimed space:\s*(.+)$/im.exec(out)?.[1];
      if (freed) toast(`${tk('pruned')} · ${freed}`);
    });
    load();
  };
  return (
    <div className="dk-disk">
      <div className="dk-section-title">{tk('diskTitle')}</div>
      {error ? (
        <PanelState kind="error" message={tk('diskFailed')} detail={error} onRetry={load} />
      ) : !rows ? (
        <PanelState kind="loading" label={tk('loading')} rows={4} />
      ) : (
        <table className="dk-table">
          <caption className="ui-sr-only">{tk('diskTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{tk('dType')}</th>
              <th scope="col">{tk('dTotal')}</th>
              <th scope="col">{tk('dSize')}</th>
              <th scope="col">{tk('dReclaim')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.type}>
                <td>{DISK_KEY[r.type] ? tk(DISK_KEY[r.type]!) : r.type}</td>
                <td title={`${tk('dActive')}: ${r.active}`}>
                  {r.total} <span className="dk-dim">({r.active})</span>
                </td>
                <td>{r.size}</td>
                <td>{r.reclaimable}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="dk-section-title">{tk('pruneTitle')}</div>
      <div className="dk-prune">
        {(
          [
            ['containers', 'pruneContainers'],
            ['images', 'pruneImages'],
            ['build', 'pruneBuild'],
            ['volumes', 'pruneVolumes'],
          ] as [DockerPrune, KeyDk][]
        ).map(([kind, key]) => (
          <Button
            key={kind}
            variant={kind === 'volumes' ? 'danger' : 'secondary'}
            disabled={disabled}
            start={<Icon name="trash" size={12} />}
            onClick={() => void prune(kind, key)}
          >
            {tk(key)}
          </Button>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ compose

function Compose({ act, disabled }: { act: Act; disabled: boolean }) {
  const root = useStore((s) => s.workspace?.root);
  const fsVersion = useStore((s) => s.fsVersion);
  const [files, setFiles] = useState<string[] | null>(null);
  // A failed search for compose files is an error with a retry, never "there are none".
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [output, setOutput] = useState('');
  useEffect(() => {
    if (!root) return setFiles(null);
    setError(null);
    void api()
      .docker.composeFiles()
      .then(setFiles)
      .catch((e) => setError(errText(e)));
  }, [root, fsVersion, attempt]);
  if (!root)
    return (
      <PanelState kind="empty" icon={<Icon name="folder" size={20} />} title={tk('noFolder')} />
    );
  if (error)
    return (
      <PanelState
        kind="error"
        message={tk('composeFailed')}
        detail={error}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  if (!files) return <PanelState kind="loading" label={tk('loading')} />;
  if (!files.length)
    return (
      <PanelState kind="empty" icon={<Icon name="file" size={20} />} title={tk('noCompose')} />
    );
  const run = (file: string, action: 'up' | 'down' | 'restart' | 'pull' | 'ps', key: KeyDk) =>
    act(`${tk(key)} ${file}`, async () => {
      setOutput('');
      const out = await api()
        .docker.compose(file, action)
        .catch((e) => {
          setOutput(errText(e));
          throw e;
        });
      setOutput(out);
    });
  return (
    <>
      {files.map((f) => (
        <div className="dk-compose" key={f}>
          <div className="dk-name">
            <Icon name="file" size={13} /> {f}
          </div>
          <div className="dk-compose-btns">
            <Button
              variant="primary"
              size="sm"
              disabled={disabled}
              start={<Icon name="play" size={12} />}
              onClick={() => void run(f, 'up', 'up')}
            >
              {tk('up')}
            </Button>
            <Button
              size="sm"
              disabled={disabled}
              start={<Icon name="stop" size={12} />}
              onClick={async () => {
                if (await confirmDialog(tk('confirmDown', { file: f }), { danger: true }))
                  await run(f, 'down', 'down');
              }}
            >
              {tk('down')}
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => void run(f, 'restart', 'restart')}>
              {tk('restart')}
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => void run(f, 'pull', 'pull')}>
              {tk('pull')}
            </Button>
          </div>
        </div>
      ))}
      {output && (
        <pre className="dk-output">
          <AnsiText text={output} />
        </pre>
      )}
    </>
  );
}

// ------------------------------------------------------------------ streamed views

function SubView({
  title,
  onBack,
  extra,
  children,
}: {
  title: string;
  onBack: () => void;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="explorer docker-panel">
      <div className="sidebar-title">
        <IconButton label={tk('back')} icon={<Icon name="back" size={15} />} onClick={onBack} />
        <span className="panel-title dk-logs-title" title={title}>
          {title}
        </span>
        <div className="spacer" />
        {extra}
      </div>
      <div className="dk-body">{children}</div>
    </div>
  );
}

const MAX_LOG = 400_000;
let logSeq = 0;

/** Text streamed from main under a key ("logs" chunks), kept to the last 400 KB. */
function useStream(start: (key: string) => Promise<void>, deps: unknown[]) {
  const [text, setText] = useState('');
  const [end, setEnd] = useState<null | { ok: boolean | null }>(null);
  const keyRef = useRef('');
  useEffect(() => {
    const key = `logs-${++logSeq}`;
    keyRef.current = key;
    setText('');
    setEnd(null);
    const off = api().on((ev) => {
      if (ev.type !== 'docker' || ev.event.key !== key) return;
      const e = ev.event;
      if (e.kind === 'logs') {
        const chunk = e.chunk;
        setText((t) => {
          const next = t + chunk;
          return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
        });
      } else setEnd({ ok: e.kind === 'job-end' ? e.ok : null });
    });
    void start(key).catch((e) => {
      setText((t) => `${t}${errText(e)}\n`);
      setEnd({ ok: false });
    });
    return () => {
      off();
      void api()
        .docker.stopLogs(key)
        .catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { text, setText, end, key: keyRef };
}

function StreamPre({
  text,
  follow,
  setFollow,
  tail,
}: {
  text: string;
  follow: boolean;
  setFollow: (f: boolean) => void;
  tail?: ReactNode;
}) {
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (follow && pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [text, follow]);
  return (
    <pre
      className="dk-logs"
      ref={pre}
      onWheel={(e) => {
        if (e.deltaY < 0) setFollow(false);
      }}
    >
      <AnsiText text={text} />
      {tail}
    </pre>
  );
}

/** Live log of a container (docker logs -f), with "follow the end". */
function LogsView({ container, onBack }: { container: string; onBack: () => void }) {
  const [follow, setFollow] = useState(true);
  const { text, setText, end } = useStream(
    (key) => api().docker.followLogs(key, container),
    [container],
  );
  return (
    <div className="explorer docker-panel">
      <div className="sidebar-title">
        <IconButton label={tk('back')} icon={<Icon name="back" size={15} />} onClick={onBack} />
        <span className="panel-title dk-logs-title" title={container}>
          {tk('logs')} · {container}
        </span>
        <div className="spacer" />
        <IconButton
          label={tk('logsTerminal')}
          icon={<Icon name="terminal" size={15} />}
          onClick={() => void runInTerminal(`docker logs -f --tail 200 ${container}`)}
        />
        <IconButton
          label={tk('clear')}
          icon={<Icon name="trash" size={15} />}
          onClick={() => setText('')}
        />
      </div>
      <Checkbox
        className="dk-follow"
        label={tk('follow')}
        checked={follow}
        onCheckedChange={setFollow}
      />
      <StreamPre
        text={text}
        follow={follow}
        setFollow={setFollow}
        tail={end && `\n${tk('logsEnded')}`}
      />
    </div>
  );
}

/** A pull or build streamed live, with how it ended. */
function JobView({ title, job, onBack }: { title: string; job: DockerJob; onBack: () => void }) {
  const [follow, setFollow] = useState(true);
  const { text, end, key } = useStream((k) => api().docker.startJob(k, job), [JSON.stringify(job)]);
  return (
    <SubView
      title={title}
      onBack={onBack}
      extra={
        !end && (
          <Button
            variant="ghost"
            size="sm"
            start={<Icon name="stop" size={12} />}
            onClick={() => void api().docker.stopLogs(key.current)}
          >
            {tk('stopJob')}
          </Button>
        )
      }
    >
      <div className="dk-job-state" role="status">
        {!end ? (
          <Badge tone="info" icon={<Spinner size="sm" />}>
            {tk('jobRunning')}
          </Badge>
        ) : end.ok ? (
          <Badge tone="ok" icon={<Icon name="check" size={10} />}>
            {tk('jobOk')}
          </Badge>
        ) : (
          <Badge tone="danger" icon={<Icon name="warning" size={10} />}>
            {tk('jobFailed')}
          </Badge>
        )}
      </div>
      <StreamPre text={text} follow={follow} setFollow={setFollow} />
    </SubView>
  );
}
