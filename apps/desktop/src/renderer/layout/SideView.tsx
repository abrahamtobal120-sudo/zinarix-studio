import { AppsPanel } from '../components/Chrome';
import { DebugPanel } from '../components/DebugPanel';
import { Explorer } from '../components/Explorer';
import { GitPanel } from '../components/GitPanel';
import { RunPanel } from '../components/RunPanel';
import { SearchView } from '../components/Search';
import { TestExplorer } from '../components/TestExplorer';
import { lazyNamed } from '../lazy';
import type { State } from '../store';

// C2: loaded the first time they are shown (see lazy.tsx).
const MailPanel = lazyNamed(() => import('../components/MailPanel'), 'MailPanel');
const WatchPanel = lazyNamed(() => import('../components/WatchPanel'), 'WatchPanel');
const AutomationsPanel = lazyNamed(
  () => import('../components/automations/AutomationsPanel'),
  'AutomationsPanel',
);
const DockerPanel = lazyNamed(() => import('../components/docker/DockerPanel'), 'DockerPanel');
const ExtensionsPanel = lazyNamed(
  () => import('../components/extensions/ExtensionsPanel'),
  'ExtensionsPanel',
);
const HardwarePanel = lazyNamed(
  () => import('../components/hardware/HardwarePanel'),
  'HardwarePanel',
);
const GamesPanel = lazyNamed(() => import('../components/games/GamesPanel'), 'GamesPanel');
const CadPanel = lazyNamed(() => import('../components/cad/CadPanel'), 'CadPanel');
const SketchupPanel = lazyNamed(
  () => import('../components/sketchup/SketchupPanel'),
  'SketchupPanel',
);
const MobilePanel = lazyNamed(() => import('../components/mobile/MobilePanel'), 'MobilePanel');
const GraphicsPanel = lazyNamed(
  () => import('../components/graphics/GraphicsPanel'),
  'GraphicsPanel',
);
const SupabasePanel = lazyNamed(() => import('../components/SupabasePanel'), 'SupabasePanel');
const VercelPanel = lazyNamed(() => import('../components/VercelPanel'), 'VercelPanel');
const GCloudPanel = lazyNamed(() => import('../components/GCloudPanel'), 'GCloudPanel');

/** Rediseño F3.1.2 (moved from App.tsx): the view shown in the side bar. */
export function SideView({ view: sidebar }: { view: State['sidebar'] }) {
  return sidebar === 'explorer' || sidebar === 'search' ? (
    <Explorer />
  ) : sidebar === 'git' ? (
    <GitPanel />
  ) : sidebar === 'run' ? (
    <RunPanel />
  ) : sidebar === 'debug' ? (
    <DebugPanel />
  ) : sidebar === 'testing' ? (
    <TestExplorer />
  ) : sidebar === 'docker' ? (
    <DockerPanel />
  ) : sidebar === 'extensions' ? (
    <ExtensionsPanel />
  ) : sidebar === 'hardware' ? (
    <HardwarePanel />
  ) : sidebar === 'mobile' ? (
    <MobilePanel />
  ) : sidebar === 'games' ? (
    <GamesPanel />
  ) : sidebar === 'cad' ? (
    <CadPanel />
  ) : sidebar === 'sketchup' ? (
    <SketchupPanel />
  ) : sidebar === 'graphics' ? (
    <GraphicsPanel />
  ) : sidebar === 'vercel' ? (
    <VercelPanel />
  ) : sidebar === 'supabase' ? (
    <SupabasePanel />
  ) : sidebar === 'gcloud' ? (
    <GCloudPanel />
  ) : sidebar === 'mail' ? (
    <MailPanel />
  ) : sidebar === 'watch' ? (
    <WatchPanel />
  ) : sidebar === 'automations' ? (
    <AutomationsPanel />
  ) : sidebar === 'apps' ? (
    <AppsPanel />
  ) : (
    <SearchView />
  );
}
