import { Profiler, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Badge, Button, PanelState, Tabs } from '../../ui';
import { ErrorBoundary } from '../ErrorBoundary';
import { FlagsPanel } from './FlagsPanel';
import { Icon, type IconName } from '../Icon';
import { disableDevMode } from './devMode';
import { tdev, type KeyDev } from './devStrings';
import { LogViewer } from './LogViewer';
import { onZoneRender, startProfiling } from './perf';
import { PerfMonitor } from './PerfMonitor';
import { RequestsViewer } from './RequestsViewer';
import { StateInspector } from './StateInspector';
import { ToolsPanel } from './ToolsPanel';
import './dev.css';

/** The six views of the panel; F7.4.2–F7.4.9 fill them in ("Estado" is F7.4.2). */
export const DEV_VIEWS = [
  { id: 'state', label: 'tabState', hint: 'hintState', icon: 'tree' },
  { id: 'log', label: 'tabLog', hint: 'hintLog', icon: 'scroll' },
  { id: 'perf', label: 'tabPerf', hint: 'hintPerf', icon: 'chart' },
  { id: 'requests', label: 'tabRequests', hint: 'hintRequests', icon: 'send' },
  { id: 'flags', label: 'tabFlags', hint: 'hintFlags', icon: 'flag' },
  { id: 'tools', label: 'tabTools', hint: 'hintTools', icon: 'wrench' },
] as const satisfies ReadonlyArray<{ id: string; label: KeyDev; hint: KeyDev; icon: IconName }>;

export type DevView = (typeof DEV_VIEWS)[number]['id'];

/** The view picked last, so reopening the panel comes back to it (for this run of the app). */
let lastView: DevView = 'state';

/** What a view shows until its task fills it in. */
function NotReady({ view }: { view: (typeof DEV_VIEWS)[number] }) {
  return (
    <PanelState
      kind="empty"
      icon={<Icon name={view.icon} size={28} />}
      title={tdev('notReady', { tab: tdev(view.label) })}
      hint={tdev(view.hint)}
    />
  );
}

/**
 * The developer panel (Rediseño F7.4.1), the internal editor tab `::dev`. Only drawn while
 * prefs.devMode is on (Editor.tsx closes the tab otherwise). Each view has its own error
 * boundary, so one broken tool leaves the others working.
 */
export function DevPanel() {
  const [view, setView] = useState<DevView>(lastView);
  // F7.4.2: "Mostrar contenido de chats" lasts while the panel is open (not across views' remounts).
  const [showChats, setShowChats] = useState(false);
  // F7.4.4: the zones count their renders only while this panel is open. It starts after the
  // commit that opened it and stops before React reports the commit that closes it (layout
  // cleanup runs before the profilers' onRender), so neither boundary is counted.
  const stopProfiling = useRef<() => void>(undefined);
  useEffect(() => {
    stopProfiling.current = startProfiling();
    return stopProfiling.current;
  }, []);
  useLayoutEffect(() => () => stopProfiling.current?.(), []);
  const pick = (v: string) => {
    lastView = v as DevView;
    setView(lastView);
  };
  return (
    // F7.4.4: a zone of its own, so the monitor redrawing its numbers is not counted as the editor.
    <Profiler id="dev" onRender={onZoneRender}>
      <section className="dev-panel" aria-labelledby="dev-panel-title">
        <header className="dev-head">
          <div className="dev-head-text">
            <h2 id="dev-panel-title" className="dev-title">
              {tdev('title')}
            </h2>
            <Badge className="dev-badge" tone="info" icon={<Icon name="wrench" size={12} />}>
              {tdev('badge')}
            </Badge>
            <p className="dev-privacy">
              <Icon name="lock" size={14} />
              {tdev('privacy')}
            </p>
          </div>
          <Button
            variant="danger"
            size="sm"
            className="dev-disable"
            onClick={() => void disableDevMode()}
          >
            {tdev('disable')}
          </Button>
        </header>
        <Tabs
          className="dev-tabs"
          label={tdev('sections')}
          value={view}
          onValueChange={pick}
          overflow="menu"
          moreLabel={tdev('moreSections')}
          items={DEV_VIEWS.map((v) => ({
            value: v.id,
            id: `dev-tab-${v.id}`,
            label: tdev(v.label),
            icon: <Icon name={v.icon} size={14} />,
            content: (
              <div className="dev-view" data-dev-view={v.id}>
                <ErrorBoundary scope={`editor:dev-${v.id}`} label={tdev(v.label)}>
                  {v.id === 'state' ? (
                    <StateInspector showChats={showChats} onShowChats={setShowChats} />
                  ) : v.id === 'log' ? (
                    <LogViewer />
                  ) : v.id === 'perf' ? (
                    <PerfMonitor />
                  ) : v.id === 'requests' ? (
                    <RequestsViewer />
                  ) : v.id === 'flags' ? (
                    <FlagsPanel />
                  ) : v.id === 'tools' ? (
                    <ToolsPanel />
                  ) : (
                    <NotReady view={v} />
                  )}
                </ErrorBoundary>
              </div>
            ),
          }))}
        />
      </section>
    </Profiler>
  );
}
