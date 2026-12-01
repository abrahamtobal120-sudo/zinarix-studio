import { useEffect, useId, useState } from 'react';
import type { LicenseStatus, PlanId, ProFeature } from '../../shared/plans';
import { hasPro, isActivated, TRIAL_DAYS } from '../../shared/plans';
import { runCommand } from '../commands';
import { confirmDialog } from '../confirm';
import { t } from '../i18n';
import type { Key } from '../i18n';
import {
  api,
  getState,
  refreshLicense,
  refreshModels,
  setLicense,
  setState,
  toast,
  useStore,
} from '../store';
import { pressable } from '../a11y';
import { getProfile } from '../profile';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { ModalShell } from './ModalShell';
import { ModalCloseButton } from '../ui/Modal';
import { Button, IconButton } from '../ui/Button';
import { Field, Input } from '../ui/Input';
import { StepProgress, useStepTitle } from './onbSteps';
import { openProviders } from './providersNav';
import { tcap } from '../tableStrings';
import { tnews, type NewsKey } from './newsStrings';

const close = () => setState({ modal: null });
const buy = () => void api().app.openExternal(getState().license.buyUrl);
const errText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

export function planLabel(l: LicenseStatus): string {
  switch (l.plan) {
    case 'owner':
      return t('planOwner');
    case 'pro':
      return 'Pro';
    case 'ai':
      return 'AI';
    case 'proai':
      return 'Pro + AI';
    case 'trial':
      return t('planTrialDays', { n: l.trialDaysLeft ?? TRIAL_DAYS });
    case 'open':
      return t('planOpen');
    default:
      return t('planFree');
  }
}

/** Status bar: the plan, one click from the license panel. */
export function PlanBadge() {
  const l = useStore((s) => s.license);
  // While charging is off there is nothing to say (the owner still sees "Pro + AI (dueño)").
  if (l.plan === 'open') return null;
  return (
    <span
      className={`status-item plan-badge plan-${l.plan}`}
      title={t('planTitle')}
      aria-label={`${t('planTitle')}: ${planLabel(l)}`}
      {...pressable(() => setState({ modal: { kind: 'license' } }))}
    >
      <Icon name={l.plan === 'free' ? 'star' : l.plan === 'ai' ? 'cpu' : 'agent'} size={12} />{' '}
      {planLabel(l)}
    </span>
  );
}

/** What Pro adds, in the order people notice it. */
const PRO_ROWS: { icon: IconName; key: Key; free: (l: LicenseStatus) => string }[] = [
  { icon: 'message', key: 'proChats', free: (l) => String(l.free.maxChats) },
  { icon: 'columns', key: 'proSplit', free: (l) => (l.free.split ? '✓' : '—') },
  { icon: 'window', key: 'proWindows', free: (l) => (l.free.windows ? '✓' : '1') },
];

/** The four plans, as columns. */
const COLUMNS: { id: PlanId; label: () => string; pro: boolean; ai: boolean }[] = [
  { id: 'free', label: () => t('planFree'), pro: false, ai: false },
  { id: 'pro', label: () => 'Pro', pro: true, ai: false },
  { id: 'ai', label: () => 'AI', pro: false, ai: true },
  { id: 'proai', label: () => 'Pro + AI', pro: true, ai: true },
];

/** The column of the current plan (trial counts as Pro, the owner has everything). */
const columnOf = (plan: PlanId): PlanId =>
  plan === 'owner' ? 'proai' : plan === 'trial' ? 'pro' : plan;

function ProTable() {
  const l = useStore((s) => s.license);
  if (l.plan === 'open') return null;
  const current = columnOf(l.plan);
  const cls = (c: (typeof COLUMNS)[number]) =>
    [c.pro || c.ai ? 'pro' : '', c.ai ? 'ai' : '', c.id === current ? 'current' : '']
      .filter(Boolean)
      .join(' ');
  return (
    <table className="plan-table">
      <caption className="ui-sr-only">{tcap('plans')}</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="ui-sr-only">{tcap('feature')}</span>
          </th>
          {COLUMNS.map((c) => (
            <th key={c.id} scope="col" className={cls(c)}>
              {c.label()}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <Icon name="agent" size={13} /> {t('proBase')}
          </td>
          {COLUMNS.map((c) => (
            <td key={c.id} className={cls(c)}>
              ✓
            </td>
          ))}
        </tr>
        {PRO_ROWS.map((r) => (
          <tr key={r.key}>
            <td>
              <Icon name={r.icon} size={13} /> {t(r.key)}
            </td>
            {COLUMNS.map((c) => (
              <td key={c.id} className={`${cls(c)}${c.pro ? '' : ' dim'}`}>
                {c.pro ? '✓' : r.free(l)}
              </td>
            ))}
          </tr>
        ))}
        <tr>
          <td>
            <Icon name="cpu" size={13} /> {t('planAiRow')}
          </td>
          {COLUMNS.map((c) => (
            <td key={c.id} className={`${cls(c)}${c.ai ? '' : ' dim'}`}>
              {c.ai ? '✓' : '—'}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

/** While everything is free: what "everything" means. */
const INCLUDED: { icon: IconName; key: Key }[] = [
  { icon: 'agent', key: 'proBase' },
  { icon: 'message', key: 'newChats' },
  { icon: 'columns', key: 'proSplit' },
  { icon: 'window', key: 'newWindows' },
  { icon: 'globe', key: 'newBrowser' },
  { icon: 'users', key: 'newDelegate' },
];

function Included() {
  return (
    <div className="plan-included">
      {INCLUDED.map((r) => (
        <div key={r.key}>
          <Icon name={r.icon} size={15} />
          <span>{t(r.key)}</span>
          <Icon name="check" size={13} />
        </div>
      ))}
    </div>
  );
}

function ActivateForm({ onDone }: { onDone?: (l: LicenseStatus) => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activate = async () => {
    if (!key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const l = await api().license.activate(key);
      setLicense(l);
      setKey('');
      toast(t('planActivated', { plan: planLabel(l) }));
      onDone?.(l);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="plan-activate">
      <Field label={t('planKeyLabel')} error={error}>
        {(p) => (
          <div className="plan-activate-row">
            <Input
              id={p.id}
              aria-describedby={p['aria-describedby']}
              invalid={p.invalid}
              className="plan-key"
              value={key}
              spellCheck={false}
              placeholder="ZX1.…"
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !busy && void activate()}
            />
            <Button
              variant="primary"
              disabled={!key.trim()}
              loading={busy}
              onClick={() => void activate()}
            >
              {t('planActivate')}
            </Button>
          </div>
        )}
      </Field>
    </div>
  );
}

/** Plan and license: what you have, what Pro adds, activate or remove a key. */
export function LicensePanel() {
  const l = useStore((s) => s.license);
  useEffect(() => {
    void refreshLicense();
  }, []);
  const remove = async () => {
    if (!(await confirmDialog(t('planRemoveConfirm'), { danger: true }))) return;
    setLicense(await api().license.remove());
  };
  const until = l.code
    ? t('planCode')
    : isActivated(l.plan) && l.expires
      ? t('planUntil', { date: new Date(l.expires).toLocaleDateString() })
      : isActivated(l.plan)
        ? t('planForever')
        : l.plan === 'trial' && l.trialEndsAt
          ? t('planTrialUntil', { date: new Date(l.trialEndsAt).toLocaleDateString() })
          : t('planFreeHint');
  return (
    <ModalShell onClose={close} className="plan-panel" labelledBy="plan-name">
      <ModalCloseButton corner onClick={close} />
      <div className={`plan-hero plan-${l.plan}`}>
        <img src="./logo.svg" alt="" />
        <div>
          <div className="plan-name" id="plan-name">
            Zinarix Studio {planLabel(l)}
          </div>
          <div className="plan-sub">
            {l.email ? `${l.name ? `${l.name} · ` : ''}${l.email} · ` : ''}
            {until}
          </div>
        </div>
      </div>
      {l.problem && (
        <div className="plan-error" role="alert">
          <Icon name="warning" size={13} /> {l.problem}
        </div>
      )}
      {l.plan === 'open' && (
        <>
          <div className="plan-open">
            <Icon name="agent" size={14} /> {t('planOpenBody')}
          </div>
          <Included />
        </>
      )}
      <ProTable />
      {/* The button sells Pro: not shown to someone who already has it. */}
      {l.billing && !hasPro(l.plan) && (
        <div className="plan-buy">
          <Button variant="primary" start={<Icon name="agent" size={15} />} onClick={buy}>
            {t('planBuy')}
          </Button>
          <span className="dim">{t('planBuyHint')}</span>
        </div>
      )}
      {/* A plan code can always be swapped for another one. */}
      {(!isActivated(l.plan) || l.code) && <ActivateForm />}
      {(isActivated(l.plan) || l.code) && (
        <div className="plan-footer">
          <Button onClick={() => void remove()}>{t('planRemove')}</Button>
        </div>
      )}
    </ModalShell>
  );
}

const FEATURE_TITLE: Record<ProFeature, Key> = {
  chats: 'upChats',
  split: 'upSplit',
  windows: 'upWindows',
};

/** A Pro feature on the free plan: say what it is and how to get it, without nagging. */
export function UpgradeModal({ feature }: { feature: ProFeature }) {
  const [activating, setActivating] = useState(false);
  const free = useStore((s) => s.license.free);
  return (
    <ModalShell onClose={close} className="plan-panel upgrade" labelledBy="upgrade-title">
      <ModalCloseButton corner onClick={close} />
      <div className="upgrade-icon">
        <Icon name="agent" size={26} />
      </div>
      <h2 id="upgrade-title">{t(FEATURE_TITLE[feature], { n: free.maxChats })}</h2>
      <p className="dim">{t('upBody')}</p>
      <ProTable />
      {activating ? (
        <ActivateForm onDone={close} />
      ) : (
        <div className="upgrade-actions">
          <Button variant="primary" onClick={buy}>
            {t('planBuy')}
          </Button>
          <Button onClick={() => setActivating(true)}>{t('planHaveKey')}</Button>
          <Button variant="ghost" onClick={close}>
            {t('notNow')}
          </Button>
        </div>
      )}
    </ModalShell>
  );
}

const ONBOARDED_KEY = 'zs.onboarded';
const SEEN_VERSION_KEY = 'zs.seenVersion';

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable: the guide may show again next time
  }
}

/** Chats saved by an earlier session: this person used Zinarix before this version. */
const USED_BEFORE = ['zs.chats', 'zs.lastConversation'].some((k) => stored(k) !== null);

/**
 * On start: the guided setup for someone who has never connected an AI; "what's new" for
 * someone who already used Zinarix and just got a new version. Never both, never twice.
 */
export function introOnStart(version: string, hasModels: boolean): void {
  // Before anything else, once: the questionnaire that sets the app up for this person.
  if (!getProfile()) {
    quizThen = () => introOnStart(version, hasModels);
    return setState({ modal: { kind: 'quiz' } });
  }
  const seen = stored(SEEN_VERSION_KEY);
  const onboarded = stored(ONBOARDED_KEY) !== null;
  store(SEEN_VERSION_KEY, version);
  if (!onboarded) store(ONBOARDED_KEY, '1');
  const show = introToShow({ seen, version, onboarded, hasModels, usedBefore: USED_BEFORE });
  if (show) setState({ modal: { kind: show } });
}

/**
 * What to show on start (pure, F9.1.1): the guided setup for a first start without an AI;
 * "what's new" once per version for someone who used Zinarix before; else nothing.
 */
export function introToShow(o: {
  seen: string | null;
  version: string;
  onboarded: boolean;
  hasModels: boolean;
  usedBefore: boolean;
}): 'welcome' | 'whatsNew' | null {
  if (!o.onboarded) {
    if (!o.hasModels) return 'welcome';
    // A brand-new install that already found an AI (local models): nothing is "new" yet.
    if (!o.usedBefore) return null;
  }
  return o.seen !== o.version && o.hasModels ? 'whatsNew' : null;
}

/** What comes after the questionnaire (the guided setup or what's new); none when repeated. */
let quizThen: (() => void) | null = null;

export function afterQuiz(): void {
  close();
  const next = quizThen;
  quizThen = null;
  next?.();
}

// Step to come back to after a detour to Providers.
let onbResume = 0;

/** First launch: four short steps to a working AI. */
export function Onboarding() {
  const [step, setStep] = useState(() => onbResume);
  const models = useStore((s) => s.models);
  const l = useStore((s) => s.license);
  const [searching, setSearching] = useState(false);
  /** Result of the last local search: nothing found, or why it failed (`failed`). */
  const [localMsg, setLocalMsg] = useState<{
    ok: boolean;
    text: string;
    failed?: boolean;
  } | null>(null);
  const steps = 4;
  const uid = useId();
  const stepId = `${uid}-step`;
  const title = useStepTitle(step);
  /** Props of the title of each step: focus target after a step change, says the step. */
  const head = { ref: title, tabIndex: -1, 'aria-describedby': stepId } as const;
  useEffect(() => {
    onbResume = step;
  }, [step]);
  const findLocal = async () => {
    setSearching(true);
    setLocalMsg(null);
    try {
      await refreshModels(true);
      const n = getState().models.length;
      setLocalMsg(
        n > 0 ? { ok: true, text: t('onbReady', { n }) } : { ok: false, text: t('onbLocalNone') },
      );
    } catch (e) {
      setLocalMsg({ ok: false, failed: true, text: t('onbLocalError', { msg: errText(e) }) });
    } finally {
      setSearching(false);
    }
  };
  // Terminal agents or API keys: Providers filtered by that kind, then back to this step.
  const providers = (kind: 'cli' | 'api') =>
    openProviders({ kind, onClose: () => setState({ modal: { kind: 'welcome' } }) });
  const finish = () => {
    onbResume = 0;
    close();
  };
  return (
    <ModalShell
      onClose={finish}
      onBackdrop={null}
      backdropClassName="onboarding-backdrop"
      className="onboarding"
      label={t('onbWelcome')}
    >
      <StepProgress
        id={stepId}
        step={step}
        total={steps}
        text={t('onbStepOf', { n: step + 1, total: steps })}
      />
      {step === 0 && (
        <div className="onb-step center">
          <img className="onb-logo" src="./logo.svg" alt="" />
          <h1 {...head}>{t('onbWelcome')}</h1>
          <p className="onb-lead">{t('onbLead')}</p>
          <div className="onb-pills">
            <span>
              <Icon name="message" size={13} /> {t('onbPill1')}
            </span>
            <span>
              <Icon name="globe" size={13} /> {t('onbPill2')}
            </span>
            <span>
              <Icon name="users" size={13} /> {t('onbPill3')}
            </span>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="onb-step">
          <h2 {...head}>{t('onbConnect')}</h2>
          <p className="dim">{t('onbConnectLead')}</p>
          {models.length > 0 && (
            <div className="onb-ok" role="status">
              <Icon name="check" size={14} /> {t('onbReady', { n: models.length })}
            </div>
          )}
          {localMsg && !localMsg.ok && (
            <div className="plan-error" role="alert">
              <Icon name="warning" size={13} /> {localMsg.text}
              {localMsg.failed && (
                <Button size="sm" loading={searching} onClick={() => void findLocal()}>
                  {t('panelRetry')}
                </Button>
              )}
            </div>
          )}
          <div className="onb-cards">
            <Button
              className="onb-card"
              loading={searching}
              start={<Icon name="cpu" size={22} />}
              onClick={() => void findLocal()}
            >
              <b>{t('onbLocal')}</b>
              <span>{searching ? t('onbSearching') : t('onbLocalHint')}</span>
            </Button>
            <Button
              className="onb-card"
              start={<Icon name="terminal" size={22} />}
              onClick={() => providers('cli')}
            >
              <b>{t('onbCli')}</b>
              <span>{t('onbCliHint')}</span>
            </Button>
            <Button
              className="onb-card"
              start={<Icon name="key" size={22} />}
              onClick={() => providers('api')}
            >
              <b>{t('onbKey')}</b>
              <span>{t('onbKeyHint')}</span>
            </Button>
          </div>
        </div>
      )}
      {step === 2 && (
        <div className="onb-step">
          <h2 {...head}>
            {l.plan === 'open'
              ? t('onbFreeAll')
              : l.plan === 'trial'
                ? t('onbTrial', { n: l.trialDaysLeft ?? TRIAL_DAYS })
                : `Zinarix Studio ${planLabel(l)}`}
          </h2>
          <p className="dim">{l.plan === 'open' ? t('planOpenBody') : t('onbTrialLead')}</p>
          {l.plan === 'open' ? <Included /> : <ProTable />}
          {l.billing && !isActivated(l.plan) && <ActivateForm />}
        </div>
      )}
      {step === 3 && (
        <div className="onb-step">
          <h2 {...head}>{t('onbDone')}</h2>
          <div className="onb-tips">
            <div>
              <kbd>Ctrl+Alt+N</kbd> {t('chatNewTab')}
            </div>
            <div>
              <kbd>Ctrl+Alt+D</kbd> {t('chatSplit')}
            </div>
            <div>
              <kbd>Ctrl+Shift+N</kbd> {t('newWindow')}
            </div>
            <div>
              <kbd>Ctrl+K</kbd> {t('aiEdit')}
            </div>
            <div>
              <kbd>Ctrl+Shift+P</kbd> {t('cmdPalette')}
            </div>
          </div>
        </div>
      )}
      <div className="onb-nav">
        {step > 0 ? (
          <Button onClick={() => setStep(step - 1)}>{t('back')}</Button>
        ) : (
          <Button variant="ghost" onClick={finish}>
            {t('onbSkip')}
          </Button>
        )}
        {step < steps - 1 ? (
          <Button variant="primary" onClick={() => setStep(step + 1)}>
            {step === 0 ? t('onbStart') : t('next')}
          </Button>
        ) : (
          <span className="onb-final">
            <Button
              start={<Icon name="folder" size={14} />}
              onClick={() => (finish(), void runCommand('workspace.open'))}
            >
              {t('openFolder')}
            </Button>
            <Button
              variant="primary"
              start={<Icon name="agent" size={14} />}
              onClick={() => (finish(), setState({ chatOpen: true }))}
            >
              {t('onbGo')}
            </Button>
          </span>
        )}
      </div>
    </ModalShell>
  );
}

/** 0.7.0: five points at most, each with the place or keys to try it (newsStrings.ts). */
const NEWS: { icon: IconName; title: NewsKey; body: NewsKey; where: NewsKey }[] = [
  { icon: 'palette', title: 'uiTitle', body: 'uiBody', where: 'uiWhere' },
  { icon: 'eye', title: 'a11yTitle', body: 'a11yBody', where: 'a11yWhere' },
  { icon: 'keyboard', title: 'keysTitle', body: 'keysBody', where: 'keysWhere' },
  { icon: 'info', title: 'aboutTitle', body: 'aboutBody', where: 'aboutWhere' },
  { icon: 'wrench', title: 'devTitle', body: 'devBody', where: 'devWhere' },
];

/** First launch of a new version: what changed, with the shortcuts to try it. */
export function WhatsNew() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    void api()
      .ai.settings()
      .then((s) => setVersion(s.version))
      // Without the number the title still reads well ("Novedades de Zinarix Studio").
      .catch(() => undefined);
  }, []);
  return (
    <ModalShell onClose={close} className="plan-panel news" labelledBy="news-title">
      <ModalCloseButton corner onClick={close} />
      <h2 id="news-title">
        <Icon name="agent" size={18} /> {t('newsTitle', { v: version })}
      </h2>
      <div className="news-grid">
        {NEWS.map((n) => (
          <div key={n.title} className="news-card">
            <span className="news-icon">
              <Icon name={n.icon} size={18} />
            </span>
            <div>
              <b>{tnews(n.title)}</b>
              <p>{tnews(n.body)}</p>
              <kbd>{tnews(n.where)}</kbd>
            </div>
          </div>
        ))}
      </div>
      <div className="upgrade-actions">
        <Button variant="primary" onClick={close}>
          {t('newsOk')}
        </Button>
        <Button onClick={() => setState({ modal: { kind: 'license' } })}>{t('planTitle')}</Button>
      </div>
    </ModalShell>
  );
}

/**
 * A new version: ready (restart into it), downloading by itself, or available to download
 * (installs that cannot update themselves).
 */
export function UpdateBanner() {
  const u = useStore((s) => s.update);
  const [hidden, setHidden] = useState<string | null>(null);
  if (!u || hidden === `${u.state}:${u.version}`) return null;
  return (
    <div className="update-banner" role="status">
      <Icon name="download" size={14} />
      <span>
        {u.state === 'ready'
          ? t('updReady', { v: u.version })
          : u.url
            ? t('updAvailable', { v: u.version })
            : t('updDownloading', { v: u.version })}
      </span>
      {u.state === 'ready' && (
        <Button variant="primary" size="sm" onClick={() => void api().app.installUpdate()}>
          {t('updRestart')}
        </Button>
      )}
      {u.state === 'available' && u.url && (
        <Button variant="primary" size="sm" onClick={() => void api().app.openExternal(u.url!)}>
          {t('updDownload')}
        </Button>
      )}
      <IconButton
        size="sm"
        aria-label={t('close')}
        icon={<Icon name="close" size={14} />}
        onClick={() => setHidden(`${u.state}:${u.version}`)}
      />
    </div>
  );
}

const NOTICES_KEY = 'zs.notices';

/** A message from the owner (app-config.json): shown once, until closed. */
export function NoticeBanner() {
  const n = useStore((s) => s.notice);
  if (!n) return null;
  const dismiss = () => {
    try {
      const seen = JSON.parse(localStorage.getItem(NOTICES_KEY) ?? '[]') as string[];
      localStorage.setItem(NOTICES_KEY, JSON.stringify([...seen, n.id].slice(-50)));
    } catch {
      // storage unavailable: it shows again next start
    }
    setState({ notice: null });
  };
  return (
    <div className="notice-banner" role="status">
      <img src="./logo.svg" alt="" />
      <span>{n.text}</span>
      {n.url && (
        <Button variant="primary" size="sm" onClick={() => void api().app.openExternal(n.url!)}>
          {t('noticeMore')}
        </Button>
      )}
      <IconButton
        size="sm"
        aria-label={t('close')}
        icon={<Icon name="close" size={14} />}
        onClick={dismiss}
      />
    </div>
  );
}

/** A notice already closed on this computer is not shown again. */
export function noticeSeen(id: string): boolean {
  try {
    return (JSON.parse(localStorage.getItem(NOTICES_KEY) ?? '[]') as string[]).includes(id);
  } catch {
    return false;
  }
}
