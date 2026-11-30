import { useEffect, useRef, useState } from 'react';
import type { WhatsAppStatus, WhatsAppWho } from '../../shared/api';
import { api, getState, setState, toast, useStore } from '../store';
import { t } from '../i18n';
import { confirmDialog } from '../confirm';
import { Icon } from './Icon';
import { Badge, Button, IconButton, PanelState, Select, Spinner, Switch } from '../ui';

/** Error codes main/messaging/whatsapp.ts throws, shown translated. */
const ERRORS: Record<string, () => string> = {
  'wa:noChat': () => t('waErrNoChat'),
  'wa:openChat': () => t('waErrOpenChat'),
};

function message(e: unknown): string {
  const raw =
    e instanceof Error
      ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      : String(e);
  return ERRORS[raw.trim()]?.() ?? raw;
}

/** "Message yourself" (WhatsApp shows it as "Name (You)"). */
const SELF = /\((t[uú]|you)\)\s*$/i;

/** Danger confirmation before letting another person's messages command the computer. */
function confirmOthers(name: string): Promise<boolean> {
  return confirmDialog(t('waOthersConfirm', { name }), {
    danger: true,
    okLabel: t('waOthersConfirmOk'),
  });
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const COMMANDS: [
  string,
  'waCmdRepos' | 'waCmdPull' | 'waCmdOpen' | 'waCmdStop' | 'waCmdNew' | 'waCmdChats',
][] = [
  ['/repos', 'waCmdRepos'],
  ['/pull 2', 'waCmdPull'],
  ['/abrir 2', 'waCmdOpen'],
  ['/parar', 'waCmdStop'],
  ['/nuevo', 'waCmdNew'],
  ['/chats', 'waCmdChats'],
];

/**
 * The WhatsApp Web tab. The page is a native view drawn by the main process over the host
 * (like the browser); the side panel sets up and shows the control of Zinarix from the
 * allowed chats.
 */
export function WhatsAppPane({ visible }: { visible: boolean }) {
  const st = useStore((s) => s.whatsapp);
  const covered = useStore((s) => Boolean(s.modal || s.inputBox));
  const [busy, setBusy] = useState(false);
  /** The last failed action and what it said: shown next to the control that failed. */
  const [actErr, setActErr] = useState<{ name: string; msg: string } | null>(null);
  const [side, setSide] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const logBox = useRef<HTMLDivElement>(null);
  const show = visible && !covered;

  useEffect(() => {
    const el = host.current;
    if (!el || !show) {
      void api().whatsapp.setBounds(null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      void api().whatsapp.setBounds({
        x: Math.max(0, r.left),
        y: Math.max(0, r.top),
        width: Math.max(0, r.width),
        height: Math.max(0, r.height),
      });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      void api().whatsapp.setBounds(null);
    };
  }, [show, side]);

  useEffect(() => {
    const el = logBox.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [st?.log.length, side]);

  const act = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setActErr(null);
    try {
      const r = await fn();
      if (r && typeof r === 'object' && 'unread' in r) setState({ whatsapp: r as WhatsAppStatus });
    } catch (e) {
      const msg = message(e);
      setActErr({ name, msg });
      toast(msg);
    } finally {
      setBusy(false);
    }
  };

  /** Zinarix answers only while the phone remote runs: started from here too. */
  const ensureRemote = async () => {
    if (getState().phone.running) return;
    const p = await api().phone.start();
    setState({ phone: p });
    if (p.error) throw new Error(p.error);
  };

  const connect = () =>
    act('connect', async () => {
      await ensureRemote();
      return api().whatsapp.status();
    });

  /** The main switch: allows the open chat when none is allowed yet, and connects Zinarix. */
  const toggle = (on: boolean) =>
    act('toggle', async () => {
      if (!on) return api().whatsapp.control(false);
      if (!st?.chats.length) {
        if (!(await confirmAllowCurrent())) return;
        await api().whatsapp.useCurrent();
      } else await api().whatsapp.control(true);
      await ensureRemote();
      return api().whatsapp.status();
    });

  /** Allowing a chat with someone else gives a channel to the computer: asked first. */
  const confirmAllowCurrent = async () => {
    const c = getState().whatsapp?.current;
    if (!c || SELF.test(c.title)) return true;
    return confirmDialog(t('waAllowConfirm', { name: c.title || t('waThisChat') }), {
      danger: true,
    });
  };

  const allow = () =>
    act('allow', async () => {
      if (!(await confirmAllowCurrent())) return;
      await api().whatsapp.useCurrent();
      await ensureRemote();
      return api().whatsapp.status();
    });

  const errFor = (...names: string[]) =>
    actErr && names.includes(actErr.name) ? (
      <div className="sb-act-err wa-act-err" role="alert">
        <Icon name="warning" size={13} /> {actErr.msg}
      </div>
    ) : null;

  const chats = st?.chats ?? [];
  const logged = st?.logged === true;
  const listening = Boolean(st?.control && chats.length);
  const linked = Boolean(st?.linked);
  const ready = logged && listening && linked;
  const cur = st?.current;
  const curAllowed = Boolean(cur && chats.some((c) => c.id === cur.id));

  let line: string;
  let tone: 'on' | 'warn' | 'off' = 'off';
  if (st?.logged === false) {
    line = t('waScan');
    tone = 'warn';
  } else if (!listening) line = t('waControlOff');
  else if (!linked) {
    line = t('waNeedsRemote');
    tone = 'warn';
  } else {
    line = t(chats.length === 1 ? 'waListening' : 'waListeningMany', {
      name: chats[0]?.title ?? '',
      n: chats.length,
    });
    tone = 'on';
  }

  return (
    <div className="wa-pane" style={{ display: visible ? 'flex' : 'none' }}>
      <div className="wa-bar">
        <span className="wa-logo">
          <Icon name="whatsapp" size={16} />
        </span>
        <span className={`wa-state ${tone}`}>
          <span className="dot" />
          {line}
          {st?.pending ? ` · ${t('waPending', { n: st.pending })}` : ''}
        </span>
        <div className="spacer" />
        <IconButton
          aria-label={t('navReload')}
          tooltipSide="bottom"
          icon={<Icon name="refresh" size={15} />}
          onClick={() => void api().whatsapp.reload()}
        />
        <Button
          size="sm"
          className="wa-toggle"
          pressed={side}
          start={<Icon name="columns" size={14} />}
          onClick={() => setSide((v) => !v)}
        >
          {t('waPanel')}
        </Button>
      </div>
      <div className="wa-body">
        <div className="wa-frame">
          <div className="wa-host" ref={host}>
            <div className="wa-loading">
              <Spinner size="sm" label={t('waLoading')} />
              <span aria-hidden="true">{t('waLoading')}</span>
            </div>
          </div>
        </div>
        {side && (
          <aside className="wa-side">
            <div className={`wa-card wa-main${ready ? ' on' : ''}`}>
              <div className="wa-main-head">
                <div>
                  <div className="wa-main-title">{t('waTitle')}</div>
                  <div className="wa-main-sub">{ready ? t('waReadyHint') : t('waIntro')}</div>
                </div>
                <Switch
                  className="wa-main-switch"
                  aria-label={t('waTitle')}
                  checked={listening}
                  disabled={busy || !logged || (!chats.length && !cur)}
                  onCheckedChange={(on) => void toggle(on)}
                />
              </div>
              {errFor('toggle')}
              <div className="wa-checks">
                <div className={`wa-chk${logged ? ' ok' : ''}`}>
                  <Icon name={logged ? 'check' : 'x'} size={12} />
                  {logged ? t('waStep1') : t('waStep1Hint')}
                </div>
                <div className={`wa-chk${chats.length ? ' ok' : ''}`}>
                  <Icon name={chats.length ? 'check' : 'x'} size={12} />
                  {chats.length ? t('waChatsCount', { n: chats.length }) : t('waStep2Hint')}
                </div>
                <div className={`wa-chk${linked ? ' ok' : ''}`}>
                  <Icon name={linked ? 'check' : 'x'} size={12} />
                  {linked ? t('waStep3') : t('waStep3Hint')}
                  {!linked && (
                    <Button size="sm" disabled={busy} onClick={() => void connect()}>
                      {t('waConnect')}
                    </Button>
                  )}
                </div>
              </div>
              {errFor('connect')}
            </div>

            <div className="wa-card">
              <div className="wa-card-head">
                <span>{t('waChatsTitle')}</span>
              </div>
              {!chats.length && (
                <PanelState
                  kind="empty"
                  className="wa-empty"
                  icon={<Icon name="message" size={18} />}
                  title={t('waNoChats')}
                />
              )}
              {chats.map((c) => {
                const self = SELF.test(c.title);
                const open = cur?.id === c.id;
                return (
                  <div key={c.id} className={`wa-chat${open ? ' open' : ''}`}>
                    <div className="wa-chat-row">
                      <span className="wa-chat-name" title={c.id}>
                        {c.title || c.id}
                      </span>
                      {open && <Badge tone="ok">{t('waOpenNow')}</Badge>}
                      {c.pending ? (
                        <Badge tone="warn" icon={<Icon name="clock" size={11} />}>
                          {t('waPending', { n: c.pending })}
                        </Badge>
                      ) : null}
                    </div>
                    {!self && (
                      <Select
                        className="wa-who"
                        value={c.who}
                        disabled={busy}
                        aria-label={t('waWhoLabel', { name: c.title || c.id })}
                        options={[
                          { value: 'me', label: t('waWhoMe') },
                          { value: 'them', label: t('waWhoThem') },
                          { value: 'all', label: t('waWhoAll') },
                        ]}
                        onChange={(e) => {
                          const who = e.target.value as WhatsAppWho;
                          void act(`who:${c.id}`, async () => {
                            if (who !== 'me' && !(await confirmOthers(c.title || c.id))) return;
                            return api().whatsapp.who(c.id, who);
                          });
                        }}
                      />
                    )}
                    <div className="wa-row">
                      <Button
                        size="sm"
                        disabled={busy || !listening || !linked}
                        onClick={() => void act(`test:${c.id}`, () => api().whatsapp.test(c.id))}
                      >
                        {t('waTest')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void act(`remove:${c.id}`, () => api().whatsapp.remove(c.id))
                        }
                      >
                        {t('waRemove')}
                      </Button>
                    </div>
                    {errFor(`who:${c.id}`, `test:${c.id}`, `remove:${c.id}`)}
                  </div>
                );
              })}
              {logged && (
                <Button
                  className="wa-add"
                  variant={chats.length ? 'secondary' : 'primary'}
                  disabled={busy || !cur || curAllowed}
                  onClick={() => void allow()}
                >
                  {!cur
                    ? t('waOpenFirst')
                    : curAllowed
                      ? t('waAlready', { name: cur.title || t('waThisChat') })
                      : t('waUseNamed', { name: cur.title || t('waThisChat') })}
                </Button>
              )}
              {errFor('allow')}
              <div className="wa-note">{t('waOthersHint')}</div>
            </div>

            <div className="wa-card">
              <div className="wa-card-head">
                <span>{t('waCommandsTitle')}</span>
              </div>
              <div className="wa-cmds">
                {COMMANDS.map(([c, k]) => (
                  <div key={c} className="wa-cmd">
                    <code>{c}</code>
                    <span>{t(k)}</span>
                  </div>
                ))}
              </div>
              <div className="wa-note">{t('waFreeText')}</div>
            </div>

            <div className="wa-card wa-log-card">
              <div className="wa-card-head">
                <span>{t('waActivity')}</span>
              </div>
              <div className="wa-log" ref={logBox}>
                {!st?.log.length && (
                  <PanelState
                    kind="empty"
                    className="wa-empty"
                    icon={<Icon name="history" size={18} />}
                    title={t('waNoActivity')}
                  />
                )}
                {st?.log.map((e, i) => (
                  <div key={i} className={`wa-ev ${e.dir}`}>
                    <span className="wa-ev-time">{clock(e.at)}</span>
                    <span className="wa-ev-text">
                      {e.dir === 'in' ? '← ' : e.dir === 'out' ? '→ ' : ''}
                      {e.chat && e.dir !== 'info' && <b>{e.chat}: </b>}
                      {e.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
