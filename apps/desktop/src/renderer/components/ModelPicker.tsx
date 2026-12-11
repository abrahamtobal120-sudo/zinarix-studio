import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { AUTO_MODEL } from '../../shared/api';
import type { AiRole, AutoLogView, ProviderView } from '../../shared/api';
import { t } from '../i18n';
import { formatUsd } from '../format';
import {
  api,
  refreshModels,
  refreshSettings,
  setState,
  toast,
  updatePrefs,
  useStore,
} from '../store';
import { Icon, type IconName } from './Icon';
import { ProviderLogo } from './ProviderLogo';
import { AutoLogo } from './AutoLogo';
import {
  Button,
  IconButton,
  Input,
  Modal,
  PanelState,
  SegmentedControl,
  Select,
  Tooltip,
} from '../ui';
import './modal-shell.css';
import { fuzzy } from './QuickPick';
import { tar } from './settings/autoRulesStrings';
import { isLegacyModel, siblingIds } from '../legacyModels';

interface Row {
  ref: string;
  provider: string;
  providerName: string;
  id: string;
  label: string;
  context: number | null;
  inputPrice: number | null;
  outputPrice: number | null;
  tools: boolean | null;
  vision: boolean | null;
  reasoning: boolean | null;
  connected: boolean;
  local: boolean;
  /** Dated snapshot of another listed model, or a previous generation. */
  legacy: boolean;
}

type Filter = 'fav' | 'tools' | 'vision' | 'reasoning' | 'local' | 'cheap' | 'long' | 'connected';
type Sort = 'recommended' | 'price' | 'context' | 'name';

const FAV_KEY = 'zs.favorites';
const RECENT_KEY = 'zs.recent';

function load(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function save(key: string, v: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage unavailable: preferences are a convenience
  }
}
export function pushRecent(ref: string): void {
  save(RECENT_KEY, [ref, ...load(RECENT_KEY).filter((r) => r !== ref)].slice(0, 8));
}

function fmtCtx(n: number | null): string {
  if (!n) return '—';
  return n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}k`;
}

function fmtPrice(n: number | null): string {
  if (n === null) return '—';
  if (n === 0) return t('free');
  return formatUsd(n, n < 1 ? 3 : 2);
}

/** Flagship-first ordering when the user has not chosen a sort. */
function score(r: Row, favs: Set<string>, recent: string[]): number {
  let s = 0;
  if (favs.has(r.ref)) s += 1000;
  const ri = recent.indexOf(r.ref);
  if (ri >= 0) s += 500 - ri * 10;
  if (r.connected) s += 300;
  if (r.tools) s += 20;
  if (r.reasoning) s += 10;
  if (r.context) s += Math.min(30, r.context / 50_000);
  return s;
}

const ROLE_LABEL: Record<AiRole, () => string> = {
  chat: () => t('roleChat'),
  agent: () => t('roleAgent'),
  inline: () => t('roleInline'),
};

export function ModelPicker({
  role: initialRole = 'chat',
  pick,
}: {
  role?: AiRole;
  /** Choosing for one chat (or a handoff): nothing app-wide changes. */
  pick?: { title: string; current: string | null; onPick: (ref: string | null) => void };
}) {
  const models = useStore((s) => s.models);
  const errors = useStore((s) => s.modelErrors);
  const settings = useStore((s) => s.settings);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [role, setRole] = useState<AiRole>(initialRole);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState<string | null>(null);
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [sort, setSort] = useState<Sort>('recommended');
  const [favs, setFavs] = useState<Set<string>>(() => new Set(load(FAV_KEY)));
  const [recent] = useState<string[]>(() => load(RECENT_KEY));
  const [loading, setLoading] = useState(false);
  const [index, setIndex] = useState(0);
  const [showOld, setShowOld] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [loadError, setLoadError] = useState<string | null>(null);
  /** "Auto" as the app default model (chats without their own model). */
  const autoDefault = useStore((s) => s.prefs.autoDefault === true);
  /** The Auto card shows when choosing for one chat and for the default (chat) model. */
  const showAuto = Boolean(pick) || role === 'chat';
  const autoInUse = pick ? pick.current === AUTO_MODEL : autoDefault;
  /** Fase 1.5a: the latest choices of "Auto" and why. */
  const [autoLog, setAutoLog] = useState<AutoLogView[]>([]);
  useEffect(() => {
    if (showAuto)
      api()
        .ai.autoLog(4)
        .then(setAutoLog, () => undefined);
  }, [showAuto]);

  const close = () => setState({ modal: null });

  const failed = (err: unknown) => setLoadError(err instanceof Error ? err.message : String(err));
  useEffect(() => {
    api().ai.providers().then(setProviders, failed);
    setLoading(true);
    void refreshModels()
      .then(() => api().ai.providers().then(setProviders))
      .then(() => setLoadError(null), failed)
      .finally(() => setLoading(false));
  }, []);

  const current = pick
    ? pick.current
    : role === 'chat'
      ? autoDefault
        ? AUTO_MODEL
        : settings.defaultModel
      : (settings.roles[role] ?? null);
  const effective = current ?? settings.defaultModel;

  const rows = useMemo<Row[]>(() => {
    const byProvider = new Map(providers.map((p) => [p.id, p]));
    const out = new Map<string, Row>();
    for (const m of models) {
      const p = byProvider.get(m.provider);
      out.set(`${m.provider}/${m.id}`, {
        ref: `${m.provider}/${m.id}`,
        provider: m.provider,
        providerName: p?.name ?? m.provider,
        id: m.id,
        label: m.label ?? m.id,
        context: m.context,
        inputPrice: m.inputPrice,
        outputPrice: m.outputPrice,
        tools: m.capabilities.tools,
        vision: m.capabilities.vision,
        reasoning: m.capabilities.reasoning,
        connected: true,
        local: p?.local ?? false,
        legacy: false,
      });
    }
    for (const p of providers) {
      if (p.status === 'deprecated' || !p.implemented) continue;
      for (const m of p.models) {
        const ref = `${p.id}/${m.id}`;
        if (out.has(ref)) continue;
        out.set(ref, {
          ref,
          provider: p.id,
          providerName: p.name,
          id: m.id,
          label: m.label ?? m.id,
          context: m.context ?? null,
          inputPrice: m.inputPrice ?? null,
          outputPrice: m.outputPrice ?? null,
          tools: m.tools ?? null,
          vision: m.vision ?? null,
          reasoning: m.reasoning ?? null,
          connected: p.connected,
          local: p.local,
          legacy: false,
        });
      }
    }
    const ids = new Map<string, string[]>();
    for (const r of out.values()) ids.set(r.provider, [...(ids.get(r.provider) ?? []), r.id]);
    const siblings = new Map([...ids].map(([k, v]) => [k, siblingIds(v)]));
    for (const r of out.values()) r.legacy = isLegacyModel(r.id, siblings.get(r.provider)!);
    return [...out.values()];
  }, [models, providers]);

  /** Older models stay reachable: the one in use and favorites are never hidden. */
  const hidden = (x: Row) => x.legacy && !showOld && x.ref !== effective && !favs.has(x.ref);
  const hiddenCount = rows.filter(hidden).length;

  const shown = useMemo(() => {
    const q = query.trim();
    let r = rows.filter(
      (x) =>
        !(x.legacy && !showOld && x.ref !== effective && !favs.has(x.ref)) &&
        (!filters.has('fav') || favs.has(x.ref)) &&
        (!filters.has('tools') || x.tools === true) &&
        (!filters.has('vision') || x.vision === true) &&
        (!filters.has('reasoning') || x.reasoning === true) &&
        (!filters.has('local') || x.local) &&
        (!filters.has('cheap') || (x.inputPrice !== null && x.inputPrice <= 1) || x.local) &&
        (!filters.has('long') || (x.context ?? 0) >= 200_000) &&
        (!filters.has('connected') || x.connected),
    );
    if (q) {
      r = r
        .map((x) => ({
          x,
          s: Math.max(fuzzy(q, x.label), fuzzy(q, x.id), fuzzy(q, x.providerName) - 100),
        }))
        .filter((y) => y.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map((y) => y.x);
    } else {
      const price = (x: Row) => (x.local ? -1 : (x.inputPrice ?? Number.POSITIVE_INFINITY));
      r = [...r].sort((a, b) => {
        switch (sort) {
          case 'price':
            return price(a) - price(b);
          case 'context':
            return (b.context ?? 0) - (a.context ?? 0);
          case 'name':
            return a.label.localeCompare(b.label);
          default:
            return (
              score(b, favs, recent) - score(a, favs, recent) ||
              a.providerName.localeCompare(b.providerName)
            );
        }
      });
    }
    return r;
  }, [rows, query, filters, favs, sort, recent, showOld, effective]);

  /** Providers view: shown until the user opens a provider or types a search. */
  const gridMode = provider === null && !query.trim() && !filters.has('fav');

  const providerCards = useMemo(() => {
    const byProvider = new Map<string, Row[]>();
    for (const x of shown) byProvider.set(x.provider, [...(byProvider.get(x.provider) ?? []), x]);
    return [...byProvider.entries()]
      .map(([id, list]) => {
        const p = providers.find((x) => x.id === id);
        const prices = list.map((x) => x.inputPrice).filter((n): n is number => n !== null);
        return {
          id,
          name: p?.name ?? id,
          connected: p?.connected ?? false,
          local: p?.local ?? false,
          category: p?.category ?? '',
          cli: p?.adapter === 'cli-agent',
          count: list.length,
          minPrice: prices.length ? Math.min(...prices) : null,
          maxContext: Math.max(0, ...list.map((x) => x.context ?? 0)) || null,
          inUse: list.some((x) => x.ref === effective),
        };
      })
      .sort(
        (a, b) =>
          Number(b.inUse) - Number(a.inUse) ||
          Number(a.cli) - Number(b.cli) ||
          Number(b.connected) - Number(a.connected) ||
          b.count - a.count ||
          a.name.localeCompare(b.name),
      );
  }, [shown, providers, effective]);

  /** Grid sections: what is ready to use first, then terminal agents, then the rest. */
  const sections = [
    {
      key: 'ready',
      title: t('mpReady'),
      cards: providerCards.filter((p) => p.connected && !p.cli),
    },
    { key: 'cli', title: t('providersCli'), cards: providerCards.filter((p) => p.cli) },
    { key: 'more', title: t('mpMore'), cards: providerCards.filter((p) => !p.connected && !p.cli) },
  ].filter((g) => g.cards.length);
  const ordered = sections.flatMap((g) => g.cards);

  const visible = provider ? shown.filter((x) => x.provider === provider) : shown;
  const openProvider = providers.find((p) => p.id === provider);

  useEffect(() => setIndex(0), [query, provider, filters, sort]);
  useEffect(() => {
    list.current?.querySelector('.mp-row.active')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const toggleFilter = (f: Filter) =>
    setFilters((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });

  const toggleFav = (ref: string) =>
    setFavs((s) => {
      const n = new Set(s);
      if (n.has(ref)) n.delete(ref);
      else n.add(ref);
      save(FAV_KEY, [...n]);
      return n;
    });

  const chooseAuto = async () => {
    close();
    if (pick) {
      pick.onPick(AUTO_MODEL);
      toast(`${pick.title}: ${t('autoModel')}`);
      return;
    }
    // App default: chats without their own model let Auto pick (the fixed model stays saved).
    await updatePrefs({ autoDefault: true });
    toast(`${ROLE_LABEL.chat()}: ${t('autoModel')}`);
  };

  const choose = async (r: Row) => {
    if (!r.connected) {
      setState({ modal: { kind: 'providers', focus: r.provider } });
      return;
    }
    if (pick) {
      pushRecent(r.ref);
      close();
      pick.onPick(r.ref);
      toast(`${pick.title}: ${r.label}`);
      return;
    }
    if (role === 'chat') {
      await api().ai.setDefaultModel(r.ref);
      if (autoDefault) await updatePrefs({ autoDefault: false });
    } else await api().ai.setRole(role, r.ref);
    pushRecent(r.ref);
    await refreshSettings();
    toast(`${ROLE_LABEL[role]()}: ${r.label}`);
    close();
  };

  const refresh = async () => {
    setLoading(true);
    try {
      await refreshModels(true);
      setProviders(await api().ai.providers());
      setLoadError(null);
    } catch (err) {
      failed(err);
    } finally {
      setLoading(false);
    }
  };

  const chip = (f: Filter, icon: IconName, label: string) => (
    <Button
      size="sm"
      className="mp-chip"
      pressed={filters.has(f)}
      start={<Icon name={icon} size={13} />}
      onClick={() => toggleFilter(f)}
    >
      {label}
    </Button>
  );

  /** The rows of the list (options): ↑/↓/Home/End move between them, Enter chooses. */
  const onRowKey = (e: KeyboardEvent<HTMLDivElement>, i: number) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const last = visible.length - 1;
    let to: number;
    if (e.key === 'Enter') {
      e.preventDefault();
      void choose(visible[i]!);
      return;
    } else if (e.key === 'ArrowDown') to = Math.min(last, i + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, i - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = last;
    else return;
    e.preventDefault();
    setIndex(to);
    list.current?.querySelectorAll<HTMLElement>('[role="option"]')[to]?.focus();
  };

  const caps = (r: Row) =>
    [r.tools && t('fTools'), r.vision && t('fVision'), r.reasoning && t('fReasoning')]
      .filter(Boolean)
      .join(', ');
  const optionId = (i: number) => `${listId}-o${i}`;
  const cardId = (i: number) => `${listId}-c${i}`;
  const activeId = gridMode ? ordered[index] && cardId(index) : visible[index] && optionId(index);

  return (
    <Modal
      // Esc (wherever the focus is): back from a provider to the grid, then close.
      onEscape={() => (provider ? setProvider(null) : close())}
      onClose={close}
      size="lg"
      className="model-picker"
      title={
        <span className="mp-title">
          <img src="./logo.svg" alt="" />
          {pick ? pick.title : t('pickModel')}
        </span>
      }
    >
      <div className="mp-head">
        {pick ? (
          <div className="mp-pick-hint dim">{t('mpPickHint')}</div>
        ) : (
          <SegmentedControl
            className="mp-roles"
            label={t('mpRoles')}
            value={role}
            onValueChange={setRole}
            options={(['chat', 'agent', 'inline'] as AiRole[]).map((r) => ({
              value: r,
              label: (
                <>
                  <span className="mp-role-name">{ROLE_LABEL[r]()}</span>
                  <span className="mp-role-model">
                    {r === 'chat'
                      ? autoDefault
                        ? t('autoModel')
                        : (settings.defaultModel ?? t('noModel'))
                      : (settings.roles[r] ?? t('sameAsChat'))}
                  </span>
                </>
              ),
            }))}
          />
        )}
      </div>

      <div className="mp-toolbar">
        <Input
          autoFocus
          className="mp-search"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId || undefined}
          value={query}
          aria-label={t('searchModels', { n: rows.length - hiddenCount })}
          placeholder={t('searchModels', { n: rows.length - hiddenCount })}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const max = (gridMode ? ordered.length : visible.length) - 1;
            if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
              e.preventDefault();
              setIndex((i) => Math.max(0, Math.min(i + 1, max)));
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
              e.preventDefault();
              setIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') {
              if (gridMode && ordered[index]) setProvider(ordered[index]!.id);
              else if (!gridMode && visible[index]) void choose(visible[index]!);
            }
          }}
        />
        <Select
          className="mp-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label={t('sortBy')}
          options={[
            { value: 'recommended', label: t('sortRecommended') },
            { value: 'price', label: t('sortPrice') },
            { value: 'context', label: t('sortContext') },
            { value: 'name', label: t('sortName') },
          ]}
        />
        <IconButton
          variant="secondary"
          label={t('refreshModels')}
          loading={loading}
          icon={<Icon name="refresh" size={14} />}
          onClick={() => void refresh()}
        />
      </div>
      <div className="mp-chips" role="group" aria-label={t('mpFilters')}>
        {chip('connected', 'check', t('fConnected'))}
        {chip('fav', 'star', t('fFavorites'))}
        {chip('tools', 'wrench', t('fTools'))}
        {chip('vision', 'eye', t('fVision'))}
        {chip('reasoning', 'thinking', t('fReasoning'))}
        {chip('long', 'books', '≥200k')}
        {chip('cheap', 'dollar', t('fCheap'))}
        {chip('local', 'home', t('fLocal'))}
        {(hiddenCount > 0 || showOld) && (
          <Tooltip content={t('mpOldHint')}>
            <Button
              size="sm"
              className="mp-chip"
              pressed={showOld}
              start={<Icon name="clock" size={13} />}
              onClick={() => setShowOld((v) => !v)}
            >
              {showOld ? t('mpHideOld') : t('mpShowOld', { n: hiddenCount })}
            </Button>
          </Tooltip>
        )}
        {pick?.current && (
          <Button
            size="sm"
            className="mp-chip reset"
            start={<Icon name="undo" size={13} />}
            onClick={() => {
              close();
              pick.onPick(null);
            }}
          >
            {t('chatModelDefault')}
          </Button>
        )}
        {!pick && role !== 'chat' && settings.roles[role] && (
          <Button
            size="sm"
            className="mp-chip reset"
            start={<Icon name="undo" size={13} />}
            onClick={async () => {
              await api().ai.setRole(role, null);
              await refreshSettings();
            }}
          >
            {t('sameAsChat')}
          </Button>
        )}
      </div>

      <div className="mp-body">
        {loadError && !rows.length ? (
          <PanelState
            kind="error"
            message={t('mpLoadError')}
            detail={loadError}
            onRetry={() => void refresh()}
          />
        ) : gridMode ? (
          <div className="mp-grid" ref={list} id={listId}>
            {showAuto && (
              <div className="mp-section mp-auto">
                <Button
                  variant="ghost"
                  className={`mp-card auto connected ${autoInUse ? 'in-use' : ''}`}
                  onClick={() => void chooseAuto()}
                >
                  <AutoLogo size={44} className="mp-auto-logo" />
                  <span className="mp-card-body">
                    <span className="mp-card-name">{t('autoModel')}</span>
                    <span className="mp-card-meta">{t('autoModelHint')}</span>
                    {autoInUse && (
                      <span className="mp-card-status">
                        <span className="mp-badge cur">{t('inUse')}</span>
                      </span>
                    )}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mp-auto-rules"
                  start={<Icon name="settings" size={12} />}
                  onClick={() => setState({ modal: { kind: 'settings', section: 'autoModel' } })}
                >
                  {tar('edit')}
                </Button>
                {autoLog.length > 0 && (
                  <div className="mp-auto-log" aria-label={t('autoLogTitle')}>
                    <div className="mp-section-title">{t('autoLogTitle')}</div>
                    <ul>
                      {autoLog.map((l) => (
                        <li key={`${l.ts}-${l.ref}`} title={new Date(l.ts).toLocaleString()}>
                          {l.reason || l.ref}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {sections.map((g) => (
              <div key={g.key} className="mp-section">
                <div className="mp-section-title">
                  {g.title} <span className="dim">{g.cards.length}</span>
                </div>
                {g.cards.map((p) => {
                  const i = ordered.indexOf(p);
                  return (
                    <Button
                      key={p.id}
                      id={cardId(i)}
                      variant="ghost"
                      className={`mp-card ${i === index ? 'active' : ''} ${p.connected ? 'connected' : ''} ${p.inUse ? 'in-use' : ''}`}
                      onMouseEnter={() => setIndex(i)}
                      onClick={() => setProvider(p.id)}
                    >
                      <ProviderLogo id={p.id} name={p.name} size={44} />
                      <span className="mp-card-body">
                        <span className="mp-card-name">{p.name}</span>
                        <span className="mp-card-meta">
                          {t('nModels', { n: p.count })}
                          {p.maxContext ? ` · ${t('upTo')} ${fmtCtx(p.maxContext)}` : ''}
                          {p.local
                            ? ` · ${t('free')}`
                            : p.minPrice !== null
                              ? ` · ${t('from')} ${fmtPrice(p.minPrice)}`
                              : ''}
                        </span>
                        <span className="mp-card-status">
                          {p.inUse && <span className="mp-badge cur">{t('inUse')}</span>}
                          {p.local && <span className="mp-badge local">{t('fLocal')}</span>}
                          {p.connected ? (
                            <span className="mp-ok">● {t('connected')}</span>
                          ) : (
                            <span className="dim">○ {t('notConnected')}</span>
                          )}
                        </span>
                      </span>
                      <span className="mp-card-go" aria-hidden="true">
                        ›
                      </span>
                    </Button>
                  );
                })}
              </div>
            ))}
            {providerCards.length === 0 &&
              (loading ? (
                <PanelState kind="loading" rows={4} label={t('mpLoading')} />
              ) : (
                <PanelState kind="empty" title={t('noMatches')} />
              ))}
            <Button
              variant="ghost"
              className="mp-card add"
              onClick={() => setState({ modal: { kind: 'providers' } })}
            >
              <span className="mp-avatar add" aria-hidden="true">
                <Icon name="plus" size={20} />
              </span>
              <span className="mp-card-body">
                <span className="mp-card-name">{t('connectProvider')}</span>
                <span className="mp-card-meta">{t('allProvidersHint')}</span>
              </span>
            </Button>
          </div>
        ) : (
          <div className="mp-list">
            {provider && (
              <div className="mp-crumb">
                <Button
                  size="sm"
                  start={<Icon name="back" size={13} />}
                  onClick={() => setProvider(null)}
                >
                  {t('providersTitle')}
                </Button>
                <ProviderLogo id={provider} name={openProvider?.name} size={30} />
                <span className="mp-crumb-name">{openProvider?.name ?? provider}</span>
                <span className="dim">{t('nModels', { n: visible.length })}</span>
                <span className="spacer" />
                {openProvider && !openProvider.connected && (
                  <Button
                    variant="primary"
                    start={<Icon name="key" size={13} />}
                    onClick={() =>
                      setState({ modal: { kind: 'providers', focus: openProvider.id } })
                    }
                  >
                    {t('connect')} {openProvider.name}
                  </Button>
                )}
              </div>
            )}
            <div className="mp-row mp-header" aria-hidden="true">
              <span />
              <span>{t('model')}</span>
              <span className="num">{t('context')}</span>
              <span className="num">{t('priceIn')}</span>
              <span className="num">{t('priceOut')}</span>
              <span>{t('capabilities')}</span>
              <span />
            </div>
            <div ref={list} id={listId} role="listbox" aria-label={t('mpModels')}>
              {visible.map((r, i) => {
                const on = i === index;
                return (
                  <div
                    key={r.ref}
                    id={optionId(i)}
                    role="option"
                    aria-selected={on}
                    // A short name, the numbers as its description: read whole, the row was one
                    // long sentence ("MO demo en uso Local Mock · demo Gratis Gratis Usar").
                    aria-label={[
                      r.label,
                      r.providerName,
                      r.ref === effective && t('inUse'),
                      r.local && t('fLocal'),
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    aria-description={[
                      `${t('context')} ${fmtCtx(r.context)}`,
                      r.local
                        ? t('free')
                        : `${t('priceIn')} ${fmtPrice(r.inputPrice)}, ${t('priceOut')} ${fmtPrice(r.outputPrice)}`,
                      caps(r),
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    tabIndex={on ? 0 : -1}
                    className={`mp-row ${on ? 'active' : ''} ${r.ref === effective ? 'current' : ''} ${r.connected ? '' : 'locked'}`}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => setIndex(i)}
                    onDoubleClick={() => void choose(r)}
                    onKeyDown={(e) => onRowKey(e, i)}
                  >
                    <IconButton
                      size="sm"
                      className={`mp-star ${favs.has(r.ref) ? 'on' : ''}`}
                      tabIndex={on ? 0 : -1}
                      label={`${t('fFavorites')}: ${r.label}`}
                      tooltip={t('fFavorites')}
                      pressed={favs.has(r.ref)}
                      icon={<Icon name="star" size={14} />}
                      onClick={() => toggleFav(r.ref)}
                    />
                    <span className="mp-name-row">
                      <ProviderLogo id={r.provider} name={r.providerName} size={26} />
                      <span className="mp-name">
                        <span className="mp-label">
                          {r.label}
                          {r.ref === effective && (
                            <span className="mp-badge cur">{t('inUse')}</span>
                          )}
                          {r.local && <span className="mp-badge local">{t('fLocal')}</span>}
                        </span>
                        <span className="mp-id">
                          {r.providerName} · {r.id}
                        </span>
                      </span>
                    </span>
                    <span className="num">{fmtCtx(r.context)}</span>
                    <span className="num">{r.local ? t('free') : fmtPrice(r.inputPrice)}</span>
                    <span className="num">{r.local ? t('free') : fmtPrice(r.outputPrice)}</span>
                    <span className="mp-caps">
                      <span className={r.tools ? '' : 'off'} title={t('fTools')} aria-hidden="true">
                        <Icon name="wrench" size={14} />
                      </span>
                      <span
                        className={r.vision ? '' : 'off'}
                        title={t('fVision')}
                        aria-hidden="true"
                      >
                        <Icon name="eye" size={14} />
                      </span>
                      <span
                        className={r.reasoning ? '' : 'off'}
                        title={t('fReasoning')}
                        aria-hidden="true"
                      >
                        <Icon name="thinking" size={14} />
                      </span>
                      {caps(r) && <span className="ui-sr-only">{caps(r)}</span>}
                    </span>
                    <Button
                      size="sm"
                      tabIndex={on ? 0 : -1}
                      variant={r.connected ? 'primary' : 'secondary'}
                      className="mp-use"
                      start={r.connected ? undefined : <Icon name="key" size={12} />}
                      onClick={(e) => (e.stopPropagation(), void choose(r))}
                    >
                      {r.connected ? t('use') : t('connect')}
                    </Button>
                  </div>
                );
              })}
            </div>
            {visible.length === 0 &&
              (loading ? (
                <PanelState kind="loading" rows={6} label={t('mpLoading')} />
              ) : (
                <PanelState kind="empty" title={t('noMatches')} />
              ))}
          </div>
        )}
      </div>

      <div className="mp-foot">
        <span className="dim">
          {t('pricesNote')}
          {errors.length > 0 && ' · '}
        </span>
        {errors.map((e) => (
          <span key={e.provider} className="err">
            <Icon name="warning" size={12} />{' '}
            {providers.find((p) => p.id === e.provider)?.name ?? e.provider}: {e.error}
          </span>
        ))}
        <span className="spacer" />
        <span className="dim">↑↓ Enter · {t('doubleClick')}</span>
      </div>
    </Modal>
  );
}
