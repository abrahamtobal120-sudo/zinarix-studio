import { useEffect, useRef, useState } from 'react';
import type { ScanResultView } from '../../shared/api';
import { t } from '../i18n';
import { api, newRequestId, setState } from '../store';
import { Button, Checkbox, Field, Input, ProgressBar, SegmentedControl, Tooltip } from '../ui';
import { Icon } from './Icon';
import { ModalShell } from './ModalShell';
import { ModalCloseButton } from '../ui/Modal';
import { tcap } from '../tableStrings';

const presets = (): { id: string; label: string; ports?: string }[] => [
  { id: 'top', label: t('scanTop100'), ports: undefined },
  {
    id: 'common',
    label: t('scanCommon'),
    ports: '21,22,23,25,53,80,110,143,443,445,3306,3389,5432,6379,8080,8443,27017',
  },
  { id: 'web', label: t('scanWeb'), ports: '80,443,3000,5000,5173,8000,8080,8443,8888' },
  { id: 'all', label: t('scanAll'), ports: '1-65535' },
  { id: 'custom', label: t('scanCustom') },
];

/** Private LAN / localhost — a public target needs the authorization checkbox. */
function looksPrivate(target: string): boolean {
  const t = target
    .trim()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .split(':')[0]!;
  return (
    t === 'localhost' ||
    t === '::1' ||
    /^127\./.test(t) ||
    /^10\./.test(t) ||
    /^192\.168\./.test(t) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(t)
  );
}

export function Scanner() {
  const [target, setTarget] = useState('localhost');
  const [preset, setPreset] = useState('top');
  const [customPorts, setCustomPorts] = useState('1-1024');
  const [service, setService] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ScanResultView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef<string | null>(null);
  const isPublic = target.trim() !== '' && !looksPrivate(target);

  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'scan:progress' && ev.requestId === reqId.current)
          setProgress({ done: ev.done, total: ev.total });
      }),
    [],
  );

  const run = async () => {
    if (busy || !target.trim()) return;
    if (isPublic && !authorized) return;
    const ports = presets().find((p) => p.id === preset)?.ports;
    const id = newRequestId();
    reqId.current = id;
    setBusy(true);
    setError(null);
    setResult(null);
    setProgress({ done: 0, total: 1 });
    try {
      const r = await api().security.scan(id, {
        target: target.trim(),
        ports: preset === 'custom' ? customPorts : ports,
        serviceDetection: service,
        authorized: isPublic ? authorized : undefined,
      });
      setResult(r);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e),
      );
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const stop = () => {
    if (reqId.current) void api().security.scanAbort(reqId.current);
  };
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  // Closing (or being replaced by another modal) while scanning stops the scan.
  useEffect(
    () => () => {
      if (busyRef.current && reqId.current) void api().security.scanAbort(reqId.current);
    },
    [],
  );
  const close = () => {
    if (busy) stop();
    setState({ modal: null });
  };
  const pct = progress ? Math.round((progress.done / Math.max(progress.total, 1)) * 100) : 0;

  const totalOpen = result?.hosts.reduce((n, h) => n + h.openPorts.length, 0) ?? 0;
  return (
    <ModalShell
      onClose={close}
      // A stray click outside must not throw away a scan in progress.
      onBackdrop={busy ? null : close}
      className="scanner"
      labelledBy="scanner-title"
    >
      <ModalCloseButton corner onClick={close} />
      <h2 id="scanner-title">
        <Icon name="wifi" size={16} /> {t('scannerTitle')}
      </h2>
      <p className="dim">{t('scannerIntro')}</p>

      <div className="scan-form">
        <Field label={t('scannerTarget')} className="scan-target">
          <Input
            value={target}
            placeholder={t('phScanTarget')}
            spellCheck={false}
            onChange={(e) => setTarget(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void run()}
          />
        </Field>
        <div className="scan-presets">
          <SegmentedControl
            label={t('scanPresetsLabel')}
            options={presets().map((p) => ({ value: p.id, label: p.label }))}
            value={preset}
            onValueChange={setPreset}
          />
          {preset === 'custom' && (
            <Input
              className="scan-ports"
              aria-label={t('scanCustom')}
              value={customPorts}
              placeholder="22,80,443,8000-8100"
              spellCheck={false}
              onChange={(e) => setCustomPorts(e.target.value)}
            />
          )}
        </div>
        <Checkbox
          className="scan-opt"
          checked={service}
          onChange={(e) => setService(e.target.checked)}
          label={t('scannerService')}
        />
      </div>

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

      <div className="scan-actions">
        {busy ? (
          <Button variant="danger" start={<Icon name="stop" size={13} />} onClick={stop}>
            {t('scannerStop')}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={!target.trim() || (isPublic && !authorized)}
            start={<Icon name="play" size={13} />}
            onClick={() => void run()}
          >
            {t('scannerRun')}
          </Button>
        )}
        {progress && (
          <div className="scan-progress">
            <ProgressBar value={pct / 100} label={t('scannerTitle')} />
            <span aria-hidden="true">
              {pct}% ({progress.done}/{progress.total})
            </span>
          </div>
        )}
      </div>

      {error && (
        <div className="scan-error" role="alert">
          <Icon name="warning" size={13} /> {error}
        </div>
      )}

      {result && (
        <div className="scan-results">
          <div className="scan-summary">
            {t('scannerSummary', {
              open: totalOpen,
              hosts: result.hosts.length,
              ports: result.scannedPorts,
            })}
          </div>
          {result.hosts.length === 0 && <p className="dim">{t('scannerNoneOpen')}</p>}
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
                        {p.port}{' '}
                        {p.risky && (
                          <Tooltip content={t('scannerRisky')}>
                            <span role="img" aria-label={t('scannerRisky')}>
                              <Icon name="warning" size={12} />
                            </span>
                          </Tooltip>
                        )}
                      </td>
                      <td>{p.service}</td>
                      <td className="scan-banner">{p.banner ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {totalOpen > 0 && (
            <Button
              variant="ghost"
              className="scan-explain"
              start={<Icon name="message" size={13} />}
              onClick={() => {
                close();
                import('./Chat').then((m) =>
                  m.askAgent(
                    t('scanExplainPrompt', {
                      target: target.trim(),
                      ports: result.hosts
                        .map(
                          (h) =>
                            `${h.host}: ${h.openPorts.map((p) => `${p.port} ${p.service}${p.banner ? ` (${p.banner})` : ''}`).join(', ')}`,
                        )
                        .join('\n'),
                    }),
                  ),
                );
              }}
            >
              {t('scannerExplain')}
            </Button>
          )}
        </div>
      )}
      <p className="sec-legal">{t('scannerLegal')}</p>
    </ModalShell>
  );
}
