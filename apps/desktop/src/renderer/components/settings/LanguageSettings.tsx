import { useEffect, useRef, useState } from 'react';
import { changeLanguage } from '../../changeLanguage';
import {
  interfaceLanguage,
  languageOptions,
  readLanguagePack,
  saveLanguagePack,
  t,
  translationSource,
} from '../../i18n';
import { canonicalLanguage } from '../../interfaceLanguages';
import { translateInterface } from '../../translateInterface';
import { Button, Input, Select } from '../../ui';
import { SettingRow } from './Toggle';

const custom = '__custom__';

export function LanguageSettings() {
  const [selection, setSelection] = useState(interfaceLanguage);
  const [code, setCode] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState('');
  const [ready, setReady] = useState<string>();
  const generation = useRef<AbortController | null>(null);
  useEffect(() => () => generation.current?.abort(), []);

  const existing = readLanguagePack(interfaceLanguage);
  const baseOnly = interfaceLanguage === 'en' || interfaceLanguage === 'es';
  const needsTranslation =
    !baseOnly &&
    Object.entries(translationSource).some(
      ([key, source]) => source.trim() && !existing?.[key as keyof typeof translationSource],
    );
  const isCustom = selection === custom;
  const generateLabel = t(isCustom ? 'languageGenerate' : 'languageComplete');

  async function generate() {
    if (generation.current) return;
    setError('');
    setReady(undefined);
    const target = isCustom ? canonicalLanguage(code) : interfaceLanguage;
    if (!target) {
      setError(t('languageInvalid'));
      return;
    }
    if (languageOptions().some(({ value }) => value === target) && target !== interfaceLanguage) {
      await changeLanguage(target);
      return;
    }
    if (baseOnly && target === interfaceLanguage) {
      setSelection(interfaceLanguage);
      return;
    }
    const controller = new AbortController();
    generation.current = controller;
    try {
      const pack = await translateInterface(target, controller.signal, (done, total) =>
        setProgress({ done, total }),
      );
      controller.signal.throwIfAborted();
      saveLanguagePack(target, pack);
      setReady(target);
    } catch (failure) {
      if (!controller.signal.aborted) setError(t('languageError', { error: String(failure) }));
    } finally {
      generation.current = null;
      setProgress(undefined);
    }
  }

  return (
    <>
      <h3>{t('setLanguage')}</h3>
      <SettingRow
        label={t('setLanguageHint')}
        hint={needsTranslation ? t('languagePartial') : undefined}
      >
        <Select
          value={selection}
          disabled={!!progress}
          onChange={(event) => {
            const next = event.target.value;
            setError('');
            setReady(undefined);
            setSelection(next === custom ? custom : interfaceLanguage);
            if (next !== custom) void changeLanguage(next);
          }}
          options={[...languageOptions(), { value: custom, label: t('languageCustom') }]}
        />
      </SettingRow>
      {isCustom && (
        <SettingRow label={t('languageCode')}>
          {(field) => (
            <Input
              {...field}
              value={code}
              disabled={!!progress}
              maxLength={64}
              onChange={(event) => setCode(event.target.value)}
            />
          )}
        </SettingRow>
      )}
      {progress ? (
        <SettingRow label={<span role="status">{t('languageProgress', progress)}</span>}>
          <Button aria-label={t('cancel')} onClick={() => generation.current?.abort()}>
            {t('cancel')}
          </Button>
        </SettingRow>
      ) : ready ? (
        <SettingRow label={<span role="status">{t('languageReady')}</span>}>
          <Button aria-label={t('languageApply')} onClick={() => void changeLanguage(ready, true)}>
            {t('languageApply')}
          </Button>
        </SettingRow>
      ) : (
        (isCustom || needsTranslation) && (
          <SettingRow label={t('languageGenerateHint')}>
            <Button aria-label={generateLabel} onClick={() => void generate()}>
              {generateLabel}
            </Button>
          </SettingRow>
        )
      )}
      {error && <div role="alert">{error}</div>}
    </>
  );
}
