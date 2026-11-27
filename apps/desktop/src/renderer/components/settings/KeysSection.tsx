import { useState } from 'react';
import { commands, defaultKeys } from '../../commands';
import { t } from '../../i18n';
import { confirmDialog } from '../../confirm';
import { comboFromEvent } from '../../keys';
import { getState, updatePrefs, useStore } from '../../store';
import { Icon } from '../Icon';

/** Saves a custom shortcut; if another command already uses it, asks before taking it over. */
async function assignKey(id: string, combo: string): Promise<void> {
  const other = commands().find((x) => x.id !== id && x.keys === combo);
  if (other && !(await confirmDialog(t('setKeysConflict', { name: other.label, keys: combo })))) {
    return;
  }
  const current = getState().prefs.keybindings;
  const next: Record<string, string> = { ...current, [id]: combo };
  // The other command loses this combination (back to its built-in shortcut, if any).
  if (other && next[other.id] === combo) delete next[other.id];
  await updatePrefs({ keybindings: next });
}

/**
 * Keyboard shortcuts: every command with its keys, a filter and a recorder for new ones. The
 * filter lives in the dialog, so a search result for a shortcut can fill it in.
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
  const defaults = defaultKeys();
  const list = commands().filter(
    (c) =>
      c.id !== 'app.requestClose' &&
      (!filter || c.label.toLowerCase().includes(filter.toLowerCase())),
  );
  return (
    <>
      <h3>{t('shortcuts')}</h3>
      <p className="dim small">{t('setKeysHint')}</p>
      <input
        className="settings-filter"
        aria-label={t('setKeysFilter')}
        value={filter}
        placeholder={t('setKeysFilter')}
        onChange={(e) => setFilter(e.target.value)}
      />
      <table className="keys-table">
        <tbody>
          {list.map((c) => {
            const custom = prefs.keybindings[c.id];
            return (
              <tr key={c.id}>
                <td>{c.label}</td>
                <td>
                  {recording === c.id ? (
                    <input
                      autoFocus
                      className="key-recorder"
                      aria-label={`${c.label} · ${t('setKeysPress')}`}
                      readOnly
                      value={t('setKeysPress')}
                      onBlur={() => setRecording(null)}
                      onKeyDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (e.key === 'Escape') return setRecording(null);
                        const combo = comboFromEvent(e.nativeEvent);
                        if (!combo) return;
                        setRecording(null);
                        void assignKey(c.id, combo);
                      }}
                    />
                  ) : (
                    <button className="key-btn" onClick={() => setRecording(c.id)}>
                      {custom || defaults[c.id] ? (
                        <kbd className={custom ? 'custom' : ''}>{custom ?? defaults[c.id]}</kbd>
                      ) : (
                        <span className="dim">{t('setKeysAdd')}</span>
                      )}
                    </button>
                  )}
                  {custom && (
                    <button
                      className="key-reset"
                      title={t('setKeysReset')}
                      aria-label={`${t('setKeysReset')}: ${c.label}`}
                      onClick={() => {
                        const { [c.id]: _gone, ...rest } = prefs.keybindings;
                        void updatePrefs({ keybindings: rest });
                      }}
                    >
                      <Icon name="undo" size={13} />
                    </button>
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
