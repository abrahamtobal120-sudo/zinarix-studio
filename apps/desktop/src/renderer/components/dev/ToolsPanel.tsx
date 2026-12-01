import { useId, useRef, useState, type ReactNode } from 'react';
import { announce } from '../../announce';
import { confirmDialog } from '../../confirm';
import { forgetSavedLayout } from '../../layout/layoutStore';
import { api, dirtyCount } from '../../store';
import { Button } from '../../ui';
import type { DevResetKind } from '../../../shared/api';
import { Icon, type IconName } from '../Icon';
import { tdev, type KeyDev } from './devStrings';
import { BundleDialog } from './BundleDialog';
import { ErrorSimulator } from './ErrorSimulator';

/** The three resets: their texts and what each one says it erases. */
const RESETS = [
  {
    kind: 'cache',
    title: 'tlCache',
    hint: 'tlCacheHint',
    button: 'tlCacheBtn',
    ask: 'tlCacheAsk',
    askTitle: 'tlCacheTitle',
    icon: 'trash',
  },
  {
    kind: 'layout',
    title: 'tlLayout',
    hint: 'tlLayoutHint',
    button: 'tlLayoutBtn',
    ask: 'tlLayoutAsk',
    askTitle: 'tlLayoutTitle',
    icon: 'refresh',
  },
  {
    kind: 'prefs',
    title: 'tlPrefs',
    hint: 'tlPrefsHint',
    button: 'tlPrefsBtn',
    ask: 'tlPrefsAsk',
    askTitle: 'tlPrefsTitle',
    icon: 'settings',
  },
] as const satisfies ReadonlyArray<{
  kind: DevResetKind;
  title: KeyDev;
  hint: KeyDev;
  button: KeyDev;
  ask: KeyDev;
  askTitle: KeyDev;
  icon: IconName;
}>;

/** A reload loses unsaved editors: the confirmation says how many. */
function withUnsaved(text: string): string {
  const n = dirtyCount();
  return n ? `${text}\n\n${tdev('tlUnsaved', { n })}` : text;
}

/** One group of the view, a titled region. */
function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="dev-tools-group" aria-labelledby={id}>
      <h3 id={id} className="dev-tools-title">
        {title}
      </h3>
      {hint && <p className="dev-tools-hint">{hint}</p>}
      {children}
    </section>
  );
}

/**
 * The "Herramientas" view of the developer panel (Rediseño F7.4.7): DevTools of this window,
 * three resets with a confirmation that names what is erased (cache, layout, interface
 * preferences), reload and restart, the data and log folders and, since F7.4.9, the
 * diagnostic bundle (BundleDialog). Every action goes through a
 * `dev:*` channel main refuses while developer mode is off (except reload and restart, which
 * are ordinary app actions).
 */
export function ToolsPanel() {
  const [error, setError] = useState('');
  const [bundle, setBundle] = useState(false);
  const busy = useRef(false);

  /** Runs one action; a failure shows (and is announced) under the intro. */
  const run = async (label: string, action: () => Promise<void>, done?: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
      setError('');
      if (done) announce(done);
    } catch {
      const msg = tdev('tlError', { action: label });
      setError(msg);
      announce(msg, { urgent: true });
    } finally {
      busy.current = false;
    }
  };

  const reset = async (r: (typeof RESETS)[number]) => {
    const ask = tdev(r.ask);
    const ok = await confirmDialog(r.kind === 'layout' ? withUnsaved(ask) : ask, {
      danger: true,
      title: tdev(r.askTitle),
      okLabel: tdev('tlResetOk'),
    });
    if (!ok) return;
    await run(
      tdev(r.button),
      async () => {
        // The layout lives in this window's storage: forget it here, then main reloads.
        if (r.kind === 'layout') forgetSavedLayout();
        await api().dev.reset(r.kind);
      },
      r.kind === 'cache' ? tdev('tlCacheDone') : r.kind === 'prefs' ? tdev('tlPrefsDone') : '',
    );
  };

  const reload = async () => {
    if (dirtyCount()) {
      const ok = await confirmDialog(withUnsaved(tdev('tlReloadAsk')), {
        danger: true,
        title: tdev('tlReload'),
        okLabel: tdev('tlReload'),
      });
      if (!ok) return;
    }
    window.location.reload();
  };

  return (
    <div className="dev-tools">
      <p className="dev-tools-hint">{tdev('tlIntro')}</p>
      {error && (
        <p className="dev-tools-error" role="alert">
          <Icon name="warning" size={14} />
          {error}
        </p>
      )}
      <Group title={tdev('tlDevTools')} hint={tdev('tlDevToolsHint')}>
        <div className="dev-tools-row">
          <Button
            size="sm"
            variant="secondary"
            start={<Icon name="bug" size={14} />}
            onClick={() => void run(tdev('tlOpenDevTools'), () => api().dev.openDevTools())}
          >
            {tdev('tlOpenDevTools')}
          </Button>
        </div>
      </Group>
      <Group title={tdev('tlReset')}>
        <ul className="dev-tools-resets">
          {RESETS.map((r) => (
            <li key={r.kind} className="dev-tools-reset" data-reset={r.kind}>
              <div className="dev-tools-reset-text">
                <strong>{tdev(r.title)}</strong>
                <span className="dev-tools-hint">{tdev(r.hint)}</span>
              </div>
              <Button
                size="sm"
                variant="danger"
                start={<Icon name={r.icon} size={14} />}
                onClick={() => void reset(r)}
              >
                {tdev(r.button)}
              </Button>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={tdev('tlWindow')}>
        <div className="dev-tools-row">
          <Button
            size="sm"
            variant="secondary"
            start={<Icon name="refresh" size={14} />}
            onClick={() => void reload()}
          >
            {tdev('tlReload')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void run(tdev('tlRelaunch'), () => api().app.relaunch())}
          >
            {tdev('tlRelaunch')}
          </Button>
        </div>
      </Group>
      <Group title={tdev('tlFolders')}>
        <div className="dev-tools-row">
          <Button
            size="sm"
            variant="secondary"
            start={<Icon name="folder" size={14} />}
            onClick={() => void run(tdev('tlDataFolder'), () => api().dev.openDataFolder())}
          >
            {tdev('tlDataFolder')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            start={<Icon name="scroll" size={14} />}
            onClick={() => void run(tdev('tlLogFolder'), () => api().dev.openLogFolder())}
          >
            {tdev('tlLogFolder')}
          </Button>
        </div>
      </Group>
      <Group title={tdev('dbTitle')} hint={tdev('dbHint')}>
        <div className="dev-tools-row">
          <Button
            size="sm"
            variant="secondary"
            start={<Icon name="download" size={14} />}
            onClick={() => setBundle(true)}
          >
            {tdev('dbExport')}
          </Button>
        </div>
      </Group>
      {bundle && <BundleDialog onClose={() => setBundle(false)} />}
      <ErrorSimulator />
    </div>
  );
}
