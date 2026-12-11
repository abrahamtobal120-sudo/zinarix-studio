import {
  Component,
  createRef,
  Profiler,
  useId,
  type CSSProperties,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { api, getState } from '../store';
import { t, type Key } from '../i18n';
import { Button, PanelState, pushToast } from '../ui';
import { isChunkLoadError } from '../lazy';
import { crashHits, isSimulated, simulatedScope, SimulatedError } from '../../shared/devSimulate';
import {
  clearCrash,
  clearPanelState,
  devModeOn,
  takeCrash,
  useDevFaults,
  type ForcedPanelState,
} from './dev/devFaults';
import { tdev } from './dev/devStrings';
import { onZoneRender, zoneOf } from './dev/perf';

interface Props {
  /** Name of the area, for the log ("chat", "editor", "sidebar:git"…). */
  scope: string;
  /** Changing it clears the error (e.g. the side bar showing another panel). */
  resetKey?: unknown;
  /** The whole app failed: offer to reload the window instead of retrying one area. */
  root?: boolean;
  /**
   * Areas that are not a visible box (dialogs, floating helpers): when they fail they draw
   * nothing in place, but a notice says what failed and offers "Retry".
   */
  silent?: boolean;
  /** Readable name of the area; by default it comes from `scope`. */
  label?: string;
  /** Called on every caught error (developer mode counts them). */
  onError?: (error: Error) => void;
  /**
   * One line instead of the full view ("Could not show this message" + "Copy text"), for small
   * items in a list such as one chat message. It neither retries nor takes the focus.
   */
  compact?: boolean;
  /** What "Copy text" copies in the compact view (the raw text of the item). */
  copyText?: () => string;
  /** The area is mounted but not on screen: its error view stays hidden and does not take focus. */
  hidden?: boolean;
  /** Class and style of the error view, so it takes the place of the area in the layout. */
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** Retries in a row that failed again; at MAX_RETRIES "Retry" becomes "Reload the window". */
  failedRetries: number;
  /** App version, for the detail the user copies (root also shows it). */
  version: string;
}

/** After this many failed retries in a row, retrying is pointless: offer to reload. */
export const MAX_RETRIES = 3;

/**
 * The code of a deferred panel is a local file of the app: when it is missing, the app was
 * rebuilt or updated while open and the window still asks for the old files. Retrying asks for
 * the same missing file, so only restarting the app (new file names) brings the panel back.
 */
function staleCode(error: Error | null): boolean {
  return isChunkLoadError(error) && !isSimulated(error);
}
/** A retry that stays up this long counts as fixed: the next failure starts a new count. */
const HEALTHY_MS = 3000;

/** Readable name of each area, by the part of `scope` before ':'. */
const AREA: Record<string, Key> = {
  app: 'ebAreaApp',
  activitybar: 'ebAreaActivitybar',
  design: 'ebAreaDesign',
  sidebar: 'ebAreaSidebar',
  editor: 'ebAreaEditor',
  panel: 'ebAreaPanel',
  chat: 'ebAreaChat',
  settings: 'ebAreaSettings',
  statusbar: 'ebAreaStatusbar',
  modals: 'ebAreaModals',
  video: 'ebAreaVideo',
  helper: 'ebAreaHelper',
};

/** "el chat", "the side bar"… for a scope; unknown scopes get "this part of the app". */
export function areaName(scope: string): string {
  const key = AREA[scope.split(':')[0] ?? ''];
  return t(key ?? 'ebAreaGeneric');
}

/**
 * Sends an error of the interface to the app's log file. Never throws. A simulated one
 * (F7.4.8) goes as `scope:simulated`.
 */
export function reportError(scope: string, error: unknown, extra = ''): void {
  try {
    const text =
      error instanceof Error ? error.stack || `${error.name}: ${error.message}` : String(error);
    // The channel takes 60 characters: room for the ":simulated" suffix.
    const marked = simulatedScope(
      isSimulated(error) ? scope.slice(0, 50) : scope.slice(0, 60),
      error,
    );
    void api()
      .app.logError(marked, `${text}${extra}`.slice(0, 16_000))
      .catch(() => undefined);
  } catch {
    // no bridge (tests): nothing to log to
  }
}

function knownVersion(): string {
  try {
    return getState().settings.version;
  } catch {
    return '';
  }
}

/** F7.4.8: what the side panel shows while "Estados" forces a state on it. */
function ForcedState({ kind }: { kind: ForcedPanelState }) {
  return (
    <div className="dev-forced-state" data-forced={kind}>
      {kind === 'loading' ? (
        <PanelState kind="loading" label={tdev('esForcedLoading')} />
      ) : kind === 'empty' ? (
        <PanelState kind="empty" title={tdev('esForcedEmpty')} hint={tdev('esForcedHint')} />
      ) : (
        <PanelState
          kind="error"
          message={tdev('esForcedError')}
          detail={tdev('esForcedHint')}
          onRetry={clearPanelState}
        />
      )}
    </div>
  );
}

/**
 * F7.4.8: between a boundary and its area. With developer mode on, it throws a SimulatedError
 * while drawing when the simulated crash is aimed at this scope (and this boundary takes it),
 * and draws the forced state instead of a side panel. Otherwise it is just its children.
 */
function DevFaultGate({ scope, children }: { scope: string; children: ReactNode }) {
  const { crash, panel } = useDevFaults();
  const id = useId();
  if (crash && crashHits(crash, scope) && devModeOn() && takeCrash(id))
    throw new SimulatedError(`render of ${scope}`);
  if (panel && scope.startsWith('sidebar:') && devModeOn()) return <ForcedState kind={panel} />;
  return children;
}

/**
 * C1: an error while rendering one area (a panel, the chat, the editor) stays in that area:
 * the rest of the app keeps working, the error goes to the log file, and the user can retry.
 * Without it React unmounts the whole tree and the window goes blank, unsaved files included.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, failedRetries: 0, version: knownVersion() };
  private retrying = false;
  private healthyTimer: ReturnType<typeof setTimeout> | undefined;
  private componentStack = '';
  private readonly primary = createRef<HTMLButtonElement>();

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    clearTimeout(this.healthyTimer);
    this.componentStack = info.componentStack ?? '';
    reportError(this.props.scope, error, this.componentStack);
    const failedRetries = this.retrying ? this.state.failedRetries + 1 : this.state.failedRetries;
    this.retrying = false;
    this.setState({ failedRetries });
    try {
      this.props.onError?.(error);
    } catch {
      // a broken counter must not break the boundary
    }
    if (!this.state.version) void this.loadVersion();
    if (this.props.silent) this.notify(failedRetries);
    // The error view is already in the page here (React drew it before calling this).
    else if (!this.props.hidden && !this.props.compact) this.primary.current?.focus();
  }

  override componentDidUpdate(prev: Props, prevState: State): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      if (isSimulated(this.state.error)) clearCrash();
      this.retrying = false;
      this.setState({ error: null, failedRetries: 0 });
      return;
    }
    // The retry rendered: if it stays up for a while, the next failure starts a new count.
    if (!this.state.error && prevState.error && this.state.failedRetries > 0) {
      clearTimeout(this.healthyTimer);
      this.healthyTimer = setTimeout(() => {
        if (!this.state.error) this.setState({ failedRetries: 0 });
      }, HEALTHY_MS);
    }
  }

  override componentWillUnmount(): void {
    clearTimeout(this.healthyTimer);
  }

  private async loadVersion(): Promise<void> {
    try {
      const about = await api().app.about();
      if (about?.version) this.setState({ version: about.version });
    } catch {
      // no bridge: the detail goes without a version
    }
  }

  private readonly retry = (): void => {
    // F7.4.8: a simulated crash is over once the user retries.
    if (isSimulated(this.state.error)) clearCrash();
    this.retrying = true;
    this.setState({ error: null });
  };

  private readonly reload = (): void => location.reload();

  /** Missing code of the app: a new process loads the new files (a reload of only the window
   * after a rebuild has crashed Electron). The usual close check keeps files and chats. */
  private readonly restart = (): void => {
    void api()
      .app.relaunch()
      .catch(() => location.reload());
  };

  /** C-07: a silent area that fails says so, instead of just not appearing. */
  private notify(failedRetries: number): void {
    const exhausted = failedRetries >= MAX_RETRIES;
    pushToast(this.title(), {
      kind: 'error',
      action: staleCode(this.state.error)
        ? { label: t('lazyRestart'), run: this.restart }
        : exhausted
          ? { label: t('panelReload'), run: this.reload }
          : { label: t('panelRetry'), run: this.retry },
    });
  }

  private label(): string {
    return this.props.label ?? areaName(this.props.scope);
  }

  /** "Failed: the chat", or "Could not load this panel" when its code did not arrive. */
  private title(): string {
    if (isChunkLoadError(this.state.error)) return t('lazyLoadFailed');
    return t('ebAreaFailed', { area: this.label() });
  }

  /** What "Copy detail" puts on the clipboard: message, stack, scope and app version. */
  detail(): string {
    const { error, version } = this.state;
    if (!error) return '';
    return [
      `${error.name}: ${error.message}`,
      `scope: ${this.props.scope}`,
      `version: ${version || 'unknown'}`,
      '',
      error.stack ?? '',
      this.componentStack,
    ]
      .join('\n')
      .trim();
  }

  private readonly copyDetail = (): void => {
    void navigator.clipboard
      ?.writeText(this.detail())
      .then(() => pushToast(t('copied'), { kind: 'ok' }))
      .catch(() => undefined);
  };

  private readonly copyItem = (): void => {
    let text = '';
    try {
      text = this.props.copyText?.() ?? '';
    } catch {
      // the item's data is what broke: nothing to copy
    }
    void navigator.clipboard
      ?.writeText(text)
      .then(() => pushToast(t('copied'), { kind: 'ok' }))
      .catch(() => undefined);
  };

  override render(): ReactNode {
    const { error, failedRetries, version } = this.state;
    if (!error) {
      // F7.4.4: the four zones of App.tsx count their renders for the developer panel. The
      // profiler is always in the tree (adding it later would remount the zone), and its
      // onRender returns at once unless the developer panel is open.
      const zone = zoneOf(this.props.scope);
      const area = <DevFaultGate scope={this.props.scope}>{this.props.children}</DevFaultGate>;
      return zone ? (
        <Profiler id={zone} onRender={onZoneRender}>
          {area}
        </Profiler>
      ) : (
        area
      );
    }
    if (this.props.silent) return null;
    const style = this.props.hidden ? { ...this.props.style, display: 'none' } : this.props.style;
    if (this.props.compact) {
      const extra = this.props.className ? ` ${this.props.className}` : '';
      return (
        <div className={`error-boundary-compact${extra}`} style={style} role="alert">
          <span>{t('ebItemFailed')}</span>
          {/* F7.4.8: a simulated failure of one item can be undone. */}
          {isSimulated(error) && (
            <Button size="sm" variant="ghost" onClick={this.retry}>
              {t('panelRetry')}
            </Button>
          )}
          {this.props.copyText && (
            <Button size="sm" variant="ghost" onClick={this.copyItem}>
              {t('ebCopyText')}
            </Button>
          )}
        </div>
      );
    }
    const root = !!this.props.root;
    const stale = staleCode(error);
    const reload = root || failedRetries >= MAX_RETRIES;
    return (
      <div
        className={['error-boundary', root && 'error-boundary-root', this.props.className]
          .filter(Boolean)
          .join(' ')}
        style={style}
      >
        <PanelState
          kind="error"
          message={
            <>
              <div className="error-boundary-title">{root ? t('appCrash') : this.title()}</div>
              <div className="error-boundary-hint">
                {t(stale ? 'lazyStaleHint' : 'panelCrashHint')}
              </div>
              {root && version && (
                <div className="error-boundary-hint">{t('ebVersion', { version })}</div>
              )}
            </>
          }
          detail={error.message}
        />
        <div className="error-boundary-actions">
          <Button
            ref={this.primary}
            variant="primary"
            onClick={stale ? this.restart : reload ? this.reload : this.retry}
          >
            {t(stale ? 'lazyRestart' : reload ? 'panelReload' : 'panelRetry')}
          </Button>
          <Button onClick={this.copyDetail}>{t('ebCopyDetail')}</Button>
          <Button
            variant="ghost"
            onClick={() =>
              void api()
                .app.exportDiagnostics()
                .catch(() => undefined)
            }
          >
            {t('exportDiagnostics')}
          </Button>
        </div>
      </div>
    );
  }
}
