import { useEffect, useState } from 'react';
import type { MemorySensitiveView } from '../../../shared/api';
import {
  MAX_CUSTOM_TOPICS,
  SENSITIVE_TOPICS,
  sensitiveMatch,
  type SensitiveSettings,
} from '../../../shared/memoryCategories';
import { confirmDialog } from '../../confirm';
import { api, toast, toastOk } from '../../store';
import { Icon } from '../Icon';
import { Button, Checkbox, IconButton, Input } from '../../ui';
import { tmem, topicName, type MemoriesKey } from './memoriesStrings';
import './memories.css';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Settings › Memories (2.4b): the topics that are never saved. Main checks every memory against
 * them before saving; here the user turns the built-in ones on and off, adds their own words and
 * tries a text.
 */
export function SensitiveTopicsPanel({
  view,
  onChange,
}: {
  view: MemorySensitiveView;
  onChange: (v: MemorySensitiveView) => void;
}) {
  const [custom, setCustom] = useState('');
  const [trial, setTrial] = useState('');
  const settings = view.settings;

  const save = async (next: SensitiveSettings) => {
    try {
      onChange(await api().knowledge.setSensitive(next));
    } catch (e) {
      toast(errText(e));
    }
  };

  const toggle = (id: string, on: boolean) =>
    void save({
      ...settings,
      off: on ? settings.off.filter((x) => x !== id) : [...settings.off, id],
    });

  const addCustom = () => {
    const v = custom.replace(/\s+/g, ' ').trim();
    if (!v) return;
    setCustom('');
    void save({ ...settings, custom: [...settings.custom, v] });
  };

  const removeCustom = (term: string) =>
    void save({ ...settings, custom: settings.custom.filter((c) => c !== term) });

  const forget = async () => {
    const n = view.matching.length;
    const ask = n === 1 ? tmem('sensForgetConfirmOne') : tmem('sensForgetConfirm', { n });
    if (!(await confirmDialog(ask, { danger: true }))) return;
    try {
      const removed = await api().knowledge.forgetSensitive();
      toastOk(removed === 1 ? tmem('sensForgottenOne') : tmem('sensForgotten', { n: removed }));
      onChange(await api().knowledge.sensitive());
    } catch (e) {
      toast(errText(e));
    }
  };

  const hit = trial.trim() ? sensitiveMatch(trial, settings) : null;

  return (
    <section className="memory-sensitive" aria-labelledby="memory-sensitive-title">
      <h4 id="memory-sensitive-title">
        <Icon name="shield" size={14} /> {tmem('sensTitle')}
      </h4>
      <p className="memory-sensitive-intro">{tmem('sensIntro')}</p>

      {view.matching.length > 0 && (
        <div className="memory-sensitive-matching" role="status">
          <span>
            {view.matching.length === 1
              ? tmem('sensMatchingOne')
              : tmem('sensMatching', { n: view.matching.length })}
          </span>
          <Button size="sm" variant="danger" onClick={() => void forget()}>
            {view.matching.length === 1 ? tmem('sensForgetOne') : tmem('sensForget')}
          </Button>
        </div>
      )}

      <fieldset className="memory-sensitive-topics">
        <legend>{tmem('sensBuiltin')}</legend>
        {SENSITIVE_TOPICS.map((t) => (
          <Checkbox
            key={t.id}
            checked={!settings.off.includes(t.id)}
            onCheckedChange={(on) => toggle(t.id, on)}
            label={
              <span className="memory-sensitive-topic">
                <span>{tmem(`topic_${t.id}` as MemoriesKey)}</span>
                <span className="memory-sensitive-ex">
                  {tmem(`topic_${t.id}_ex` as MemoriesKey)}
                </span>
              </span>
            }
          />
        ))}
      </fieldset>

      <div className="memory-sensitive-custom">
        <label htmlFor="memory-sensitive-custom-input">{tmem('sensCustom')}</label>
        <p className="memory-sensitive-ex" id="memory-sensitive-custom-hint">
          {tmem('sensCustomHint')}
        </p>
        <div className="knowledge-add">
          <Input
            id="memory-sensitive-custom-input"
            aria-describedby="memory-sensitive-custom-hint"
            value={custom}
            maxLength={80}
            placeholder={tmem('sensCustomPlaceholder')}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addCustom();
            }}
          />
          <Button
            start={<Icon name="plus" size={13} />}
            disabled={!custom.trim() || settings.custom.length >= MAX_CUSTOM_TOPICS}
            onClick={addCustom}
          >
            {tmem('sensCustomAdd')}
          </Button>
        </div>
        {settings.custom.length ? (
          <ul className="memory-sensitive-chips" aria-label={tmem('sensCustom')}>
            {settings.custom.map((c) => (
              <li key={c}>
                <span>{c}</span>
                <IconButton
                  size="sm"
                  aria-label={tmem('sensCustomRemove', { term: c })}
                  icon={<Icon name="close" size={12} />}
                  onClick={() => removeCustom(c)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="memory-sensitive-ex">{tmem('sensCustomNone')}</p>
        )}
      </div>

      <div className="memory-sensitive-try">
        <label htmlFor="memory-sensitive-try-input">{tmem('sensTry')}</label>
        <Input
          id="memory-sensitive-try-input"
          value={trial}
          placeholder={tmem('sensTryPlaceholder')}
          onChange={(e) => setTrial(e.target.value)}
        />
        {trial.trim() && (
          <p
            className={hit ? 'memory-sensitive-result is-blocked' : 'memory-sensitive-result'}
            role="status"
          >
            <Icon name={hit ? 'shield' : 'check'} size={13} />{' '}
            {hit
              ? tmem('sensTryBlocked', { topic: topicName(hit.topic, hit.term), found: hit.found })
              : tmem('sensTryOk')}
          </p>
        )}
      </div>
    </section>
  );
}

/** Loads the topics that are never saved and follows main's changes (a hook for Settings). */
export function useSensitive(): [MemorySensitiveView | null, (v: MemorySensitiveView) => void] {
  const [view, setView] = useState<MemorySensitiveView | null>(null);
  useEffect(() => {
    const load = () =>
      void api()
        .knowledge.sensitive()
        .then(setView)
        .catch(() => undefined);
    load();
    return api().on((ev) => {
      if (ev.type === 'knowledge:changed') load();
    });
  }, []);
  return [view, setView];
}
