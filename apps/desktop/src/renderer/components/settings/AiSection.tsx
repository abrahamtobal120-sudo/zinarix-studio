import { runCommand } from '../../commands';
import { t } from '../../i18n';
import { api, refreshSettings, setState, updatePrefs, useStore } from '../../store';
import { Icon } from '../Icon';
import { HelperSettings } from '../helper/HelperSettings';
import { SuggestionSettings } from '../SuggestionSettings';
import { CriticSettings } from './CriticSettings';
import { RiskJudgeSettings } from './RiskJudgeSettings';
import { Button } from '../../ui';
import { Toggle } from './Toggle';

const close = () => setState({ modal: null });

/** AI in the editor: inline completions, project rules, local-only mode and the helper. */
export function AiSection() {
  const prefs = useStore((s) => s.prefs);
  const settings = useStore((s) => s.settings);
  return (
    <>
      <h3>{t('setAi')}</h3>
      <Toggle
        label={t('setInline')}
        hint={t('setInlineHint')}
        checked={prefs.inlineCompletions}
        onChange={(v) => void updatePrefs({ inlineCompletions: v })}
      />
      <div className="settings-sub">
        <Button onClick={() => setState({ modal: { kind: 'models', role: 'inline' } })}>
          {t('setInlineModel')}: {settings.roles.inline ?? settings.defaultModel ?? t('noModel')}
        </Button>
      </div>
      <SuggestionSettings />
      <Toggle
        label={t('setRules')}
        hint={t('setRulesHint')}
        checked={prefs.projectRules}
        onChange={(v) => void updatePrefs({ projectRules: v })}
      />
      <Toggle
        label={t('setProgress')}
        hint={t('setProgressHint')}
        checked={prefs.progressNotes}
        onChange={(v) => void updatePrefs({ progressNotes: v })}
      />
      <div className="settings-sub">
        <Button
          start={<Icon name="scroll" size={13} />}
          onClick={() => (close(), void runCommand('ai.rules'))}
        >
          {t('rulesEdit')}
        </Button>
      </div>
      <CriticSettings />
      <RiskJudgeSettings />
      <Toggle
        label={t('setLocalOnly')}
        hint={t('setLocalOnlyHint')}
        checked={settings.localOnly}
        onChange={async (v) => {
          await api().ai.setLocalOnly(v);
          await refreshSettings();
        }}
      />
      <HelperSettings />
    </>
  );
}
