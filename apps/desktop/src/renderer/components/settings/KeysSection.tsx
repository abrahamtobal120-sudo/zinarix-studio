import { useRef, useState } from 'react';
import { commands, defaultKeys, type Command } from '../../commands';
import { t } from '../../i18n';
import { confirmDialog } from '../../confirm';
import { comboFromEvent, isSingleKeyCombo, keymapExport, keymapImport } from '../../keys';
import { openKeybindingsJson } from '../../keybindings';
import type { KeyZone } from '../../localShortcuts';
import { getState, updatePrefs, useStore } from '../../store';
import { Icon } from '../Icon';
import { Button, IconButton, Input, SegmentedControl, Switch } from '../../ui';
import { tks } from './keysStrings';
import { tcap } from '../../tableStrings';

type ZoneFilter = 'all' | 'global' | KeyZone;

const zoneOf = (c: Command): 'global' | KeyZone => c.when ?? 'global';
const ZONE_NAME = {
  global: () => tks('zoneGlobal'),
  chat: () => tks('zoneChat'),
  videoStudio: () => tks('zoneVideoStudio'),
};

/**
 * Saves a custom shortcut; if another command of the same area already uses it, asks before
 * taking it over. A shortcut of the whole window and one of an area (chat, Video Studio) may
 * share keys: inside the area the area's one wins.
 */
async function assignKey(c: Command, combo: string): Promise<boolean> {
  const other = commands().find(
    (x) => x.id !== c.id && x.when === c.when && (x.keys === combo || x.altKeys === combo),
  );
  if (other && !(await confirmDialog(t('setKeysConflict', { name: other.label, keys: combo })))) {
    return false;
  }
  const current = getState().prefs.keybindings;
  const next: Record<string, string> = { ...current, [c.id]: combo };
  // The other command loses this combination (back to its built-in shortcut, if any).
  if (other && next[other.id] === combo) delete next[other.id];
  await updatePrefs({ keybindings: next });
  return true;
}

/** Saves `text` as a file the user picks (Electron shows the save dialog for a download). */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Keyboard shortcuts: every command with its keys and where it acts, a filter by name and by
 * area, a recorder for new ones (Esc cancels), export / import of the user's own shortcuts and
 * reset all. The name filter lives in the dialog, so a search result for a shortcut can fill it in.
 */
export function KeysSection({
  filter,
  setFilter,
}: {
  filter: string;
  setFilter: (filter: string) => void;
}) {
  const prefs = useStore((s) => s.prefs);
  const [recording, setRecording] = useState<string | null>(null);
  const [zone, setZone] = useState<ZoneFilter>('all');
  // What the last action did, read by screen readers (recording canceled, imported…).
  const [status, setStatus] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const keyButtons = useRef(new Map<string, HTMLButtonElement>());
  const defaults = defaultKeys();
  const all = commands().filter((c) => c.id !== 'app.requestClose');
  const list = all.filter(
    (c) =>
      (zone === 'all' || zoneOf(c) === zone) &&
      (!filter || c.label.toLowerCase().includes(filter.toLowerCase())),
  );
  const ownCount = Object.values(prefs.keybindings).filter(Boolean).length;
  const singleOff = prefs.singleKeyShortcuts === false;

  /** The recorder closed: the focus goes back to the shortcut's button. */
  const stopRecording = (id: string, message: string) => {
    setRecording(null);
    setStatus(message);
    requestAnimationFrame(() => keyButtons.current.get(id)?.focus());
  };

  const onImport = async (f: File | undefined) => {
    if (file.current) file.current.value = '';
    if (!f) return;
    const r = keymapImport(await f.text(), new Set(all.map((c) => c.id)));
    if (!r.ok) return setStatus(tks(r.error === 'json' ? 'importBadJson' : 'importBadShape'));
    await updatePrefs({ keybindings: r.keybindings });
    const n = Object.keys(r.keybindings).length;
    setStatus(
      r.skipped.length
        ? tks('importedSkipped', { n, m: r.skipped.length })
        : tks('imported', { n }),
    );
  };

  return (
    <>
      <h3>{t('shortcuts')}</h3>
      <p className="dim small">{t('setKeysHint')}</p>
      <Button
        variant="secondary"
        size="sm"
        className="keys-json"
        start={<Icon name="code" size={13} />}
        onClick={() => void openKeybindingsJson()}
      >
        {t('editKeysAsJson')}
      </Button>
      <div className="keys-single">
        <Switch
          checked={!singleOff}
          label={tks('singleKeysSwitch')}
          onCheckedChange={(on) => void updatePrefs({ singleKeyShortcuts: on })}
        />
        {singleOff && (
          <p id="keys-single-off" className="small dim">
            {tks('singleKeysOff')}
          </p>
        )}
      </div>
      <div className="keys-tools">
        <SegmentedControl<ZoneFilter>
          className="keys-zone"
          size="sm"
          label={tks('zoneLabel')}
          value={zone}
          onValueChange={setZone}
          options={[
            { value: 'all', label: tks('zoneAll') },
            { value: 'global', label: tks('zoneGlobal') },
            { value: 'chat', label: tks('zoneChat') },
            { value: 'videoStudio', label: tks('zoneVideoStudio') },
          ]}
        />
        <Button
          variant="secondary"
          size="sm"
          className="keys-export"
          start={<Icon name="download" size={13} />}
          onClick={() => {
            download('zinarix-atajos.json', keymapExport(prefs.keybindings));
            setStatus(tks('exported', { n: ownCount }));
          }}
        >
          {tks('export')}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="keys-import"
          start={<Icon name="folder" size={13} />}
          onClick={() => file.current?.click()}
        >
          {tks('import')}
        </Button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void onImport(e.target.files?.[0])}
        />
        <Button
          variant="secondary"
          size="sm"
          className="keys-reset-all"
          start={<Icon name="undo" size={13} />}
          onClick={async () => {
            if (!ownCount) return setStatus(tks('nothingToReset'));
            if (!(await confirmDialog(tks('resetAllConfirm', { n: ownCount }), { danger: true })))
              return;
            await updatePrefs({ keybindings: {} });
            setStatus(tks('resetAllDone'));
          }}
        >
          {tks('resetAll')}
        </Button>
      </div>
      <Input
        className="settings-filter"
        aria-label={t('setKeysFilter')}
        value={filter}
        placeholder={t('setKeysFilter')}
        onChange={(e) => setFilter(e.target.value)}
      />
      <p className="keys-status small dim" role="status">
        {status}
      </p>
      <table className="keys-table">
        <caption className="ui-sr-only">{tcap('keysTable')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('setKeysColCommand')}</th>
            <th scope="col">{tks('colWhere')}</th>
            <th scope="col">{t('setKeysColKeys')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((c) => {
            const custom = prefs.keybindings[c.id];
            const shown = custom ?? defaults[c.id];
            const local = !!c.when;
            // A single letter or symbol does nothing while those shortcuts are off.
            const muted = singleOff && !!shown && isSingleKeyCombo(shown);
            return (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td className="keys-where dim small">{ZONE_NAME[zoneOf(c)]()}</td>
                <td>
                  {recording === c.id ? (
                    <Input
                      autoFocus
                      className="key-recorder"
                      aria-label={`${c.label} · ${tks(local ? 'recordPressLocal' : 'recordPress')}`}
                      readOnly
                      value={tks(local ? 'recordPressLocal' : 'recordPress')}
                      onBlur={() => setRecording(null)}
                      onKeyDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === 'Escape') return stopRecording(c.id, tks('recordCanceled'));
                        // An area's shortcut may be a single key (S in Video Studio); a
                        // whole-window one needs Ctrl, Alt or an F key so typing still works.
                        const combo = comboFromEvent(e.nativeEvent, local);
                        if (!combo) return;
                        stopRecording(c.id, '');
                        void assignKey(c, combo).then(
                          (done) =>
                            done && setStatus(tks('recordSaved', { name: c.label, keys: combo })),
                        );
                      }}
                    />
                  ) : (
                    <Button
                      ref={(el) => {
                        if (el) keyButtons.current.set(c.id, el);
                        else keyButtons.current.delete(c.id);
                      }}
                      variant="ghost"
                      size="sm"
                      className="key-btn"
                      aria-label={`${c.label}: ${shown ?? t('setKeysAdd')}`}
                      aria-describedby={muted ? 'keys-single-off' : undefined}
                      onClick={() => {
                        setStatus('');
                        setRecording(c.id);
                      }}
                    >
                      {shown ? (
                        <kbd className={`${custom ? 'custom' : ''}${muted ? ' muted' : ''}`}>
                          {shown}
                        </kbd>
                      ) : (
                        <span className="dim">{t('setKeysAdd')}</span>
                      )}
                    </Button>
                  )}
                  {custom && (
                    <IconButton
                      size="sm"
                      className="key-reset"
                      aria-label={`${t('setKeysReset')}: ${c.label}`}
                      tooltip={t('setKeysReset')}
                      icon={<Icon name="undo" size={13} />}
                      onClick={() => {
                        const { [c.id]: _gone, ...rest } = prefs.keybindings;
                        void updatePrefs({ keybindings: rest });
                      }}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
