import { useEffect, useMemo, useState } from 'react';
import type { BotKind, BotsStatus, PhoneStatus } from '../../../shared/api';
import { REMOTE_APP_APK } from '../../../shared/api';
import { t } from '../../i18n';
import { confirmDialog } from '../../confirm';
import { qrEncode } from '../../qr';
import { api, setState, toast, useStore } from '../../store';
import { Icon } from '../Icon';
import { Button, Field, IconButton, Input, SegmentedControl, Switch } from '../../ui';
import { Toggle } from './Toggle';

/** QR of a link, drawn as SVG on white so any phone camera reads it. */
function QrCode({ text }: { text: string }) {
  const grid = useMemo(() => qrEncode(text), [text]);
  if (!grid) return null;
  const n = grid.length;
  let d = '';
  grid.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    }),
  );
  return (
    <svg
      className="phone-qr"
      role="img"
      aria-label={t('phoneQrLabel', { url: text })}
      viewBox={`0 0 ${n + 8} ${n + 8}`}
      shapeRendering="crispEdges"
    >
      <rect width={n + 8} height={n + 8} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Remote control from a phone: start/stop, QR, address and PIN, on the Wi-Fi or from anywhere. */
export function PhoneSection() {
  const status = useStore((s) => s.phone);
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<'lan' | 'remote'>('lan');
  useEffect(() => {
    void api()
      .phone.status()
      .then((phone) => {
        setState({ phone });
        if (phone.remote?.url) setWhere('remote');
      })
      .catch(() => undefined);
  }, []);
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      const phone = on ? await api().phone.start() : await api().phone.stop();
      setState({ phone });
      if (phone.error) toast(phone.error);
    } finally {
      setBusy(false);
    }
  };
  const toggleRemote = async (on: boolean) => {
    setBusy(true);
    try {
      const phone = await api().phone.remote(on);
      setState({ phone });
      if (phone.remote?.error) toast(phone.remote.error);
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text);
    toast(t('copied'));
  };
  const remote = status.remote;
  const remoteOn = !!remote && !remote.error;
  const state = !status.running ? 'off' : status.phones > 0 ? 'ok' : 'wait';
  const link = where === 'lan' ? status.url : remote?.url;

  const pairing = (url: string, note: string) => (
    <div className="phone-pair">
      <QrCode text={url} />
      <div className="phone-steps">
        <div className="phone-step">
          <span className="phone-num">1</span>
          <span>{where === 'lan' ? t('phoneScanLan') : t('phoneScanRemote')}</span>
        </div>
        <div className="phone-url">
          <code title={url}>{url}</code>
          <IconButton
            size="sm"
            aria-label={t('copy')}
            icon={<Icon name="copy" size={14} />}
            onClick={() => copy(url)}
          />
        </div>
        <div className="phone-step">
          <span className="phone-num">2</span>
          <span>{t('phoneStep3')}</span>
        </div>
        <div className="phone-pin">
          {(status.pin ?? '').split('').map((c, i) => (
            <span key={i}>{c}</span>
          ))}
        </div>
        <p className="settings-hint">{note}</p>
        {where === 'lan' && status.fingerprint && (
          <p className="settings-hint" title={status.fingerprint}>
            {t('phoneCertFp', {
              fp: status.fingerprint
                .slice(0, 16)
                .toUpperCase()
                .replace(/(..)(?!$)/g, '$1:'),
            })}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <>
      <h3>{t('phoneTitle')}</h3>
      <p className="dim small">{t('phoneHint')}</p>

      <div className={`phone-hero ${state}`}>
        <span className="phone-hero-icon">
          <Icon name="smartphone" size={22} />
        </span>
        <span className="phone-hero-text">
          <span className="settings-label">{t('phoneEnable')}</span>
          <span className="phone-status">
            <i />
            {state === 'off'
              ? t('phoneOff')
              : state === 'ok'
                ? t('phoneConnected', { n: status.phones })
                : t('phoneWaiting')}
          </span>
          <span className="settings-hint">{t('phoneEnableHint')}</span>
        </span>
        <Switch
          aria-label={t('phoneEnable')}
          checked={status.running}
          disabled={busy}
          onCheckedChange={(on) => void toggle(on)}
        />
      </div>

      {status.running && (
        <div className="phone-card">
          <div className="phone-tabs">
            <SegmentedControl
              label={t('phoneWhere')}
              value={where}
              onValueChange={setWhere}
              options={[
                { value: 'lan', icon: <Icon name="wifi" size={14} />, label: t('phoneLan') },
                {
                  value: 'remote',
                  icon: <Icon name="globe" size={14} />,
                  label: (
                    <>
                      {t('phoneRemote')}
                      {remote?.url && <span className="phone-dot" />}
                    </>
                  ),
                },
              ]}
            />
          </div>

          {where === 'lan' && link && pairing(link, `${t('phoneLanSame')} ${t('phoneFirewall')}`)}

          {where === 'remote' && (
            <>
              {remote?.url ? (
                pairing(
                  remote.url,
                  remote.fixed
                    ? `${t('phoneFixedOn', { host: status.fixedHost ?? '' })}. ${t('phoneRemoteWarn')}`
                    : remote.permanent
                      ? `${t('phonePermanentNote')} ${t('phoneRemoteWarn')}`
                      : `${remote.relayError ?? t('phoneRandomNote')} ${t('phoneRemoteWarn')}`,
                )
              ) : (
                <div className="phone-remote-off">
                  <Icon name="globe" size={28} />
                  <p className="small">{t('phoneRemoteHint')}</p>
                  {remote?.progress && <p className="dim small">{remote.progress}</p>}
                  {remote?.error && <p className="phone-error small">{remote.error}</p>}
                  <Button
                    variant="primary"
                    disabled={busy || (remoteOn && !remote?.url)}
                    onClick={() => void toggleRemote(true)}
                  >
                    {busy || (remoteOn && !remote?.url)
                      ? t('phoneRemoteStarting')
                      : t('phoneRemoteOn')}
                  </Button>
                </div>
              )}
              {remote?.url && (
                <div className="phone-card-foot">
                  <Button disabled={busy} onClick={() => void toggleRemote(false)}>
                    {t('phoneRemoteOff')}
                  </Button>
                </div>
              )}
              <FixedLink status={status} />
            </>
          )}
        </div>
      )}

      <PhoneAppCard status={status} onCopy={copy} />

      {status.running && <PhoneDevices status={status} />}

      {status.running && <PhoneAllowCard status={status} />}

      {status.running && <PhoneSecurityCard status={status} />}

      {status.running && <BotsSection pin={status.pin} />}
    </>
  );
}

/**
 * The Android app of the remote. This Zinarix ships it: a QR to download it from this computer
 * (same Wi-Fi, while the remote is on) and a button to save the .apk. Builds without it fall
 * back to the latest one on GitHub.
 */
function PhoneAppCard({ status, onCopy }: { status: PhoneStatus; onCopy: (text: string) => void }) {
  const [info, setInfo] = useState<{ version: string; bytes: number } | null | undefined>();
  useEffect(() => {
    let live = true;
    api()
      .phone.appInfo()
      .then((i) => live && setInfo(i))
      .catch(() => live && setInfo(null));
    return () => {
      live = false;
    };
  }, []);
  const link = (info && status.apkUrl) || REMOTE_APP_APK;
  const save = async () => {
    try {
      if (await api().phone.saveApp()) toast(t('phoneAppSaved'));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="phone-card phone-app">
      <div className="phone-pair">
        <QrCode text={link} />
        <div className="phone-steps">
          <span className="settings-label">
            <Icon name="smartphone" size={14} /> {t('phoneAppTitle')}
            {info && <span className="dim small"> · v{info.version}</span>}
          </span>
          <p className="settings-hint">{t('phoneAppHint')}</p>
          <p className="settings-hint">
            {info && status.apkUrl ? t('phoneAppStepsLocal') : t('phoneAppSteps')}
          </p>
          <div className="phone-url">
            <code title={link}>{link}</code>
            <IconButton
              size="sm"
              aria-label={t('copy')}
              icon={<Icon name="copy" size={14} />}
              onClick={() => onCopy(link)}
            />
          </div>
          {info && (
            <div className="phone-app-actions">
              <Button
                variant="ghost"
                start={<Icon name="download" size={14} />}
                onClick={() => void save()}
              >
                {t('phoneAppSave')} ({Math.max(1, Math.round(info.bytes / 1024))} KB)
              </Button>
            </div>
          )}
          <p className="settings-hint phone-app-ios">
            <Icon name="info" size={13} /> {t('phoneAppIos')}
          </p>
        </div>
      </div>
    </div>
  );
}

/** "now", "5 min ago"… */
function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 90) return t('phoneNow');
  const n =
    s < 3600
      ? `${Math.round(s / 60)} min`
      : s < 86400
        ? `${Math.round(s / 3600)} h`
        : `${Math.round(s / 86400)} d`;
  return t('phoneAgo', { n });
}

/** The paired phones (kept across restarts): disconnect one or all. */
function PhoneDevices({ status }: { status: PhoneStatus }) {
  const devices = status.devices ?? [];
  const forget = async (id: string | null) => {
    if (!id && !(await confirmDialog(t('phoneForgetAllConfirm')))) return;
    setState({ phone: await api().phone.forget(id) });
  };
  return (
    <div className="phone-card phone-devices">
      <div className="phone-devices-head">
        <b>{t('phoneDevices')}</b>
        {status.autostart && <span className="dim small">{t('phoneAuto')}</span>}
      </div>
      {!devices.length && <p className="dim small">{t('phoneNoDevices')}</p>}
      {devices.map((d) => (
        <div className="phone-device" key={d.id}>
          <Icon name="smartphone" size={16} />
          <span className="phone-device-name">
            {d.name}
            <small className="dim">
              {t('phoneSeen', { when: ago(d.seen ?? d.at) })}
              {d.remote ? ` · ${t('phoneViaNet')}` : ''}
            </small>
          </span>
          <Button size="sm" onClick={() => void forget(d.id)}>
            {t('phoneForget')}
          </Button>
        </div>
      ))}
      {devices.length > 1 && (
        <div className="phone-card-foot">
          <Button variant="danger" onClick={() => void forget(null)}>
            {t('phoneForgetAll')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** What the paired phones may use besides the chats: files, terminal, git. */
function PhoneAllowCard({ status }: { status: PhoneStatus }) {
  const allow = status.allow ?? { files: true, terminal: true, git: true };
  const set = async (patch: Partial<typeof allow>) => {
    setState({ phone: await api().phone.allow({ ...allow, ...patch }) });
  };
  return (
    <div className="phone-card phone-devices">
      <div className="phone-devices-head">
        <b>{t('phoneAllowTitle')}</b>
      </div>
      <p className="dim small">{t('phoneAllowHint')}</p>
      <Toggle
        label={t('phoneAllowFiles')}
        hint={t('phoneAllowFilesHint')}
        checked={allow.files}
        onChange={(files) => void set({ files })}
      />
      <Toggle
        label={t('phoneAllowTerminal')}
        hint={t('phoneAllowTerminalHint')}
        checked={allow.terminal}
        onChange={(terminal) => void set({ terminal })}
      />
      <Toggle
        label={t('phoneAllowGit')}
        hint={t('phoneAllowGitHint')}
        checked={allow.git}
        onChange={(git) => void set({ git })}
      />
      <Toggle
        label={t('phoneAllowConfig')}
        hint={t('phoneAllowConfigHint')}
        checked={allow.config !== false}
        onChange={(config) => void set({ config })}
      />
    </div>
  );
}

/**
 * D1: the LAN goes over HTTPS with a certificate pinned at pairing. The old plain-http mode for
 * the browser (opt-in, with a warning while it is on) and a new certificate (every phone pairs
 * again).
 */
function PhoneSecurityCard({ status }: { status: PhoneStatus }) {
  const [busy, setBusy] = useState(false);
  const setLanBrowser = async (on: boolean) => {
    setState({ phone: await api().phone.lanBrowser(on) });
  };
  const regenerate = async () => {
    if (!(await confirmDialog(t('phoneRegenCertConfirm'), { danger: true }))) return;
    setBusy(true);
    try {
      setState({ phone: await api().phone.regenerateCert() });
      toast(t('phoneRegenCertDone'));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="phone-card phone-devices">
      <div className="phone-devices-head">
        <b>{t('phoneSecurityTitle')}</b>
      </div>
      <p className="dim small">{t('phoneSecurityHint')}</p>
      <Toggle
        label={t('phoneLanBrowser')}
        hint={t('phoneLanBrowserHint')}
        checked={!!status.lanBrowser}
        onChange={(on) => void setLanBrowser(on)}
      />
      {status.lanBrowser && status.browserUrl && (
        <p className="phone-error small" role="status">
          <Icon name="warning" size={13} /> {t('phoneLanBrowserOn', { url: status.browserUrl })}
        </p>
      )}
      <p className="dim small">{t('phoneRegenCertHint')}</p>
      <div className="phone-card-foot">
        <Button variant="danger" disabled={busy} onClick={() => void regenerate()}>
          {t('phoneRegenCert')}
        </Button>
      </div>
    </div>
  );
}

/** The user's own Cloudflare tunnel: an internet link that never changes. */
function FixedLink({ status }: { status: PhoneStatus }) {
  const [host, setHost] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (tunnel: { host: string; token: string } | null) => {
    setBusy(true);
    try {
      const phone = await api().phone.fixed(tunnel);
      setState({ phone });
      if (phone.error) toast(phone.error);
      else setToken('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="phone-fixed">
      <b className="small">{t('phoneFixedTitle')}</b>
      {status.fixedHost ? (
        <div className="phone-fixed-row">
          <span className="small">{t('phoneFixedOn', { host: status.fixedHost })}</span>
          <Button disabled={busy} onClick={() => void save(null)}>
            {t('phoneFixedRemove')}
          </Button>
        </div>
      ) : (
        <>
          <p className="settings-hint">{t('phoneFixedHint')}</p>
          <Field label={t('phoneFixedHost')}>
            <Input value={host} spellCheck={false} onChange={(e) => setHost(e.target.value)} />
          </Field>
          <Field label={t('phoneFixedToken')}>
            <Input
              type="password"
              value={token}
              autoComplete="off"
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            disabled={busy || !host.trim() || !token.trim()}
            onClick={() => void save({ host, token })}
          >
            {t('phoneFixedSave')}
          </Button>
        </>
      )}
    </div>
  );
}

/** Telegram and Discord bots (official APIs): paste the token, then link the chat with the PIN. */
function BotsSection({ pin }: { pin?: string }) {
  const [bots, setBots] = useState<BotsStatus | null>(null);
  const [tokens, setTokens] = useState<Record<BotKind, string>>({ telegram: '', discord: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api()
      .bots.status()
      .then(setBots)
      .catch(() => undefined);
    return api().on((ev) => {
      if (ev.type === 'bots:status') setBots(ev.status);
    });
  }, []);
  const run = async (fn: () => Promise<BotsStatus>) => {
    setBusy(true);
    try {
      setBots(await fn());
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (!bots) return null;
  const bot = (kind: BotKind, title: string, steps: string) => {
    const b = bots[kind];
    return (
      <div className="bot-card">
        <h4>{title}</h4>
        {b.saved ? (
          <>
            <p className="small">
              {b.error
                ? b.error
                : b.connected
                  ? t('botConnected', { name: b.name ?? '' })
                  : t('botConnecting')}
            </p>
            {b.connected && (
              <p className="dim small">
                {b.paired > 0
                  ? t('botPaired', { n: b.paired })
                  : t('botPairHint', { name: b.name ?? '', pin: pin ?? '' })}
              </p>
            )}
            {kind === 'discord' && b.invite && (
              <div className="phone-url">
                <span className="small">{t('botInvite')}</span>
                <IconButton
                  size="sm"
                  aria-label={t('botInvite')}
                  icon={<Icon name="external" size={14} />}
                  onClick={() => void api().app.openExternal(b.invite!)}
                />
              </div>
            )}
            <Button
              disabled={busy}
              onClick={async () => {
                if (
                  !(await confirmDialog(t('botDisconnectConfirm', { name: title }), {
                    danger: true,
                  }))
                )
                  return;
                void run(() => api().bots.disconnect(kind));
              }}
            >
              {t('botDisconnect')}
            </Button>
          </>
        ) : (
          <>
            <p className="dim small">{steps}</p>
            <div className="phone-url">
              <Input
                type="password"
                aria-label={`${title} · ${t('botToken')}`}
                placeholder={t('botToken')}
                value={tokens[kind]}
                onChange={(e) => setTokens({ ...tokens, [kind]: e.target.value })}
              />
              <Button
                disabled={busy || tokens[kind].trim().length < 20}
                onClick={() =>
                  void run(async () => {
                    const r = await api().bots.connect(kind, tokens[kind]);
                    setTokens({ ...tokens, [kind]: '' });
                    return r;
                  })
                }
              >
                {t('botConnect')}
              </Button>
            </div>
          </>
        )}
      </div>
    );
  };
  return (
    <>
      <h3>{t('botsTitle')}</h3>
      <p className="dim small">{t('botsHint')}</p>
      {bot('telegram', 'Telegram', t('botTelegramSteps'))}
      {bot('discord', 'Discord', t('botDiscordSteps'))}
    </>
  );
}
