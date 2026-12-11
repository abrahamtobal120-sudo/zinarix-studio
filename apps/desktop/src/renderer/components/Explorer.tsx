import { extensionsVersion, onExtensions } from '../extensions';
import { workspaceDiskPath } from '../diskPath';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { DirEntry, WorkspaceFolder } from '../../shared/api';
import { t } from '../i18n';
import { confirmDialog } from '../confirm';
import {
  api,
  askText,
  closeTab,
  getState,
  openFile,
  renamePath,
  setState,
  toast,
  useStore,
} from '../store';
import { errText } from '../errText';
import { fileIcon, folderIcon } from './icons';
import { Icon } from './Icon';
import { Outline } from './Outline';
import { Button, ContextMenu, IconButton, Panel, PanelState, Skeleton } from '../ui';
import type { MenuItem } from '../ui';
import { SearchView } from './Search';
import { isStudioFile } from './video/videoCommands';
import { openStudio } from './video/videoStore';
import { rowRange, scrollToRow } from '../virtualList';
import { targetRowHeight } from '../a11yPrefs';

/** Height of a .tree-row at 100 % text (03-layout.css): the tree only mounts the rows on screen.
 * F6.3.2: both grow with the Accessibility text size, so a row always fits its text. */
const ROW_BASE = 24;
/** Skeleton rows drawn while a folder is read for the first time (the root gets more). */
const SKELETON_ROOT = 6;
const SKELETON_DIR = 3;
/** Opens a video, audio or .zvproj of the project in Video Studio. */
const openInStudio = (path: string) =>
  void api()
    .video.workspacePath(path)
    .then((abs) => (abs ? openStudio(abs) : undefined));

/** Letters typed within this time form one search ("re" finds "readme.md"). */
const TYPEAHEAD_MS = 700;

/** `root`: the row of one folder of a multi-root window (0B.5). */
type FileRow = { e: DirEntry; depth: number; parent: string; root?: WorkspaceFolder };
type Row =
  | FileRow
  /** A folder that could not be read. */
  | { err: string; depth: number; dir: string }
  /** Placeholder row of a folder that is being read for the first time. */
  | { skel: number; depth: number; dir: string }
  /** The last create, rename or delete that failed, shown next to its row. */
  | { op: string; depth: number };

/** A failed operation: under the row `after` (a path), or at the top of the tree when null. */
type OpError = { after: string | null; depth: number; msg: string };

/**
 * Depth of the rows inside `dir`. With several folders (0B.5) every folder has a row of its
 * own at the top, so the first folder's entries go one level deeper; an added folder's paths
 * already start with their "@name" segment.
 */
const depthIn = (dir: string, extras: ReadonlySet<string>): number => {
  const segs = dir ? dir.split('/').length : 0;
  if (!extras.size) return segs;
  return extras.has(dir.split('/')[0]!) ? segs : segs + 1;
};

export function Explorer() {
  useSyncExternalStore(onExtensions, extensionsVersion);
  const workspace = useStore((s) => s.workspace);
  const ROW = useStore((s) => targetRowHeight(ROW_BASE, s.prefs));
  const root = workspace?.root;
  // 0B.5: the window's folders; more than one = a row per folder at the top of the tree.
  const folders = useMemo(() => workspace?.folders ?? [], [workspace?.folders]);
  const multi = folders.length > 1;
  const folderKey = folders.map((f) => f.prefix).join('\n');
  const extras = useMemo(
    () => new Set(folders.flatMap((f) => (f.prefix ? [f.prefix] : []))),
    [folders],
  );
  const depthOfChildren = (dir: string) => depthIn(dir, extras);
  const fsVersion = useStore((s) => s.fsVersion);
  const active = useStore((s) => s.active);
  // Search lives in the Explorer: sidebar 'search' is the Explorer with its search box open.
  const searching = useStore((s) => s.sidebar === 'search');
  const [searchActive, setSearchActive] = useState(false);
  const closeSearch = useCallback(() => {
    setSearchActive(false);
    setState({ sidebar: 'explorer' });
  }, []);
  const [children, setChildren] = useState<Record<string, DirEntry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set(['']));
  // The entry the context menu is about (null: the empty room of the explorer).
  const [menuEntry, setMenuEntry] = useState<DirEntry | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  // Folders that could not be read (permissions, gone...): shown as an error, not as empty.
  const [loadErr, setLoadErr] = useState<Record<string, string>>({});
  const [opErr, setOpErr] = useState<OpError | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  // What the tree shows: first row on screen and the height of the viewport.
  const [view, setView] = useState({ row: 0, height: 0 });
  // Row to focus once it is in the DOM (keyboard moves may land on a row that was not mounted).
  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (renaming === null) return;
    renameInput.current?.focus();
    renameInput.current?.select();
  }, [renaming]);
  useLayoutEffect(() => {
    const path = pendingFocus.current;
    if (path === null) return;
    const el = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
    if (!el) return;
    pendingFocus.current = null;
    el.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const el = treeRef.current;
    if (!el) return;
    const measure = () =>
      setView((v) => (v.height === el.clientHeight ? v : { ...v, height: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [workspace]);

  const load = useCallback(async (dir: string) => {
    try {
      const list = await api().workspace.readDir(dir);
      setChildren((c) => ({ ...c, [dir]: list }));
      setLoadErr((m) => {
        if (!(dir in m)) return m;
        const n = { ...m };
        delete n[dir];
        return n;
      });
    } catch (e) {
      setChildren((c) => ({ ...c, [dir]: [] }));
      setLoadErr((m) => ({ ...m, [dir]: errText(e) }));
    }
  }, []);

  // A new folder: the tree starts over. Only the root counts (the same folder announced again,
  // e.g. after a commit changes the branch, keeps what is open).
  useEffect(() => {
    setChildren({});
    setLoadErr({});
    setOpErr(null);
    setRenaming(null);
    setOpen(new Set(['']));
    if (root) void load('');
  }, [root, load]);

  // 0B.5: a folder added to the window shows up open; a removed one leaves the tree.
  const seenFolders = useRef<string>('');
  useEffect(() => {
    const now = folderKey.split('\n').filter(Boolean);
    const before = new Set(seenFolders.current.split('\n').filter(Boolean));
    seenFolders.current = folderKey;
    const added = now.filter((p) => !before.has(p));
    const gone = [...before].filter((p) => !now.includes(p));
    if (added.length) {
      setOpen((o) => new Set([...o, ...added]));
      for (const p of added) void load(p);
    }
    if (gone.length) {
      const drop = (k: string) => gone.some((g) => k === g || k.startsWith(`${g}/`));
      setChildren((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !drop(k))));
      setOpen((o) => new Set([...o].filter((k) => !drop(k))));
    }
  }, [folderKey, load]);

  // Re-read every expanded folder when the file system changes (not when folders are toggled).
  const reloadOpen = useEffectEvent(() => {
    if (!workspace) return;
    for (const dir of open) void load(dir);
  });
  useEffect(() => {
    reloadOpen();
  }, [fsVersion]);

  // Rows in screen order (the tree is flat in the DOM; nesting is told with aria-level). Only
  // a change in the folders' content or in which are open walks the tree again: scrolling just
  // moves the visible range.
  const { rows, items, itemIndex } = useMemo(() => {
    const rows: Row[] = [];
    const walk = (dir: string, depth: number) => {
      const err = loadErr[dir];
      if (err !== undefined) {
        rows.push({ err, depth, dir });
        return;
      }
      const list = children[dir];
      // First read of this folder: placeholder rows instead of a gap.
      if (!list) {
        const n = dir ? SKELETON_DIR : SKELETON_ROOT;
        for (let skel = 0; skel < n; skel++) rows.push({ skel, depth, dir });
        return;
      }
      for (const e of list) {
        rows.push({ e, depth, parent: dir });
        if (opErr?.after === e.path) rows.push({ op: opErr.msg, depth: opErr.depth });
        if (e.dir && open.has(e.path)) walk(e.path, depth + 1);
      }
    };
    if (opErr && opErr.after === null) rows.push({ op: opErr.msg, depth: 0 });
    if (folders.length > 1) {
      // 0B.5: one row per folder (its path is "" for the first one, "@name" for the others).
      for (const f of folders) {
        rows.push({
          e: { name: f.name, path: f.prefix, dir: true },
          depth: 0,
          parent: '',
          root: f,
        });
        if (opErr?.after === f.prefix && f.prefix) rows.push({ op: opErr.msg, depth: opErr.depth });
        if (open.has(f.prefix)) walk(f.prefix, 1);
      }
    } else walk('', 0);
    const items = rows.filter((r): r is FileRow => 'e' in r);
    return { rows, items, itemIndex: new Map(items.map((r, i) => [r.e.path, i])) };
  }, [children, open, loadErr, opErr, folders]);

  if (!workspace) {
    return (
      <PanelState
        kind="empty"
        icon={<Icon name="folder" size={20} />}
        title={t('noFolder')}
        hint={t('dropHint')}
        action={
          <Button variant="primary" onClick={() => void api().workspace.openDialog()}>
            {t('openFolder')}
          </Button>
        }
      />
    );
  }

  const toggle = (dir: string) => {
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(dir)) n.delete(dir);
      else {
        n.add(dir);
        void load(dir);
      }
      return n;
    });
  };

  const parentOf = (e: DirEntry | null) =>
    e ? (e.dir ? e.path : e.path.split('/').slice(0, -1).join('/')) : '';
  const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
  const refreshDir = (dir: string) => void load(dir);

  const create = async (kind: 'file' | 'dir', target: DirEntry | null) => {
    const name = (
      await askText(`${t(kind === 'file' ? 'newFile' : 'newFolder')} — ${t('namePrompt')}`)
    )?.trim();
    if (!name) return;
    const dir = parentOf(target);
    const path = join(dir, name);
    setOpErr(null);
    try {
      if (kind === 'file') {
        await api().workspace.createFile(path);
        await openFile(path);
      } else await api().workspace.createDir(path);
      setOpen((o) => new Set(o).add(dir));
      refreshDir(dir);
    } catch (e) {
      const err = errText(e);
      toast(err);
      // Under the folder it was meant for (the top of the tree for the project root).
      setOpErr({
        after: dir || null,
        depth: depthOfChildren(dir),
        msg: t('explorerCreateError', { name, err }),
      });
    }
  };

  const startRename = (entry: DirEntry) => {
    focusRow(entry.path);
    setSelected(entry.path);
    setOpErr(null);
    setRenaming(entry.path);
  };

  const rename = async (entry: DirEntry, value: string) => {
    setRenaming(null);
    pendingFocus.current = entry.path;
    const name = value.trim();
    if (!name || name === entry.name) return;
    const dir = entry.path.split('/').slice(0, -1).join('/');
    const to = join(dir, name);
    setOpErr(null);
    try {
      if (name === '.' || name === '..' || /[\\/]/.test(name))
        throw new Error(t('explorerInvalidName'));
      await api().workspace.rename(entry.path, to);
      const rebase = (path: string) =>
        path === entry.path || path.startsWith(`${entry.path}/`)
          ? to + path.slice(entry.path.length)
          : path;
      setOpen((paths) => new Set([...paths].map(rebase)));
      for (const path of open) {
        const next = rebase(path);
        if (next !== path) void load(next);
      }
      setSelected((path) => (path === null ? null : rebase(path)));
      setFocused((path) => (path === null ? null : rebase(path)));
      if (document.activeElement?.getAttribute('data-path') === entry.path)
        pendingFocus.current = to;
      void renamePath(entry.path, to);
      refreshDir(dir);
    } catch (e) {
      const err = errText(e);
      toast(err);
      setOpErr({
        after: entry.path,
        depth: depthOfChildren(dir),
        msg: t('explorerRenameError', { name: entry.name, err }),
      });
    }
  };

  /** The path of an entry to the clipboard: inside the project, or the full one on disk. */
  const copyPath = (entry: DirEntry, relative: boolean) => {
    void navigator.clipboard
      .writeText(relative ? entry.path : workspaceDiskPath(workspace, entry.path))
      .then(
        () => toast(t('copied')),
        () => {},
      );
  };

  const remove = async (entry: DirEntry) => {
    if (!(await confirmDialog(t('confirmDelete', { name: entry.name }), { danger: true }))) return;
    const dir = entry.path.split('/').slice(0, -1).join('/');
    setOpErr(null);
    try {
      await api().workspace.trash(entry.path);
      for (const tab of getState().tabs)
        if (tab.path === entry.path || tab.path.startsWith(`${entry.path}/`))
          await closeTab(tab.path);
      refreshDir(dir);
    } catch (e) {
      const err = errText(e);
      toast(err);
      setOpErr({
        after: entry.path,
        depth: depthOfChildren(dir),
        msg: t('explorerDeleteError', { name: entry.name, err }),
      });
    }
  };

  /** The folder row an entry is, in a multi-root window (null: an ordinary entry). */
  const folderOf = (entry: DirEntry | null) =>
    multi && entry?.dir ? (folders.find((f) => f.prefix === entry.path) ?? null) : null;

  const removeFolder = async (f: WorkspaceFolder) => {
    if (!(await confirmDialog(t('wsRemoveFolderConfirm', { name: f.name })))) return;
    try {
      for (const tab of getState().tabs)
        if (tab.path.startsWith(`${f.prefix}/`)) await closeTab(tab.path);
      await api().workspace.removeFolder(f.name);
    } catch (e) {
      toast(errText(e));
    }
  };

  const addFolder = () =>
    void api()
      .workspace.addFolder()
      .catch((e: unknown) => toast(errText(e)));

  const menuItems = (entry: DirEntry | null): MenuItem[] => {
    const f = folderOf(entry);
    if (f)
      return [
        { label: t('newFile'), onSelect: () => void create('file', entry) },
        { label: t('newFolder'), onSelect: () => void create('dir', entry) },
        { separator: true },
        { label: t('copyPath'), onSelect: () => copyPath(entry!, false) },
        { label: t('revealInFolder'), onSelect: () => void api().workspace.reveal(entry!.path) },
        { separator: true },
        { label: `${t('wsAddFolder')}…`, onSelect: addFolder },
        ...(f.prefix ? [{ label: t('wsRemoveFolder'), onSelect: () => void removeFolder(f) }] : []),
      ];
    return entryMenu(entry);
  };

  const entryMenu = (entry: DirEntry | null): MenuItem[] => [
    { label: t('newFile'), onSelect: () => void create('file', entry) },
    { label: t('newFolder'), onSelect: () => void create('dir', entry) },
    ...(entry
      ? ([
          { separator: true },
          { label: t('rename'), shortcut: 'F2', onSelect: () => startRename(entry) },
          { label: t('delete'), danger: true, onSelect: () => void remove(entry) },
          { separator: true },
          { label: t('copyPath'), onSelect: () => copyPath(entry, false) },
          { label: t('copyRelPath'), onSelect: () => copyPath(entry, true) },
          {
            label: t('revealInFolder'),
            onSelect: () => void api().workspace.reveal(entry.path),
          },
        ] satisfies MenuItem[])
      : ([
          { separator: true },
          { label: `${t('wsAddFolder')}…`, onSelect: addFolder },
        ] satisfies MenuItem[])),
  ];

  // Roving tabindex: only one row is in the Tab order.
  const current =
    items.find((r) => r.e.path === focused) ?? items.find((r) => r.e.path === selected) ?? items[0];

  const range = rowRange(view.row * ROW, view.height, ROW, rows.length);

  const focusRow = (path: string) => {
    const el = treeRef.current;
    const at = rows.findIndex((r) => 'e' in r && r.e.path === path);
    if (el && at >= 0) {
      const top = scrollToRow(at, el.scrollTop, el.clientHeight, ROW);
      if (top !== null) el.scrollTop = top;
    }
    setFocused(path);
    const row = el?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
    if (row) row.focus({ preventScroll: true });
    // Not in the DOM yet (it was off screen): focused after the next render.
    else pendingFocus.current = path;
  };
  const activate = (e: DirEntry) => {
    setSelected(e.path);
    if (e.dir) toggle(e.path);
    else void openFile(e.path);
  };

  /**
   * Type-ahead: letters move the focus to the next row whose name starts with them. Typing the
   * same letter again goes on to the next row with that letter.
   */
  const typeAhead = (key: string, i: number) => {
    const now = Date.now();
    const text = (now - typed.current.at < TYPEAHEAD_MS ? typed.current.text : '') + key;
    typed.current = { text, at: now };
    const same = [...text].every((c) => c === text[0]);
    const query = same ? text[0]! : text;
    // A new search starts after the current row; a longer one may stay on it.
    const start = same ? i + 1 : i;
    for (let n = 0; n < items.length; n++) {
      const r = items[(start + n) % items.length]!;
      if (r.e.name.toLowerCase().startsWith(query)) {
        focusRow(r.e.path);
        return;
      }
    }
  };

  const onRowKey = (k: React.KeyboardEvent<HTMLElement>, e: DirEntry, i: number) => {
    const go = (j: number) => {
      const r = items[Math.max(0, Math.min(items.length - 1, j))];
      if (r) focusRow(r.e.path);
    };
    switch (k.key) {
      case 'ArrowDown':
        go(i + 1);
        break;
      case 'ArrowUp':
        go(i - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(items.length - 1);
        break;
      case 'ArrowRight':
        if (!e.dir) return;
        if (!open.has(e.path)) toggle(e.path);
        else if (items[i + 1]?.parent === e.path) go(i + 1);
        break;
      case 'ArrowLeft': {
        const row = items[i];
        const parent = row?.parent ?? '';
        if (e.dir && open.has(e.path)) toggle(e.path);
        // With several folders the first folder's top entries go up to its row ("").
        else if (!row?.root && (parent || multi)) focusRow(parent);
        break;
      }
      case 'Enter':
        // F6.5.2: like the double-click, a video, audio or .zvproj opens in Video Studio.
        if (!e.dir && isStudioFile(e.path)) openInStudio(e.path);
        else activate(e);
        break;
      case 'F2':
        if (!folderOf(e)) startRename(e);
        break;
      case 'Delete':
        if (!folderOf(e)) void remove(e);
        break;
      default: {
        // Shift+F10 and the menu key go on to the ContextMenu around the explorer.
        if (k.key.length !== 1 || k.ctrlKey || k.altKey || k.metaKey) return;
        // Space only counts inside a search that already started ("mi archivo").
        if (k.key === ' ' && !(Date.now() - typed.current.at < TYPEAHEAD_MS)) return;
        typeAhead(k.key.toLowerCase(), i);
      }
    }
    k.preventDefault();
    k.stopPropagation();
  };

  const indent = (depth: number) => ({ paddingLeft: 8 + depth * 12 });

  const renderRows = () =>
    rows.map((r, at) => {
      // Off screen rows are not mounted, except the one in the Tab order (it keeps the focus).
      if ((at < range.start || at >= range.end) && r !== current) return null;
      if ('skel' in r)
        return (
          <div
            key={`skel:${r.dir}:${r.skel}`}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-disabled="true"
            aria-selected={false}
            aria-busy="true"
            // Only the first one is read ("Loading…"); the rest are drawing.
            aria-hidden={r.skel > 0 || undefined}
            className="tree-row tree-skeleton"
            style={{ top: at * ROW, ...indent(r.depth) }}
          >
            <span className="twisty" />
            <Skeleton
              className="tree-skeleton-bar"
              width={`${45 + ((r.skel * 23) % 40)}%`}
              radius="var(--radius-xs)"
            />
            {r.skel === 0 && <span className="ui-sr-only">{t('explorerLoading')}</span>}
          </div>
        );
      if ('op' in r)
        return (
          <div
            key="op-error"
            role="treeitem"
            aria-level={r.depth + 1}
            // Not aria-disabled: that would disable its button too.
            aria-selected={false}
            className="tree-row tree-error"
            style={{ top: at * ROW, ...indent(r.depth) }}
            title={r.op}
          >
            <span className="twisty" />
            <Icon name="warning" size={13} />
            <span className="tree-label">{r.op}</span>
            <IconButton
              size="sm"
              aria-label={t('explorerDismissError')}
              icon={<Icon name="x" size={12} />}
              onClick={() => setOpErr(null)}
            />
          </div>
        );
      if ('err' in r)
        return (
          <div
            key={`err:${r.dir}`}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-selected={false}
            className="tree-row tree-error"
            style={{ top: at * ROW, ...indent(r.depth) }}
            title={r.err}
          >
            <span className="twisty" />
            <Icon name="warning" size={13} />
            <span className="tree-label">{t('explorerReadError', { err: r.err })}</span>
            <Button size="sm" variant="ghost" onClick={() => void load(r.dir)}>
              {t('uxRetry')}
            </Button>
          </div>
        );
      const { e, depth } = r;
      const i = itemIndex.get(e.path) ?? 0;
      const rootRow = r.root;
      return (
        <div
          key={e.path}
          data-path={e.path}
          role="treeitem"
          aria-level={depth + 1}
          aria-expanded={e.dir ? open.has(e.path) : undefined}
          aria-selected={e.path === selected}
          className={`tree-row ${rootRow ? 'tree-root' : ''} ${e.path === active ? 'active' : ''} ${e.path === selected ? 'selected' : ''}`}
          style={{ top: at * ROW, ...indent(depth) }}
          title={rootRow ? rootRow.path : e.path}
          data-folder={rootRow ? rootRow.name : undefined}
          tabIndex={r === current ? 0 : -1}
          onFocus={() => setFocused(e.path)}
          onClick={() => activate(e)}
          onDoubleClick={() => {
            // Video, audio and .zvproj files open in Video Studio.
            if (!e.dir && isStudioFile(e.path)) openInStudio(e.path);
          }}
          onKeyDown={(k) => onRowKey(k, e, i)}
        >
          <span className={`twisty ${open.has(e.path) ? 'open' : ''}`}>
            {e.dir && <Icon name="chevron" size={12} />}
          </span>
          <span className="file-icon">
            {e.dir ? folderIcon(e.name, open.has(e.path)) : fileIcon(e.name)}
          </span>
          {renaming === e.path ? (
            <input
              ref={renameInput}
              className="tree-rename"
              aria-label={t('rename')}
              defaultValue={e.name}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onBlur={() => setRenaming(null)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void rename(e, event.currentTarget.value);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  pendingFocus.current = e.path;
                  setRenaming(null);
                }
              }}
            />
          ) : (
            <span className="tree-label">{e.name}</span>
          )}
        </div>
      );
    });

  // Which entry the menu is about: the row under the pointer (or the focused one, for Shift+F10
  // and the menu key, which ContextMenu turns into a contextmenu event on it).
  const pickMenuEntry = (ev: React.MouseEvent<HTMLElement>) => {
    const path = (ev.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path;
    const at = path === undefined ? undefined : itemIndex.get(path);
    const entry = at === undefined ? null : (items[at]?.e ?? null);
    setMenuEntry(entry);
    if (entry) setSelected(entry.path);
  };

  return (
    <ContextMenu items={menuItems(menuEntry)} label={menuEntry?.name ?? workspace.name}>
      <div className="explorer" onContextMenuCapture={pickMenuEntry}>
        <Panel
          className="explorer-panel"
          title={workspace.name}
          actions={
            <>
              <IconButton
                size="sm"
                aria-label={t('searchFiles')}
                shortcut="Ctrl+Shift+F"
                icon={<Icon name="search" size={15} />}
                pressed={searching}
                onClick={() => (searching ? closeSearch() : setState({ sidebar: 'search' }))}
              />
              <IconButton
                size="sm"
                aria-label={t('newFile')}
                icon={<Icon name="filePlus" size={15} />}
                onClick={() => void create('file', null)}
              />
              <IconButton
                size="sm"
                aria-label={t('newFolder')}
                icon={<Icon name="folderPlus" size={15} />}
                onClick={() => void create('dir', null)}
              />
              <IconButton
                size="sm"
                aria-label={`${t('wsAddFolder')}…`}
                icon={<Icon name="plus" size={15} />}
                onClick={addFolder}
              />
              <IconButton
                size="sm"
                aria-label={t('refresh')}
                icon={<Icon name="refresh" size={15} />}
                onClick={() => open.forEach((d) => void load(d))}
              />
            </>
          }
        >
          {searching && <SearchView embedded onActive={setSearchActive} onClose={closeSearch} />}
          <div
            className="tree"
            role="tree"
            aria-label={workspace.name}
            aria-busy={!children[''] || undefined}
            ref={treeRef}
            hidden={searching && searchActive}
            onScroll={(ev) => {
              const row = Math.floor(ev.currentTarget.scrollTop / ROW);
              setView((v) => (v.row === row ? v : { ...v, row }));
            }}
          >
            <div className="tree-rows" role="none" style={{ height: rows.length * ROW }}>
              {renderRows()}
            </div>
          </div>
          <Outline />
        </Panel>
      </div>
    </ContextMenu>
  );
}
