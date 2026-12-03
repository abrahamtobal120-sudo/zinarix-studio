/**
 * Fase 2.3: the context collections panel, a tab of the editor area ("Colecciones de contexto"
 * in the palette). Lists the collections of the open folder (.zinarix/collections/*.json) and
 * edits one: name (→ its file and its "@colección:" mention), description and items (files,
 * folders, @Docs pages, notes and links), plus its size once put together. Saving writes the
 * JSON in main (api().collections); the pure rules are in shared/collections.ts.
 */

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { DocSourceView } from '../../shared/api';
import {
  COLLECTIONS_DIR,
  cleanItem,
  cleanPath,
  collectionSlug,
  foldersOf,
  itemLabel,
  type CollectionEntry,
  type CollectionItem,
  type CollectionItemType,
} from '../../shared/collections';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { api, toast, useStore } from '../store';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  IconButton,
  Input,
  SegmentedControl,
  Select,
  Spinner,
  Textarea,
} from '../ui';
import { Icon, type IconName } from './Icon';
import { tcol } from './collections/collectionsStrings';
import './collections/collections.css';

interface Draft {
  /** Slug it was saved with (null: new, not saved yet). */
  slug: string | null;
  name: string;
  description: string;
  items: CollectionItem[];
}

const TYPE_ICON: Record<CollectionItemType, IconName> = {
  file: 'file',
  folder: 'folder',
  docs: 'books',
  note: 'edit',
  link: 'link',
};

const emptyDraft = (): Draft => ({ slug: null, name: '', description: '', items: [] });

const toDraft = (c: CollectionEntry): Draft => ({
  slug: c.slug,
  name: c.name,
  description: c.description ?? '',
  items: c.items,
});

const same = (a: Draft, b: Draft) =>
  a.name === b.name &&
  a.description === b.description &&
  JSON.stringify(a.items) === JSON.stringify(b.items);

type Size = Awaited<ReturnType<ReturnType<typeof api>['collections']['preview']>>;

export function CollectionsPanel() {
  const workspace = useStore((s) => s.workspace);
  const [list, setList] = useState<CollectionEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [saved, setSaved] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState<Size | null>(null);
  const [sizing, setSizing] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [docs, setDocs] = useState<DocSourceView[]>([]);
  const dirty = !same(draft, saved);

  const load = useCallback(async () => {
    setError(null);
    try {
      setList(await api().collections.list());
    } catch (e) {
      setError(errText(e));
      setList([]);
    }
  }, []);

  useEffect(() => {
    setList(null);
    setDraft(emptyDraft());
    setSaved(emptyDraft());
    setSize(null);
    if (!workspace) return;
    void load();
    void api()
      .workspace.listFiles()
      .then(setFiles)
      .catch(() => setFiles([]));
    void api()
      .knowledge.docs()
      .then(setDocs)
      .catch(() => setDocs([]));
  }, [workspace?.root, load]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Leaves the collection being edited (asks when it has unsaved changes). */
  const leave = async (): Promise<boolean> => {
    if (!dirty) return true;
    return confirmDialog(tcol('discard', { name: draft.name || tcol('untitled') }), {
      danger: true,
      okLabel: tcol('discardOk'),
    });
  };

  const pick = async (c: CollectionEntry) => {
    if (c.slug === draft.slug || !(await leave())) return;
    const d = toDraft(c);
    setDraft(d);
    setSaved(d);
    setSize(null);
  };

  const startNew = async () => {
    if (!(await leave())) return;
    setDraft(emptyDraft());
    setSaved(emptyDraft());
    setSize(null);
  };

  const save = async () => {
    setBusy(true);
    try {
      const c = await api().collections.save(
        {
          name: draft.name.trim(),
          ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
          items: draft.items,
        },
        draft.slug,
      );
      const d = toDraft(c);
      setDraft(d);
      setSaved(d);
      setSize(null);
      toast(tcol('saved'));
      await load();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft.slug) return;
    const ok = await confirmDialog(
      tcol('removeConfirm', {
        name: draft.name,
        path: `${COLLECTIONS_DIR}/${draft.slug}.json`,
      }),
      { danger: true, okLabel: tcol('remove') },
    );
    if (!ok) return;
    try {
      await api().collections.remove(draft.slug);
      setDraft(emptyDraft());
      setSaved(emptyDraft());
      setSize(null);
      toast(tcol('removed'));
      await load();
    } catch (e) {
      toast(errText(e));
    }
  };

  const measure = async () => {
    if (!draft.slug) return;
    setSizing(true);
    try {
      setSize(await api().collections.preview(draft.slug));
    } catch (e) {
      toast(errText(e));
    } finally {
      setSizing(false);
    }
  };

  const setItems = (items: CollectionItem[]) => {
    setDraft((d) => ({ ...d, items }));
    setSize(null);
  };
  const move = (i: number, by: -1 | 1) => {
    const items = [...draft.items];
    const [x] = items.splice(i, 1);
    items.splice(i + by, 0, x!);
    setItems(items);
  };

  const slug = draft.name.trim() ? collectionSlug(draft.name) : '';
  const mention = slug ? `@colección:${slug}` : '';

  if (!workspace)
    return (
      <div className="collections-panel" data-testid="collections-panel">
        <EmptyState icon={<Icon name="layers" size={28} />} title={tcol('noFolder')} />
      </div>
    );

  return (
    <div className="collections-panel" data-testid="collections-panel">
      <header className="col-head">
        <div className="col-title">
          <h2>{tcol('title')}</h2>
          <p>{tcol('intro')}</p>
        </div>
        <IconButton
          label={tcol('refresh')}
          icon={<Icon name="refresh" size={14} />}
          onClick={() => void load()}
        />
      </header>
      {error && (
        <p className="col-error" role="alert">
          {tcol('loadFailed', { error })}
        </p>
      )}
      <div className="col-body">
        <nav className="col-list" aria-label={tcol('list')}>
          <Button
            variant="secondary"
            size="sm"
            start={<Icon name="plus" size={13} />}
            onClick={() => void startNew()}
          >
            {tcol('newCollection')}
          </Button>
          {list === null ? (
            <div className="col-loading">
              <Spinner size="sm" /> {tcol('loading')}
            </div>
          ) : (
            <ul>
              {list.map((c) => (
                <li key={c.slug}>
                  <button
                    type="button"
                    className="col-list-item"
                    aria-current={c.slug === draft.slug ? 'true' : undefined}
                    onClick={() => void pick(c)}
                    disabled={!!c.error}
                    title={c.error ? tcol('broken', { error: c.error }) : undefined}
                  >
                    <span className="col-list-name">{c.name}</span>
                    <span className="col-list-meta">
                      {c.error
                        ? tcol('broken', { error: c.error })
                        : tcol('items', { n: c.items.length })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <section className="col-editor" aria-label={draft.name || tcol('newCollection')}>
          {list && !list.length && !draft.slug && !draft.name && (
            <EmptyState
              className="col-empty"
              icon={<Icon name="layers" size={24} />}
              title={tcol('emptyTitle')}
              hint={tcol('emptyHint')}
            />
          )}
          <Field
            label={tcol('name')}
            hint={slug ? tcol('savedIn', { path: `${COLLECTIONS_DIR}/${slug}.json` }) : undefined}
          >
            <Input
              value={draft.name}
              maxLength={80}
              placeholder={tcol('namePlaceholder')}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            />
          </Field>
          {mention && (
            <div className="col-mention">
              <code>{tcol('mention', { mention })}</code>
              <IconButton
                label={tcol('copyMention')}
                icon={<Icon name="copy" size={13} />}
                size="sm"
                onClick={() =>
                  void navigator.clipboard.writeText(mention).then(() => toast(tcol('copied')))
                }
              />
            </div>
          )}
          <Field label={tcol('description')} hint={tcol('descriptionHint')}>
            <Textarea
              rows={2}
              maxLength={2000}
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            />
          </Field>
          <h3 className="col-sub">{tcol('contents')}</h3>
          {draft.items.length ? (
            <ol className="col-items" aria-label={tcol('contents')}>
              {draft.items.map((it, i) => {
                const label = itemLabel(it);
                return (
                  <li key={`${it.type}:${label}:${i}`} className="col-item">
                    <Icon name={TYPE_ICON[it.type]} size={14} />
                    <Badge>{tcol(`type_${it.type}`)}</Badge>
                    <span className="col-item-label" title={label}>
                      {label}
                    </span>
                    <IconButton
                      label={tcol('moveUp')}
                      icon={<Icon name="arrowUp" size={13} />}
                      size="sm"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    />
                    <IconButton
                      label={tcol('moveDown')}
                      icon={<Icon name="arrowDown" size={13} />}
                      size="sm"
                      disabled={i === draft.items.length - 1}
                      onClick={() => move(i, 1)}
                    />
                    <IconButton
                      label={tcol('removeItem', { label })}
                      icon={<Icon name="x" size={13} />}
                      size="sm"
                      onClick={() => setItems(draft.items.filter((_, j) => j !== i))}
                    />
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="col-hint">{tcol('noItems')}</p>
          )}
          <AddItem
            files={files}
            docs={docs}
            onAdd={(item) => {
              const key = JSON.stringify(item);
              if (!draft.items.some((x) => JSON.stringify(x) === key))
                setItems([...draft.items, item]);
            }}
          />
          <footer className="col-actions">
            <Button
              variant="primary"
              disabled={!draft.name.trim() || (!dirty && !!draft.slug)}
              loading={busy}
              onClick={() => void save()}
            >
              {tcol('save')}
            </Button>
            {dirty && draft.slug && <span className="col-dirty">{tcol('unsaved')}</span>}
            <span className="col-spacer" />
            <Button
              variant="secondary"
              disabled={!draft.slug || dirty}
              loading={sizing}
              onClick={() => void measure()}
            >
              {tcol('size')}
            </Button>
            <Button variant="danger" disabled={!draft.slug} onClick={() => void remove()}>
              {tcol('remove')}
            </Button>
          </footer>
          {size && (
            <div className="col-size" role="status">
              <p>
                {tcol('sizeResult', {
                  tokens: size.tokens.toLocaleString(),
                  included: size.included,
                  total: draft.items.length,
                })}
              </p>
              {size.omitted.length > 0 && (
                <>
                  <p>{tcol('omitted')}</p>
                  <ul>
                    {size.omitted.map((o) => (
                      <li key={o.label}>
                        {o.label} — {o.reason}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** The "add an item" form: one kind at a time. */
function AddItem({
  files,
  docs,
  onAdd,
}: {
  files: string[];
  docs: DocSourceView[];
  onAdd: (item: CollectionItem) => void;
}) {
  const [type, setType] = useState<CollectionItemType>('file');
  const [path, setPath] = useState('');
  const [source, setSource] = useState('');
  const [pages, setPages] = useState<{ url: string; title?: string }[]>([]);
  const [page, setPage] = useState('');
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const listId = useId();
  const folders = useMemo(() => foldersOf(files), [files]);
  const known = useMemo(() => new Set(type === 'folder' ? folders : files), [type, folders, files]);
  const options = useMemo(() => {
    const q = path.trim().toLowerCase();
    const all = type === 'folder' ? folders : files;
    return (q ? all.filter((f) => f.toLowerCase().includes(q)) : all).slice(0, 50);
  }, [type, path, folders, files]);

  useEffect(() => {
    if (!source && docs[0]) setSource(docs[0].name);
  }, [docs, source]);
  useEffect(() => {
    setPages([]);
    setPage('');
    if (type !== 'docs' || !source) return;
    void api()
      .knowledge.docsPages(source)
      .then(setPages)
      .catch(() => setPages([]));
  }, [type, source]);

  const clean = cleanPath(path);
  const pathMissing = !!path.trim() && (!clean || !known.has(clean));
  const urlBad = type === 'link' && !!url.trim() && !/^https?:\/\/\S+$/i.test(url.trim());

  const candidate = (): CollectionItem | null => {
    switch (type) {
      case 'file':
      case 'folder':
        return clean && known.has(clean) ? { type, path: clean } : null;
      case 'docs':
        return cleanItem({ type, source, page: page || undefined, query: text });
      case 'note':
        return cleanItem({ type, text, title });
      case 'link':
        return cleanItem({ type, url, title });
    }
  };
  const item = candidate();
  const add = () => {
    if (!item) return;
    onAdd(item);
    setPath('');
    setText('');
    setTitle('');
    setUrl('');
    setPage('');
  };

  return (
    <div className="col-add">
      <SegmentedControl
        label={tcol('addWhat')}
        size="sm"
        value={type}
        onValueChange={(v) => {
          setType(v);
          setText('');
          setTitle('');
        }}
        options={(['file', 'folder', 'docs', 'note', 'link'] as const).map((v) => ({
          value: v,
          label: tcol(`type_${v}`),
          icon: <Icon name={TYPE_ICON[v]} size={13} />,
        }))}
      />
      {(type === 'file' || type === 'folder') && (
        <Field label={tcol('path')} error={pathMissing ? tcol('notInProject') : undefined}>
          <Input
            value={path}
            list={listId}
            placeholder={tcol(type === 'file' ? 'filePlaceholder' : 'folderPlaceholder')}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
        </Field>
      )}
      <datalist id={listId}>
        {(type === 'file' || type === 'folder') && options.map((f) => <option key={f} value={f} />)}
      </datalist>
      {type === 'docs' &&
        (docs.length ? (
          <>
            <Field label={tcol('docsSource')}>
              <Select
                value={source}
                onChange={(e) => setSource(e.target.value)}
                options={docs.map((d) => ({ value: d.name, label: d.name }))}
              />
            </Field>
            <Field label={tcol('docsPage')}>
              <Select
                value={page}
                onChange={(e) => setPage(e.target.value)}
                options={[
                  { value: '', label: tcol('docsBest') },
                  ...pages.map((p) => ({ value: p.url, label: p.title || p.url })),
                ]}
              />
            </Field>
            {!page && (
              <Field label={tcol('docsQuery')} hint={tcol('docsQueryHint')}>
                <Input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} />
              </Field>
            )}
          </>
        ) : (
          <p className="col-hint">{tcol('noDocs')}</p>
        ))}
      {type === 'note' && (
        <>
          <Field label={tcol('noteTitle')}>
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={tcol('noteText')}>
            <Textarea
              rows={3}
              maxLength={20_000}
              value={text}
              placeholder={tcol('notePlaceholder')}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
        </>
      )}
      {type === 'link' && (
        <>
          <Field label={tcol('url')} error={urlBad ? tcol('badUrl') : undefined}>
            <Input
              type="url"
              value={url}
              placeholder="https://"
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
          <Field label={tcol('linkTitle')}>
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </>
      )}
      <div>
        <Button
          variant="secondary"
          size="sm"
          start={<Icon name="plus" size={13} />}
          disabled={!item}
          onClick={add}
        >
          {tcol('add')}
        </Button>
      </div>
    </div>
  );
}
