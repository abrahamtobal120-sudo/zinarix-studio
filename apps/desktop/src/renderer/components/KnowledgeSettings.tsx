import { useEffect, useRef, useState } from 'react';
import type { DocSourceView, MemoryView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { t } from '../i18n';
import { api, toast, useStore } from '../store';
import { Icon, type IconName } from './Icon';
import { Badge, Button, IconButton, Input, PanelState, SegmentedControl, Select } from '../ui';
import {
  MEMORY_CATEGORIES,
  sensitiveFromError,
  sensitiveMatch,
  type MemoryCategory,
} from '../../shared/memoryCategories';
import { MemoryTidyPanel } from './memoryTidy/MemoryTidyPanel';
import { SensitiveTopicsPanel, useSensitive } from './memories/SensitiveTopicsPanel';
import { tmem, topicName } from './memories/memoriesStrings';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Load = 'loading' | 'ok' | 'error';

/**
 * Re-runs `load` now and whenever main says memories or docs changed. Also says whether the first
 * answer is still on its way or failed, so a failure never shows as an empty list.
 */
function useKnowledge<T>(load: () => Promise<T>, initial: T): [T, () => void, Load] {
  const [value, setValue] = useState<T>(initial);
  const [state, setLoad] = useState<Load>('loading');
  const reload = () =>
    void load()
      .then((v) => {
        setValue(v);
        setLoad('ok');
      })
      .catch(() => setLoad((l) => (l === 'ok' ? l : 'error')));
  useEffect(() => {
    reload();
    return api().on((ev) => {
      if (ev.type === 'knowledge:changed') reload();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, reload, state];
}

/** The skeleton, the error with "Retry" or the empty state of a knowledge list (else nothing). */
function ListState({
  load,
  empty,
  icon,
  emptyText,
  onRetry,
}: {
  load: Load;
  empty: boolean;
  icon: IconName;
  emptyText: string;
  onRetry: () => void;
}) {
  if (load === 'loading') return <PanelState kind="loading" rows={2} />;
  if (load === 'error')
    return <PanelState kind="error" message={t('knowledgeLoadError')} onRetry={onRetry} />;
  if (!empty) return null;
  return <PanelState kind="empty" icon={<Icon name={icon} size={20} />} title={emptyText} />;
}

/** Settings › Memories: what the AI keeps between conversations, by category (2.4b). */
export function MemoriesSection() {
  const workspace = useStore((s) => s.workspace);
  const [items, reload, load] = useKnowledge<MemoryView[]>(() => api().knowledge.memories(), []);
  const [sensitive, setSensitive] = useSensitive();
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'global' | 'project'>('global');
  const [addCat, setAddCat] = useState<MemoryCategory | 'auto'>('auto');
  const [filter, setFilter] = useState<MemoryCategory | 'all'>('all');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  // Enter saves and unmounts the field, which can also fire blur: save only once.
  const saving = useRef(false);
  // Esc / Enter already decided: the blur of the field going away must not save again.
  const skipBlur = useRef(false);

  /** 2.4b: a memory refused by the topics that are never saved says which topic. */
  const saveError = (e: unknown) => {
    const s = sensitiveFromError(errText(e));
    toast(s ? tmem('blockedToast', { topic: topicName(s.topic, s.term) }) : errText(e));
  };

  /** Saves the edited memory (Enter or leaving the field); empty or unchanged just closes. */
  const saveEdit = async (m: MemoryView, value: string) => {
    if (saving.current) return;
    const next = value.trim();
    if (!next || next === m.text) {
      setEditing(null);
      return;
    }
    saving.current = true;
    try {
      await api().knowledge.updateMemory(m.id, next);
      setEditing(null);
      reload();
    } catch (e) {
      // Keep the field open with the text, so nothing typed is lost.
      skipBlur.current = false;
      saveError(e);
    } finally {
      saving.current = false;
    }
  };

  const remove = async (m: MemoryView) => {
    if (
      !(await confirmDialog(t('memDeleteConfirm', { text: m.text.slice(0, 120) }), {
        danger: true,
      }))
    )
      return;
    try {
      await api().knowledge.removeMemory(m.id);
      reload();
    } catch (e) {
      toast(errText(e));
    }
  };

  const add = async () => {
    if (!text.trim()) return;
    try {
      await api().knowledge.addMemory(text.trim(), scope, addCat === 'auto' ? undefined : addCat);
      setText('');
      reload();
    } catch (e) {
      saveError(e);
    }
  };

  const move = async (m: MemoryView, category: MemoryCategory) => {
    try {
      await api().knowledge.setMemoryCategory(m.id, category);
      reload();
    } catch (e) {
      toast(errText(e));
    }
  };

  const projectName = (p?: string) => p?.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const catOf = (m: MemoryView): MemoryCategory => m.category ?? 'preferences';
  const count = (c: MemoryCategory) => items.filter((m) => catOf(m) === c).length;
  const blocked = sensitive && text.trim() ? sensitiveMatch(text, sensitive.settings) : null;
  // 2.4b: memories saved before their topic was turned on (kept out of the AI's prompt).
  const hidden = new Map(
    (sensitive?.matching ?? []).map((x) => [x.id, topicName(x.topic, x.term)] as const),
  );
  const catOptions = MEMORY_CATEGORIES.map((c) => ({ value: c, label: tmem(`cat_${c}`) }));
  const groups = (filter === 'all' ? MEMORY_CATEGORIES : [filter])
    .map((c) => ({ cat: c, list: items.filter((m) => catOf(m) === c) }))
    .filter((g) => filter !== 'all' || g.list.length);

  const row = (m: MemoryView) => (
    <li key={m.id}>
      {editing?.id === m.id ? (
        <Input
          autoFocus
          value={editing.text}
          maxLength={600}
          aria-label={t('memEdit')}
          onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              // Cancels the edit only (not the Settings modal).
              e.preventDefault();
              skipBlur.current = true;
              setEditing(null);
            }
            if (e.key === 'Enter') {
              skipBlur.current = true;
              void saveEdit(m, editing.text);
            }
          }}
          onFocus={() => {
            skipBlur.current = false;
          }}
          onBlur={(e) => {
            if (!skipBlur.current) void saveEdit(m, e.target.value);
          }}
        />
      ) : (
        <span
          className="knowledge-text"
          onDoubleClick={() => setEditing({ id: m.id, text: m.text })}
        >
          {m.text}
        </span>
      )}
      {hidden.has(m.id) && (
        <span title={tmem('sensHiddenHint', { topic: hidden.get(m.id) ?? '' })}>
          <Badge tone="warn">{tmem('sensHidden')}</Badge>
        </span>
      )}
      <span className="knowledge-tag dim small">
        {m.scope === 'global' ? t('memGlobal') : projectName(m.project)}
      </span>
      <Select
        className="memory-cat-select"
        value={catOf(m)}
        aria-label={`${tmem('catOf')}: ${m.text.slice(0, 60)}`}
        onChange={(e) => void move(m, e.target.value as MemoryCategory)}
        options={catOptions}
      />
      <IconButton
        size="sm"
        aria-label={t('memEdit')}
        icon={<Icon name="edit" size={13} />}
        onClick={() => setEditing({ id: m.id, text: m.text })}
      />
      <IconButton
        size="sm"
        aria-label={t('memDelete')}
        icon={<Icon name="trash" size={13} />}
        onClick={() => void remove(m)}
      />
    </li>
  );

  return (
    <>
      <h3>{t('setMemories')}</h3>
      <p className="dim small">{t('memHint')}</p>
      <div className="knowledge-add">
        <Input
          value={text}
          aria-label={t('memPlaceholder')}
          placeholder={t('memPlaceholder')}
          maxLength={600}
          aria-invalid={blocked ? true : undefined}
          aria-describedby={blocked ? 'memory-blocked' : undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !blocked) void add();
          }}
        />
        <Select
          className="knowledge-scope"
          value={scope}
          aria-label={t('memScope')}
          onChange={(e) => setScope(e.target.value as 'global' | 'project')}
          options={[
            { value: 'global', label: t('memGlobal') },
            { value: 'project', label: t('memProject'), disabled: !workspace },
          ]}
        />
        <Select
          value={addCat}
          aria-label={tmem('catOf')}
          onChange={(e) => setAddCat(e.target.value as MemoryCategory | 'auto')}
          options={[{ value: 'auto', label: tmem('catAuto') }, ...catOptions]}
        />
        <Button
          variant="primary"
          start={<Icon name="plus" size={13} />}
          disabled={!text.trim() || !!blocked}
          onClick={() => void add()}
        >
          {t('memAdd')}
        </Button>
      </div>
      {blocked && (
        <p className="memory-blocked" id="memory-blocked" role="status">
          <Icon name="shield" size={13} />
          {tmem('blockedTyping', { topic: topicName(blocked.topic, blocked.term) })}
        </p>
      )}
      <ListState
        load={load}
        empty={!items.length}
        icon="archive"
        emptyText={t('memEmpty')}
        onRetry={reload}
      />
      {items.length > 0 && <MemoryTidyPanel memories={items} />}
      {items.length > 0 && (
        <SegmentedControl
          className="memory-cats"
          size="sm"
          label={tmem('catFilter')}
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: 'all', label: tmem('catAll', { n: items.length }) },
            ...MEMORY_CATEGORIES.map((c) => ({
              value: c,
              label: tmem('catLabel', { name: tmem(`cat_${c}`), n: count(c) }),
            })),
          ]}
        />
      )}
      {items.length > 0 &&
        groups.map((g) => (
          <div key={g.cat} className="memory-cat-group">
            {filter === 'all' && (
              <h4 className="memory-cat-head">
                <Icon name={CAT_ICON[g.cat]} size={13} />
                {tmem(`cat_${g.cat}`)} <span className="memory-cat-count">{g.list.length}</span>
              </h4>
            )}
            {g.list.length ? (
              <ul className="knowledge-list" aria-label={tmem(`cat_${g.cat}`)}>
                {g.list.map(row)}
              </ul>
            ) : (
              <p className="dim small">{tmem('catEmpty')}</p>
            )}
          </div>
        ))}
      {sensitive && <SensitiveTopicsPanel view={sensitive} onChange={setSensitive} />}
    </>
  );
}

const CAT_ICON: Record<MemoryCategory, IconName> = {
  preferences: 'settings',
  project: 'folder',
  people: 'users',
  tools: 'wrench',
};

/** Settings › Docs: external documentation indexed for the AI, and the embedding model. */
export function DocsSection() {
  const [docs, reload, load] = useKnowledge<DocSourceView[]>(() => api().knowledge.docs(), []);
  const [embed, reloadEmbed] = useKnowledge<string | null>(
    () => api().knowledge.embedModel(),
    null,
  );
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [model, setModel] = useState<string | null>(null);

  const add = async () => {
    try {
      const d = await api().knowledge.addDocs(name.trim(), url.trim());
      toast(t('docsAdded', { name: d.name }));
      setName('');
      setUrl('');
      reload();
    } catch (e) {
      toast(errText(e));
    }
  };

  const saveModel = async () => {
    try {
      await api().knowledge.setEmbedModel((model ?? '').trim() || null);
      toast(t('embedSaved'));
      setModel(null);
      reloadEmbed();
    } catch (e) {
      toast(errText(e));
    }
  };

  return (
    <>
      <h3>{t('setDocs')}</h3>
      <p className="dim small">{t('docsHint')}</p>
      <div className="knowledge-add">
        <Input
          className="knowledge-name"
          value={name}
          aria-label={t('docsName')}
          placeholder={t('docsName')}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          value={url}
          aria-label={t('docsUrl')}
          placeholder="https://…/docs/"
          spellCheck={false}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && /^https?:\/\//.test(url.trim())) void add();
          }}
        />
        <Button
          variant="primary"
          start={<Icon name="books" size={13} />}
          disabled={!/^https?:\/\/\S+/.test(url.trim())}
          onClick={() => void add()}
        >
          {t('docsAdd')}
        </Button>
      </div>
      <ListState
        load={load}
        empty={!docs.length}
        icon="books"
        emptyText={t('docsEmpty')}
        onRetry={reload}
      />
      <ul className="knowledge-list">
        {docs.map((d) => (
          <li key={d.id}>
            <span className="knowledge-text">
              <b>@docs:{d.name}</b> <span className="dim small">{d.url}</span>
            </span>
            <span className="knowledge-tag dim small">
              {d.status === 'indexing'
                ? t('docsIndexing', { n: d.pages })
                : d.status === 'error'
                  ? t('docsError', { msg: d.error ?? '' })
                  : t('docsReady', { pages: d.pages, chunks: d.chunks })}
            </span>
            <IconButton
              size="sm"
              aria-label={t('docsReindex')}
              icon={<Icon name="refresh" size={13} />}
              disabled={d.status === 'indexing'}
              onClick={() =>
                void api()
                  .knowledge.reindexDocs(d.id)
                  .then(reload)
                  .catch((e: unknown) => toast(errText(e)))
              }
            />
            <IconButton
              size="sm"
              aria-label={t('docsRemove')}
              icon={<Icon name="trash" size={13} />}
              onClick={async () => {
                if (
                  !(await confirmDialog(t('docsRemoveConfirm', { name: d.name }), { danger: true }))
                )
                  return;
                try {
                  await api().knowledge.removeDocs(d.id);
                  reload();
                } catch (e) {
                  toast(errText(e));
                }
              }}
            />
          </li>
        ))}
      </ul>

      <h3>{t('setEmbed')}</h3>
      <p className="dim small">{t('embedHint')}</p>
      <div className="knowledge-add">
        <Input
          value={model ?? embed ?? ''}
          aria-label={t('setEmbed')}
          placeholder={t('embedPlaceholder')}
          spellCheck={false}
          onChange={(e) => setModel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void saveModel();
          }}
        />
        <Button disabled={model === null} onClick={() => void saveModel()}>
          {t('embedSave')}
        </Button>
      </div>
      <p className="dim small">{embed ? `${t('embedModel')}: ${embed}` : t('embedNone')}</p>
    </>
  );
}
