import { useCallback, useEffect, useState } from 'react';
import type { AboutInfo } from '../../../shared/api';
import { ACCOUNT_URL } from '../../../shared/account';
import { formatAbout } from '../../../shared/buildInfo';
import { lang, t } from '../../i18n';
import { api, setState, toast, updatePrefs, useStore } from '../../store';
import { Button, PanelState, Skeleton } from '../../ui';
import { CopyButton, SuccessCheck, announceFeedback, useFlash } from '../../ui/Feedback';
import { Icon } from '../Icon';
import { planLabel } from '../Plan';
import { tab, type KeyAb } from './aboutStrings';
import { Toggle } from './Toggle';
import './about.css';

/** One row of the detail table: its name, what it shows, what a click copies and its tooltip. */
export interface AboutRow {
  key: KeyAb;
  value: string;
  copy: string;
  title?: string;
}

const EDITIONS: Record<string, KeyAb> = {
  latest: 'editionLatest',
  pro: 'editionPro',
  ai: 'editionAi',
  proai: 'editionProai',
};

const CHANNELS: Record<AboutInfo['channel'], KeyAb> = {
  stable: 'channelStable',
  beta: 'channelBeta',
  dev: 'channelDev',
};

/** The build date in the user's time zone ("25 nov 2026, 12:04"); empty when unknown. */
export function localBuildDate(iso: string, locale: string = lang): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'es', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

/**
 * The 11 rows of the table. The commit shows its 7 characters and copies the whole hash; the
 * date shows the local time and copies the ISO date (both are the tooltip too).
 */
export function aboutRows(info: AboutInfo): AboutRow[] {
  const unknown = tab('unknown');
  const plain = (key: KeyAb, v: string): AboutRow => ({
    key,
    value: v || unknown,
    copy: v || unknown,
  });
  const edition = EDITIONS[info.edition];
  const commitKnown = info.commit && info.commit !== 'unknown';
  const short = commitKnown ? info.commitShort : unknown;
  const date = localBuildDate(info.builtAt);
  return [
    plain('rowVersion', info.version),
    plain('rowChannel', tab(CHANNELS[info.channel])),
    plain('rowEdition', edition ? `${tab(edition)} (${info.edition})` : info.edition),
    {
      key: 'rowCommit',
      value: info.dirty ? `${short} ${tab('dirty')}` : short,
      copy: commitKnown ? info.commit : unknown,
      title: commitKnown ? info.commit : undefined,
    },
    {
      key: 'rowBuilt',
      value: date || unknown,
      copy: info.builtAt || unknown,
      title: info.builtAt || undefined,
    },
    plain('rowElectron', info.electron),
    plain('rowChromium', info.chromium),
    plain('rowNode', info.node),
    plain('rowV8', info.v8),
    plain('rowOs', info.os),
    plain('rowArch', info.arch),
  ];
}

/** Copies `text`; the button shows a mark for a moment and the reader hears `done`. */
function useCopy(): [ReturnType<typeof useFlash>[0], (text: string, done: string) => void] {
  const [state, flash] = useFlash();
  const copy = useCallback(
    (text: string, done: string) => {
      navigator.clipboard.writeText(text).then(
        () => {
          flash('ok');
          announceFeedback(done);
        },
        () => {
          flash('error');
          announceFeedback(t('copyFailed'));
        },
      );
    },
    [flash],
  );
  return [state, copy];
}

function DetailRow({ row }: { row: AboutRow }) {
  const [state, copy] = useCopy();
  const label = tab(row.key);
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>
        <button
          type="button"
          className="about-value"
          data-feedback={state ?? undefined}
          aria-label={tab('copyRow', { label, value: row.copy })}
          title={row.title}
          onClick={() => copy(row.copy, tab('copiedRow', { label }))}
        >
          <span className="about-value-text">{row.value}</span>
          <span className="about-value-icon" aria-hidden="true">
            {state === 'ok' ? (
              <SuccessCheck size={12} />
            ) : (
              <Icon name={state === 'error' ? 'warning' : 'copy'} size={12} />
            )}
          </span>
        </button>
      </td>
    </tr>
  );
}

/** The version as a big button: copies the number (F7.3.2 counts its presses). */
function VersionButton({ version }: { version: string }) {
  const [state, copy] = useCopy();
  return (
    <button
      type="button"
      className="about-version"
      data-feedback={state ?? undefined}
      aria-label={tab('versionButtonName', { version })}
      onClick={() => copy(version, t('copied'))}
    >
      {tab('versionButton', { version })}
      {state === 'ok' && (
        <span className="about-version-mark" aria-hidden="true">
          <SuccessCheck size={14} />
        </span>
      )}
    </button>
  );
}

type Check =
  { kind: 'idle' } | { kind: 'busy' } | { kind: 'none' } | { kind: 'error'; message: string };

/** "Buscar actualizaciones" and what it found (a new version comes as the store's `update`). */
function Updates({ version }: { version: string }) {
  const [check, setCheck] = useState<Check>({ kind: 'idle' });
  const update = useStore((s) => s.update);
  const run = async () => {
    setCheck({ kind: 'busy' });
    try {
      const found = await api().app.checkUpdates();
      setCheck({ kind: found ? 'idle' : 'none' });
    } catch (e) {
      setCheck({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="about-updates">
      <Button
        onClick={() => void run()}
        loading={check.kind === 'busy'}
        data-setting={tab('checkUpdates')}
        start={<Icon name="download" size={14} />}
      >
        {tab('checkUpdates')}
      </Button>
      <div role="status" className="about-update-state">
        {check.kind === 'busy' && tab('checking')}
        {check.kind === 'none' && !update && tab('upToDate', { version })}
        {update && (
          <span className="about-update-found">
            {update.state === 'ready'
              ? t('updReady', { v: update.version })
              : update.url
                ? t('updAvailable', { v: update.version })
                : t('updDownloading', { v: update.version })}
            {update.state === 'ready' && (
              <Button size="sm" variant="primary" onClick={() => void api().app.installUpdate()}>
                {t('updRestart')}
              </Button>
            )}
            {update.state === 'available' && update.url && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => void api().app.openExternal(update.url!)}
              >
                {t('updDownload')}
              </Button>
            )}
          </span>
        )}
      </div>
      {check.kind === 'error' && (
        <p role="alert" className="about-update-error">
          {tab('updateFailed', { error: check.message })}
        </p>
      )}
    </div>
  );
}

type Load =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; info: AboutInfo };

/** Settings → About (Rediseño F7.2.1): what this build is, to copy into a bug report. */
export function AboutSection() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const license = useStore((s) => s.license);
  const showVersion = useStore((s) => s.prefs.showVersionInStatusBar);
  const read = useCallback(() => {
    setLoad({ kind: 'loading' });
    api()
      .app.about()
      .then(
        (info) => setLoad({ kind: 'ok', info }),
        (e: unknown) =>
          setLoad({ kind: 'error', message: e instanceof Error ? e.message : String(e) }),
      );
  }, []);
  useEffect(read, [read]);

  if (load.kind === 'loading')
    return (
      <div className="about-section" aria-busy="true">
        <span className="ui-sr-only" role="status">
          {tab('loading')}
        </span>
        <div className="about-head" aria-hidden="true">
          <Skeleton variant="avatar" width={56} height={56} />
          <Skeleton lines={2} width={220} />
        </div>
        <div aria-hidden="true">
          <Skeleton variant="row" lines={11} />
        </div>
      </div>
    );
  if (load.kind === 'error')
    return (
      <div className="about-section">
        <PanelState kind="error" message={tab('loadFailed')} detail={load.message} onRetry={read} />
      </div>
    );

  const info = load.info;
  const exportDiagnostics = async () => {
    const path = await api().app.exportDiagnostics();
    if (path) toast(t('diagnosticsSaved', { path }));
  };
  return (
    <div className="about-section">
      <div className="about-head" data-setting={tab('title')}>
        <img className="about-logo" src="./logo.svg" alt="" width={56} height={56} />
        <div className="about-id">
          <h3 className="about-name">{info.name}</h3>
          <p className="about-plan">{tab('plan', { plan: planLabel(license) })}</p>
          <VersionButton version={info.version} />
        </div>
      </div>
      <p className="about-lead">{tab('lead')}</p>

      <h3>{tab('details')}</h3>
      <table className="about-table">
        {/* The heading above is what the eye reads; the caption names the table for readers. */}
        <caption className="ui-sr-only">{tab('details')}</caption>
        <tbody>
          {aboutRows(info).map((row) => (
            <DetailRow key={row.key} row={row} />
          ))}
        </tbody>
      </table>
      <div className="about-copy-all" data-setting={tab('copyAll')}>
        <CopyButton text={() => formatAbout(info)} label={tab('copyAll')} showLabel />
      </div>
      {/* F7.2.2: the version at the end of the status bar opens this section. */}
      <Toggle
        label={tab('showVersion')}
        hint={tab('showVersionHint')}
        checked={showVersion}
        onChange={(v) => void updatePrefs({ showVersionInStatusBar: v })}
      />

      <h3>{tab('actions')}</h3>
      <Updates version={info.version} />
      <div className="about-actions">
        <Button
          onClick={() => setState({ modal: { kind: 'whatsNew' } })}
          start={<Icon name="sparkle" size={14} />}
        >
          {t('newsMenu')}
        </Button>
        <Button
          onClick={() => setState({ modal: { kind: 'licenses' } })}
          start={<Icon name="books" size={14} />}
        >
          {t('licensesTitle')}
        </Button>
        <Button
          onClick={() => void exportDiagnostics()}
          start={<Icon name="archive" size={14} />}
          data-setting={t('exportDiagnostics')}
        >
          {t('exportDiagnostics')}
        </Button>
        <Button
          onClick={() => void api().app.openExternal(ACCOUNT_URL)}
          start={<Icon name="globe" size={14} />}
        >
          {tab('website')}
        </Button>
      </div>
    </div>
  );
}
