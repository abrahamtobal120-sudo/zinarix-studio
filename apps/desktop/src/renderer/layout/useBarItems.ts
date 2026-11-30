import { t } from '../i18n';
import { type IconName } from '../components/Icon';
import { tv } from '../components/video/strings';
import { tk } from '../components/docker/dockerStrings';
import { tx } from '../components/extensions/extStrings';
import { th } from '../components/hardware/hardwareStrings';
import { tm } from '../components/mobile/mobileStrings';
import { tgm } from '../components/games/gamesStrings';
import { tc as tcad } from '../components/cad/cadStrings';
import { tsu } from '../components/sketchup/sketchupStrings';
import { tg } from '../components/graphics/graphicsStrings';
import { ta } from '../components/automations/automationsStrings';
import { td } from '../i18nDebug';
import { tp } from '../i18nPlayground';
import { toggleStudio, useV } from '../components/video/videoStore';
import { toggle3d, use3 } from '../components/three/store3d';
import { t3 } from '../components/three/strings3d';
import { tdev } from '../components/dev/devStrings';
import {
  BROWSER_TAB,
  DEV_TAB,
  PLAYGROUND_TAB,
  openPlaygroundTab,
  activate,
  getState,
  openBrowserTab,
  openDevTab,
  openSecurityTab,
  openWhatsAppTab,
  WHATSAPP_TAB,
  setState,
  toggleMaximized,
  useStore,
} from '../store';

export type Kind = 'view' | 'toggle' | 'action';
export interface BarItem {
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
export function useBarItems() {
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
  const devMode = useStore((s) => s.prefs.devMode);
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
    // F7.4.1: the developer panel, only while developer mode is on (null otherwise).
    dev: devMode
      ? tool('dev', tdev('appsName'), 'wrench', 'toggle', active === DEV_TAB, () => openDevTab())
      : null,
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
