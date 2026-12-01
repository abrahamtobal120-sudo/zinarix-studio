import { useId, useRef, useState } from 'react';
import { announce } from '../../announce';
import { FLAGS, flagText, resetFlags, setFlag } from '../../flags';
import { useStore } from '../../store';
import { Badge, Button, Switch } from '../../ui';
import { FLAG_IDS, changedFlags, isFlagOn, type FlagId } from '../../../shared/flags';
import { Icon } from '../Icon';
import { tdev } from './devStrings';

const onOff = (on: boolean) => tdev(on ? 'fgOn' : 'fgOff');

/** One flag: its switch, what it does, its default and its marks. */
function FlagRow({
  id,
  on,
  changed,
  onSet,
}: {
  id: FlagId;
  on: boolean;
  changed: boolean;
  onSet: (id: FlagId, on: boolean) => void;
}) {
  const def = FLAGS[id];
  const descId = useId();
  return (
    <li className="dev-flag" data-flag={id}>
      <div className="dev-flag-head">
        <Switch
          checked={on}
          onCheckedChange={(v) => onSet(id, v)}
          label={flagText(def.title)}
          aria-describedby={descId}
        />
        <code className="dev-flag-id">{id}</code>
        {changed && (
          <Badge tone="info" className="dev-flag-mark">
            {tdev('fgChanged')}
          </Badge>
        )}
        {def.needsReload && (
          <Badge tone="warn" className="dev-flag-mark" icon={<Icon name="refresh" size={12} />}>
            {tdev('fgNeedsReload')}
          </Badge>
        )}
      </div>
      <p id={descId} className="dev-flag-desc">
        {flagText(def.description)}{' '}
        <span className="dev-flag-default">{tdev('fgDefault', { value: onOff(def.default) })}</span>
      </p>
    </li>
  );
}

/**
 * The "Flags" view of the developer panel (Rediseño F7.4.6): one switch per flag of
 * shared/flags.ts, saved in prefs.flags. The panel only exists with developer mode on, so what
 * the switches show is what applies.
 */
export function FlagsPanel() {
  const prefs = useStore((s) => s.prefs);
  const [error, setError] = useState(false);
  // Flags that need a reload and were changed while the panel was open.
  const [pendingReload, setPendingReload] = useState(false);
  const busy = useRef(false);
  const changed = changedFlags(prefs);

  const save = async (run: () => Promise<void>, done: string, reload: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await run();
      setError(false);
      if (reload) setPendingReload(true);
      announce(done);
    } catch {
      setError(true);
      announce(tdev('fgSaveError'), { urgent: true });
    } finally {
      busy.current = false;
    }
  };

  const onSet = (id: FlagId, on: boolean) =>
    void save(
      () => setFlag(id, on),
      tdev('fgSet', { flag: flagText(FLAGS[id].title), value: onOff(on) }),
      FLAGS[id].needsReload,
    );

  const onReset = () =>
    void save(
      resetFlags,
      tdev('fgResetDone'),
      changed.some((id) => FLAGS[id].needsReload),
    );

  return (
    <div className="dev-flags">
      <p className="dev-flags-intro">{tdev('fgIntro')}</p>
      <div className="dev-flags-bar">
        <span className="dev-flags-count" role="status">
          {changed.length
            ? tdev('fgCount', { n: changed.length, total: FLAG_IDS.length })
            : tdev('fgCountNone')}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={!changed.length}
          onClick={onReset}
          start={<Icon name="refresh" size={14} />}
        >
          {tdev('fgResetAll')}
        </Button>
      </div>
      {error && (
        <p className="dev-flags-error" role="alert">
          <Icon name="warning" size={14} />
          {tdev('fgSaveError')}
        </p>
      )}
      {pendingReload && (
        <p className="dev-flags-reload">
          {tdev('fgReloadHint')}
          <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>
            {tdev('fgReload')}
          </Button>
        </p>
      )}
      <ul className="dev-flag-list" aria-label={tdev('fgList')}>
        {FLAG_IDS.map((id) => (
          <FlagRow
            key={id}
            id={id}
            on={isFlagOn(id, prefs)}
            changed={changed.includes(id)}
            onSet={onSet}
          />
        ))}
      </ul>
    </div>
  );
}
