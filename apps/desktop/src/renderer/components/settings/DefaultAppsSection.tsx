import { useCallback, useEffect, useState } from 'react';
import type { DefaultAppPart, DefaultAppsStatus } from '../../../shared/api';
import { confirmDialog } from '../../confirm';
import { errText } from '../../errText';
import { api, toast } from '../../store';
import { Button } from '../../ui';
import { Icon, type IconName } from '../Icon';
import { tda, type KeyDa } from './defaultAppsStrings';

interface Card {
  part: DefaultAppPart;
  icon: IconName;
  title: KeyDa;
  hint: KeyDa;
  /** A kind of file (on macOS chosen in Finder, not from here). */
  file?: boolean;
}

const CARDS: Card[] = [
  { part: 'files', icon: 'code', title: 'filesTitle', hint: 'filesHint', file: true },
  { part: 'images', icon: 'image', title: 'imagesTitle', hint: 'imagesHint', file: true },
  { part: 'models', icon: 'cube', title: 'modelsTitle', hint: 'modelsHint', file: true },
  { part: 'media', icon: 'film', title: 'mediaTitle', hint: 'mediaHint', file: true },
  { part: 'browser', icon: 'globe', title: 'browserTitle', hint: 'browserHint' },
  { part: 'mail', icon: 'mail', title: 'mailTitle', hint: 'mailHint' },
  { part: 'menu', icon: 'folder', title: 'menuTitle', hint: 'menuHint' },
];

/** Settings → App predeterminada: Varen for files, links and the explorer menu. */
export function DefaultAppsSection() {
  const [status, setStatus] = useState<DefaultAppsStatus | null>(null);
  const [busy, setBusy] = useState<DefaultAppPart | 'remove' | null>(null);

  const refresh = useCallback(() => {
    api()
      .app.defaultApps()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    // Back from the system's page: show what the user chose there.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const offer = async (part: DefaultAppPart) => {
    setBusy(part);
    try {
      const next = await api().app.setDefaultApp(part);
      toast(next ?? tda('done'));
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const remove = async () => {
    if (!(await confirmDialog(tda('removeConfirm'), { danger: true }))) return;
    setBusy('remove');
    try {
      await api().app.removeDefaultApp();
      toast(tda('removed'));
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const mac = status?.platform === 'darwin';
  const win = status?.platform === 'win32';
  const cards = CARDS.filter((c) => c.part !== 'menu' || win);
  const anyOn = !!status && Object.values(status.parts).some(Boolean);

  return (
    <>
      <h3>{tda('title')}</h3>
      <p className="dim small">{tda('lead')}</p>
      <p className="settings-hint">
        <Icon name="info" size={12} /> {tda('how')}
      </p>
      {status?.stale && (
        <p className="settings-hint">
          <Icon name="warning" size={12} /> {tda('stale')}
        </p>
      )}

      {cards.map((c) => {
        const on = status?.parts[c.part];
        const fileOnMac = mac && c.file;
        return (
          <div className="phone-card" key={c.part}>
            <h4>
              <Icon name={c.icon} size={14} /> {tda(c.title)}{' '}
              {!fileOnMac && status && (
                <span className="dim small">
                  {on ? <Icon name="check" size={12} /> : null}{' '}
                  {on ? tda('registered') : tda('notRegistered')}
                </span>
              )}
            </h4>
            <p className="dim small">{tda(c.hint)}</p>
            {c.part === 'browser' && status?.defaultBrowser && (
              <p className="settings-hint">
                <Icon name="check" size={12} /> {tda('isDefaultBrowser')}
              </p>
            )}
            {c.part === 'mail' && status?.defaultMail && (
              <p className="settings-hint">
                <Icon name="check" size={12} /> {tda('isDefaultMail')}
              </p>
            )}
            {fileOnMac ? (
              <p className="settings-hint">{tda('macFiles')}</p>
            ) : (
              <Button
                variant={on ? undefined : 'primary'}
                loading={busy === c.part}
                disabled={!!busy}
                onClick={() => void offer(c.part)}
              >
                {c.part === 'menu' ? tda('offerMenu') : tda('offer')}
              </Button>
            )}
          </div>
        );
      })}

      {anyOn && !mac && (
        <Button
          start={<Icon name="trash" size={13} />}
          loading={busy === 'remove'}
          disabled={!!busy}
          onClick={() => void remove()}
        >
          {tda('remove')}
        </Button>
      )}
    </>
  );
}
