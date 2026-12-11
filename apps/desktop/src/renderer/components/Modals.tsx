import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { AudioSummaryHost } from './audioSummary/AudioSummary';
import { McpAskHost } from './mcpAsk/McpAsk';
import type { CustomProviderSpec, OmniApi, ProviderView } from '../../shared/api';
import { t } from '../i18n';
import { openLink } from '../links';
import { confirmDialog } from '../confirm';
import { monaco } from '../monaco';
import { proposeEdit } from '../inlineReview';
import { errText } from '../errText';
import { identifiersIn, insertDictation } from '../../shared/dictation';
import { DictationButton } from './chat/DictationButton';
import { tdict } from './chat/dictationStrings';
import { isDictationKey, useDictation, useDictationHold } from './chat/useDictation';
import {
  api,
  chooseModel,
  getEditor,
  getState,
  newRequestId,
  refreshModels,
  refreshSettings,
  setState,
  toast,
  useStore,
} from '../store';
import { ModelPicker } from './ModelPicker';
import { UsagePanel } from './Usage';
import { SecurityCenter } from './SecurityCenter';
import { Scanner } from './Scanner';
import { CloneRepo, CommitView, GitDiff, PublishRepo } from './GitModals';
import { SettingsPanel } from './Settings';
import { Icon } from './Icon';
import {
  Badge,
  Button,
  Field,
  Input,
  List,
  ListRow,
  Modal,
  PanelState,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
} from '../ui';
import { clearProvidersOptions, peekProvidersOptions } from './providersNav';
import { QuickPick } from './QuickPick';
import { Palette as UnifiedPalette } from './Palette';
import { describeTask, detectRunTasks, runTask, type RunTask } from './RunPanel';
import { ProviderLogo } from './ProviderLogo';
import { LicensePanel, Onboarding, UpgradeModal, WhatsNew, afterQuiz } from './Plan';
import { Questionnaire } from './Questionnaire';
import { Licenses } from './Licenses';
import { ShortcutsDialog } from './ShortcutsDialog';

const close = () => setState({ modal: null });

/** Provider status / category / adapter from the catalog, in words (unknown ids as they are). */
function provStatus(s: string): string {
  return s === 'active'
    ? t('provStatusActive')
    : s === 'unverified'
      ? t('provStatusUnverified')
      : s;
}
function provCategory(c: string): string {
  const m: Record<string, string> = {
    lab: t('provCatLab'),
    enterprise: t('provCatEnterprise'),
    asia: t('provCatAsia'),
    aggregator: t('provCatAggregator'),
    local: t('provCatLocal'),
    cli: t('provCatCli'),
  };
  return m[c] ?? c;
}
const ADAPTERS: Record<string, string> = {
  'openai-compatible': 'OpenAI-compatible',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic',
  'google-gemini': 'Google Gemini',
  'google-vertex': 'Google Vertex AI',
  'azure-openai': 'Azure OpenAI',
  'aws-bedrock': 'AWS Bedrock',
  cohere: 'Cohere',
  huggingface: 'Hugging Face',
  replicate: 'Replicate',
  'ibm-watsonx': 'IBM watsonx',
  writer: 'Writer',
};
function provAdapter(a: string): string {
  return a === 'cli-agent' ? t('provAdapterCli') : (ADAPTERS[a] ?? a);
}

export function Modals() {
  const modal = useStore((s) => s.modal);
  const inputBox = useStore((s) => s.inputBox);
  return (
    <>
      {modal?.kind === 'palette' && <UnifiedPalette initial=">" />}
      {modal?.kind === 'tasks' && <TaskPick />}
      {modal?.kind === 'quickOpen' && <UnifiedPalette />}
      {modal?.kind === 'symbols' && <UnifiedPalette initial="@" />}
      {modal?.kind === 'models' && <ModelPicker role={modal.role} pick={modal.pick} />}
      {modal?.kind === 'providers' && <Providers focus={modal.focus} />}
      {modal?.kind === 'aiEdit' && <AiEdit />}
      {modal?.kind === 'shortcuts' && <Shortcuts />}
      {modal?.kind === 'usage' && <UsagePanel />}
      {modal?.kind === 'security' && <SecurityCenter />}
      {modal?.kind === 'scanner' && <Scanner />}
      {modal?.kind === 'settings' && <SettingsPanel />}
      {modal?.kind === 'diff' && <GitDiff path={modal.path} staged={modal.staged} />}
      {modal?.kind === 'commit' && <CommitView hash={modal.hash} subject={modal.subject} />}
      {modal?.kind === 'clone' && <CloneRepo />}
      {modal?.kind === 'publish' && <PublishRepo />}
      {modal?.kind === 'license' && <LicensePanel />}
      {modal?.kind === 'upgrade' && <UpgradeModal feature={modal.feature} />}
      {modal?.kind === 'quiz' && <Questionnaire onDone={afterQuiz} />}
      {modal?.kind === 'welcome' && <Onboarding />}
      {modal?.kind === 'whatsNew' && <WhatsNew />}
      {modal?.kind === 'licenses' && <Licenses />}
      {inputBox && <InputBox />}
      <AudioSummaryHost />
      <McpAskHost />
    </>
  );
}

function TaskPick() {
  const [tasks, setTasks] = useState<RunTask[] | null>(null);
  useEffect(() => {
    void detectRunTasks()
      .then((d) => {
        if (!d.tasks.length) {
          close();
          toast(t('taskNone'));
        } else setTasks(d.tasks);
      })
      .catch(() => setTasks([]));
  }, []);
  const items = useMemo(
    () =>
      (tasks ?? []).map((task, i) => ({
        id: String(i),
        label: task.label,
        detail: describeTask(task),
        hint: task.file,
      })),
    [tasks],
  );
  if (!tasks) return null;
  return (
    <QuickPick
      placeholder={t('taskPick')}
      items={items}
      onClose={close}
      onPick={(it) => {
        close();
        const task = tasks[Number(it.id)];
        if (task) runTask(task);
      }}
    />
  );
}

const CLI_PROFILES: [string, string][] = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['gemini', 'Gemini CLI'],
  ['qwen', 'Qwen Code'],
  ['cursor', 'Cursor Agent'],
  ['copilot', 'Copilot CLI'],
  ['opencode', 'OpenCode'],
  ['amp', 'Amp'],
  ['droid', 'Factory Droid'],
  ['kiro', 'Kiro'],
  ['goose', 'Goose'],
  ['cline', 'Cline'],
];

/** Form to add an API endpoint or a terminal agent that is not in the catalog. */
function AddProvider({
  onAdded,
  onCancel,
}: {
  onAdded: (id: string, key: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<'api' | 'cli'>('api');
  const [name, setName] = useState('');
  const [adapter, setAdapter] =
    useState<Extract<CustomProviderSpec, { kind: 'api' }>['adapter']>('openai-compatible');
  const [baseUrl, setBaseUrl] = useState('');
  const [authHeader, setAuthHeader] = useState('');
  const [noAuth, setNoAuth] = useState(false);
  const [local, setLocal] = useState(false);
  const [models, setModels] = useState('');
  const [key, setKey] = useState('');
  const [command, setCommand] = useState('');
  const [profile, setProfile] = useState('generic');
  const [args, setArgs] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const list = (v: string, sep: RegExp) =>
    v
      .split(sep)
      .map((x) => x.trim())
      .filter(Boolean);
  const ready = name.trim() && (kind === 'api' ? baseUrl.trim() : command.trim());

  const submit = async () => {
    setBusy(true);
    setError(null);
    const spec: CustomProviderSpec =
      kind === 'api'
        ? {
            kind,
            name: name.trim(),
            adapter,
            baseUrl: baseUrl.trim(),
            authHeader: authHeader.trim() || undefined,
            noAuth,
            local,
            models: list(models, /,/),
          }
        : {
            kind,
            name: name.trim(),
            command: command.trim(),
            profile,
            args: profile === 'generic' ? list(args, /\s+/) : undefined,
            models: list(models, /,/),
          };
    try {
      const id = await api().ai.addCustomProvider(spec);
      await onAdded(id, kind === 'api' && !noAuth ? key : '');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  return (
    <>
      <h3>{t('provAddTitle')}</h3>
      <SegmentedControl
        label={t('provAddTitle')}
        value={kind}
        onValueChange={setKind}
        options={[
          { value: 'api', label: t('provAddApi') },
          { value: 'cli', label: t('provAddCli') },
        ]}
      />
      <Field label={t('provAddName')}>
        <Input
          autoFocus
          value={name}
          placeholder={kind === 'api' ? t('provAddNamePhApi') : t('provAddNamePhCli')}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {kind === 'api' ? (
        <>
          <Field label={t('provAddAdapter')}>
            <Select
              value={adapter}
              onChange={(e) => {
                const v = e.target.value as typeof adapter;
                setAdapter(v);
                if (!authHeader || ['x-api-key', 'x-goog-api-key'].includes(authHeader))
                  setAuthHeader(
                    v === 'anthropic' ? 'x-api-key' : v === 'google-gemini' ? 'x-goog-api-key' : '',
                  );
              }}
              options={[
                { value: 'openai-compatible', label: 'OpenAI-compatible (/chat/completions)' },
                { value: 'openai-responses', label: 'OpenAI Responses (/responses)' },
                { value: 'anthropic', label: 'Anthropic (/messages)' },
                { value: 'google-gemini', label: 'Google Gemini' },
              ]}
            />
          </Field>
          <Field label={t('provAddBaseUrl')}>
            <Input
              value={baseUrl}
              placeholder="https://…/v1"
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </Field>
          <Switch label={t('provAddNoAuth')} checked={noAuth} onCheckedChange={setNoAuth} />
          {!noAuth && (
            <>
              <Field label={t('apiKey')}>
                <Input
                  type="password"
                  autoComplete="off"
                  value={key}
                  placeholder="sk-…"
                  onChange={(e) => setKey(e.target.value)}
                />
              </Field>
              <Field label={t('provAddAuthHeader')}>
                <Input
                  value={authHeader}
                  placeholder="Authorization"
                  onChange={(e) => setAuthHeader(e.target.value)}
                />
              </Field>
            </>
          )}
          <Switch label={t('provAddLocal')} checked={local} onCheckedChange={setLocal} />
        </>
      ) : (
        <>
          <p className="provider-notes">{t('provAddCliHint')}</p>
          <Field label={t('provAddCommand')}>
            <Input
              value={command}
              placeholder={t('phAgentCommand')}
              onChange={(e) => setCommand(e.target.value)}
            />
          </Field>
          <Field label={t('provAddProfile')}>
            <Select
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
              options={[
                { value: 'generic', label: t('provAddGeneric') },
                ...CLI_PROFILES.map(([id, label]) => ({
                  value: id,
                  label: t('provAddLike', { name: label }),
                })),
              ]}
            />
          </Field>
          {profile === 'generic' && (
            <Field label={t('provAddArgs')}>
              <Input
                value={args}
                placeholder="--message-stdin --no-color"
                onChange={(e) => setArgs(e.target.value)}
              />
            </Field>
          )}
        </>
      )}
      <Field label={t('provAddModels')}>
        <Input
          value={models}
          placeholder={kind === 'api' ? 'llama-3.3-70b, qwen-2.5-coder' : 'sonnet, gpt-5'}
          onChange={(e) => setModels(e.target.value)}
        />
      </Field>
      <div className="row">
        <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void submit()}>
          {t('provAddSave')}
        </Button>
        <Button onClick={onCancel}>{t('provAddCancel')}</Button>
      </div>
      <div className="err" role="alert">
        {error}
      </div>
    </>
  );
}

function Providers({ focus }: { focus?: string }) {
  // Opened through openProviders(): a kind filter and where to go back when closed.
  const [opts] = useState(peekProvidersOptions);
  useEffect(() => clearProvidersOptions(), []);
  const closeProviders = () => {
    close();
    opts.onClose?.();
  };
  // null while the first load runs.
  const [list, setList] = useState<ProviderView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | undefined>(focus);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<'all' | 'connected' | 'cli' | 'api' | 'local'>(
    opts.kind ?? 'all',
  );
  const [key, setKey] = useState('');
  const [params, setParams] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    try {
      setList(await api().ai.providers());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  };
  useEffect(() => {
    void reload();
  }, []);
  const p = list?.find((x) => x.id === selected);
  // Reset the form when another provider is picked or the list first loads (not on every reload,
  // which would wipe the result of "Save and test").
  const resetForm = useEffectEvent(() => {
    setKey('');
    setStatus(null);
    setParams(Object.fromEntries((p?.params ?? []).map((x) => [x.name, x.value])));
  });
  useEffect(() => {
    resetForm();
  }, [selected, list?.length]);

  const shown = (list ?? [])
    .filter(
      (x) =>
        (!filter ||
          `${x.name} ${x.id} ${x.category}`.toLowerCase().includes(filter.toLowerCase())) &&
        (kind === 'all' ||
          (kind === 'connected' && x.connected) ||
          (kind === 'cli' && x.adapter === 'cli-agent') ||
          (kind === 'api' && x.adapter !== 'cli-agent') ||
          (kind === 'local' && x.local)),
    )
    .sort(
      (a, b) =>
        Number(b.connected) - Number(a.connected) ||
        Number(b.status === 'active') - Number(a.status === 'active'),
    );

  const [adding, setAdding] = useState(false);

  const save = () => (p ? connect(p.id, key, params) : Promise.resolve());
  const connect = async (id: string, key: string, params: Record<string, string>) => {
    setBusy(true);
    setStatus({ ok: true, text: t('testing') });
    let r: Awaited<ReturnType<OmniApi['ai']['saveProvider']>>;
    try {
      r = await api().ai.saveProvider(id, key || null, params);
    } catch (err) {
      setBusy(false);
      setStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
      return;
    }
    setBusy(false);
    setKey('');
    setStatus(
      r.ok
        ? { ok: true, text: t('testOk', { n: r.models ?? 0 }) }
        : { ok: false, text: r.error ?? t('provError') },
    );
    await reload();
    await refreshModels();
    await refreshSettings();
    if (r.ok && !getState().settings.defaultModel) {
      const first = getState().models.find((m) => m.provider === id);
      if (first) await chooseModel(`${first.provider}/${first.id}`);
    }
  };

  const kinds = [
    ['all', t('provFilterAll')],
    ['connected', `${t('provFilterConnected')} (${list?.filter((x) => x.connected).length ?? 0})`],
    ['cli', 'CLI'],
    ['api', 'API'],
    ['local', t('provFilterLocal')],
  ] as const;
  const groups = [
    { key: 'cli', title: t('providersCli'), items: shown.filter((x) => x.adapter === 'cli-agent') },
    { key: 'api', title: t('providersApi'), items: shown.filter((x) => x.adapter !== 'cli-agent') },
  ].filter((g) => g.items.length);

  return (
    <Modal onClose={closeProviders} size="lg" className="providers" title={t('providers')}>
      <div className="providers-list">
        <Input
          autoFocus
          type="search"
          aria-label={t('providerSearch')}
          placeholder={t('providerSearch')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Button className="prov-add" onClick={() => setAdding(true)}>
          {t('provAdd')}
        </Button>
        <div className="prov-chips" role="group" aria-label={t('provFilterLabel')}>
          {kinds.map(([k, label]) => (
            <Button key={k} size="sm" pressed={kind === k} onClick={() => setKind(k)}>
              {label}
            </Button>
          ))}
        </div>
        <div className="providers-scroll">
          {loadError ? (
            <PanelState
              kind="error"
              message={t('provLoadError')}
              detail={loadError}
              onRetry={() => void reload()}
            />
          ) : !list ? (
            <PanelState kind="loading" rows={8} label={t('provLoading')} />
          ) : !groups.length ? (
            <PanelState
              kind="empty"
              title={t('noMatches')}
              action={
                <Button size="sm" onClick={() => (setFilter(''), setKind('all'))}>
                  {t('provFilterClear')}
                </Button>
              }
            />
          ) : (
            groups.map((g) => (
              <div key={g.key} className="provider-group">
                <div className="provider-group-title" id={`prov-group-${g.key}`}>
                  {g.title} <span className="dim">{g.items.length}</span>
                  {g.items.some((x) => x.connected) && (
                    <span className="provider-group-on">
                      {((n) => (n === 1 ? t('provConnectedOne') : t('provConnectedCount', { n })))(
                        g.items.filter((x) => x.connected).length,
                      )}
                    </span>
                  )}
                </div>
                <List aria-labelledby={`prov-group-${g.key}`}>
                  {g.items.map((x) => (
                    <ListRow
                      key={x.id}
                      className="provider-row"
                      selected={x.id === selected}
                      onPress={() => (setAdding(false), setSelected(x.id))}
                      icon={<ProviderLogo id={x.id} name={x.name} size={22} />}
                      title={x.name}
                      meta={
                        <>
                          {x.status !== 'active' && (
                            <span className={`badge ${x.status}`}>{provStatus(x.status)}</span>
                          )}
                          <span className={`dot ${x.connected ? 'on' : ''}`} aria-hidden="true" />
                          <span className="ui-sr-only">
                            {x.connected ? t('connected') : t('notConnected')}
                          </span>
                        </>
                      }
                    />
                  ))}
                </List>
              </div>
            ))
          )}
        </div>
      </div>
      <div className="providers-detail">
        {adding ? (
          <AddProvider
            onCancel={() => setAdding(false)}
            onAdded={async (id, newKey) => {
              await reload();
              setAdding(false);
              setSelected(id);
              await connect(id, newKey, {});
            }}
          />
        ) : !p ? (
          <div className="dim">
            {list && (
              <p>
                {list.filter((x) => x.connected).length} / {list.length}
              </p>
            )}
            <p>{t('providerPick')}</p>
          </div>
        ) : (
          <>
            <h3 className="provider-title">
              <ProviderLogo id={p.id} name={p.name} size={40} />
              {p.name} {p.connected && <Badge tone="ok">{t('connected')}</Badge>}
            </h3>
            <div className="dim">
              {provCategory(p.category)} · {provAdapter(p.adapter)} · {provStatus(p.status)}
              {p.custom && ` · ${t('provCustom')}`}
            </div>
            {p.notes && <p className="provider-notes">{p.notes}</p>}
            {!p.implemented && (
              <p className="err" role="alert">
                {t('notImplemented')}
              </p>
            )}
            {p.adapter === 'cli-agent' && <p className="provider-notes">{t('cliHint')}</p>}
            {p.params.map((bp) => (
              <Field key={bp.name} label={bp.label}>
                {p.adapter === 'cli-agent' && bp.name === 'mode' ? (
                  <Select
                    value={params[bp.name] || 'edit'}
                    disabled={busy}
                    onChange={(e) => {
                      const next = { ...params, [bp.name]: e.target.value };
                      setParams(next);
                      // Already verified: the new mode applies right away, no "Save and test".
                      if (p.connected)
                        void api()
                          .ai.saveProvider(p.id, null, next)
                          .then((r) =>
                            setStatus(
                              r.ok
                                ? { ok: true, text: t('cliModeSaved', { mode: e.target.value }) }
                                : { ok: false, text: r.error ?? t('provError') },
                            ),
                          );
                    }}
                    options={[
                      { value: 'read', label: t('cliModeRead') },
                      { value: 'edit', label: t('cliModeEdit') },
                      { value: 'full', label: t('cliModeFull') },
                    ]}
                  />
                ) : (
                  <Input
                    value={params[bp.name] ?? ''}
                    placeholder={bp.placeholder}
                    onChange={(e) => setParams({ ...params, [bp.name]: e.target.value })}
                  />
                )}
              </Field>
            ))}
            {p.needsKey || p.category === 'local' ? (
              <Field
                label={
                  <>
                    {t('apiKey')} {!p.needsKey && <span className="dim">{t('optional')}</span>}
                  </>
                }
              >
                {p.adapter === 'google-vertex' ? (
                  // Accepts an API key, a pasted service-account JSON or an access token.
                  <Textarea
                    className="secret-area"
                    autoComplete="off"
                    spellCheck={false}
                    rows={4}
                    value={key}
                    placeholder={
                      p.store && p.store !== 'none'
                        ? t('keyStored', { store: p.store })
                        : t('vertexKeyHint')
                    }
                    onChange={(e) => setKey(e.target.value)}
                  />
                ) : (
                  <Input
                    type="password"
                    autoComplete="off"
                    value={key}
                    placeholder={
                      p.store && p.store !== 'none' ? t('keyStored', { store: p.store }) : 'sk-…'
                    }
                    onChange={(e) => setKey(e.target.value)}
                  />
                )}
              </Field>
            ) : null}
            <div className="row">
              <Button
                variant="primary"
                loading={busy}
                disabled={!p.implemented}
                onClick={() => void save()}
              >
                {t('saveAndTest')}
              </Button>
              {p.keyUrl && (
                <Button start={<Icon name="key" size={13} />} onClick={() => openLink(p.keyUrl!)}>
                  {t('getKey')}
                </Button>
              )}
              {p.docsUrl && (
                <Button
                  start={<Icon name="books" size={13} />}
                  onClick={() => openLink(p.docsUrl!)}
                >
                  {t('provDocs')}
                </Button>
              )}
              {p.connected && p.store !== 'env' && (
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (
                      !(await confirmDialog(t('provDisconnectConfirm', { name: p.name }), {
                        danger: true,
                      }))
                    )
                      return;
                    await api().ai.removeProvider(p.id);
                    await reload();
                    await refreshModels();
                    setStatus(null);
                  }}
                >
                  {t('disconnect')}
                </Button>
              )}
              {p.custom && (
                <Button
                  variant="danger"
                  start={<Icon name="trash" size={13} />}
                  onClick={async () => {
                    if (
                      !(await confirmDialog(t('provDeleteConfirm', { name: p.name }), {
                        danger: true,
                      }))
                    )
                      return;
                    await api().ai.deleteCustomProvider(p.id);
                    setSelected(undefined);
                    await reload();
                    await refreshModels();
                    await refreshSettings();
                  }}
                >
                  {t('provDelete')}
                </Button>
              )}
            </div>
            {/* Always in the page, so a screen reader hears each new result. */}
            <div className="ok-text" role="status">
              {status?.ok ? status.text : null}
            </div>
            <div className="err" role="alert">
              {status && !status.ok ? status.text : null}
            </div>
            {p.adapter !== 'cli-agent' && <p className="dim small">{t('keyStoredNote')}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * Ctrl+K: describe a change and stream the replacement; the result is applied in the editor
 * and reviewed there block by block (inlineReview.ts). Without a selection the edit is about
 * the line of the cursor.
 */
function AiEdit() {
  const ed = getEditor();
  const model = ed?.getModel();
  // Read once: the dialog lives while one selection is being edited.
  const [sel] = useState(() => {
    const picked = ed?.getSelection();
    if (!model || !picked || !picked.isEmpty()) return picked;
    // No selection: the whole line of the cursor (an empty line = "write here").
    const line = picked.startLineNumber;
    return new monaco.Selection(line, 1, line, model.getLineMaxColumn(line));
  });
  const [instruction, setInstruction] = useState('');
  const [phase, setPhase] = useState<'ask' | 'gen'>('ask');
  const [result, setResult] = useState('');
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<string | null>(null);
  /** Unsubscribes the stream of the request in flight (null = none). */
  const offRef = useRef<(() => void) | null>(null);

  const original = model && sel ? model.getValueInRange(sel) : '';
  const noSelection = !ed || !model || !sel;

  // 3.1b: dictate the instruction (🎤 or hold Ctrl+Space). The hint has the names of the
  // selection and of the lines around it, then the project's (repo map).
  const inputRef = useRef<HTMLInputElement>(null);
  const dictation = useDictation({
    onText: (text) => {
      const el = inputRef.current;
      const cur = el?.value ?? '';
      const r = insertDictation(
        cur,
        el?.selectionStart ?? cur.length,
        el?.selectionEnd ?? cur.length,
        text,
      );
      setInstruction(r.value);
      requestAnimationFrame(() => {
        const box = inputRef.current;
        if (!box) return;
        box.focus();
        box.setSelectionRange(r.caret, r.caret);
      });
    },
    onEmpty: () => toast(tdict('empty')),
    onError: (kind, err) =>
      toast(
        kind === 'denied'
          ? tdict('denied')
          : tdict(kind === 'mic' ? 'noMic' : 'failed', { e: errText(err) }),
      ),
    hint: () => {
      if (!model || !sel) return {};
      const from = Math.max(1, sel.startLineNumber - 20);
      const to = Math.min(model.getLineCount(), sel.endLineNumber + 20);
      const near = model.getValueInRange(new monaco.Range(from, 1, to, model.getLineMaxColumn(to)));
      return {
        path: getState().active ?? undefined,
        words: [...new Set([...identifiersIn(original, 30), ...identifiersIn(near, 30)])],
      };
    },
  });
  const dictHold = useDictationHold(dictation.stop);
  const dictating = dictation.state !== 'idle';

  // Closed (Esc, click outside, accept) while generating: stop listening and stop the request.
  useEffect(
    () => () => {
      offRef.current?.();
      offRef.current = null;
      if (requestRef.current) void api().ai.abort(requestRef.current);
      requestRef.current = null;
    },
    [],
  );

  // Nothing selected: close with a hint (an effect, not a timer per render: one toast).
  const warned = useRef(false);
  useEffect(() => {
    if (!noSelection || warned.current) return;
    warned.current = true;
    close();
    toast(t('selectFirst'));
  }, [noSelection]);

  if (noSelection) return null;

  /** Put the answer in the document and open the review of each changed block there. */
  const apply = (text: string) => {
    if (ed.getModel() !== model) return close();
    // Whole lines, so the blocks of the review are lines of the file.
    const head = model.getValueInRange(
      new monaco.Range(sel.startLineNumber, 1, sel.startLineNumber, sel.startColumn),
    );
    const tail = model.getValueInRange(
      new monaco.Range(
        sel.endLineNumber,
        sel.endColumn,
        sel.endLineNumber,
        model.getLineMaxColumn(sel.endLineNumber),
      ),
    );
    const blocks = proposeEdit(ed, sel.startLineNumber, sel.endLineNumber, head + text + tail);
    close();
    ed.focus();
    toast(blocks ? t('aiRvHint') : t('aiRvNoChange'));
  };

  const run = async () => {
    if (!instruction.trim()) return;
    setPhase('gen');
    setResult('');
    setError(null);
    const requestId = newRequestId();
    requestRef.current = requestId;
    let text = '';
    offRef.current?.();
    const unsubscribe = api().on((ev) => {
      if (ev.type !== 'chat' || ev.requestId !== requestId) return;
      const e = ev.event;
      if (e.type === 'text') {
        text += e.delta;
        setResult(text);
      } else if (e.type === 'error') {
        off();
        if (requestRef.current === requestId) requestRef.current = null;
        setError(e.message);
        setPhase('ask');
      } else if (e.type === 'cost') {
        off();
        if (requestRef.current === requestId) requestRef.current = null;
        void refreshSettings();
        apply(stripFences(text));
      }
    });
    const off = () => {
      unsubscribe();
      if (offRef.current === off) offRef.current = null;
    };
    offRef.current = off;
    const full = model.getFullModelRange();
    try {
      await api().ai.edit(requestId, {
        model: undefined, // resolved for the 'inline' role in main
        instruction,
        path: getState().active ?? 'untitled',
        language: model.getLanguageId(),
        selection: original,
        before: model.getValueInRange({
          ...full,
          endLineNumber: sel.startLineNumber,
          endColumn: sel.startColumn,
        }),
        after: model.getValueInRange({
          ...full,
          startLineNumber: sel.endLineNumber,
          startColumn: sel.endColumn,
        }),
      });
    } catch (err) {
      // Rejected before streaming (validation, IPC failure): unlock the dialog and show why.
      off();
      if (requestRef.current === requestId) requestRef.current = null;
      setError(err instanceof Error ? err.message : String(err));
      setPhase('ask');
    }
  };

  return (
    <Modal
      onClose={() => (
        phase === 'gen' && requestRef.current ? void api().ai.abort(requestRef.current) : undefined,
        close()
      )}
      onEscape={
        dictating
          ? () => {
              dictHold.current = false;
              dictation.abort();
              inputRef.current?.focus();
            }
          : undefined
      }
      className="ai-edit"
      title={
        <>
          <Icon name="message" size={14} /> {t('aiEdit')}
        </>
      }
      description={`${getState().settings.roles.inline ?? getState().settings.defaultModel ?? t('noModel')} · ${sel.startLineNumber}–${sel.endLineNumber}`}
    >
      <div className="ai-edit-ask">
        <Input
          ref={inputRef}
          autoFocus
          value={instruction}
          disabled={phase === 'gen'}
          aria-label={t('aiEditPlaceholder')}
          placeholder={t('aiEditPlaceholder')}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (isDictationKey(e)) {
              e.preventDefault();
              if (!e.repeat && dictation.state === 'idle' && phase === 'ask') {
                dictHold.current = true;
                void dictation.start();
              }
              return;
            }
            if (e.key === 'Enter' && !dictating) void run();
          }}
        />
        {phase === 'ask' && (
          <DictationButton
            state={dictation.state}
            level={dictation.level}
            elapsed={dictation.elapsed}
            onStart={() => void dictation.start()}
            onStop={() => dictation.stop()}
            onCancel={() => {
              dictation.abort();
              inputRef.current?.focus();
            }}
            hint={tdict('editHint')}
          />
        )}
      </div>
      {phase === 'gen' && (
        <pre className="ai-edit-stream" aria-busy="true">
          {result || t('generating')}
        </pre>
      )}
      <div className="err" role="alert">
        {error}
      </div>
    </Modal>
  );
}

export function stripFences(text: string): string {
  const m = /^\s*```[\w+#.-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(text);
  return m ? m[1]! : text;
}

function InputBox() {
  const box = useStore((s) => s.inputBox)!;
  const [value, setValue] = useState(box.value);
  const done = (v: string | null) => {
    setState({ inputBox: null });
    box.resolve(v);
  };
  return (
    <Modal size="sm" className="input-box" title={box.label} onClose={() => done(null)}>
      <Input
        autoFocus
        aria-label={box.label}
        value={value}
        onFocus={(e) => {
          const dot = e.target.value.lastIndexOf('.');
          e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
        }}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done(value);
        }}
      />
    </Modal>
  );
}

function Shortcuts() {
  return <ShortcutsDialog onClose={close} />;
}
