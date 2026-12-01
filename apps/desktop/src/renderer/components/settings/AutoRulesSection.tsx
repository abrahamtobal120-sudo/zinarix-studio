import { useEffect, useState } from 'react';
import type {
  AutoKindView,
  AutoPreviewView,
  AutoRulesView,
  AutoTierView,
} from '../../../shared/api';
import { confirmDialog } from '../../confirm';
import { api, toast } from '../../store';
import { Badge, Button, Checkbox, Input, PanelState, Select, Spinner } from '../../ui';
import { Icon } from '../Icon';
import { tar } from './autoRulesStrings';
import { SettingRow, Toggle } from './Toggle';
import './auto-rules.css';

const KINDS: AutoKindView[] = ['question', 'edit', 'refactor', 'vision'];
const TIERS: AutoTierView[] = ['cheap', 'mid', 'strong'];
const LOCALS: AutoRulesView['local'][] = ['free', 'last', 'never'];
const MODEL_REF = /^[a-z0-9][a-z0-9-]*\/\S+$/;
const EXCLUDE = /^[a-z0-9][a-z0-9-]*(?:\/\S+)?$/;

const splitList = (s: string) =>
  s
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);
const joinList = (xs: string[]) => xs.join(', ');

/**
 * The text fields of the screen, kept as typed (lists as "a, b", numbers as text) and turned
 * into rules when saving or trying them.
 */
interface Draft {
  tiers: Record<AutoKindView, AutoTierView>;
  pins: Record<AutoKindView, string>;
  refactorWords: string;
  editWords: string;
  shortPrompt: string;
  longPrompt: string;
  refactorFiles: string;
  local: AutoRulesView['local'];
  exclude: string;
  budgetDownshift: boolean;
}

function toDraft(r: AutoRulesView): Draft {
  return {
    tiers: { ...r.tiers },
    pins: {
      question: r.pins.question ?? '',
      edit: r.pins.edit ?? '',
      refactor: r.pins.refactor ?? '',
      vision: r.pins.vision ?? '',
    },
    refactorWords: joinList(r.refactorWords),
    editWords: joinList(r.editWords),
    shortPrompt: String(r.shortPrompt),
    longPrompt: String(r.longPrompt),
    refactorFiles: String(r.refactorFiles),
    local: r.local,
    exclude: joinList(r.exclude),
    budgetDownshift: r.budgetDownshift,
  };
}

/** The rules of a draft, and what was left out because it was not valid. */
export function fromDraft(
  d: Draft,
  defaults: AutoRulesView,
): { rules: AutoRulesView; bad: string[] } {
  const bad: string[] = [];
  const pins: AutoRulesView['pins'] = {};
  for (const k of KINDS) {
    const p = d.pins[k].trim();
    if (!p) continue;
    if (MODEL_REF.test(p)) pins[k] = p;
    else bad.push(tar('pinBad'));
  }
  const exclude: string[] = [];
  for (const x of splitList(d.exclude)) {
    if (EXCLUDE.test(x)) exclude.push(x);
    else bad.push(tar('excludeBad', { x }));
  }
  const num = (s: string, dflt: number) => {
    const n = Number(s);
    return Number.isFinite(n) && s.trim() !== '' ? Math.round(n) : dflt;
  };
  return {
    rules: {
      tiers: { ...d.tiers },
      pins,
      refactorWords: splitList(d.refactorWords).map((w) => w.toLowerCase()),
      editWords: splitList(d.editWords).map((w) => w.toLowerCase()),
      shortPrompt: num(d.shortPrompt, defaults.shortPrompt),
      longPrompt: num(d.longPrompt, defaults.longPrompt),
      refactorFiles: num(d.refactorFiles, defaults.refactorFiles),
      local: d.local,
      exclude,
      budgetDownshift: d.budgetDownshift,
    },
    bad,
  };
}

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

/** Fase 1.5b, Settings → Modelo Auto: the editable rules of "Auto", with a try box. */
export function AutoRulesSection() {
  const [defaults, setDefaults] = useState<AutoRulesView | null>(null);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tryText, setTryText] = useState('');
  const [tryAgent, setTryAgent] = useState(true);
  const [tryImages, setTryImages] = useState(false);
  const [trying, setTrying] = useState(false);
  const [preview, setPreview] = useState<AutoPreviewView | { error: string } | null>(null);

  useEffect(() => {
    api()
      .ai.autoRules()
      .then(({ rules, defaults: d }) => {
        setDefaults(d);
        setSaved(toDraft(rules));
        setDraft(toDraft(rules));
      })
      .catch((e: Error) => setError(tar('loadFailed', { error: e.message })));
  }, []);

  if (error) return <PanelState kind="error" message={error} />;
  if (!draft || !saved || !defaults) return <PanelState kind="loading" label={tar('title')} />;

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const dirty = !same(draft, saved);

  const save = async () => {
    const { rules, bad } = fromDraft(draft, defaults);
    for (const b of bad) toast(b);
    setBusy(true);
    try {
      const full = await api().ai.setAutoRules(rules);
      setSaved(toDraft(full));
      setDraft(toDraft(full));
      toast(tar('saved'));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    if (!(await confirmDialog(tar('resetConfirm')))) return;
    setBusy(true);
    try {
      const full = await api().ai.setAutoRules(null);
      setSaved(toDraft(full));
      setDraft(toDraft(full));
    } finally {
      setBusy(false);
    }
  };
  const runTry = async () => {
    if (!tryText.trim()) return;
    setTrying(true);
    try {
      setPreview(
        await api().ai.autoPreview(
          tryText,
          { agent: tryAgent, images: tryImages ? 1 : 0 },
          fromDraft(draft, defaults).rules,
        ),
      );
    } catch (e) {
      setPreview({ error: (e as Error).message });
    } finally {
      setTrying(false);
    }
  };

  const numberRow = (
    key: 'shortPrompt' | 'longPrompt' | 'refactorFiles',
    hint: string,
    unit?: string,
  ) => (
    <SettingRow label={tar(key)} hint={hint}>
      {(p) => (
        <span className="ar-num">
          <Input
            {...p}
            type="number"
            min={key === 'refactorFiles' ? 2 : 20}
            value={draft[key]}
            onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)}
          />
          {unit && <span className="dim small">{unit}</span>}
        </span>
      )}
    </SettingRow>
  );

  return (
    <div className="auto-rules">
      <h3>{tar('title')}</h3>
      <p className="dim small ar-intro">{tar('intro')}</p>

      <h4>{tar('kinds')}</h4>
      <p className="dim small">{tar('kindsHint')}</p>
      <div className="ar-kinds" role="table" aria-label={tar('kinds')}>
        {KINDS.map((k) => (
          <div key={k} className="ar-kind" role="row" data-kind={k}>
            <div className="ar-kind-name" role="rowheader">
              <span>{tar(`kind_${k}`)}</span>
              <span className="dim small">{tar(`kindHint_${k}`)}</span>
            </div>
            <div role="cell">
              <Select
                aria-label={`${tar(`kind_${k}`)}: ${tar('tier')}`}
                value={draft.tiers[k]}
                onChange={(e) =>
                  set({ tiers: { ...draft.tiers, [k]: e.target.value as AutoTierView } })
                }
                options={TIERS.map((t) => ({ value: t, label: tar(`tier_${t}`) }))}
              />
            </div>
            <div role="cell">
              <Input
                aria-label={`${tar(`kind_${k}`)}: ${tar('pin')}`}
                spellCheck={false}
                placeholder={tar('pinPh')}
                value={draft.pins[k]}
                invalid={!!draft.pins[k].trim() && !MODEL_REF.test(draft.pins[k].trim())}
                onChange={(e) => set({ pins: { ...draft.pins, [k]: e.target.value } })}
              />
            </div>
          </div>
        ))}
      </div>

      <h4>{tar('classify')}</h4>
      <SettingRow label={tar('refactorWords')} hint={tar('refactorWordsHint')}>
        {(p) => (
          <Input
            {...p}
            className="ar-wide"
            placeholder={tar('wordsPh')}
            value={draft.refactorWords}
            onChange={(e) => set({ refactorWords: e.target.value })}
          />
        )}
      </SettingRow>
      <SettingRow label={tar('editWords')} hint={tar('editWordsHint')}>
        {(p) => (
          <Input
            {...p}
            className="ar-wide"
            placeholder={tar('wordsPh')}
            value={draft.editWords}
            onChange={(e) => set({ editWords: e.target.value })}
          />
        )}
      </SettingRow>
      {numberRow('shortPrompt', tar('shortPromptHint'), tar('chars'))}
      {numberRow('longPrompt', tar('longPromptHint'), tar('chars'))}
      {numberRow('refactorFiles', tar('refactorFilesHint'))}

      <h4>{tar('which')}</h4>
      <SettingRow label={tar('local')} hint={tar('localHint')}>
        {(p) => (
          <Select
            {...p}
            value={draft.local}
            onChange={(e) => set({ local: e.target.value as AutoRulesView['local'] })}
            options={LOCALS.map((l) => ({ value: l, label: tar(`local_${l}`) }))}
          />
        )}
      </SettingRow>
      <SettingRow label={tar('exclude')} hint={tar('excludeHint')}>
        {(p) => (
          <Input
            {...p}
            className="ar-wide"
            spellCheck={false}
            placeholder={tar('excludePh')}
            value={draft.exclude}
            onChange={(e) => set({ exclude: e.target.value })}
          />
        )}
      </SettingRow>
      <Toggle
        label={tar('budget')}
        hint={tar('budgetHint')}
        checked={draft.budgetDownshift}
        onChange={(v) => set({ budgetDownshift: v })}
      />

      <div className="ar-actions">
        <Button variant="primary" disabled={!dirty || busy} onClick={() => void save()}>
          {tar('save')}
        </Button>
        <Button disabled={busy} onClick={() => void reset()}>
          {tar('reset')}
        </Button>
        {dirty && <Badge tone="warn">{tar('unsaved')}</Badge>}
      </div>

      <h4>{tar('tryTitle')}</h4>
      <p className="dim small">{tar('tryHint')}</p>
      <div className="ar-try">
        <Input
          className="ar-try-input"
          aria-label={tar('tryTitle')}
          placeholder={tar('tryPh')}
          value={tryText}
          onChange={(e) => setTryText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void runTry()}
        />
        <Checkbox label={tar('tryAgent')} checked={tryAgent} onCheckedChange={setTryAgent} />
        <Checkbox label={tar('tryImages')} checked={tryImages} onCheckedChange={setTryImages} />
        <Button
          disabled={!tryText.trim() || trying}
          start={trying ? <Spinner size="sm" /> : <Icon name="sparkle" size={13} />}
          onClick={() => void runTry()}
        >
          {tar('tryRun')}
        </Button>
      </div>
      {preview && (
        <div className="ar-preview" role="status">
          {'error' in preview ? (
            <span className="ar-preview-error">{tar('tryFailed', { error: preview.error })}</span>
          ) : (
            <>
              <div className="ar-preview-ref">
                <Icon name="sparkle" size={14} /> <strong>{preview.ref}</strong>
                <Badge>{tar(`kind_${preview.kind}`)}</Badge>
                <Badge tone="neutral">{tar(`tier_${preview.tier}`)}</Badge>
              </div>
              <div className="ar-preview-reason dim small">{preview.reason}</div>
              {preview.alternates.length > 0 && (
                <div className="dim small">
                  {tar('alternates', { list: preview.alternates.join(', ') })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
