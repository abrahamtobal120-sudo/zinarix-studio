import { useEffect, useState } from 'react';
import type { CloudSyncStatus, SupabaseProjectView, SupabaseStatus } from '../../shared/api';
import { t } from '../i18n';
import { confirmDialog } from '../confirm';
import { api, toast } from '../store';
import { Icon } from './Icon';
import { Button, Field, Input, PanelState, Select } from '../ui';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings → Cloud: links one of the user's own Supabase projects and syncs chats, memories
 * and usage there, end-to-end encrypted with a passphrase only the user knows.
 */
export function CloudSection() {
  const [status, setStatus] = useState<CloudSyncStatus | null>(null);
  const [sb, setSb] = useState<SupabaseStatus | null>(null);
  const [projects, setProjects] = useState<SupabaseProjectView[]>([]);
  const [ref, setRef] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  /** The first status or the Supabase list could not be read: shown with "Retry". */
  const [failed, setFailed] = useState<'status' | 'supabase' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setFailed(null);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    void api()
      .cloud.status()
      .then(setStatus)
      .catch(() => setFailed('status'));
  }, [attempt]);
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'cloud:status') setStatus(ev.status);
      }),
    [],
  );

  // null while the status loads; the Supabase list is only needed when the cloud is not connected.
  const connected = status ? status.connected : null;
  useEffect(() => {
    if (connected !== false) return;
    void api()
      .supabase.status()
      .then(async (s) => {
        setSb(s);
        if (!s.connected) return;
        const list = await api().supabase.projects();
        setProjects(list);
        setRef((r) => r || list[0]?.ref || '');
      })
      .catch((e) => {
        toast(errText(e));
        setFailed('supabase');
      });
  }, [connected, attempt]);

  const run = async (fn: () => Promise<CloudSyncStatus>) => {
    setBusy(true);
    try {
      setStatus(await fn());
    } catch (e) {
      toast(errText(e));
      void api()
        .cloud.status()
        .then(setStatus)
        .catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const connect = () => {
    if (pass.length < 8) return toast(t('cloudPassShort'));
    if (pass !== pass2) return toast(t('cloudPassMismatch'));
    void run(async () => {
      const s = await api().cloud.connect(sb?.active ?? null, ref, pass);
      setPass('');
      setPass2('');
      toast(t('cloudConnected'));
      return s;
    });
  };

  const disconnect = async () => {
    if (!(await confirmDialog(t('cloudDisconnectConfirm')))) return;
    void run(() => api().cloud.disconnect());
  };

  return (
    <>
      <h3>{t('cloudTitle')}</h3>
      <p className="dim small">{t('cloudHint')}</p>

      {failed ? (
        <PanelState
          kind="error"
          message={failed === 'status' ? t('cloudLoadError') : t('cloudSupabaseError')}
          onRetry={retry}
        />
      ) : !status ? (
        <PanelState kind="loading" rows={2} />
      ) : status.connected ? (
        <div className="phone-card">
          <p>
            <Icon name="cloud" size={14} />{' '}
            {t('cloudLinked', { name: status.projectName ?? status.ref ?? '' })}
          </p>
          <p className="dim small">
            {status.syncing
              ? t('cloudSyncing')
              : status.lastSync
                ? t('cloudLast', {
                    when: new Date(status.lastSync).toLocaleString(),
                    in: status.lastIn,
                    out: status.lastOut,
                  })
                : t('cloudNever')}
          </p>
          {status.lastError && <p className="small error-text">{status.lastError}</p>}
          <div className="knowledge-add">
            <Button
              variant="primary"
              start={<Icon name="sync" size={13} />}
              disabled={busy || status.syncing}
              onClick={() => void run(() => api().cloud.syncNow())}
            >
              {t('cloudSyncNow')}
            </Button>
            <Button disabled={busy} onClick={() => void disconnect()}>
              {t('cloudDisconnect')}
            </Button>
          </div>
          <p className="settings-hint">{t('cloudWhat')}</p>
        </div>
      ) : !sb ? (
        <PanelState kind="loading" rows={2} />
      ) : !sb.connected ? (
        <p className="dim small">{t('cloudNeedSupabase')}</p>
      ) : (
        <div className="phone-card">
          <Field label={t('cloudProject')}>
            <Select
              value={ref}
              disabled={busy}
              onChange={(e) => setRef(e.target.value)}
              options={projects.map((p) => ({ value: p.ref, label: `${p.name} (${p.region})` }))}
            />
          </Field>
          {!projects.length && (
            <PanelState
              kind="empty"
              icon={<Icon name="cloud" size={20} />}
              title={t('cloudNoProjects')}
            />
          )}
          <Field label={t('cloudPass')}>
            <Input
              type="password"
              autoComplete="new-password"
              value={pass}
              disabled={busy}
              onChange={(e) => setPass(e.target.value)}
            />
          </Field>
          <Field label={t('cloudPassAgain')} hint={t('cloudPassHint')}>
            <Input
              type="password"
              autoComplete="new-password"
              value={pass2}
              disabled={busy}
              onChange={(e) => setPass2(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') connect();
              }}
            />
          </Field>
          <Button
            variant="primary"
            start={<Icon name="cloud" size={13} />}
            loading={busy}
            disabled={!ref || !pass}
            onClick={connect}
          >
            {busy ? t('cloudConnecting') : t('cloudConnect')}
          </Button>
        </div>
      )}
    </>
  );
}
