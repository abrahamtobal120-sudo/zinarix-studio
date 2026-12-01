import { useId, useMemo, useState, type ReactNode } from 'react';
import { announce } from '../../announce';
import { confirmDialog } from '../../confirm';
import { lazyNamed } from '../../lazy';
import { api, dirtyCount } from '../../store';
import { Button } from '../../ui';
import type { DevSimulateKind } from '../../../shared/api';
import { SimulatedError } from '../../../shared/devSimulate';
import { ErrorBoundary } from '../ErrorBoundary';
import { Icon } from '../Icon';
import {
  clearPanelState,
  forcePanelState,
  simulateCrash,
  useDevFaults,
  type ForcedPanelState,
} from './devFaults';
import { tdev, type KeyDev } from './devStrings';

/** The zones of the app with an error boundary, by the scope (or prefix) a crash aims at. */
export const CRASH_ZONES = [
  { target: 'sidebar', label: 'esZoneSidebar', expect: 'esZoneSidebarExpect' },
  { target: 'editor', label: 'esZoneEditor', expect: 'esZoneEditorExpect' },
  { target: 'panel', label: 'esZonePanel', expect: 'esZonePanelExpect' },
  { target: 'chat', label: 'esZoneChat', expect: 'esZoneChatExpect' },
  { target: 'turn', label: 'esZoneTurn', expect: 'esZoneTurnExpect' },
  { target: 'modals', label: 'esZoneModals', expect: 'esZoneModalsExpect' },
  { target: 'video', label: 'esZoneVideo', expect: 'esZoneVideoExpect' },
  { target: 'statusbar', label: 'esZoneStatusbar', expect: 'esZoneStatusbarExpect' },
  { target: 'app', label: 'esZoneApp', expect: 'esZoneAppExpect' },
] as const satisfies ReadonlyArray<{ target: string; label: KeyDev; expect: KeyDev }>;

/** The failures outside a render, with what each one should show. */
const OTHERS = [
  { id: 'handler', label: 'esHandler', expect: 'esHandlerExpect', button: 'esThrow' },
  { id: 'promise', label: 'esPromise', expect: 'esPromiseExpect', button: 'esReject' },
  { id: 'chunk', label: 'esChunk', expect: 'esChunkExpect', button: 'esLoad' },
  { id: 'slow-ipc', label: 'esSlow', expect: 'esSlowExpect', button: 'esCall' },
  { id: 'ipc-error', label: 'esIpcError', expect: 'esIpcErrorExpect', button: 'esCall' },
  { id: 'main-error', label: 'esMainError', expect: 'esMainErrorExpect', button: 'esThrow' },
  {
    id: 'main-rejection',
    label: 'esMainRejection',
    expect: 'esMainRejectionExpect',
    button: 'esReject',
  },
] as const satisfies ReadonlyArray<{ id: string; label: KeyDev; expect: KeyDev; button: KeyDev }>;

type OtherId = (typeof OTHERS)[number]['id'];

const STATES = [
  { kind: 'loading', label: 'esLoading', expect: 'esLoadingExpect' },
  { kind: 'empty', label: 'esEmpty', expect: 'esEmptyExpect' },
  { kind: 'error', label: 'esError', expect: 'esErrorExpect' },
] as const satisfies ReadonlyArray<{ kind: ForcedPanelState; label: KeyDev; expect: KeyDev }>;

/** What the deferred chunk shows once it loads (after "Retry"). */
function ChunkLoaded() {
  return (
    <p className="dev-sim-chunk-ok">
      <Icon name="check" size={14} />
      {tdev('esChunkLoaded')}
    </p>
  );
}

/** A deferred chunk whose first load fails (a SimulatedError); the next one loads. */
function failingChunk() {
  let fail = true;
  return lazyNamed(async () => {
    if (fail) {
      fail = false;
      throw new SimulatedError('a deferred chunk did not load');
    }
    return { ChunkLoaded };
  }, 'ChunkLoaded');
}

/** One titled group of the view. */
function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="dev-tools-group" aria-labelledby={id}>
      <h3 id={id} className="dev-tools-title">
        {title}
      </h3>
      <p className="dev-tools-hint">{hint}</p>
      {children}
    </section>
  );
}

/** One simulation: its name, what should be seen, and the button. */
function Row(props: {
  id: string;
  label: string;
  expect: string;
  button: string;
  loading?: boolean;
  onRun: () => void;
  children?: ReactNode;
}) {
  const expectId = useId();
  return (
    <li className="dev-sim-row" data-sim={props.id}>
      <div className="dev-sim-text">
        <strong>{props.label}</strong>
        <span id={expectId} className="dev-tools-hint">
          {props.expect}
        </span>
        {props.children}
      </div>
      <Button
        size="sm"
        variant="secondary"
        aria-label={`${props.button}: ${props.label}`}
        aria-describedby={expectId}
        loading={props.loading}
        onClick={props.onRun}
      >
        {props.button}
      </Button>
    </li>
  );
}

/**
 * "Simular errores" (Rediseño F7.4.8), the last groups of the "Herramientas" view: make one
 * zone's error boundary fail while drawing, cause the failures that happen outside a render
 * (event handler, promise, deferred chunk, slow or failing IPC, main process), and force
 * loading / empty / error on the side panel for 10 s. Each row says what should be seen. All of
 * it is inert with developer mode off (devFaults and the `dev:simulate` channel refuse).
 */
export function ErrorSimulator() {
  const [result, setResult] = useState('');
  const [slow, setSlow] = useState(false);
  /** Each "Cargar" mounts a fresh failing chunk. */
  const [chunkRun, setChunkRun] = useState(0);
  const Chunk = useMemo(() => (chunkRun ? failingChunk() : null), [chunkRun]);
  const { panel } = useDevFaults();

  const say = (text: string, urgent = false) => {
    setResult(text);
    announce(text, urgent ? { urgent: true } : undefined);
  };

  const crash = async (zone: (typeof CRASH_ZONES)[number]) => {
    const label = tdev(zone.label);
    if (zone.target === 'app') {
      const n = dirtyCount();
      const ask = tdev('esAppAsk') + (n ? `\n\n${tdev('tlUnsaved', { n })}` : '');
      const ok = await confirmDialog(ask, {
        danger: true,
        title: tdev('esAppTitle'),
        okLabel: tdev('esCrash'),
      });
      if (!ok) return;
    }
    const taken = await simulateCrash(zone.target);
    // Nothing to say when it worked: the zone's own error view or notice says it.
    if (!taken) say(tdev('esNotOnScreen', { zone: label }), true);
  };

  const main = async (kind: DevSimulateKind, label: string) => {
    const started = performance.now();
    try {
      await api().dev.simulate(kind);
      if (kind === 'slow-ipc')
        say(tdev('esSlowDone', { ms: Math.round(performance.now() - started) }));
      else say(tdev('esSent', { what: label }));
    } catch {
      say(tdev(kind === 'ipc-error' ? 'esIpcFailed' : 'esFailed', { what: label }), true);
    }
  };

  const other = (id: OtherId, label: string) => {
    if (id === 'handler') {
      say(tdev('esSent', { what: label }));
      // Thrown from inside the click handler: React reports it to window's "error" event.
      throw new SimulatedError('error in an event handler');
    }
    if (id === 'promise') {
      void Promise.reject(new SimulatedError('unhandled promise rejection'));
      return say(tdev('esSent', { what: label }));
    }
    if (id === 'chunk') return setChunkRun((n) => n + 1);
    if (id === 'slow-ipc') {
      setSlow(true);
      say(tdev('esSlowWaiting'));
      return void main('slow-ipc', label).finally(() => setSlow(false));
    }
    void main(id, label);
  };

  const force = (s: (typeof STATES)[number]) => {
    if (forcePanelState(s.kind)) say(tdev('esForced', { state: tdev(s.label) }));
    else say(tdev('esModeOff'), true);
  };

  return (
    <div className="dev-sim">
      <h3 className="dev-sim-heading">{tdev('esTitle')}</h3>
      <p className="dev-tools-hint">{tdev('esIntro')}</p>
      {result && (
        <p className="dev-sim-result" data-testid="dev-sim-result">
          <Icon name="info" size={14} />
          {result}
        </p>
      )}
      <Section title={tdev('esBoundaries')} hint={tdev('esBoundariesHint')}>
        <ul className="dev-sim-list">
          {CRASH_ZONES.map((z) => (
            <Row
              key={z.target}
              id={`crash-${z.target}`}
              label={tdev(z.label)}
              expect={tdev(z.expect)}
              button={tdev('esCrash')}
              onRun={() => void crash(z)}
            />
          ))}
        </ul>
      </Section>
      <Section title={tdev('esOthers')} hint={tdev('esOthersHint')}>
        <ul className="dev-sim-list">
          {OTHERS.map((o) => (
            <Row
              key={o.id}
              id={o.id}
              label={tdev(o.label)}
              expect={tdev(o.expect)}
              button={tdev(o.button)}
              loading={o.id === 'slow-ipc' && slow}
              onRun={() => other(o.id, tdev(o.label))}
            >
              {o.id === 'chunk' && Chunk && (
                <div className="dev-sim-chunk">
                  <ErrorBoundary key={chunkRun} scope="editor:dev-chunk" label={tdev('esChunk')}>
                    <Chunk />
                  </ErrorBoundary>
                </div>
              )}
            </Row>
          ))}
        </ul>
      </Section>
      <Section title={tdev('esStates')} hint={tdev('esStatesHint')}>
        <ul className="dev-sim-list">
          {STATES.map((s) => (
            <Row
              key={s.kind}
              id={`state-${s.kind}`}
              label={tdev(s.label)}
              expect={tdev(s.expect)}
              button={tdev('esForce')}
              onRun={() => force(s)}
            />
          ))}
        </ul>
        {panel && (
          <div className="dev-tools-row">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                clearPanelState();
                say(tdev('esUnforced'));
              }}
            >
              {tdev('esUnforce')}
            </Button>
          </div>
        )}
      </Section>
    </div>
  );
}
