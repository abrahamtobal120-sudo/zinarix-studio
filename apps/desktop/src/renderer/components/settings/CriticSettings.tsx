import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { toast, updatePrefs, useStore } from '../../store';
import { Input } from '../../ui';
import { SettingRow, Toggle } from './Toggle';

/** Same rule as main/prefsSchema.ts criticModel (main validates it again). */
const MODEL_REF = /^$|^[^/\s]+\/\S+$/;

/**
 * Fase 1.4, Settings > Inteligencia artificial: "Revisar antes de terminar". A second model
 * reads the plan and the diff before the agent finishes; always on in full access.
 */
export function CriticSettings() {
  const prefs = useStore((s) => s.prefs);
  const [model, setModel] = useState(prefs.criticModel);
  useEffect(() => setModel(prefs.criticModel), [prefs.criticModel]);
  const save = () => {
    const m = model.trim();
    if (m === prefs.criticModel) return;
    if (!MODEL_REF.test(m) || m.length > 200) {
      toast(t('criticModelBad'));
      return setModel(prefs.criticModel);
    }
    void updatePrefs({ criticModel: m });
  };
  return (
    <>
      <Toggle
        label={t('criticToggle')}
        hint={t('criticToggleHint')}
        checked={prefs.criticAgent}
        onChange={(v) => void updatePrefs({ criticAgent: v })}
      />
      <SettingRow label={t('criticModel')} hint={t('criticModelHint')}>
        {(p) => (
          <Input
            {...p}
            value={model}
            spellCheck={false}
            placeholder={t('criticModelAuto')}
            onChange={(e) => setModel(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
        )}
      </SettingRow>
    </>
  );
}
