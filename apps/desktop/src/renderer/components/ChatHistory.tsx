import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ConversationView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { lang, t } from '../i18n';
import { api, askText, toast, toastError, useStore } from '../store';
import { errText } from '../errText';
import { IconButton, Input, PanelState, SegmentedControl } from '../ui';
import { ProviderLogo } from './ProviderLogo';
import { Icon } from './Icon';
import { chatBucket } from './ChatListParts';

/** Time today, otherwise the day ("3 nov"). */
export function when(ts: number): string {
  const d = new Date(ts);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay
    ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
}

type Scope = 'project' | 'all';

/** Saved conversations: search, project filter, open, rename, export and delete. */
export function ChatHistory({
  current,
  onOpen,
  onClose,
  onDeleted,
}: {
  current?: string;
  /** `project`: the folder the conversation was saved in (opened with it). */
  onOpen: (id: string, project: string | null) => void;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const workspace = useStore((s) => s.workspace);
  const [query, setQuery] = useState('');
  const [onlyProject, setOnlyProject] = useState(Boolean(workspace));
  /** null until the first load answers (the skeleton shows meanwhile). */
  const [list, setList] = useState<ConversationView[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const root = workspace?.root;
  const load = useCallback(async () => {
    try {
      setList(await api().ai.conversations(query, onlyProject && Boolean(root)));
      setLoadErr(null);
    } catch (e) {
      setLoadErr(errText(e));
    }
  }, [query, onlyProject, root]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), query ? 200 : 0);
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

  const groups = useMemo(() => {
    const out: [string, ConversationView[]][] = [];
    for (const c of list ?? []) {
      const b = chatBucket(c.updatedAt);
      const g = out.find((x) => x[0] === b);
      if (g) g[1].push(c);
      else out.push([b, [c]]);
    }
    return out;
  }, [list]);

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
            onValueChange={(v) => setOnlyProject(v === 'project')}
            options={[
              { value: 'project', icon: <Icon name="folder" size={13} />, label: workspace.name },
              { value: 'all', label: t('histAll') },
            ]}
          />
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
        ) : list === null ? (
          <PanelState kind="loading" rows={5} />
        ) : list.length === 0 ? (
          <PanelState
            kind="empty"
            icon={<Icon name="history" size={22} />}
            title={query ? t('histNoMatches') : t('histEmpty')}
          />
        ) : null}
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
