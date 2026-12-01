import { useEffect, useMemo, useRef, useState } from 'react';
import type { FindingView, ScanResultView, SecKind, SecReportView } from '../../shared/api';
import { t, type Key } from '../i18n';
import { Button, Checkbox, IconButton, Input, PanelState, ProgressBar, Tooltip } from '../ui';
import { api, newRequestId, toast, useStore } from '../store';
import { askAgent } from './Chat';
import { Icon, type IconName } from './Icon';
import { tcap } from '../tableStrings';

type Sev = FindingView['severity'];
const SEV_ORDER: Sev[] = ['crítico', 'alto', 'medio', 'bajo'];
/** Severity tokens (ui/tokens.css) and the icon that goes with each, so color is never alone. */
const SEV_TOKEN: Record<Sev, 'critical' | 'high' | 'medium' | 'low'> = {
  crítico: 'critical',
  alto: 'high',
  medio: 'medium',
  bajo: 'low',
};
const SEV_COLOR = (s: Sev) => `var(--sev-${SEV_TOKEN[s]})`;
const SEV_ICON: Record<Sev, IconName> = {
  crítico: 'x',
  alto: 'warning',
  medio: 'flag',
  bajo: 'info',
};
const SEV_LABEL: Record<Sev, Key> = {
  crítico: 'sevCritical',
  alto: 'sevHigh',
  medio: 'sevMedium',
  bajo: 'sevLow',
};
const sevText = (s: Sev) => t(SEV_LABEL[s]);
const WEIGHT: Record<Sev, number> = { crítico: 22, alto: 9, medio: 3, bajo: 1 };
const SCAN_KINDS: SecKind[] = ['project', 'deps', 'system', 'site'];

interface Saved {
  report?: SecReportView;
  /** The run failed: shown instead of results, never as "no findings". */
  error?: string;
  at?: number;
  /** Signatures of the previous run, to mark new/resolved findings. */
  prev?: string[];
}
type Store = Partial<Record<SecKind, Saved>>;
interface HistEntry {
  kind: string;
  at: number;
  c: Record<Sev, number>;
  score: number;
}

const LS = 'zs.security.v2';
const HIST = 'zs.security.history.v2';
const sig = (f: FindingView) => `${f.severity}|${f.title}|${f.where ?? ''}`;

function load<T>(key: string, fb: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fb;
  } catch {
    return fb;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // ignore
  }
}
function counts(f: FindingView[]): Record<Sev, number> {
  return {
    crítico: f.filter((x) => x.severity === 'crítico').length,
    alto: f.filter((x) => x.severity === 'alto').length,
    medio: f.filter((x) => x.severity === 'medio').length,
    bajo: f.filter((x) => x.severity === 'bajo').length,
  };
}
const scoreOf = (f: FindingView[]) =>
  Math.max(0, 100 - SEV_ORDER.reduce((n, s) => n + counts(f)[s] * WEIGHT[s], 0));

const CATS: {
  id: SecKind | 'dashboard' | 'network' | 'history';
  svg: IconName;
  label: Key;
}[] = [
  { id: 'dashboard', svg: 'shield', label: 'secCatDashboard' },
  { id: 'project', svg: 'key', label: 'secCatProject' },
  { id: 'deps', svg: 'package', label: 'secCatDeps' },
  { id: 'system', svg: 'monitor', label: 'secCatSystem' },
  { id: 'network', svg: 'wifi', label: 'secCatNetwork' },
  { id: 'site', svg: 'globe', label: 'secCatSite' },
  { id: 'hash', svg: 'hash', label: 'secCatHash' },
  { id: 'history', svg: 'history', label: 'secCatHistory' },
];
const labelOf = (k: string) => {
  const c = CATS.find((x) => x.id === k);
  return c ? t(c.label) : k;
};
const SvgOf = ({ k, size = 15 }: { k: string; size?: number }) => (
  <Icon name={CATS.find((c) => c.id === k)?.svg ?? 'shield'} size={size} />
);

function SevIcon({ sev }: { sev: Sev }) {
  return (
    <span className="sv-sev-icon" style={{ color: SEV_COLOR(sev) }} aria-hidden="true">
      <Icon name={SEV_ICON[sev]} size={12} />
    </span>
  );
}

function Badge({ sev, n }: { sev: Sev; n: number }) {
  if (!n) return null;
  return (
    <span className="sv-badge" style={{ borderColor: SEV_COLOR(sev) }}>
      <SevIcon sev={sev} />
      {n} {sevText(sev)}
      {n === 1 ? '' : t('sevPlural')}
    </span>
  );
}

/** Tiny inline sparkline of the score history (oldest → newest). */
function Spark({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const w = 120;
  const h = 32;
  const max = 100;
  const step = w / (points.length - 1);
  const d = points
    .map(
      (p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(h - (p / max) * h).toFixed(1)}`,
    )
    .join(' ');
  const last = points[points.length - 1]!;
  const col = last >= 85 ? 'var(--ok)' : last >= 60 ? 'var(--warn)' : 'var(--danger)';
  return (
    // The line is information (the score over time), so it is a picture with the values as its name.
    <svg
      className="sv-spark"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`${t('secScore')}: ${points.join(', ')}`}
    >
      <path d={d} fill="none" stroke={col} strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function Findings({
  report,
  error,
  onRetry,
  kind,
}: {
  report?: SecReportView;
  error?: string;
  onRetry?: () => void;
  kind: SecKind;
}) {
  const [filter, setFilter] = useState<Sev | 'all'>('all');
  // A failed run shows only the error (with Retry), never also "No findings".
  if (error !== undefined || !report)
    return <PanelState kind="error" message={t('secRunFailed')} detail={error} onRetry={onRetry} />;
  const c = counts(report.findings);
  const shown = report.findings
    .filter((f) => filter === 'all' || f.severity === filter)
    .sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity));
  return (
    <>
      {report.notes.length > 0 && (
        <div className="sv-notes">
          {report.notes.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </div>
      )}
      {report.findings.length === 0 ? (
        <div className="sv-clean">✓ {t('secNoFindings')}</div>
      ) : (
        <>
          <div className="sv-filters">
            <Button size="sm" pressed={filter === 'all'} onClick={() => setFilter('all')}>
              {t('secAll')} ({report.findings.length})
            </Button>
            {SEV_ORDER.map((sev) =>
              c[sev] ? (
                <Button
                  key={sev}
                  size="sm"
                  pressed={filter === sev}
                  start={<SevIcon sev={sev} />}
                  onClick={() => setFilter(sev)}
                >
                  {sevText(sev)} ({c[sev]})
                </Button>
              ) : null,
            )}
          </div>
          <div className="sv-findings">
            {shown.map((f, i) => (
              <div
                key={i}
                className="sv-finding"
                style={{ borderLeftColor: SEV_COLOR(f.severity) }}
              >
                <div className="sv-finding-head">
                  <span className="sv-sev" style={{ color: SEV_COLOR(f.severity) }}>
                    <SevIcon sev={f.severity} /> {sevText(f.severity).toUpperCase()}
                  </span>
                  {f.category && <span className="sv-cat">{f.category}</span>}
                  <strong>{f.title}</strong>
                  {f.where && <span className="sv-where">{f.where}</span>}
                  <span className="sv-finding-actions">
                    <IconButton
                      size="sm"
                      aria-label={t('secAskAI')}
                      icon={<Icon name="message" size={13} />}
                      onClick={() => fixOne(kind, f)}
                    />
                    <IconButton
                      size="sm"
                      aria-label={t('secCopy')}
                      icon={<Icon name="copy" size={13} />}
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(
                            `[${f.severity}] ${f.title}${f.where ? ` (${f.where})` : ''}${f.fix ? `\n→ ${f.fix}` : ''}`,
                          )
                          .then(() => toast(t('secCopied')));
                      }}
                    />
                  </span>
                </div>
                {f.detail && <pre className="sv-detail">{f.detail}</pre>}
                {f.fix && (
                  <div className="sv-fix">
                    <b>{t('secFix')}:</b> {f.fix}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function ScanTab() {
  const [target, setTarget] = useState('localhost');
  const [ports, setPorts] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ScanResultView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rid = useMemo(() => newRequestId(), []);
  const isPublic =
    target.trim() !== '' &&
    !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1)/.test(
      target.trim().replace(/^https?:\/\//, ''),
    );
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'scan:progress' && ev.requestId === rid)
          setProgress(Math.round((ev.done / Math.max(ev.total, 1)) * 100));
      }),
    [rid],
  );
  const run = async () => {
    if (busy || (isPublic && !authorized)) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setProgress(0);
    try {
      setResult(
        await api().security.scan(rid, {
          target: target.trim(),
          ports: ports.trim() || undefined,
          serviceDetection: true,
          authorized: isPublic ? authorized : undefined,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error[^:]*: (Error: )?/, '') : String(e));
    } finally {
      setBusy(false);
    }
  };
  const open = result?.hosts.reduce((n, h) => n + h.openPorts.length, 0) ?? 0;
  return (
    <div>
      <p className="dim">{t('scannerIntro')}</p>
      <div className="sv-scan-row">
        <Input
          value={target}
          aria-label={t('scannerTarget')}
          placeholder={t('phNetTarget')}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void run()}
        />
        <Input
          className="sv-scan-ports"
          value={ports}
          aria-label={t('secPortsLabel')}
          placeholder={t('secPortsDefault')}
          onChange={(e) => setPorts(e.target.value)}
        />
        {busy ? (
          <Button variant="danger" onClick={() => void api().security.scanAbort(rid)}>
            {t('scannerStop')} {progress}%
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={isPublic && !authorized}
            start={<Icon name="play" size={13} />}
            onClick={() => void run()}
          >
            {t('scannerRun')}
          </Button>
        )}
      </div>
      {busy && <ProgressBar value={progress / 100} label={t('scannerTitle')} />}
      {isPublic && (
        <Checkbox
          className={`scan-authorize ${authorized ? 'ok' : ''}`}
          checked={authorized}
          onChange={(e) => setAuthorized(e.target.checked)}
          label={
            <>
              <Icon name="warning" size={13} /> {t('scannerAuthorize')}
            </>
          }
        />
      )}
      {error && (
        <div className="scan-error" role="alert">
          <Icon name="warning" size={13} /> {error}
        </div>
      )}
      {result && (
        <div className="scan-results">
          <div className="scan-summary">
            {t('scannerSummary', { open, hosts: result.hosts.length, ports: result.scannedPorts })}
          </div>
          {result.hosts.map((h) => (
            <div key={h.host} className="scan-host">
              <div className="scan-host-name">
                <Icon name="monitor" size={13} /> {h.host}
                {h.reverse && <span className="dim"> · {h.reverse}</span>}
              </div>
              <table className="scan-table">
                <caption className="ui-sr-only">{tcap('ports', { host: h.host })}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('scannerPort')}</th>
                    <th scope="col">{t('scannerServiceCol')}</th>
                    <th scope="col">{t('scannerVersion')}</th>
                  </tr>
                </thead>
                <tbody>
                  {h.openPorts.map((p) => (
                    <tr key={p.port} className={p.risky ? 'risky' : ''}>
                      <td>
                        {p.port} {p.risky && <Icon name="warning" size={12} />}
                      </td>
                      <td>{p.service}</td>
                      <td className="scan-banner">{p.banner ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SecuritySection() {
  const workspace = useStore((s) => s.workspace);
  const [cat, setCat] = useState<(typeof CATS)[number]['id']>('dashboard');
  const [store, setStore] = useState<Store>(() => load<Store>(LS, {}));
  const [running, setRunning] = useState<SecKind | null>(null);
  const [siteUrl, setSiteUrl] = useState('');
  const [hashPath, setHashPath] = useState('');
  const [history, setHistory] = useState<HistEntry[]>(() => load<HistEntry[]>(HIST, []));
  // Below 700px (the container query in 22-security-tab.css) the menu shows only icons: the
  // names then move to tooltips.
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setNarrow((e?.contentRect.width ?? 1000) <= 700));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const run = async (kind: SecKind, extra: { url?: string; path?: string } = {}) => {
    setRunning(kind);
    try {
      const report = await api().security.run(newRequestId(), { kind, ...extra });
      // Functional updates: sequential "run all" must not overwrite earlier results.
      setStore((cur) => {
        const prev = cur[kind]?.report?.findings.map(sig) ?? [];
        const next = { ...cur, [kind]: { report, at: Date.now(), prev } };
        save(LS, next);
        return next;
      });
      if (kind !== 'hash') {
        const entry: HistEntry = {
          kind,
          at: Date.now(),
          c: counts(report.findings),
          score: scoreOf(report.findings),
        };
        setHistory((cur) => {
          const hist = [entry, ...cur].slice(0, 60);
          save(HIST, hist);
          return hist;
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message.replace(/^Error[^:]*: (Error: )?/, '') : String(e);
      // Keep the failure as an error, not as a report with 0 findings.
      setStore((cur) => {
        const next = { ...cur, [kind]: { error: msg } };
        save(LS, next);
        return next;
      });
    } finally {
      setRunning(null);
    }
  };

  const runAllLocal = async () => {
    for (const k of ['project', 'deps', 'system'] as SecKind[]) await run(k);
  };

  const allFindings = SCAN_KINDS.flatMap((k) => store[k]?.report?.findings ?? []);
  const total = counts(allFindings);
  const anyRun = Object.values(store).some((x) => x?.report);
  const score = anyRun ? scoreOf(allFindings) : null;
  const scoreColor =
    score === null
      ? 'var(--border)'
      : score >= 85
        ? 'var(--ok)'
        : score >= 60
          ? 'var(--warn)'
          : 'var(--danger)';

  // category breakdown
  const byCat = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of allFindings)
      m.set(f.category ?? t('secCatOther'), (m.get(f.category ?? t('secCatOther')) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [allFindings]);
  const maxCat = byCat[0]?.[1] ?? 1;

  // top risks (crit + high) across analyses
  const topRisks = useMemo(
    () =>
      SCAN_KINDS.flatMap((k) => (store[k]?.report?.findings ?? []).map((f) => ({ ...f, kind: k })))
        .filter((f) => f.severity === 'crítico' || f.severity === 'alto')
        .sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity))
        .slice(0, 8),
    [store],
  );

  const scoreTrend = [...history]
    .filter((h) => h.kind !== 'hash')
    .slice(0, 20)
    .reverse()
    .map((h) => h.score);

  const exportReport = async () => {
    const lines: string[] = [
      `# ${t('secRepTitle')}`,
      '',
      t('secRepDate', { date: new Date().toLocaleString() }),
      '',
    ];
    if (score !== null) lines.push(`**${t('secRepScore', { score })}**`, '');
    lines.push(
      t('secRepSummary', { c: total.crítico, h: total.alto, m: total.medio, l: total.bajo }),
      '',
    );
    for (const k of SCAN_KINDS) {
      const r = store[k]?.report;
      if (!r) continue;
      lines.push(`## ${labelOf(k)}`, '');
      for (const n of r.notes) lines.push(`_${n}_`);
      if (!r.findings.length) lines.push('', t('secRepNone'), '');
      for (const f of r.findings)
        lines.push(
          '',
          `### [${f.severity.toUpperCase()}] ${f.title}`,
          f.where ? `- ${t('secRepWhere')}: \`${f.where}\`` : '',
          f.category ? `- ${t('secRepCategory')}: ${f.category}` : '',
          f.detail ? `- ${t('secRepDetail')}: ${f.detail}` : '',
          f.fix ? `- ${t('secRepFix')}: ${f.fix}` : '',
        );
      lines.push('');
    }
    const path = await api().security.saveReport(lines.filter((l) => l !== undefined).join('\n'));
    if (path) toast(t('secExported'));
  };

  const diffOf = (kind: SecKind) => {
    const s = store[kind];
    if (!s?.report || !s.prev) return null;
    const now = new Set(s.report.findings.map(sig));
    const old = new Set(s.prev);
    const added = [...now].filter((x) => !old.has(x)).length;
    const resolved = [...old].filter((x) => !now.has(x)).length;
    return added || resolved ? { added, resolved } : null;
  };

  return (
    <div className="sec-section" ref={root}>
      <nav className="sv-nav" aria-label={t('securityTitle')}>
        <div className="sv-brand">
          <Icon name="shield" size={16} /> {t('securityTitle')}
        </div>
        {CATS.map((c) => {
          const saved =
            c.id !== 'dashboard' && c.id !== 'network' && c.id !== 'history'
              ? store[c.id]
              : undefined;
          const cc = saved?.report ? counts(saved.report.findings) : null;
          const label = t(c.label);
          const urgent = cc ? cc.crítico + cc.alto : 0;
          return (
            <Tooltip key={c.id} content={narrow ? label : null} side="right">
              <Button
                variant="ghost"
                className={`sv-nav-item ${cat === c.id ? 'on' : ''}`}
                // The label is hidden on a narrow tab, so the name is set here.
                aria-label={urgent ? `${label} (${urgent})` : label}
                aria-current={cat === c.id ? 'page' : undefined}
                onClick={() => setCat(c.id)}
              >
                <span className="sv-nav-icon">
                  <SvgOf k={c.id} />
                </span>
                <span className="sv-nav-label">{label}</span>
                {cc && urgent > 0 && (
                  <span
                    className="sv-nav-count"
                    aria-hidden="true"
                    style={{ background: SEV_COLOR(cc.crítico ? 'crítico' : 'alto') }}
                  >
                    {urgent}
                  </span>
                )}
              </Button>
            </Tooltip>
          );
        })}
      </nav>

      <div className="sv-content">
        {cat === 'dashboard' && (
          <div className="sv-dash">
            <div className="sv-dash-head">
              <div
                className="sv-score"
                style={{ ['--c' as string]: scoreColor, ['--p' as string]: `${score ?? 0}%` }}
              >
                <div className="sv-score-inner">
                  {/* No score yet: the ring stays in --border, but the dash must still be readable. */}
                  <strong style={{ color: score === null ? 'var(--fg-dim)' : scoreColor }}>
                    {score ?? '—'}
                  </strong>
                  <span>{t('secScore')}</span>
                </div>
              </div>
              <div className="sv-dash-sum">
                <h2>{t('secDashTitle')}</h2>
                <p className="dim">{t('secDashIntro')}</p>
                <div className="sv-badges">
                  {SEV_ORDER.map((s) => (
                    <Badge key={s} sev={s} n={total[s]} />
                  ))}
                  {anyRun && total.crítico + total.alto + total.medio + total.bajo === 0 && (
                    <span className="sv-clean">✓ {t('secClean')}</span>
                  )}
                  {scoreTrend.length > 1 && <Spark points={scoreTrend} />}
                </div>
                <div className="sv-dash-btns">
                  <Button
                    variant="primary"
                    disabled={running !== null}
                    loading={running !== null}
                    start={<Icon name="play" size={13} />}
                    onClick={() => void runAllLocal()}
                  >
                    {running ? `${t('secRunning')} ${labelOf(running)}…` : t('secRunAll')}
                  </Button>
                  {anyRun && (
                    <Button
                      start={<Icon name="download" size={13} />}
                      onClick={() => void exportReport()}
                    >
                      {t('secExport')}
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {byCat.length > 0 && (
              <div className="sv-section-block">
                <h3>{t('secByCategory')}</h3>
                <div className="sv-bars">
                  {byCat.map(([name, n]) => (
                    <div key={name} className="sv-bar-row">
                      <span className="sv-bar-label">{name}</span>
                      <div className="sv-bar-track">
                        <div className="sv-bar-fill" style={{ width: `${(n / maxCat) * 100}%` }} />
                      </div>
                      <span className="sv-bar-n">{n}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {topRisks.length > 0 && (
              <div className="sv-section-block">
                <h3>{t('secTopRisks')}</h3>
                <div className="sv-risks">
                  {topRisks.map((f, i) => (
                    <Button
                      key={i}
                      variant="ghost"
                      className="sv-risk"
                      onClick={() => setCat(f.kind)}
                    >
                      <span className="sv-sev" style={{ color: SEV_COLOR(f.severity) }}>
                        <SevIcon sev={f.severity} /> {sevText(f.severity).toUpperCase()}
                      </span>
                      <span className="sv-risk-title">{f.title}</span>
                      <span className="sv-where">{f.where ?? labelOf(f.kind)}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="sv-cards">
              {SCAN_KINDS.map((k) => {
                const saved = store[k];
                const cc = saved?.report ? counts(saved.report.findings) : null;
                const d = diffOf(k);
                return (
                  <Button key={k} variant="ghost" className="sv-card" onClick={() => setCat(k)}>
                    <div className="sv-card-top">
                      <SvgOf k={k} />
                      <strong>{labelOf(k)}</strong>
                    </div>
                    {cc ? (
                      <div className="sv-card-counts">
                        {SEV_ORDER.map((s) => (
                          <Badge key={s} sev={s} n={cc[s]} />
                        ))}
                        {cc.crítico + cc.alto + cc.medio + cc.bajo === 0 && (
                          <span className="sv-clean">✓</span>
                        )}
                      </div>
                    ) : (
                      <span className="dim">{t('secNotRun')}</span>
                    )}
                    {d && (
                      <span className="sv-diff">
                        {d.added ? (
                          <span className="up">{t('secDiffNew', { n: d.added })}</span>
                        ) : null}
                        {d.resolved ? (
                          <span className="down"> {t('secDiffResolved', { n: d.resolved })}</span>
                        ) : null}
                      </span>
                    )}
                    {saved?.at && (
                      <span className="sv-when">{new Date(saved.at).toLocaleString()}</span>
                    )}
                  </Button>
                );
              })}
            </div>
          </div>
        )}

        {(cat === 'project' || cat === 'deps' || cat === 'system') && (
          <div className="sv-panel">
            <div className="sv-panel-head">
              <h2>
                <SvgOf k={cat} size={18} /> {labelOf(cat)}
              </h2>
              <div className="sv-panel-actions">
                {(cat === 'project' || cat === 'deps') && !workspace && (
                  <span className="dim">{t('secOpenFolder')}</span>
                )}
                {diffOf(cat) && (
                  <span className="sv-diff">
                    {diffOf(cat)!.added ? <span className="up">+{diffOf(cat)!.added}</span> : null}
                    {diffOf(cat)!.resolved ? (
                      <span className="down"> −{diffOf(cat)!.resolved}</span>
                    ) : null}
                  </span>
                )}
                <Button
                  variant="primary"
                  disabled={
                    running === cat || ((cat === 'project' || cat === 'deps') && !workspace)
                  }
                  loading={running === cat}
                  start={<Icon name={store[cat] ? 'refresh' : 'play'} size={13} />}
                  onClick={() => void run(cat)}
                >
                  {running === cat
                    ? `${t('secRunning')}…`
                    : store[cat]
                      ? t('secRerun')
                      : t('securityRun')}
                </Button>
                {store[cat]?.report?.findings.length ? (
                  <Button
                    start={<Icon name="message" size={13} />}
                    onClick={() => explain(cat, store[cat]!.report!)}
                  >
                    {t('secAskAI')}
                  </Button>
                ) : null}
              </div>
            </div>
            {store[cat]?.report || store[cat]?.error !== undefined ? (
              <Findings
                report={store[cat]!.report}
                error={store[cat]!.error}
                kind={cat}
                onRetry={() => void run(cat)}
              />
            ) : (
              <PanelState
                kind="empty"
                icon={<SvgOf k={cat} size={20} />}
                title={t('secPressRun')}
              />
            )}
          </div>
        )}

        {cat === 'network' && (
          <div className="sv-panel">
            <h2>
              <SvgOf k="network" size={18} /> {t('scannerTitle')}
            </h2>
            <ScanTab />
          </div>
        )}

        {cat === 'site' && (
          <div className="sv-panel">
            <h2>
              <SvgOf k="site" size={18} /> {labelOf('site')}
            </h2>
            <div className="sv-scan-row">
              <Input
                value={siteUrl}
                aria-label={t('secSiteLabel')}
                placeholder={t('phSite')}
                onChange={(e) => setSiteUrl(e.target.value)}
                onKeyDown={(e) =>
                  e.key === 'Enter' && siteUrl.trim() && void run('site', { url: siteUrl.trim() })
                }
              />
              <Button
                variant="primary"
                disabled={running === 'site' || !siteUrl.trim()}
                loading={running === 'site'}
                start={<Icon name="play" size={13} />}
                onClick={() => void run('site', { url: siteUrl.trim() })}
              >
                {running === 'site' ? `${t('secRunning')}…` : t('securityRun')}
              </Button>
              {store.site?.report?.findings.length ? (
                <Button
                  start={<Icon name="message" size={13} />}
                  onClick={() => explain('site', store.site!.report!)}
                >
                  {t('secAskAI')}
                </Button>
              ) : null}
            </div>
            {(store.site?.report || store.site?.error !== undefined) && (
              <Findings
                report={store.site.report}
                error={store.site.error}
                kind="site"
                onRetry={() => void run('site', { url: siteUrl.trim() })}
              />
            )}
          </div>
        )}

        {cat === 'hash' && (
          <div className="sv-panel">
            <h2>
              <SvgOf k="hash" size={18} /> {labelOf('hash')}
            </h2>
            <p className="dim">{t('secHashIntro')}</p>
            <div className="sv-scan-row">
              <Input
                value={hashPath}
                aria-label={t('secHashLabel')}
                placeholder={t('phHashFile')}
                onChange={(e) => setHashPath(e.target.value)}
                onKeyDown={(e) =>
                  e.key === 'Enter' &&
                  hashPath.trim() &&
                  void run('hash', { path: hashPath.trim() })
                }
              />
              <Button
                variant="primary"
                disabled={running === 'hash' || !hashPath.trim()}
                loading={running === 'hash'}
                start={<Icon name="play" size={13} />}
                onClick={() => void run('hash', { path: hashPath.trim() })}
              >
                {running === 'hash' ? `${t('secRunning')}…` : t('secHashBtn')}
              </Button>
            </div>
            {store.hash?.error !== undefined && (
              <PanelState
                kind="error"
                message={t('secRunFailed')}
                detail={store.hash.error}
                onRetry={() => void run('hash', { path: hashPath.trim() })}
              />
            )}
            {store.hash?.report && (
              <pre className="sv-hash">{store.hash.report.notes.join('\n')}</pre>
            )}
          </div>
        )}

        {cat === 'history' && (
          <div className="sv-panel">
            <div className="sv-panel-head">
              <h2>
                <SvgOf k="history" size={18} /> {labelOf('history')}
              </h2>
              {history.length > 0 && (
                <Button
                  onClick={() => {
                    setHistory([]);
                    save(HIST, []);
                  }}
                >
                  {t('secClearHistory')}
                </Button>
              )}
            </div>
            {history.length === 0 ? (
              <PanelState
                kind="empty"
                icon={<SvgOf k="history" size={20} />}
                title={t('secNoHistory')}
              />
            ) : (
              <div className="sv-history">
                {history.map((h, i) => (
                  <div key={i} className="sv-hist-row">
                    <span
                      className="sv-hist-score"
                      style={{
                        color:
                          h.score >= 85
                            ? 'var(--ok)'
                            : h.score >= 60
                              ? 'var(--warn)'
                              : 'var(--danger)',
                      }}
                    >
                      {h.score}
                    </span>
                    <span className="sv-hist-kind">
                      <SvgOf k={h.kind} size={13} /> {labelOf(h.kind)}
                    </span>
                    <span className="sv-hist-counts">
                      {SEV_ORDER.map((s) => (h.c[s] ? <Badge key={s} sev={s} n={h.c[s]} /> : null))}
                      {h.c.crítico + h.c.alto + h.c.medio + h.c.bajo === 0 && (
                        <span className="sv-clean">✓</span>
                      )}
                    </span>
                    <span className="sv-when">{new Date(h.at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function explain(kind: SecKind, report: SecReportView) {
  const lines = report.findings
    .slice(0, 40)
    .map((f) => `- [${f.severity}] ${f.title}${f.where ? ` (${f.where})` : ''}`)
    .join('\n');
  askAgent(t('secExplainPrompt', { kind, lines }));
}

function fixOne(kind: SecKind, f: FindingView) {
  const item =
    `- [${f.severity}] ${f.title}${f.where ? t('secFixWhere', { where: f.where }) : ''}` +
    `${f.detail ? `\n  ${f.detail}` : ''}${f.fix ? `\n  ${t('secFixSuggestion', { fix: f.fix })}` : ''}`;
  askAgent(t('secFixPrompt', { kind, item }));
}
