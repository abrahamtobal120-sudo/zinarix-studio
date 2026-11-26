import { useEffect, useState, type CSSProperties } from 'react';
import { commands, runCommand } from '../commands';
import { pressable } from '../a11y';
import { SpaceSwitcher } from '../layout/SpaceSwitcher';
import { t } from '../i18n';
import { fold } from '../settingsSearch';
import { formatUsd } from '../format';
import { Icon, TONE, type IconName } from './Icon';
import { PlanBadge } from './Plan';
import { BridgeStatus } from './BridgeStatus';
import { LspStatusItem } from './LspStatusItem';
import { tv } from './video/strings';
import { tk } from './docker/dockerStrings';
import { tx } from './extensions/extStrings';
import { th } from './hardware/hardwareStrings';
import { tm } from './mobile/mobileStrings';
import { tgm } from './games/gamesStrings';
import { tc as tcad } from './cad/cadStrings';
import { tsu } from './sketchup/sketchupStrings';
import { tg } from './graphics/graphicsStrings';
import { ta } from './automations/automationsStrings';
import { td } from '../i18nDebug';
import { tp } from '../i18nPlayground';
import { useProblemCounts } from './Problems';
import { useDebug } from '../debug';
import { toggleStudio, useV } from './video/videoStore';
import { toggle3d, use3 } from './three/store3d';
import { t3 } from './three/strings3d';
import { usePinned } from '../profile';
import {
  BROWSER_TAB,
  PLAYGROUND_TAB,
  openPlaygroundTab,
  activate,
  api,
  getState,
  openBrowserTab,
  openDropped,
  openSecurityTab,
  openWhatsAppTab,
  WHATSAPP_TAB,
  setState,
  toggleMaximized,
  useStore,
} from '../store';

type Kind = 'view' | 'toggle' | 'action';
interface BarItem {
  key: string;
  title: string;
  icon: IconName;
  on: boolean;
  run: () => void;
  badge?: number;
  /** Red badge (something that needs you, like unread messages); otherwise a quiet grey count. */
  alert?: boolean;
  /** view: picks the side panel (accent marker); toggle: shows/hides something; action: opens a window. */
  kind: Kind;
}

/** The activity bar's buttons, shared with the "Más" panel so both open things the same way. */
function useBarItems() {
  const sidebar = useStore((s) => s.sidebar);
  const panelOpen = useStore((s) => s.panelOpen);
  const chatOpen = useStore((s) => s.chatOpen);
  const browserActive = useStore((s) => s.active === BROWSER_TAB);
  const whatsappActive = useStore((s) => s.active === WHATSAPP_TAB);
  const whatsappUnread = useStore((s) => s.whatsapp?.unread ?? 0);
  const active = useStore((s) => s.active);
  const gitChanges = useStore((s) => s.gitChanges);
  const sideMax = useStore((s) => s.maximized === 'side');
  const watchNew = useStore((s) => s.watch?.reports.filter((r) => !r.seen).length ?? 0);
  const autoRunning = useStore((s) => s.automations?.running.length ?? 0);
  const videoOn = useV((s) => s.open && !s.minimized);
  const studio3dOn = use3((s) => s.open);
  type View = Exclude<typeof sidebar, null>;
  const view = (key: View, title: string, icon: IconName, badge?: number): BarItem => ({
    key,
    title,
    icon,
    badge,
    kind: 'view',
    on: sidebar === key,
    run: () => setState({ sidebar: sidebar === key ? null : key }),
  });
  const leaveTab = () => {
    const other = getState().tabs.find((x) => x.path !== BROWSER_TAB && x.path !== WHATSAPP_TAB);
    activate(other?.path ?? null);
  };
  const tool = (
    key: string,
    title: string,
    icon: IconName,
    kind: Kind,
    on: boolean,
    run: () => void,
    badge?: number,
  ): BarItem => ({ key, title, icon, kind, on, run, badge });
  const items = {
    // Search is part of the Explorer (its magnifier, Ctrl+Shift+F): no button of its own.
    explorer: {
      ...view('explorer', t('explorer'), 'files'),
      on: sidebar === 'explorer' || sidebar === 'search',
      run: () =>
        setState({ sidebar: sidebar === 'explorer' || sidebar === 'search' ? null : 'explorer' }),
    },
    git: view('git', t('gitTitle'), 'git', gitChanges),
    run: view('run', t('runTitle'), 'run'),
    debug: view('debug', td('dbgTitle'), 'bug'),
    testing: view('testing', t('appsTestingName'), 'beaker'),
    chat: tool('chat', t('chat'), 'aiChat', 'toggle', chatOpen, () =>
      setState({ chatOpen: !chatOpen }),
    ),
    watch: view('watch', t('wtBarTip'), 'eye', watchNew),
    automations: view('automations', ta('barTip'), 'clock', autoRunning),
    design: tool('design', t('dzTitle'), 'palette', 'view', sidebar === 'design', () =>
      setState({ sidebar: sidebar === 'design' ? 'explorer' : 'design', maximized: null }),
    ),
    video: tool('video', tv('openStudioHint'), 'film', 'toggle', videoOn, toggleStudio),
    studio3d: tool('studio3d', t3('title'), 'cube', 'toggle', studio3dOn, toggle3d),
    terminal: tool('terminal', t('terminal'), 'terminal', 'toggle', panelOpen, () =>
      setState({ panelOpen: !panelOpen }),
    ),
    vercel: view('vercel', 'Vercel', 'vercel'),
    supabase: view('supabase', 'Supabase', 'supabase'),
    gcloud: view('gcloud', 'Google Cloud', 'cloud'),
    mail: view('mail', t('mlTitle'), 'mail'),
    docker: view('docker', tk('title'), 'package'),
    extensions: view('extensions', tx('title'), 'layers'),
    hardware: view('hardware', th('title'), 'cpu'),
    mobile: view('mobile', tm('title'), 'smartphone'),
    games: view('games', tgm('title'), 'gamepad'),
    cad: view('cad', tcad('title'), 'compass'),
    sketchup: view('sketchup', tsu('title'), 'home'),
    graphics: view('graphics', tg('title'), 'image'),
    browser: tool('browser', t('browser'), 'globe', 'toggle', browserActive, () =>
      browserActive ? leaveTab() : openBrowserTab(),
    ),
    whatsapp: {
      ...tool(
        'whatsapp',
        'WhatsApp',
        'whatsapp',
        'toggle',
        whatsappActive,
        () => (whatsappActive ? leaveTab() : openWhatsAppTab()),
        whatsappUnread,
      ),
      alert: true,
    },
    // Unread WhatsApp messages also show on "Más", so they are seen with WhatsApp closed.
    more: { ...view('apps', t('appsTitle'), 'apps', whatsappUnread), alert: true },
    maximize: tool(
      'maximize',
      sideMax ? t('restoreSize') : t('maximizeSide'),
      sideMax ? 'minimize' : 'maximize',
      'toggle',
      sideMax,
      () => toggleMaximized('side'),
    ),
    security: tool(
      'security',
      t('securityTitle'),
      'shield',
      'toggle',
      active === '::security',
      () => openSecurityTab(),
    ),
    playground: tool(
      'playground',
      tp('pgOpen'),
      'beaker',
      'toggle',
      active === PLAYGROUND_TAB,
      () => openPlaygroundTab(),
    ),
    usage: tool('usage', t('usageTitle'), 'chart', 'action', false, () =>
      setState({ modal: { kind: 'usage' } }),
    ),
    providers: tool('providers', t('providers'), 'key', 'action', false, () =>
      setState({ modal: { kind: 'providers' } }),
    ),
    palette: tool('palette', t('cmdPalette'), 'command', 'action', false, () =>
      setState({ modal: { kind: 'palette' } }),
    ),
    settings: tool('settings', t('settings'), 'settings', 'action', false, () =>
      setState({ modal: { kind: 'settings' } }),
    ),
  };
  return { items, sidebar, browserActive, whatsappActive, whatsappUnread };
}

/**
 * Left bar, kept short: code (files, git, run, debug) · chat and terminal · "Más" (plus whatever
 * from it is open right now, so it can be closed from the bar) · and settings at the bottom.
 * Tests, the watcher, automations, design, video, 3D, Vercel, Supabase,
 * Google Cloud, mail, WhatsApp, the browser, security, usage, providers, the playground and
 * the palette live in "Más". Only the side panel being shown gets the accent (icon + marker,
 * no background); toggles (chat, terminal...) only get a brighter icon.
 */
export function ActivityBar() {
  const { items, sidebar, browserActive, whatsappActive } = useBarItems();
  // Panels the first-run questionnaire picked for this person: always in the bar.
  const pinnedKeys = usePinned();
  const pinned = pinnedKeys.flatMap((k) => {
    const it = (items as Record<string, BarItem | undefined>)[k];
    return it ? [it] : [];
  });
  const [tip, setTip] = useState<{ text: string; keys?: string; y: number } | null>(null);
  // The browser and WhatsApp are native views drawn above the page: over them the custom
  // tooltip would be hidden, so the system one is used instead.
  const nativeOver = (browserActive || whatsappActive) && !sidebar;
  // Shortcut of each button (with the user's own ones from Settings), shown in its tooltip.
  const keysById = new Map(commands().flatMap((c) => (c.keys ? [[c.id, c.keys] as const] : [])));
  const keysOf = (key: string) =>
    keysById.get(`view.${key}`) ?? keysById.get(`app.${key}`) ?? keysById.get(key);
  const showTip = (el: HTMLElement, text: string, keys?: string) => {
    const r = el.getBoundingClientRect();
    setTip({ text, keys, y: r.top + r.height / 2 });
  };
  const button = (it: BarItem) => {
    const n = it.badge ?? 0;
    const label = n ? t('badgeCount', { title: it.title, n: n > 99 ? '99+' : n }) : it.title;
    const keys = keysOf(it.key);
    return (
      <button
        key={it.key}
        className={`activity${it.on ? ' active' : ''}${it.kind === 'view' ? ' is-view' : ''}`}
        title={nativeOver ? (keys ? `${it.title} (${keys})` : it.title) : undefined}
        aria-label={label}
        aria-keyshortcuts={keys?.replace(/Ctrl/g, 'Control').replace(/⌘/g, 'Meta')}
        aria-pressed={it.kind === 'action' ? undefined : it.on}
        onClick={() => {
          setTip(null);
          it.run();
        }}
        onMouseEnter={(e) => showTip(e.currentTarget, it.title, keys)}
        onFocus={(e) => showTip(e.currentTarget, it.title, keys)}
        onMouseLeave={() => setTip(null)}
        onBlur={() => setTip(null)}
      >
        <Icon name={it.icon} size={20} />
        {n ? (
          <span className={`activity-badge${it.alert ? ' alert' : ''}`} aria-hidden="true">
            {n > 99 ? '99+' : n}
          </span>
        ) : null}
      </button>
    );
  };
  const sep = (key: string) => <div key={key} className="activity-sep" aria-hidden="true" />;
  // Integrations open right now get a button next to "Más" while they are open.
  const openNow = [
    items.testing,
    items.design,
    items.video,
    items.studio3d,
    items.vercel,
    items.supabase,
    items.gcloud,
    items.mail,
    items.docker,
    items.extensions,
    items.hardware,
    items.mobile,
    items.games,
    items.cad,
    items.sketchup,
    items.graphics,
    items.whatsapp,
    items.browser,
    items.security,
    items.playground,
  ].filter((it) => it.on && !pinnedKeys.includes(it.key));
  // The watcher and automations sit in "Más" too, but come back to the bar while they are
  // open or have something to show (new reports, tasks running).
  const withNews = [items.watch, items.automations].filter(
    (it) => (it.on || it.badge) && !pinnedKeys.includes(it.key),
  );
  return (
    <nav className="activity-bar" aria-label={t('appsBar')}>
      {button(items.explorer)}
      {button(items.git)}
      {button(items.run)}
      {button(items.debug)}
      {sep('s1')}
      {button(items.chat)}
      {button(items.terminal)}
      {pinned.length > 0 && sep('s15')}
      {pinned.map(button)}
      {sep('s2')}
      {button(items.more)}
      {withNews.map(button)}
      {openNow.map(button)}
      <div className="spacer" />
      {sidebar && sidebar !== 'design' && button(items.maximize)}
      {button(items.settings)}
      {tip && !nativeOver && (
        <div className="activity-tip" role="tooltip" style={{ top: tip.y }}>
          {tip.text}
          {tip.keys && <kbd className="activity-tip-keys">{tip.keys}</kbd>}
        </div>
      )}
    </nav>
  );
}

/** "Más": the integrations and tools that do not have their own button in the bar. */
// Badges here follow the bar: red only for alerts (unread messages), grey otherwise.
export function AppsPanel() {
  const { items } = useBarItems();
  const row = (it: BarItem, desc: string, name = it.title) => (
    <button
      key={it.key}
      className={`apps-item${it.on ? ' on' : ''}`}
      aria-pressed={it.kind === 'action' ? undefined : it.on}
      onClick={it.run}
    >
      <span className="apps-icon">
        <Icon name={it.icon} size={18} />
      </span>
      <span className="apps-text">
        <span className="apps-name">{name}</span>
        <span className="apps-desc">{desc}</span>
      </span>
      {it.badge ? (
        <span className={`apps-badge${it.alert ? ' alert' : ''}`}>
          {it.badge > 99 ? '99+' : it.badge}
        </span>
      ) : null}
    </button>
  );
  const [query, setQuery] = useState('');
  type Entry = [item: BarItem, desc: string, name?: string];
  const groups: Array<[string, Entry[]]> = [
    [
      t('appsIntegrations'),
      [
        [items.vercel, t('appsVercel')],
        [items.supabase, t('appsSupabase')],
        [items.gcloud, t('appsGcloud')],
        [items.mail, t('appsMail')],
        [items.automations, ta('desc'), ta('title')],
        [items.whatsapp, t('appsWhatsapp')],
        [items.browser, t('appsBrowser')],
      ],
    ],
    [
      t('appsCreate'),
      [
        [items.design, t('appsDesign')],
        [items.video, t('appsVideo'), 'Video Studio'],
        [items.studio3d, t('apps3d')],
        [items.graphics, tg('desc')],
        [items.cad, tcad('desc')],
        [items.sketchup, tsu('desc')],
        [items.games, tgm('desc')],
      ],
    ],
    [
      t('appsTools'),
      [
        [items.testing, t('appsTesting'), t('appsTestingName')],
        [items.watch, t('appsWatch'), t('appsWatchName')],
        [items.docker, tk('desc')],
        [items.extensions, tx('desc')],
        [items.hardware, th('desc')],
        [items.mobile, tm('desc')],
        [items.playground, tp('pgAppDesc'), tp('pgAppName')],
        [items.usage, t('appsUsage')],
        [items.palette, t('appsPalette')],
        [items.providers, t('connectProvider')],
        [items.security, t('securityIntro')],
      ],
    ],
  ];
  // Every word typed must be in the name or the description; accents and case do not count.
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = groups
    .map(
      ([title, list]) =>
        [
          title,
          list.filter(([it, desc, name]) => {
            const text = fold(`${name ?? it.title} ${desc}`);
            return words.every((w) => text.includes(w));
          }),
        ] as [string, Entry[]],
    )
    .filter(([, list]) => list.length > 0);
  const first = shown[0]?.[1][0];
  return (
    <div className="explorer apps-panel">
      <div className="sidebar-title">
        <span className="panel-title">{t('appsTitle')}</span>
      </div>
      <input
        className="apps-search"
        type="search"
        aria-label={t('appsSearch')}
        placeholder={t('appsSearch')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && words.length > 0 && first) {
            e.preventDefault();
            first[0].run();
          } else if (e.key === 'Escape' && query) {
            e.preventDefault();
            e.stopPropagation();
            setQuery('');
          }
        }}
      />
      <div className="apps-body">
        {shown.map(([title, list]) => (
          <div key={title} className="apps-group" role="group" aria-label={title}>
            <div className="apps-section">{title}</div>
            <div className="apps-grid">{list.map(([it, desc, name]) => row(it, desc, name))}</div>
          </div>
        ))}
        {shown.length === 0 && (
          <p className="dim apps-none">{t('appsNone', { q: query.trim() })}</p>
        )}
      </div>
    </div>
  );
}

function ProblemStatus() {
  const { errors, warnings } = useProblemCounts();
  return (
    <span
      className="status-item"
      title={td('probTitle')}
      aria-label={td('probCount', { e: errors, w: warnings })}
      {...pressable(() => setState({ panelOpen: true, panelView: 'problems' }))}
    >
      <span className={errors ? 'status-err' : ''}>⊗ {errors}</span>{' '}
      <span className={warnings ? 'status-warn' : ''}>
        <Icon name="warning" size={12} /> {warnings}
      </span>
    </span>
  );
}

function DebugStatus() {
  const state = useDebug((v) => v.state);
  const name = useDebug((v) => v.name);
  if (state === 'idle') return null;
  return (
    <span
      className="status-item status-debug"
      title={td('dbgTitle')}
      {...pressable(() => setState({ sidebar: 'debug' }))}
    >
      <Icon name="bug" size={13} /> {name ?? td('dbgTitle')}
    </span>
  );
}

/** Line and column of the cursor. On its own so that moving the cursor redraws only this. */
function CursorStatus() {
  const cursor = useStore((s) => s.cursor);
  return <span className="status-item">{t('ln', { l: cursor.line, c: cursor.column })}</span>;
}

export function StatusBar() {
  const workspace = useStore((s) => s.workspace);
  // Single values, not whole objects: the bar redraws only when one of them changes.
  const defaultModel = useStore((s) => s.settings.defaultModel);
  const todayUsd = useStore((s) => s.settings.todayUsd);
  const localOnly = useStore((s) => s.settings.localOnly);
  const active = useStore((s) => (s.active?.startsWith('::') ? null : s.active));
  const dirty = useStore((s) => s.tabs.filter((x) => x.dirty).length);
  const inlineCompletions = useStore((s) => s.prefs.inlineCompletions);
  const gitChanges = useStore((s) => s.gitChanges);
  const [provider, ...rest] = (defaultModel ?? '').split('/');
  return (
    <footer className="status-bar">
      <span className="status-item" {...pressable(() => void api().workspace.openDialog())}>
        <Icon name="folder" size={13} /> {workspace?.name ?? t('openFolder')}
      </span>
      <SpaceSwitcher />
      {workspace?.branch && (
        <span
          className="status-item"
          title={t('gitTitle')}
          {...pressable(() => setState({ sidebar: 'git' }))}
        >
          <Icon name="branch" size={13} /> {workspace.branch}
          {gitChanges > 0 ? ` · ${gitChanges}` : ''}
        </span>
      )}
      <ProblemStatus />
      <DebugStatus />
      <LspStatusItem />
      {dirty > 0 && (
        <span className="status-item" {...pressable(() => void runCommand('file.saveAll'))}>
          ● {dirty}
        </span>
      )}
      <span className="spacer" />
      {active && <CursorStatus />}
      {active && <span className="status-item">{getState().active?.split('.').pop()}</span>}
      {active && (
        <span
          className={`status-item ${inlineCompletions ? '' : 'off'}`}
          title={t('setInlineHint')}
          {...pressable(() => void runCommand('ai.toggleInline'))}
        >
          <Icon name="agent" size={13} /> {t('inlineShort')}
        </span>
      )}
      {localOnly && (
        <span className="status-item local" {...pressable(() => void runCommand('ai.toggleLocal'))}>
          <Icon name="lock" size={13} /> {t('localOnly')}
        </span>
      )}
      <BridgeStatus />
      <span
        className="status-item model"
        title={t('pickModel')}
        {...pressable(() => setState({ modal: { kind: 'models' } }))}
      >
        <Icon name="bolt" size={13} />{' '}
        {defaultModel ? `${provider} · ${rest.join('/')}` : t('noModel')}
      </span>
      <span
        className="status-item"
        title={t('usageTitle')}
        {...pressable(() => setState({ modal: { kind: 'usage' } }))}
      >
        <Icon name="chart" size={13} /> {formatUsd(todayUsd)} {t('today')}
      </span>
      <PlanBadge />
    </footer>
  );
}

export function Welcome() {
  const workspace = useStore((s) => s.workspace);
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  useEffect(() => {
    if (!workspace) void api().workspace.recent().then(setRecent);
  }, [workspace]);
  // Shortcut text from the command table, so it shows ⌘ on macOS and the user's own bindings.
  const keyOf = new Map(commands().map((c) => [c.id, c.keys ?? ''] as const));
  const openFolder = () => void api().workspace.openDialog();
  const row = (label: string, id: string, icon: IconName) => (
    <div className="welcome-row" {...pressable(() => void runCommand(id))}>
      <span className="welcome-row-label">
        <span
          className="tone-badge"
          style={{ '--tone': TONE[icon] ?? 'var(--brand)' } as CSSProperties}
        >
          <Icon name={icon} size={14} />
        </span>
        {label}
      </span>
      {keyOf.get(id) ? <kbd>{keyOf.get(id)}</kbd> : null}
    </div>
  );
  return (
    <div className="welcome">
      <img className="welcome-logo" src="./logo.svg" alt="Zinarix Studio" />
      <h1>{t('welcomeTitle')}</h1>
      <p className="dim">{t('welcomeSub')}</p>
      {!workspace ? (
        <>
          {/* The whole zone is a mouse target; the button inside is the keyboard control (a
              role="button" around a <button> would nest two buttons). */}
          <div className="drop-zone" onClick={openFolder}>
            <div className="drop-icon">
              <Icon name="folder" size={30} />
            </div>
            <div className="drop-title">{t('dropHere')}</div>
            <div className="dim">{t('dropOr')}</div>
            <button
              className="primary big"
              onClick={(e) => {
                e.stopPropagation();
                openFolder();
              }}
            >
              {t('openFolder')}
            </button>
          </div>
          {recent.length > 0 && (
            <div className="recent">
              <div className="recent-title">{t('recentFolders')}</div>
              {recent.map((r) => (
                <div
                  key={r.path}
                  className="recent-row"
                  {...pressable(() => void openDropped(r.path))}
                  title={r.path}
                >
                  <span>
                    <Icon name="folder" size={13} /> {r.name}
                  </span>
                  <span className="dim">{r.path}</span>
                </div>
              ))}
            </div>
          )}
          <button className="link" onClick={() => setState({ modal: { kind: 'providers' } })}>
            <Icon name="key" size={13} /> {t('connectProvider')}
          </button>
        </>
      ) : (
        <>
          <div className="welcome-actions">
            <button
              className="primary big"
              onClick={() => setState({ modal: { kind: 'providers' } })}
            >
              <Icon name="key" size={16} /> {t('connectProvider')}
            </button>
            <button className="big" onClick={() => setState({ chatOpen: true })}>
              <Icon name="agent" size={16} /> {t('chat')}
            </button>
          </div>
          <div className="welcome-keys">
            {row(t('welcomeQuickOpen'), 'quickOpen', 'search')}
            {row(t('cmdPalette'), 'palette', 'command')}
            {row(t('aiEdit'), 'ai.edit', 'edit')}
            {row(t('welcomeAsk'), 'ai.askSelection', 'message')}
            {row(t('pickModel'), 'ai.pickModel', 'thinking')}
            {row(t('terminal'), 'view.terminal', 'terminal')}
          </div>
        </>
      )}
    </div>
  );
}
