import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { toast, updatePrefs, useStore } from '../../store';
import { Input } from '../../ui';
import { SettingRow, Toggle } from '../settings/Toggle';
import './helper.css';

/** Same rule as main/helper.ts MODEL_NAME (main validates it again). */
const MODEL_NAME = /^[A-Za-z0-9][\w.\-/]{0,98}(:[\w.\-]{1,60})?$/;

/** Settings > Inteligencia artificial: show the help button, and its local model. */
export function HelperSettings() {
  const prefs = useStore((s) => s.prefs);
  const [model, setModel] = useState(prefs.helperModel);
  useEffect(() => setModel(prefs.helperModel), [prefs.helperModel]);
  const save = () => {
    const m = model.trim();
    if (m === prefs.helperModel) return;
    if (!MODEL_NAME.test(m)) {
      toast(t('hlpSetModelBad'));
      return setModel(prefs.helperModel);
    }
    void updatePrefs({ helperModel: m });
  };
  return (
    <>
      <h4>{t('hlpSetTitle')}</h4>
      <Toggle
        label={t('hlpSetBubble')}
        hint={t('hlpSetBubbleHint')}
        checked={prefs.helperBubble !== false}
        onChange={(v) => void updatePrefs({ helperBubble: v })}
      />
      <SettingRow label={t('hlpSetModel')} hint={t('hlpSetModelHint')}>
        {(p) => (
          <span className="hlp-set-model">
            <Input
              {...p}
              value={model}
              spellCheck={false}
              list="hlp-models"
              onChange={(e) => setModel(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
            <datalist id="hlp-models">
              <option value="qwen2.5:1.5b" />
              <option value="llama3.2:1b" />
              <option value="qwen2.5:0.5b" />
              <option value="gemma3:1b" />
            </datalist>
          </span>
        )}
      </SettingRow>
    </>
  );
}
