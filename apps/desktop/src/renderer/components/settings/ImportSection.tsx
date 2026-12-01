import { useEffect, useState } from 'react';
import type { Prefs, ThemeId } from '../../../shared/api';
import type {
  EditorSourceView,
  ImportPlan,
  ImportResult,
  KeySkipReason,
} from '../../../shared/importEditors';
import { commands } from '../../commands';
import { confirmDialog } from '../../confirm';
import {
  activeExtTheme,
  clearExtTheme,
  extThemes,
  loadExtensions,
  showExtTheme,
} from '../../extensions';
import { t } from '../../i18n';
import { loadKeybindings } from '../../keybindings';
import { api, applyTheme, getState, loadPrefs, refreshSettings, toast } from '../../store';
import { THEMES } from '../../themes';
import { Badge, Button, Checkbox, PanelState } from '../../ui';
import { Icon } from '../Icon';
import { tim, type TimKey } from './importStrings';
import './import-editors.css';

/** 4.5a: Settings → "Importar de otro editor". */

const themeLabel = (id: ThemeId) => {
  const th = THEMES[id];
  return th.labelKey ? t(th.labelKey) : th.label;
};

const commandLabel = (id: string) => {
  const bare = id.startsWith('-') ? id.slice(1) : id;
  const label = commands().find((c) => c.id === bare)?.label ?? bare;
  return id.startsWith('-') ? `${tim('remove')} ${label}` : label;
};

const show = (v: unknown) =>
  typeof v === 'boolean' ? tim(v ? 'v.on' : 'v.off') : v === undefined ? '—' : String(v);

/** After main changed settings, shortcuts and extensions: this window picks them up now. */
async function reload(): Promise<void> {
  await Promise.all([refreshSettings(), loadPrefs(), loadKeybindings(), loadExtensions()]);
  applyTheme(getState().settings.theme);
}

type Choice = { settings: boolean; theme: boolean; keybindings: boolean; snippets: boolean };

export function ImportSection() {
  const [sources, setSources] = useState<EditorSourceView[] | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice>({
    settings: true,
    theme: true,
    keybindings: true,
    snippets: true,
  });
  const [exts, setExts] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ name: string; r: ImportResult } | null>(null);
  const [last, setLast] = useState<{ at: number; source: string } | null>(null);

  const detect = async () => {
    setSources(null);
    try {
      setSources(await api().editorImport.detect());
    } catch (e) {
      setSources([]);
      toast(tim('error', { e: (e as Error).message }));
    }
  };
  const refreshLast = async () => setLast(await api().editorImport.last());
  useEffect(() => {
    void detect();
    void refreshLast();
  }, []);

  const open = async (s: EditorSourceView) => {
    setResult(null);
    setPlan(null);
    setReading(s.label);
    try {
      const p = await api().editorImport.plan(s.id);
      setPlan(p);
      setChoice({
        settings: p.settings.length > 0,
        theme: !!p.theme,
        keybindings: p.keybindings.length > 0,
        snippets: p.snippets.length > 0,
      });
      setExts(new Set(p.extensions.filter((e) => e.status === 'available').map((e) => e.id)));
    } catch (e) {
      toast(tim('error', { e: (e as Error).message }));
    } finally {
      setReading(null);
    }
  };

  const pick = async () => {
    try {
      const s = await api().editorImport.pickFolder();
      if (s === null) return;
      setSources((cur) => [...(cur ?? []).filter((x) => x.id !== s.id), s]);
      await open(s);
    } catch (e) {
      toast(tim('error', { e: (e as Error).message }));
    }
  };

  const doImport = async () => {
    if (!plan) return;
    const any =
      (choice.settings && plan.settings.length) ||
      (choice.theme && plan.theme) ||
      (choice.keybindings && plan.keybindings.length) ||
      (choice.snippets && plan.snippets.length) ||
      exts.size;
    if (!any) {
      toast(tim('nothing'));
      return;
    }
    setBusy(true);
    try {
      const r = await api().editorImport.apply(
        plan.source.id,
        { ...choice, extensions: [...exts] },
        { extTheme: activeExtTheme() },
      );
      await reload();
      // The theme of the other editor: from an extension just installed when one brings it.
      if (r.theme && plan.theme) {
        const name = plan.theme.name.toLowerCase();
        const ext = extThemes().find((th) => th.label.toLowerCase() === name);
        if (!ext || !showExtTheme(ext.id)) clearExtTheme();
      }
      setResult({ name: plan.source.label, r });
      setPlan(null);
      toast(tim('done', { name: plan.source.label }));
      void refreshLast();
    } catch (e) {
      toast(tim('error', { e: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!last) return;
    if (!(await confirmDialog(tim('undoConfirm', { name: last.source }), { okLabel: tim('undo') })))
      return;
    setBusy(true);
    try {
      const r = await api().editorImport.undo();
      await reload();
      if (r?.extTheme && showExtTheme(r.extTheme)) {
        // back to the extension theme in use before
      } else clearExtTheme();
      setResult(null);
      if (r) toast(tim('undone', { name: r.source }));
      void refreshLast();
    } catch (e) {
      toast(tim('error', { e: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="import-editors" aria-labelledby="import-title">
      <h3 id="import-title">{tim('title')}</h3>
      <p className="dim small">{tim('hint')}</p>
      {last && (
        <div className="import-last small" role="status">
          <Icon name="history" size={13} />
          <span>
            {tim('last', { name: last.source, date: new Date(last.at).toLocaleString() })}
          </span>
          <Button
            size="sm"
            disabled={busy}
            start={<Icon name="undo" size={12} />}
            onClick={() => void undo()}
          >
            {tim('undo')}
          </Button>
        </div>
      )}
      {result && <ResultView name={result.name} r={result.r} />}
      {sources === null ? (
        <PanelState kind="loading" rows={2} label={tim('searching')} />
      ) : sources.length === 0 ? (
        <PanelState
          kind="empty"
          icon={<Icon name="inbox" size={20} />}
          title={tim('none')}
          hint={tim('noneHint')}
          action={
            <Button start={<Icon name="folder" size={13} />} onClick={() => void pick()}>
              {tim('pickFolder')}
            </Button>
          }
        />
      ) : (
        <>
          <h4>{tim('found')}</h4>
          <ul className="import-sources">
            {sources.map((s) => (
              <li key={s.id} className={plan?.source.id === s.id ? 'on' : undefined}>
                <div className="import-source-text">
                  <b>{s.label}</b>
                  <span className="dim small import-path" title={s.path}>
                    {s.path}
                  </span>
                  <span className="import-has">
                    {(Object.keys(s.has) as (keyof typeof s.has)[])
                      .filter((k) => s.has[k])
                      .map((k) => (
                        <Badge key={k} tone="neutral">
                          {tim(`has.${k}` as TimKey)}
                        </Badge>
                      ))}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant={plan?.source.id === s.id ? 'secondary' : 'primary'}
                  disabled={busy || !!reading}
                  aria-label={`${tim('open')}: ${s.label}`}
                  onClick={() => void open(s)}
                >
                  {tim('open')}
                </Button>
              </li>
            ))}
          </ul>
          <div className="import-actions">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              start={<Icon name="folder" size={12} />}
              onClick={() => void pick()}
            >
              {tim('pickFolder')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              start={<Icon name="refresh" size={12} />}
              onClick={() => {
                setPlan(null);
                void detect();
              }}
            >
              {tim('again')}
            </Button>
          </div>
        </>
      )}
      {reading && <PanelState kind="loading" rows={4} label={tim('reading', { name: reading })} />}
      {plan && (
        <PlanView
          plan={plan}
          choice={choice}
          setChoice={setChoice}
          exts={exts}
          setExts={setExts}
          busy={busy}
          onImport={() => void doImport()}
          onCancel={() => setPlan(null)}
        />
      )}
    </section>
  );
}

function PlanView({
  plan,
  choice,
  setChoice,
  exts,
  setExts,
  busy,
  onImport,
  onCancel,
}: {
  plan: ImportPlan;
  choice: Choice;
  setChoice: (fn: (c: Choice) => Choice) => void;
  exts: Set<string>;
  setExts: (fn: (s: Set<string>) => Set<string>) => void;
  busy: boolean;
  onImport: () => void;
  onCancel: () => void;
}) {
  const editor = plan.source.label;
  const toggle = (k: keyof Choice) => (on: boolean) => setChoice((c) => ({ ...c, [k]: on }));
  const snippetTotal = plan.snippets.reduce((n, s) => n + s.count, 0);
  const prefs = getState().prefs as Prefs;
  return (
    <div className="import-plan" role="region" aria-label={tim('planTitle', { name: editor })}>
      <h4>{tim('planTitle', { name: editor })}</h4>

      <fieldset className="import-part">
        <legend>
          <Checkbox
            label={tim('settings', { n: plan.settings.length })}
            checked={choice.settings && plan.settings.length > 0}
            disabled={!plan.settings.length || busy}
            onCheckedChange={toggle('settings')}
          />
        </legend>
        {plan.settings.length ? (
          <table className="import-table small">
            <caption className="ui-sr-only">{tim('settings', { n: plan.settings.length })}</caption>
            <thead>
              <tr>
                <th scope="col">{tim('settingFrom', { editor })}</th>
                <th scope="col">{tim('settingTo')}</th>
                <th scope="col">{tim('settingNow')}</th>
                <th scope="col">{tim('settingNew')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.settings.map((c) => (
                <tr key={c.key}>
                  <td>
                    <code>{c.from}</code>
                  </td>
                  <td>
                    <code>{c.key}</code>
                  </td>
                  <td>{show(prefs[c.key] ?? c.current)}</td>
                  <td>
                    <b>{show(c.value)}</b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="dim small">{tim('settingsNone')}</p>
        )}
        {plan.settingsSkipped.length > 0 && (
          <details className="small">
            <summary>{tim('skipped', { n: plan.settingsSkipped.length })}</summary>
            <p className="dim import-list">{plan.settingsSkipped.join(', ')}</p>
          </details>
        )}
      </fieldset>

      <fieldset className="import-part">
        <legend>
          <Checkbox
            label={tim('theme')}
            checked={choice.theme && !!plan.theme}
            disabled={!plan.theme || busy}
            onCheckedChange={toggle('theme')}
          />
        </legend>
        <p className="small">
          {plan.theme
            ? tim(plan.theme.exact ? 'themeExact' : 'themeClose', {
                name: plan.theme.name,
                theme: themeLabel(plan.theme.builtin),
              })
            : tim('themeNone')}
        </p>
      </fieldset>

      <fieldset className="import-part">
        <legend>
          <Checkbox
            label={tim('keys', { n: plan.keybindings.length })}
            checked={choice.keybindings && plan.keybindings.length > 0}
            disabled={!plan.keybindings.length || busy}
            onCheckedChange={toggle('keybindings')}
          />
        </legend>
        {plan.keymapName && (
          <p className="dim small">{tim('keymapNote', { name: plan.keymapName })}</p>
        )}
        {plan.keybindings.length ? (
          <>
            <ul className="import-keys small">
              {plan.keybindings.map((k, i) => (
                <li key={i}>
                  <kbd>{k.key}</kbd> → {commandLabel(k.command)}
                  {k.when && <span className="dim"> · {k.when}</span>}
                </li>
              ))}
            </ul>
            <p className="dim small">{tim('keysNote')}</p>
          </>
        ) : (
          <p className="dim small">{tim('keysNone')}</p>
        )}
        {plan.keybindingsSkipped.length > 0 && (
          <details className="small">
            <summary>{tim('keysSkipped', { n: plan.keybindingsSkipped.length })}</summary>
            <ul className="import-keys dim">
              {plan.keybindingsSkipped.map((k, i) => (
                <li key={i}>
                  <kbd>{k.key}</kbd> <code>{k.from}</code> ·{' '}
                  {tim(`why.${k.reason as KeySkipReason}` as TimKey)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </fieldset>

      <fieldset className="import-part">
        <legend>
          <Checkbox
            label={tim('snippets', { n: snippetTotal })}
            checked={choice.snippets && plan.snippets.length > 0}
            disabled={!plan.snippets.length || busy}
            onCheckedChange={toggle('snippets')}
          />
        </legend>
        {plan.snippets.length ? (
          <>
            <p className="small">
              {plan.snippets
                .map((s) => `${s.language === '*' ? tim('allLangs') : s.language} (${s.count})`)
                .join(', ')}
            </p>
            <p className="dim small">{tim('snippetsNote', { name: editor })}</p>
          </>
        ) : (
          <p className="dim small">{tim('snippetsNone')}</p>
        )}
      </fieldset>

      <fieldset className="import-part">
        <legend>{tim('extensions', { n: plan.extensions.length })}</legend>
        {plan.openVsxError && (
          <p className="import-warn small" role="alert">
            {tim('openVsxDown', { e: plan.openVsxError })}
          </p>
        )}
        {plan.extensions.length ? (
          <>
            <ul className="import-exts">
              {plan.extensions.map((e) => {
                const can = e.status === 'available';
                return (
                  <li key={e.id}>
                    <Checkbox
                      label={
                        <span>
                          <code>
                            {e.openVsx ? `${e.openVsx.namespace}.${e.openVsx.name}` : e.id}
                          </code>
                          {e.forPlugin && (
                            <span className="dim">
                              {' '}
                              · {tim('forPlugin', { name: e.forPlugin })}
                            </span>
                          )}
                        </span>
                      }
                      checked={can && exts.has(e.id)}
                      disabled={!can || busy}
                      onCheckedChange={(on) =>
                        setExts((s) => {
                          const n = new Set(s);
                          if (on) n.add(e.id);
                          else n.delete(e.id);
                          return n;
                        })
                      }
                    />
                    <Badge
                      tone={
                        e.status === 'available'
                          ? 'ok'
                          : e.status === 'installed'
                            ? 'info'
                            : e.status === 'missing'
                              ? 'neutral'
                              : 'warn'
                      }
                    >
                      {tim(`st.${e.status}` as TimKey, { v: e.openVsx?.version ?? '' })}
                    </Badge>
                  </li>
                );
              })}
            </ul>
            <p className="dim small">{tim('extensionsNote')}</p>
          </>
        ) : (
          <p className="dim small">{tim('extensionsNone')}</p>
        )}
      </fieldset>

      <div className="import-actions">
        <Button
          variant="primary"
          disabled={busy}
          start={<Icon name="download" size={13} />}
          onClick={onImport}
        >
          {busy ? tim('importing') : tim('doImport')}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {tim('cancel')}
        </Button>
      </div>
    </div>
  );
}

function ResultView({ name, r }: { name: string; r: ImportResult }) {
  const parts: string[] = [];
  if (r.settings) parts.push(tim('r.settings', { n: r.settings }));
  if (r.theme) parts.push(tim('r.theme', { theme: themeLabel(r.theme.builtin) }));
  if (r.keybindings.added) parts.push(tim('r.keys', { n: r.keybindings.added }));
  if (r.keybindings.duplicates) parts.push(tim('r.keysDup', { n: r.keybindings.duplicates }));
  if (r.snippets) parts.push(tim('r.snippets', { n: r.snippets }));
  if (r.extensions.installed.length) parts.push(tim('r.ext', { n: r.extensions.installed.length }));
  return (
    <div className="import-result" role="status">
      <p>
        <Icon name="check" size={14} /> <b>{tim('done', { name })}</b>
        {parts.length > 0 && `: ${parts.join(' · ')}.`}
      </p>
      {r.extensions.failed.map((f) => (
        <p key={f.id} className="import-warn small">
          {tim('r.extFailed', { id: f.id, e: f.error })}
        </p>
      ))}
    </div>
  );
}
