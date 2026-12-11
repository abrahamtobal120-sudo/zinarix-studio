import { extensionEditorOptions, extensionsVersion, onExtensions } from '../extensions';
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { Prefs } from '../../shared/api';
import { attachDictationAction } from './chat/EditorDictation';
import { scaledFontSize } from '../a11yPrefs';
import { attachDebugToEditor } from '../debug';
import { attachGitGutter } from '../gitGutter';
import {
  type EditorGrid,
  type EditorGroup,
  MAIN_GROUP,
  type SplitDir,
  gridColumnSizes,
  gridEven,
  gridResizeColumns,
  gridResizeRows,
  resizePair,
} from '../editorSplit';
import { attachInlineReview } from '../inlineReview';
import { t } from '../i18n';
import { monaco } from '../monaco';
import {
  activateSide,
  attachSideEditor,
  canOpenInGroup,
  closeSide,
  closeSideTab,
  dropTab,
  focusEditorGroup,
  getDoc,
  getState,
  moveSideTab,
  setEditorGrid,
  setState,
  splitEditor,
  useStore,
} from '../store';
import { monacoTheme } from '../themes';
import { Icon } from './Icon';
import { IconButton, Tabs } from '../ui';

export function prefOptions(p: Prefs): monaco.editor.IEditorOptions {
  return {
    // Rediseño F6.3.1: the editor's size times the text size of Accessibility.
    fontSize: scaledFontSize(p.fontSize, p),
    fontFamily: p.fontFamily,
    wordWrap: p.wordWrap ? 'on' : 'off',
    minimap: { enabled: p.minimap },
    lineNumbers: p.lineNumbers ? 'on' : 'off',
    inlineSuggest: { enabled: true, mode: 'subwordSmart' },
  };
}

// ---------------- dragging a tab to another group (0B.1) ----------------

/** Where a dragged tab would land: a group's tab bar (at `index`), its middle or an edge. */
interface DropTarget {
  to: number;
  index?: number;
  dir?: SplitDir;
  /** The element that shows where it lands. */
  el: HTMLElement;
  zone: 'tabs' | 'center' | 'right' | 'down';
}

/** Share of a group's width / height near its right / bottom edge that makes a new group. */
const EDGE = 0.3;

function dropTarget(from: number, path: string, x: number, y: number): DropTarget | null {
  if (!canOpenInGroup(path)) return null;
  const hit = document.elementFromPoint(x, y);
  const group = hit?.closest<HTMLElement>('[data-editor-group]');
  const part = hit?.closest<HTMLElement>('[data-group-part]');
  if (!group || !part || !group.contains(part)) return null;
  const to = Number(group.dataset.editorGroup);
  if (!Number.isInteger(to)) return null;
  if (part.dataset.groupPart === 'tabs') {
    // Inside its own bar the tab just reorders.
    if (to === from) return null;
    const index = [...part.querySelectorAll('.ui-tab')].filter((tab) => {
      const r = tab.getBoundingClientRect();
      return r.left + r.width / 2 < x;
    }).length;
    return { to, index, el: part, zone: 'tabs' };
  }
  const r = part.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  const rx = (x - r.left) / r.width;
  const ry = (y - r.top) / r.height;
  // The main group is never split down: its right edge is the only one.
  if (rx > 1 - EDGE) return { to, dir: 'right', el: part, zone: 'right' };
  if (to !== MAIN_GROUP && ry > 1 - EDGE) return { to, dir: 'down', el: part, zone: 'down' };
  if (to === from) return null;
  return { to, el: part, zone: 'center' };
}

let marked: HTMLElement | null = null;
function mark(target: DropTarget | null): void {
  if (marked && marked !== target?.el) marked.removeAttribute('data-drop');
  marked = target?.el ?? null;
  marked?.setAttribute('data-drop', target!.zone);
}

/** The `onDragOutside` of a group's tab bar: shows where the tab lands and moves it there. */
export function tabDragOutside(from: number) {
  return (path: string, x: number, y: number, phase: 'move' | 'drop' | 'end'): boolean => {
    if (phase === 'end') {
      mark(null);
      return false;
    }
    const target = dropTarget(from, path, x, y);
    if (phase === 'move') {
      mark(target);
      return !!target;
    }
    mark(null);
    return !!target && dropTab(path, from, target.to, { index: target.index, dir: target.dir });
  };
}

// ---------------- dividers ----------------

/** Rows (or columns) of flex weights and the elements that draw them, for one divider. */
interface Divider {
  /** Items of the row the divider sits in, in order. */
  items: () => HTMLElement[];
  /** Index of the item before the divider. */
  index: number;
  vertical: boolean;
  sizes: () => number[];
  apply: (sizes: number[]) => void;
}

function Handle({ divider, label }: { divider: Divider; label: string }) {
  const pair = () => {
    const els = divider.items();
    const a = els[divider.index]?.getBoundingClientRect();
    const b = els[divider.index + 1]?.getBoundingClientRect();
    if (!a || !b) return null;
    return divider.vertical
      ? { start: a.left, span: b.right - a.left }
      : { start: a.top, span: b.bottom - a.top };
  };
  const moveTo = (pos: number) => {
    const p = pair();
    if (p) divider.apply(resizePair(divider.sizes(), divider.index, pos, p.start, p.span));
  };
  const sizes = divider.sizes();
  const a = sizes[divider.index] ?? 1;
  const b = sizes[divider.index + 1] ?? 1;
  const now = Math.round((a / (a + b)) * 100);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const back = divider.vertical ? 'ArrowLeft' : 'ArrowUp';
    const fwd = divider.vertical ? 'ArrowRight' : 'ArrowDown';
    const step = e.key === back ? -0.05 : e.key === fwd ? 0.05 : 0;
    const grid = getState().split;
    if ((e.key === 'Home' || e.key === 'Enter') && grid) setEditorGrid(gridEven(grid));
    else if (step) {
      const p = pair();
      if (!p) return;
      moveTo(p.start + p.span * (a / (a + b) + step));
    } else return;
    e.preventDefault();
  };
  return (
    <div
      className={`editor-split-handle ${divider.vertical ? 'is-col' : 'is-row'}`}
      role="separator"
      aria-orientation={divider.vertical ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
      title={label}
      tabIndex={0}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('dragging');
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        moveTo(divider.vertical ? e.clientX : e.clientY);
      }}
      onPointerUp={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        e.currentTarget.classList.remove('dragging');
      }}
      onDoubleClick={() => {
        const grid = getState().split;
        if (grid) setEditorGrid(gridEven(grid));
      }}
      onKeyDown={onKey}
    />
  );
}

/** The items of the editor row: the main editor and each column, in order. */
const rowItems = (el: HTMLElement | null): HTMLElement[] =>
  el?.parentElement
    ? [...el.parentElement.querySelectorAll<HTMLElement>(':scope > [data-grid-item]')]
    : [];

// ---------------- the groups ----------------

/**
 * B1 / 0B.1: the side editor groups, drawn as columns after the main editor in the same row.
 * Each column has one or more groups stacked; dividers between them change their sizes.
 */
export function SideGroups({ grid }: { grid: EditorGrid }) {
  const focus = useStore((s) => s.editorFocus);
  return (
    <>
      {grid.columns.map((col, c) => (
        <Column
          key={col.groups[0]!.id}
          grid={grid}
          col={c}
          focus={focus}
          // Groups are numbered as they are read, the main one being 1.
          first={2 + grid.columns.slice(0, c).reduce((n, x) => n + x.groups.length, 0)}
        />
      ))}
    </>
  );
}

function Column({
  grid,
  col,
  focus,
  first,
}: {
  grid: EditorGrid;
  col: number;
  focus: number;
  first: number;
}) {
  const column = grid.columns[col]!;
  const ref = useRef<HTMLDivElement>(null);
  const colDivider: Divider = {
    items: () => rowItems(ref.current),
    index: col,
    vertical: true,
    sizes: () => {
      const g = getState().split;
      return g ? gridColumnSizes(g) : [];
    },
    apply: (sizes) => {
      const g = getState().split;
      if (g) setEditorGrid(gridResizeColumns(g, sizes));
    },
  };
  return (
    <div
      className="editor-col"
      ref={ref}
      data-grid-item={col + 1}
      style={{ flexGrow: column.size }}
    >
      <Handle divider={colDivider} label={t('editorSplitResize')} />
      {column.groups.map((group, row) => (
        <SideEditor
          key={group.id}
          group={group}
          n={first + row}
          focused={focus === group.id}
          divider={
            row === 0
              ? null
              : {
                  items: () => [
                    ...(ref.current?.querySelectorAll<HTMLElement>(':scope > .editor-side') ?? []),
                  ],
                  index: row - 1,
                  vertical: false,
                  sizes: () => getState().split?.columns[col]?.groups.map((g) => g.size) ?? [],
                  apply: (sizes) => {
                    const g = getState().split;
                    if (g) setEditorGrid(gridResizeRows(g, col, sizes));
                  },
                }
          }
        />
      ))}
    </div>
  );
}

/**
 * One side group: its own tabs and Monaco editor. It shows documents that are open in the
 * main group too (same model, so every view stays in sync), each with its own scroll and
 * cursor here.
 */
function SideEditor({
  group,
  n,
  focused,
  divider,
}: {
  group: EditorGroup;
  n: number;
  focused: boolean;
  divider: Divider | null;
}) {
  const id = group.id;
  const prefs = useStore((s) => s.prefs);
  const extVersion = useSyncExternalStore(onExtensions, extensionsVersion);
  const tabs = useStore((s) => s.tabs);
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  /** Scroll and cursor of each file in this group (the main group keeps its own). */
  const views = useRef(new Map<string, monaco.editor.ICodeEditorViewState | null>());
  const shown = useRef<string | null>(null);
  const panel = `editor-side-tabpanel-${id}`;

  useEffect(() => {
    if (!host.current) return;
    const ed = monaco.editor.create(host.current, {
      model: null,
      ...prefOptions(getState().prefs),
      automaticLayout: true,
      theme: monacoTheme(getState().settings.theme),
      fontLigatures: true,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      stickyScroll: { enabled: true },
      scrollBeyondLastLine: false,
      padding: { top: 6 },
      glyphMargin: true,
    });
    const dbg = attachDebugToEditor(ed);
    const gitMarks = attachGitGutter(ed);
    // C4: an AI edit asked from this group is reviewed here, with the same keys.
    const aiReview = attachInlineReview(ed);
    // 3.1b: "Dictar comentario" in the right-click menu.
    const dictate = attachDictationAction(ed);
    editorRef.current = ed;
    attachSideEditor(id, ed);
    const subs = [
      ed.onDidFocusEditorText(() => focusEditorGroup(id)),
      ed.onDidChangeCursorPosition((e) => {
        if (getState().editorFocus === id)
          setState({ cursor: { line: e.position.lineNumber, column: e.position.column } });
      }),
    ];
    return () => {
      for (const s of subs) s.dispose();
      dbg.dispose();
      gitMarks.dispose();
      aiReview.dispose();
      dictate.dispose();
      attachSideEditor(id, null);
      editorRef.current = null;
      ed.dispose();
    };
  }, [id]);

  useEffect(() => {
    editorRef.current?.updateOptions(prefOptions(prefs));
    const model = editorRef.current?.getModel();
    if (model) model.updateOptions(extensionEditorOptions(model, prefs.tabSize));
  }, [prefs, extVersion]);

  useEffect(() => {
    const ed = editorRef.current;
    if (!ed) return;
    if (shown.current && shown.current !== group.active)
      views.current.set(shown.current, ed.saveViewState());
    const doc = getDoc(group.active);
    if (doc) doc.model.updateOptions(extensionEditorOptions(doc.model, getState().prefs.tabSize));
    if (ed.getModel() !== (doc?.model ?? null)) {
      ed.setModel(doc?.model ?? null);
      const view = views.current.get(group.active);
      if (view) ed.restoreViewState(view);
    }
    shown.current = group.active;
    for (const p of views.current.keys()) if (!group.paths.includes(p)) views.current.delete(p);
    if (doc && getState().editorFocus === id) ed.focus();
  }, [group.active, group.paths, id]);

  return (
    <div
      className={`editor-side${focused ? ' focused' : ''}`}
      data-editor-group={id}
      style={{ flexGrow: group.size }}
      onMouseDownCapture={() => focusEditorGroup(id)}
    >
      {divider && <Handle divider={divider} label={t('editorSplitResizeRow')} />}
      <div className="editor-tabbar" data-group-part="tabs">
        <div className="editor-tabs">
          <Tabs
            label={t('editorGroupN', { n })}
            items={group.paths.map((path) => {
              const tab = tabs.find((x) => x.path === path);
              return {
                value: path,
                label: tab?.name ?? path.split('/').pop() ?? path,
                title: path,
                dirty: tab?.dirty,
                closable: true,
              };
            })}
            value={group.active}
            onValueChange={(path) => activateSide(id, path)}
            onClose={(path) => closeSideTab(id, path)}
            onReorder={(path, index) => moveSideTab(id, path, index)}
            onDragOutside={tabDragOutside(id)}
            overflow="menu"
            activationMode="manual"
            panelId={panel}
            closeLabel={t('close')}
            moreLabel={t('edTabsMore')}
            dirtyLabel={t('edTabUnsaved')}
          />
        </div>
        <IconButton
          size="sm"
          aria-label={t('editorSplitRight')}
          icon={<Icon name="columns" size={14} />}
          onClick={() => splitEditor('right', group.active, id)}
        />
        <IconButton
          size="sm"
          aria-label={t('editorSplitDown')}
          icon={<Icon name="rows" size={14} />}
          onClick={() => splitEditor('down', group.active, id)}
        />
        <IconButton
          size="sm"
          aria-label={t('editorCloseGroup')}
          icon={<Icon name="x" size={14} />}
          onClick={() => closeSide(id)}
        />
      </div>
      <div
        className="editor-host"
        ref={host}
        id={panel}
        data-group-part="body"
        role="tabpanel"
        aria-label={tabs.find((x) => x.path === group.active)?.name}
      />
    </div>
  );
}
