import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ConversationView } from '../../shared/api';
import {
  HISTORY_RANGES,
  snippetParts,
  type HistoryFacets,
  type HistoryHitView,
  type HistoryRange,
  type HistorySearchMode,
  type HistorySearchResult,
} from '../../shared/chatHistorySearch';
import { confirmDialog } from '../confirm';
import { lang, t } from '../i18n';
import { api, askText, toast, toastError, useStore } from '../store';
import { errText } from '../errText';
import { Button, IconButton, Input, PanelState, SegmentedControl, Select } from '../ui';
import { ProviderLogo } from './ProviderLogo';
import { Icon } from './Icon';
import { chatBucket } from './ChatListParts';
import { ths } from './chat/historySearchStrings';
import './chat/history-search.css';

/** Time today, otherwise the day ("3 nov"). */
export function when(ts: number): string {
  const d = new Date(ts);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay
    ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
}

type Scope = 'project' | 'all';

const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/**
 * Saved conversations: search, project filter, open, rename, export and delete. 2.6: with words
 * or filters it searches inside every message (by words and by meaning), with filters by
 * project, model and date, and "Retomar desde aquí" opens a chat at the message found.
 */
export function ChatHistory({
  current,
  onOpen,
  onClose,
  onDeleted,
}: {
  current?: string;
  /**
   * `project`: the folder the conversation was saved in (opened with it). `at`: position of
   * the message to show (among its user / assistant messages), for "Retomar desde aquí".
   */
  onOpen: (id: string, project: string | null, at?: number) => void;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const workspace = useStore((s) => s.workspace);
  const root = workspace?.root;
  const [query, setQuery] = useState('');
  /** Folder filter: '' is every folder. Starts on the open one. */
  const [project, setProject] = useState(root ?? '');
  const [model, setModel] = useState('');
  const [range, setRange] = useState<HistoryRange>('any');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [mode, setMode] = useState<HistorySearchMode>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [facets, setFacets] = useState<HistoryFacets | null>(null);
  /** null until the first load answers (the skeleton shows meanwhile). */
  const [list, setList] = useState<ConversationView[] | null>(null);
  /** Answer of the search inside the messages (words or filters given). */
  const [result, setResult] = useState<HistorySearchResult | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const onlyProject = Boolean(root) && project === root;
  const q = query.trim();
  const dated = range !== 'any' && (range !== 'custom' || Boolean(from || to));
  /** Filters beyond the folder switch (shown as a count on the Filters button). */
  const extra = (project && project !== root ? 1 : 0) + (model ? 1 : 0) + (dated ? 1 : 0);
  /** Words or filters: the search goes inside the messages (2.6). */
  const deep = Boolean(q) || extra > 0;

  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => api().chatSearch.facets())
      .then((f) => live && setFacets(f))
      .catch(() => undefined); // the filters keep their "all" options
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      if (deep) {
        setResult(
          await api().chatSearch.search({
            query: q,
            ...(project ? { project } : {}),
            ...(model ? { model } : {}),
            range,
            ...(range === 'custom' ? { from, to } : {}),
            mode,
          }),
        );
      } else {
        setResult(null);
        setList(await api().ai.conversations('', onlyProject));
      }
      setLoadErr(null);
    } catch (e) {
      setLoadErr(errText(e));
    }
  }, [deep, q, project, model, range, from, to, mode, onlyProject]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [query, load]);

  // Conversations that arrived from another PC (cloud sync) show up without reopening.
  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'cloud:status' && ev.conv) void load();
      }),
    [load],
  );

  const shown = deep ? (result?.conversations ?? null) : list;
  const groups = useMemo(() => {
    const out: [string, ConversationView[]][] = [];
    for (const c of shown ?? []) {
      const b = chatBucket(c.updatedAt);
      const g = out.find((x) => x[0] === b);
      if (g) g[1].push(c);
      else out.push([b, [c]]);
    }
    return out;
  }, [shown]);

  const projectOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts = [{ value: '', label: ths('projectAll') }];
    for (const p of [...(root ? [root] : []), ...(facets?.projects.map((x) => x.project) ?? [])])
      if (!seen.has(p)) {
        seen.add(p);
        opts.push({ value: p, label: folderName(p) });
      }
    if (project && !seen.has(project)) opts.push({ value: project, label: folderName(project) });
    return opts;
  }, [facets, root, project]);

  const clearFilters = () => {
    setProject(root ?? '');
    setModel('');
    setRange('any');
    setFrom('');
    setTo('');
    setMode('all');
  };

  const hits = deep ? (result?.hits ?? []) : [];
  const meaning = result?.meaning;
  const loading = deep ? result === null : list === null;
  const nothing = !loading && hits.length === 0 && (shown?.length ?? 0) === 0;

  const rename = async (c: ConversationView) => {
    const title = (await askText(t('histRename'), c.title))?.trim();
    if (!title) return;
    try {
      await api().ai.renameConversation(c.id, title);
    } catch (e) {
      toastError(t('histRenameFailed', { err: errText(e) }));
      return;
    }
    await load();
  };

  const remove = async (c: ConversationView) => {
    if (!(await confirmDialog(t('histDeleteConfirm', { title: c.title }), { danger: true })))
      return;
    try {
      await api().ai.deleteConversation(c.id);
    } catch (e) {
      toastError(t('histDeleteFailed', { err: errText(e) }));
      return;
    }
    onDeleted(c.id);
    await load();
  };

  const exportMd = async (c: ConversationView) => {
    try {
      const path = await api().ai.exportConversation(c.id);
      if (path) toast(t('histExported', { path }));
    } catch (e) {
      toastError(t('histExportFailed', { err: errText(e) }));
    }
  };

  return (
    <div className="chat-history">
      <div className="ch-head">
        <IconButton
          className="ch-back"
          label={t('histBack')}
          icon={<Icon name="back" size={15} />}
          onClick={onClose}
        />
        <span className="ch-title">{t('histTitle')}</span>
      </div>
      <div className="ch-tools">
        <Input
          autoFocus
          type="search"
          value={query}
          aria-label={t('histSearch')}
          placeholder={t('histSearch')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
        />
        {workspace && (
          <SegmentedControl<Scope>
            className="ch-scope"
            size="sm"
            label={t('histScope')}
            value={onlyProject ? 'project' : 'all'}
            onValueChange={(v) => setProject(v === 'project' ? (root ?? '') : '')}
            options={[
              { value: 'project', icon: <Icon name="folder" size={13} />, label: workspace.name },
              { value: 'all', label: t('histAll') },
            ]}
          />
        )}
        <div className="ch-filter-bar">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={showFilters}
            aria-controls="ch-filters"
            title={showFilters ? ths('filtersHide') : ths('filtersShow')}
            onClick={() => setShowFilters((v) => !v)}
          >
            {ths('filters')}
            {extra > 0 ? ` (${extra})` : ''}
          </Button>
          {(extra > 0 || mode !== 'all') && (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              {ths('filtersClear')}
            </Button>
          )}
        </div>
        {showFilters && (
          <div className="ch-filters" id="ch-filters" role="group" aria-label={ths('filters')}>
            <label className="ch-filter">
              <span>{ths('project')}</span>
              <Select
                value={project}
                onChange={(e) => setProject(e.target.value)}
                options={projectOptions}
              />
            </label>
            <label className="ch-filter">
              <span>{ths('model')}</span>
              <Select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                options={[
                  { value: '', label: ths('modelAll') },
                  ...(facets?.models ?? []).map((m) => ({ value: m.model, label: m.model })),
                  ...(model && !facets?.models.some((m) => m.model === model)
                    ? [{ value: model, label: model }]
                    : []),
                ]}
              />
            </label>
            <label className="ch-filter">
              <span>{ths('date')}</span>
              <Select
                value={range}
                onChange={(e) => setRange(e.target.value as HistoryRange)}
                options={HISTORY_RANGES.map((r) => ({ value: r, label: ths(`range_${r}`) }))}
              />
            </label>
            {range === 'custom' && (
              <div className="ch-dates">
                <label className="ch-filter">
                  <span>{ths('dateFrom')}</span>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className="ch-filter">
                  <span>{ths('dateTo')}</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
              </div>
            )}
            <SegmentedControl<HistorySearchMode>
              className="ch-mode"
              size="sm"
              label={ths('mode')}
              value={mode}
              onValueChange={setMode}
              options={(['all', 'text', 'meaning'] as const).map((m) => ({
                value: m,
                label: ths(`mode_${m}`),
                disabled: m === 'meaning' && facets?.meaning.available === false,
              }))}
            />
          </div>
        )}
        {q && meaning && !meaning.available && mode !== 'text' && (
          <p className="ch-note">{ths('meaningOff')}</p>
        )}
        {q && meaning?.available && mode !== 'text' && meaning.embedded < meaning.total && (
          <p className="ch-note">
            {ths('meaningProgress', { done: meaning.embedded, total: meaning.total })}
          </p>
        )}
      </div>
      <div className="ch-list">
        {loadErr ? (
          <PanelState
            kind="error"
            message={t('histLoadFailed')}
            detail={loadErr}
            onRetry={() => void load()}
          />
        ) : loading ? (
          <PanelState kind="loading" rows={5} />
        ) : nothing ? (
          <PanelState
            kind="empty"
            icon={<Icon name="history" size={22} />}
            title={q ? ths('noHits', { q }) : deep ? ths('noFiltered') : t('histEmpty')}
          />
        ) : null}
        {!loadErr && !loading && hits.length > 0 && (
          <section className="ch-hits" aria-label={ths('messages', { n: hits.length })}>
            <h3 className="ch-group">{ths('messages', { n: hits.length })}</h3>
            {hits.map((h) => (
              <HitRow
                key={h.messageId}
                hit={h}
                showProject={!onlyProject}
                onResume={() => onOpen(h.conversation.id, h.conversation.project, h.position)}
              />
            ))}
          </section>
        )}
        {!loadErr && deep && !loading && (shown?.length ?? 0) > 0 && (
          <h3 className="ch-group ch-chats-head">
            {q ? ths('chats', { n: shown!.length }) : ths('chatsFiltered', { n: shown!.length })}
          </h3>
        )}
        {!loadErr &&
          groups.map(([label, items]) => (
            <div key={label} role="group" aria-label={label}>
              <div className="ch-group" aria-hidden="true">
                {label}
              </div>
              {items.map((c) => (
                // The row opens with the mouse anywhere; for the keyboard the title is the button
                // (the row cannot be one: it holds the action buttons).
                // eslint-disable-next-line no-restricted-syntax -- the title inside is the keyboard button of the row
                <div
                  key={c.id}
                  className={`ch-item ${c.id === current ? 'active' : ''}`}
                  onClick={() => onOpen(c.id, c.project)}
                >
                  {c.model ? (
                    <ProviderLogo id={c.model.split('/')[0]!} size={22} />
                  ) : (
                    <span className="ch-dot">
                      <Icon name="agent" size={13} />
                    </span>
                  )}
                  <span
                    className="ch-main"
                    role="button"
                    tabIndex={0}
                    aria-current={c.id === current ? 'true' : undefined}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpen(c.id, c.project);
                      }
                    }}
                  >
                    <span className="ch-name">{c.title}</span>
                    <span className="ch-meta">
                      {when(c.updatedAt)} · {t('histMessages', { n: c.messageCount })}
                      {!onlyProject && c.project ? ` · ${c.project.split(/[\\/]/).pop()}` : ''}
                    </span>
                  </span>
                  <span className="ch-actions" onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      size="sm"
                      label={`${t('histRename')}: ${c.title}`}
                      tooltip={t('histRename')}
                      icon={<Icon name="edit" size={13} />}
                      onClick={() => void rename(c)}
                    />
                    <IconButton
                      size="sm"
                      label={`${t('histExport')}: ${c.title}`}
                      tooltip={t('histExport')}
                      icon={<Icon name="download" size={13} />}
                      onClick={() => void exportMd(c)}
                    />
                    <IconButton
                      size="sm"
                      label={`${t('histDelete')}: ${c.title}`}
                      tooltip={t('histDelete')}
                      icon={<Icon name="trash" size={13} />}
                      onClick={() => void remove(c)}
                    />
                  </span>
                </div>
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}

/** One message found: where it is, the text around the match and "Retomar desde aquí". */
function HitRow({
  hit,
  showProject,
  onResume,
}: {
  hit: HistoryHitView;
  showProject: boolean;
  onResume: () => void;
}) {
  const c = hit.conversation;
  const who = hit.role === 'user' ? ths('you') : (hit.model ?? c.model ?? 'IA');
  const meta = [
    when(hit.ts),
    hit.role === 'assistant' && hit.model ? hit.model : null,
    showProject && c.project ? folderName(c.project) : null,
    hit.via === 'meaning' ? ths('viaMeaning') : hit.via === 'both' ? ths('viaBoth') : null,
  ].filter(Boolean);
  return (
    <article className="ch-hit" aria-label={`${c.title} · ${when(hit.ts)}`}>
      {(hit.model ?? c.model) ? (
        <ProviderLogo id={(hit.model ?? c.model)!.split('/')[0]!} size={22} />
      ) : (
        <span className="ch-dot">
          <Icon name="agent" size={13} />
        </span>
      )}
      <div className="ch-main">
        <span className="ch-name">{c.title}</span>
        <p className="ch-snippet">
          <span className="ch-who">{who}: </span>
          {snippetParts(hit.snippet).map((p, i) =>
            p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
          )}
        </p>
        <span className="ch-meta">{meta.join(' · ')}</span>
      </div>
      <Button
        className="ch-resume"
        size="sm"
        variant="secondary"
        aria-label={ths('resumeIn', { title: c.title })}
        onClick={onResume}
      >
        {ths('resume')}
      </Button>
    </article>
  );
}
