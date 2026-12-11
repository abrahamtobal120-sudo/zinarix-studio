import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  searchStore,
  type StoreFilter,
  type StoreItem,
  type StoreStatus,
} from '../../../shared/pluginStore';
import type { PluginReview } from '../../../shared/pluginScan';
import { api, openAgentsTab, setState, toast } from '../../store';
import { openAcpLauncher } from '../acp/AcpSession';
import { Badge, Button, Field, Input, PanelState, SegmentedControl } from '../../ui';
import { Icon } from '../Icon';
import { InstallReview, PluginReviewView, RiskBadge } from './PluginReview';
import { trv } from './reviewStrings';
import { tst, type StoreKey } from './storeStrings';
import './plugins.css';

const KIND: Record<StoreItem['kind'], StoreKey> = {
  mcp: 'kindMcp',
  skill: 'kindSkill',
  plugin: 'kindPlugin',
  acp: 'kindAcp',
};

/** The message of an IPC error, without Electron's "Error invoking remote method" prefix. */
const errText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    '',
  );

/** The form that asks for a plugin's values (API keys, a folder) when it is installed. */
function InputsForm({
  item,
  mode,
  error,
  busy,
  blocked = false,
  onSubmit,
  onCancel,
}: {
  item: StoreItem;
  mode: 'install' | 'configure';
  error?: string;
  busy: boolean;
  /** 4.3c: a high risk not accepted yet (the box above the form). */
  blocked?: boolean;
  onSubmit: (values: Record<string, string | null>) => void;
  onCancel: () => void;
}) {
  const [vals, setVals] = useState<Record<string, string>>(() => ({ ...item.values }));
  const submit = () => {
    const out: Record<string, string | null> = {};
    for (const i of item.inputs) {
      const v = (vals[i.key] ?? '').trim();
      // An empty sensitive field keeps the saved key; an empty plain one clears it.
      if (i.sensitive) {
        if (v) out[i.key] = v;
      } else out[i.key] = v || null;
    }
    onSubmit(out);
  };
  return (
    <form
      className="store-form"
      aria-label={tst('formTitle', { name: item.name })}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {item.inputs.map((i) => {
        const saved = i.sensitive && item.saved.includes(i.key);
        return (
          <Field
            key={i.key}
            label={
              <>
                {i.title}
                {i.required && !i.default && (
                  <span className="dim small"> · {tst('required')}</span>
                )}
              </>
            }
            hint={i.description}
          >
            {(p) => (
              <span className="store-field">
                <Input
                  {...p}
                  type={i.sensitive ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  value={vals[i.key] ?? ''}
                  placeholder={saved ? tst('keySaved') : (i.placeholder ?? i.default ?? '')}
                  onChange={(e) => setVals((v) => ({ ...v, [i.key]: e.target.value }))}
                />
                {i.url && (
                  <Button
                    size="sm"
                    variant="ghost"
                    start={<Icon name="external" size={12} />}
                    onClick={() => void api().store.open(i.url!)}
                  >
                    {tst('getKey')}
                  </Button>
                )}
              </span>
            )}
          </Field>
        );
      })}
      {item.inputs.some((i) => i.sensitive) && (
        <p className="dim small store-note">
          <Icon name="lock" size={12} /> {tst('keyNote')}
        </p>
      )}
      {error && (
        <p className="plugin-err small" role="alert">
          {error}
        </p>
      )}
      <div className="store-form-actions">
        <Button type="submit" variant="primary" disabled={busy || blocked}>
          {busy ? tst('installing') : mode === 'install' ? tst('install') : tst('save')}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {tst('cancel')}
        </Button>
      </div>
    </form>
  );
}

/** 4.3b: the plugin store (Settings → Tienda de plugins). */
export function PluginStore() {
  const [status, setStatus] = useState<StoreStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StoreFilter>('all');
  const [checking, setChecking] = useState(false);
  /** The entry being installed / updated ('*' = update all). */
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{
    id: string;
    mode: 'install' | 'configure';
    error?: string;
  } | null>(null);
  /** 4.3c: the reviews made (by id) and the cards showing theirs. */
  const [reviews, setReviews] = useState<Record<string, PluginReview>>({});
  const [shown, setShown] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const s = await api().store.status();
      setStatus(s);
      return s;
    } catch (e) {
      setLoadError(errText(e));
      return null;
    }
  }, []);

  const check = useCallback(async (quiet: boolean) => {
    setChecking(true);
    try {
      const s = await api().store.refresh();
      setStatus(s);
      if (!quiet) toast(s.error ?? tst('checked'));
    } catch (e) {
      if (!quiet) toast(tst('error', { e: errText(e) }));
    } finally {
      setChecking(false);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    const s = await load();
    // Opening the store looks for a newer catalog now and then (not every time).
    if (s?.stale) await check(true);
  }, [load, check]);

  useEffect(() => {
    void loadCatalog();
    const a = api();
    if (typeof a.on !== 'function') return;
    return a.on((ev) => {
      if (ev.type === 'plugins:changed') void load();
    });
  }, [load, loadCatalog]);

  const items = useMemo(
    () => (status ? searchStore(status.items, query, filter) : []),
    [status, query, filter],
  );
  const updates = status?.items.filter((i) => i.update).length ?? 0;

  const review = async (it: StoreItem): Promise<PluginReview> => {
    const r = await api().store.inspect(it.id);
    setReviews((m) => ({ ...m, [it.id]: r }));
    return r;
  };

  /**
   * 4.3c: "Install" / "Update" reviews first. Low risk and nothing to ask: installs right
   * away (one click). Otherwise the review opens, with the form of keys when it has one.
   */
  const start = async (it: StoreItem) => {
    setBusy(it.id);
    let r: PluginReview;
    try {
      r = await review(it);
    } catch (e) {
      toast(tst('error', { e: errText(e) }));
      setBusy(null);
      return;
    }
    setBusy(null);
    const ask = it.inputs.length > 0 && !it.installed;
    if (r.risk === 'low' && !ask) await install(it);
    else setForm({ id: it.id, mode: 'install' });
  };

  const toggleReview = async (it: StoreItem) => {
    const on = !shown.has(it.id);
    setShown((s) => {
      const n = new Set(s);
      if (on) n.add(it.id);
      else n.delete(it.id);
      return n;
    });
    if (on && !reviews[it.id])
      try {
        await review(it);
      } catch (e) {
        toast(tst('error', { e: errText(e) }));
      }
  };

  const install = async (
    it: StoreItem,
    values?: Record<string, string | null>,
    acceptRisk = false,
  ) => {
    setBusy(it.id);
    try {
      const wasUpdate = it.update;
      await api().store.install(it.id, values, acceptRisk ? { acceptRisk } : undefined);
      setForm(null);
      toast(
        wasUpdate
          ? tst('updatedToast', { name: it.name, v: it.version })
          : it.kind === 'acp'
            ? tst('acpInstalled', { name: it.name })
            : tst('installedToast', { name: it.name }),
      );
      await load();
    } catch (e) {
      // A key the new version asks for: the form opens with the reason.
      if (it.inputs.length) setForm({ id: it.id, mode: 'install', error: errText(e) });
      else toast(tst('error', { e: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  /** 4.4b: removes an ACP agent installed from the store. */
  const remove = async (it: StoreItem) => {
    setBusy(it.id);
    try {
      await api().store.remove(it.id);
      toast(tst('removed', { name: it.name }));
      await load();
    } catch (e) {
      toast(tst('error', { e: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  /** 4.4b: "Use": the Agents board with the launcher on this agent. */
  const openAgent = (it: StoreItem) => {
    setState({ modal: null });
    openAgentsTab();
    openAcpLauncher(it.acp?.agent ?? it.id);
  };

  const configure = async (it: StoreItem, values: Record<string, string | null>) => {
    setBusy(it.id);
    try {
      await api().store.configure(it.id, values);
      setForm(null);
      toast(tst('saved'));
      await load();
    } catch (e) {
      setForm({ id: it.id, mode: 'configure', error: errText(e) });
    } finally {
      setBusy(null);
    }
  };

  const updateAll = async () => {
    setBusy('*');
    try {
      const r = await api().store.updateAll();
      if (r.updated.length) toast(tst('updatedAll', { names: r.updated.join(', ') }));
      for (const f of r.failed) toast(`${f.id}: ${f.error}`);
      await load();
    } catch (e) {
      toast(tst('error', { e: errText(e) }));
    } finally {
      setBusy(null);
    }
  };

  const filters: StoreFilter[] = ['all', 'mcp', 'skill', 'plugin', 'acp', 'installed', 'updates'];

  return (
    <section className="store" aria-labelledby="store-title">
      <h3 id="store-title">{tst('title')}</h3>
      <p className="dim small">{tst('hint')}</p>
      {loadError !== null ? (
        <PanelState
          kind="error"
          message={tst('loadFailed')}
          detail={loadError}
          onRetry={() => void loadCatalog()}
        />
      ) : (
        !status && <PanelState kind="loading" />
      )}
      <div className="store-bar">
        <Input
          type="search"
          className="store-search"
          aria-label={tst('search')}
          placeholder={tst('searchPh')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <SegmentedControl<StoreFilter>
          label={tst('filter')}
          size="sm"
          value={filter}
          onValueChange={setFilter}
          options={filters.map((f) => ({
            value: f,
            label:
              f === 'updates' && updates
                ? `${tst('k.updates')} (${updates})`
                : tst(`k.${f}` as StoreKey),
          }))}
        />
      </div>
      {status && (
        <div className="store-meta small">
          <span className="store-signed">
            <Icon name="shield" size={13} />
            {tst('signed')} · {status.source === 'update' ? tst('downloaded') : tst('bundled')}
            {status.updated && ` · ${tst('updated', { date: status.updated })}`} ·{' '}
            {tst('count', { n: status.items.length })}
          </span>
          {checking ? (
            <span className="dim">{tst('checking')}</span>
          ) : (
            status.error && <span className="dim store-meta-err">{status.error}</span>
          )}
          <span className="store-meta-buttons">
            <Button
              size="sm"
              variant="ghost"
              disabled={checking}
              start={<Icon name="refresh" size={12} />}
              onClick={() => void check(false)}
            >
              {tst('check')}
            </Button>
            {updates > 0 && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy !== null}
                start={<Icon name="download" size={12} />}
                onClick={() => void updateAll()}
              >
                {tst('updateAll', { n: updates })}
              </Button>
            )}
          </span>
        </div>
      )}
      {status && items.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="search" size={20} />}
          title={query ? tst('none', { q: query }) : tst('noneAll')}
          hint={tst('noneHint')}
        />
      )}
      <div className="store-list">
        {items.map((it) => {
          const open = form?.id === it.id;
          // The form of keys: a first install, or an update that asks for a new one.
          const askKeys = it.inputs.length > 0 && (!it.installed || !!(open && form.error));
          const working = busy === it.id || busy === '*';
          return (
            <article key={it.id} className="store-item" aria-label={it.name}>
              <div className="plugin-head">
                <Icon
                  name={
                    it.kind === 'mcp'
                      ? 'plug'
                      : it.kind === 'skill'
                        ? 'sparkle'
                        : it.kind === 'acp'
                          ? 'agent'
                          : 'package'
                  }
                  size={16}
                />
                <b className="plugin-name">{it.name}</b>
                <span className="dim small">v{it.installed ?? it.version}</span>
                <Badge tone="neutral">{tst(KIND[it.kind])}</Badge>
                {it.installed && <Badge tone="ok">{tst('installed')}</Badge>}
                {reviews[it.id] && <RiskBadge risk={reviews[it.id]!.risk} />}
                {it.update && <Badge tone="accent">{tst('newVersion', { v: it.version })}</Badge>}
              </div>
              <p className="dim small">{tst('by', { author: it.author })}</p>
              <p className="plugin-desc">{it.description}</p>
              <dl className="plugin-contents small">
                <div>
                  <dt>{tst('runs')}</dt>
                  <dd>
                    <code className="store-runs">{it.runs}</code>
                  </dd>
                </div>
              </dl>
              {(it.requires.length > 0 || it.inputs.length > 0) && (
                <p className="dim small">
                  {[
                    it.requires.length ? tst('requires', { what: it.requires.join(', ') }) : '',
                    it.inputs.length
                      ? tst('asks', { what: it.inputs.map((i) => i.title).join(', ') })
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              {it.installed && it.missing.length > 0 && (
                <p className="plugin-warn small">
                  <Icon name="warning" size={12} />
                  {tst('missing', {
                    what: it.inputs
                      .filter((i) => it.missing.includes(i.key))
                      .map((i) => i.title)
                      .join(', '),
                  })}
                </p>
              )}
              {it.acp?.unavailable && (
                <p className="plugin-warn small" role="status">
                  <Icon name="warning" size={12} />
                  {tst('unavailable', { why: it.acp.unavailable })}
                </p>
              )}
              {it.kind === 'acp' && it.installed && it.acp?.command && (
                <dl className="plugin-contents small">
                  <div>
                    <dt>{tst('acpCommand')}</dt>
                    <dd>
                      <code className="store-runs">{it.acp.command}</code>
                    </dd>
                  </div>
                </dl>
              )}
              {it.kind === 'acp' && !it.installed && !it.acp?.unavailable && (
                <p className="dim small">{tst('acpNote')}</p>
              )}
              {it.conflict && (
                <p className="plugin-warn small">
                  <Icon name="warning" size={12} />
                  {tst('conflict', { id: it.id })}
                </p>
              )}
              {shown.has(it.id) && !open && reviews[it.id] && (
                <PluginReviewView review={reviews[it.id]!} />
              )}
              {open && form.mode === 'install' && reviews[it.id] ? (
                <InstallReview
                  reviews={[reviews[it.id]!]}
                  busy={working}
                  onCancel={() => setForm(null)}
                  {...(askKeys
                    ? {}
                    : { onInstall: (accept: boolean) => void install(it, undefined, accept) })}
                >
                  {(accepted, needsAccept) =>
                    askKeys ? (
                      <InputsForm
                        item={it}
                        mode="install"
                        error={form.error}
                        busy={working}
                        blocked={needsAccept && !accepted}
                        onCancel={() => setForm(null)}
                        onSubmit={(values) => void install(it, values, needsAccept && accepted)}
                      />
                    ) : (
                      form.error && (
                        <p className="plugin-err small" role="alert">
                          {form.error}
                        </p>
                      )
                    )
                  }
                </InstallReview>
              ) : open ? (
                <InputsForm
                  item={it}
                  mode={form.mode}
                  error={form.error}
                  busy={working}
                  onCancel={() => setForm(null)}
                  onSubmit={(values) =>
                    void (form.mode === 'install' ? install(it, values) : configure(it, values))
                  }
                />
              ) : (
                <div className="store-actions">
                  {!it.installed ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={working || !!it.acp?.unavailable}
                      aria-label={`${tst('install')}: ${it.name}`}
                      start={<Icon name="download" size={12} />}
                      onClick={() => void start(it)}
                    >
                      {working ? tst('installing') : tst('install')}
                    </Button>
                  ) : (
                    it.update && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={working}
                        aria-label={`${tst('updateTo', { v: it.version })}: ${it.name}`}
                        start={<Icon name="download" size={12} />}
                        onClick={() => void start(it)}
                      >
                        {working ? tst('installing') : tst('updateTo', { v: it.version })}
                      </Button>
                    )
                  )}
                  {it.kind === 'acp' && it.installed && (
                    <>
                      <Button
                        size="sm"
                        aria-label={`${tst('useAgent')}: ${it.name}`}
                        start={<Icon name="play" size={12} />}
                        onClick={() => openAgent(it)}
                      >
                        {tst('useAgent')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={working}
                        aria-label={`${tst('remove')}: ${it.name}`}
                        start={<Icon name="trash" size={12} />}
                        onClick={() => void remove(it)}
                      >
                        {tst('remove')}
                      </Button>
                    </>
                  )}
                  {it.installed && it.inputs.length > 0 && (
                    <Button
                      size="sm"
                      aria-label={`${tst('configure')}: ${it.name}`}
                      start={<Icon name="key" size={12} />}
                      onClick={() => setForm({ id: it.id, mode: 'configure' })}
                    >
                      {tst('configure')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-expanded={shown.has(it.id)}
                    aria-label={`${shown.has(it.id) ? trv('hide') : trv('review')}: ${it.name}`}
                    start={<Icon name="shield" size={12} />}
                    onClick={() => void toggleReview(it)}
                  >
                    {shown.has(it.id) ? trv('hide') : trv('review')}
                  </Button>
                  {it.homepage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      start={<Icon name="external" size={12} />}
                      onClick={() => void api().store.open(it.homepage!)}
                    >
                      {tst('homepage')}
                    </Button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
