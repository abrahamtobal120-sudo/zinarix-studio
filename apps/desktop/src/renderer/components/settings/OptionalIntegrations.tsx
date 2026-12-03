import { useState } from 'react';
import {
  INTEGRATIONS,
  INTEGRATION_CATEGORIES,
  enabledByDefault,
  type IntegrationInfo,
  type IntegrationStatus,
} from '../../../shared/integrations';
import { confirmDialog } from '../../confirm';
import { lang, t } from '../../i18n';
import { api, toast } from '../../store';
import { Badge, Button, Input, Switch } from '../../ui';
import './optional-integrations.css';

/**
 * Settings → Integraciones, the optional services (AWS, Neon, Slack, Notion…): grouped by
 * category, each with a switch. They start off; while off the agent does not see their
 * tools. Turning one on shows its fields and "Probar conexión" (a read-only call); turning it
 * off keeps the key, which "Olvidar llave" deletes.
 */

const OPTIONAL = INTEGRATIONS.filter((i) => !enabledByDefault(i));

/** Whether a service is optional (Settings shows it here instead of with the first ones). */
export function isOptionalIntegration(info: IntegrationInfo): boolean {
  return !enabledByDefault(info);
}

function OptionalCard({
  info,
  status,
  onStatus,
}: {
  info: IntegrationInfo;
  status?: IntegrationStatus;
  onStatus: (s: IntegrationStatus[]) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [back, setBack] = useState('');
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<{ ok: boolean; message: string } | null>(null);
  const on = status?.enabled === true;
  const connected = status?.connected === true;
  const saved = status?.values ?? {};
  const hasSaved = Object.keys(saved).length > 0;
  const run = async (fn: () => Promise<IntegrationStatus[]>, done?: string) => {
    setBusy(true);
    try {
      onStatus(await fn());
      if (done) toast(done);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const value = (key: string, secret?: boolean) =>
    values[key] ?? (secret ? '' : (saved[key] ?? ''));
  const noKey = !info.fields.length && info.id !== 'sheets';
  const state = noKey ? t('intgNoKey') : t(connected ? 'intgConnected' : 'intgMissing');
  return (
    <div className="bot-card integration-card">
      <h4 className="integration-head">
        <Switch
          checked={on}
          disabled={busy}
          aria-label={t('intgSwitch', { name: info.name })}
          onCheckedChange={(v) => {
            setTested(null);
            void run(() => api().integrations.setEnabled(info.id, v));
          }}
        />{' '}
        {info.name} {on && <Badge tone={connected ? 'ok' : 'warn'}>{state}</Badge>}
      </h4>
      <p className="small">{info.about}</p>
      {on && (
        <>
          {status?.detail && <p className="dim small">{status.detail}</p>}
          <p className="dim small">{info.help}</p>
          {info.fields.map((f) => (
            <div className="phone-url" key={f.key}>
              <Input
                type={f.secret ? 'password' : 'text'}
                aria-label={`${info.name} · ${f.label}`}
                placeholder={
                  f.secret && saved[f.key] ? t('intgSavedSecret') : (f.placeholder ?? f.label)
                }
                title={f.label}
                value={value(f.key, f.secret)}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            </div>
          ))}
          {(info.options ?? []).map((o) => (
            <label className="small integration-option" key={o.key}>
              <Switch
                checked={status?.options?.[o.key] === true}
                disabled={busy}
                onCheckedChange={(v) =>
                  void run(() => api().integrations.setOption(info.id, o.key, v))
                }
              />{' '}
              {lang !== 'en'
                ? o.label
                : o.key === 'notifyAgent'
                  ? t('intgNotifyAgent')
                  : o.key === 'first'
                    ? t('intgSearchFirst')
                    : o.label}
            </label>
          ))}
          {info.id === 'mercadolibre' && hasSaved && (
            <div className="phone-url">
              <Input
                type="text"
                aria-label={t('intgOauthBack')}
                placeholder={t('intgOauthBack')}
                value={back}
                onChange={(e) => setBack(e.target.value)}
              />
            </div>
          )}
          <div className="phone-url">
            {info.fields.length > 0 && (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(
                    async () => {
                      const merged: Record<string, string> = {};
                      for (const f of info.fields) merged[f.key] = value(f.key, f.secret);
                      const r = await api().integrations.set(info.id, merged);
                      setValues({});
                      return r;
                    },
                    t('intgSaved', { name: info.name }),
                  )
                }
              >
                {t('intgSave')}
              </Button>
            )}
            {info.id === 'sheets' && !connected && (
              <Button
                disabled={busy}
                onClick={() => {
                  toast(t('intgGoogleWait'));
                  void run(() => api().integrations.sheetsLogin());
                }}
              >
                {t('intgGoogleLogin')}
              </Button>
            )}
            {info.id === 'mercadolibre' && hasSaved && (
              <>
                <Button
                  disabled={busy}
                  onClick={() =>
                    void api()
                      .integrations.oauthStart(info.id)
                      .then(() => toast(t('intgOauthOpened')))
                      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)))
                  }
                >
                  {t('intgOauthStart')}
                </Button>
                <Button
                  disabled={busy || !back.trim()}
                  onClick={() =>
                    void run(
                      async () => {
                        const r = await api().integrations.oauthFinish(info.id, back.trim());
                        setBack('');
                        return r;
                      },
                      t('intgSaved', { name: info.name }),
                    )
                  }
                >
                  {t('intgOauthFinish')}
                </Button>
              </>
            )}
            {!noKey && (
              <Button
                disabled={busy || !connected}
                onClick={() => {
                  setBusy(true);
                  setTested(null);
                  void api()
                    .integrations.test(info.id)
                    .then(setTested)
                    .catch((e: unknown) =>
                      setTested({ ok: false, message: e instanceof Error ? e.message : String(e) }),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                {t('intgTest')}
              </Button>
            )}
            {(hasSaved || (info.id === 'sheets' && connected)) && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  if (
                    !(await confirmDialog(t('intgForgetConfirm', { name: info.name }), {
                      danger: true,
                    }))
                  )
                    return;
                  void run(
                    () => api().integrations.clear(info.id),
                    t('intgForgotten', { name: info.name }),
                  );
                }}
              >
                {t('intgForget')}
              </Button>
            )}
            {info.helpUrl && (
              <Button variant="ghost" onClick={() => void api().app.openExternal(info.helpUrl!)}>
                {t('intgHowTo')}
              </Button>
            )}
          </div>
          {tested && (
            <p className={`small ${tested.ok ? '' : 'error'}`} role="status">
              {tested.ok ? '✓ ' : '✗ '}
              {tested.message}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The optional services, by category. */
export function OptionalIntegrations({
  status,
  onStatus,
}: {
  status: IntegrationStatus[] | null;
  onStatus: (s: IntegrationStatus[]) => void;
}) {
  const by = new Map((status ?? []).map((s) => [s.id, s]));
  const total = OPTIONAL.length;
  const on = OPTIONAL.filter((i) => by.get(i.id)?.enabled).length;
  return (
    <section aria-labelledby="intg-optional">
      <h3 id="intg-optional">
        {t('intgOptionalTitle')}{' '}
        <span className="dim small">· {t('intgCount', { on, total })}</span>
      </h3>
      <p className="dim small">{t('intgOptionalIntro')}</p>
      {INTEGRATION_CATEGORIES.map((c) => {
        const list = OPTIONAL.filter((i) => i.category === c.id);
        if (!list.length) return null;
        return (
          <div key={c.id} className="integration-category">
            <h4 className="dim">{lang === 'en' ? c.en : c.es}</h4>
            {list.map((i) => (
              <OptionalCard key={i.id} info={i} status={by.get(i.id)} onStatus={onStatus} />
            ))}
          </div>
        );
      })}
    </section>
  );
}
