import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { toast, updatePrefs, useStore } from '../../store';
import { Input } from '../../ui';
import { SettingRow, Toggle } from './Toggle';

/** Same rule as main/prefsSchema.ts riskJudgeModel (main validates it again). */
const MODEL_REF = /^$|^[^/\s]+\/\S+$/;

/**
 * Fase 1.6b, Settings > Inteligencia artificial: "Clasificar comandos con un modelo local".
 * In auto mode a small local model judges the commands the risk rules leave undecided; when
 * it doubts or fails, the command asks as always. Off by default.
 */
export function RiskJudgeSettings() {
  const prefs = useStore((s) => s.prefs);
  const [model, setModel] = useState(prefs.riskJudgeModel);
  useEffect(() => setModel(prefs.riskJudgeModel), [prefs.riskJudgeModel]);
  const save = () => {
    const m = model.trim();
    if (m === prefs.riskJudgeModel) return;
    if (!MODEL_REF.test(m) || m.length > 200) {
      toast(t('riskJudgeModelBad'));
      return setModel(prefs.riskJudgeModel);
    }
    void updatePrefs({ riskJudgeModel: m });
  };
  return (
    <>
      <Toggle
        label={t('riskJudgeToggle')}
        hint={t('riskJudgeToggleHint')}
        checked={prefs.riskJudge}
        onChange={(v) => void updatePrefs({ riskJudge: v })}
      />
      {prefs.riskJudge && (
        <SettingRow label={t('riskJudgeModel')} hint={t('riskJudgeModelHint')}>
          {(p) => (
            <Input
              {...p}
              value={model}
              spellCheck={false}
              placeholder={t('riskJudgeModelAuto')}
              onChange={(e) => setModel(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
          )}
        </SettingRow>
      )}
    </>
  );
}
