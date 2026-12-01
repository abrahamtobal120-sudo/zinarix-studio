import { t } from '../../i18n';
import { updatePrefs, useStore } from '../../store';
import { Select } from '../../ui';
import { SettingRow, Toggle } from './Toggle';

/** How the code editor behaves: tabs, wrapping, minimap, line numbers, formatting and saving. */
export function EditorSection() {
  const prefs = useStore((s) => s.prefs);
  return (
    <>
      <h3>{t('setEditor')}</h3>
      <SettingRow label={t('setTabSize')}>
        <Select
          value={prefs.tabSize}
          onChange={(e) => void updatePrefs({ tabSize: Number(e.target.value) })}
          options={[2, 4, 8].map((n) => ({ value: String(n), label: n }))}
        />
      </SettingRow>
      <Toggle
        label={t('setWordWrap')}
        checked={prefs.wordWrap}
        onChange={(v) => void updatePrefs({ wordWrap: v })}
      />
      <Toggle
        label={t('setMinimap')}
        checked={prefs.minimap}
        onChange={(v) => void updatePrefs({ minimap: v })}
      />
      <Toggle
        label={t('setLineNumbers')}
        checked={prefs.lineNumbers}
        onChange={(v) => void updatePrefs({ lineNumbers: v })}
      />
      <Toggle
        label={t('setFormatOnSave')}
        hint={t('setFormatOnSaveHint')}
        checked={prefs.formatOnSave}
        onChange={(v) => void updatePrefs({ formatOnSave: v })}
      />
      <Toggle
        label={t('setAutoSave')}
        hint={t('setAutoSaveHint')}
        checked={prefs.autoSave}
        onChange={(v) => void updatePrefs({ autoSave: v })}
      />
    </>
  );
}
