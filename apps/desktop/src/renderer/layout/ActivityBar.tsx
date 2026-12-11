import { useLayoutEffect, useRef, useState } from 'react';
import type { DragEvent, FocusEvent, KeyboardEvent } from 'react';
import { commands } from '../commands';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { getProfile, movePinned, setPinned, togglePinned, usePinned, MAX_PINNED } from '../profile';
import { ContextMenu, IconButton } from '../ui';
import type { MenuItem } from '../ui';
import { useBarItems, type BarItem } from './useBarItems';

/** Buttons that are always in the bar: they cannot be pinned, unpinned or moved. */
const FIXED = new Set([
  'explorer',
  'git',
  'run',
  'debug',
  'chat',
  'terminal',
  'more',
  'maximize',
  'settings',
]);
/** Drag type of a pinned button being reordered (files dropped on the window use "Files"). */
const DRAG_TYPE = 'application/x-zinarix-pin';

/**
 * Left bar, kept short: code (files, git, run, debug) · chat and terminal · "Más" (plus whatever
 * from it is open right now, so it can be closed from the bar) · and settings at the bottom.
 * Tests, the watcher, automations, design, video, 3D, Vercel, Supabase,
 * Google Cloud, mail, WhatsApp, the browser, security, usage, providers, the playground and
 * the palette live in "Más". Only the side panel being shown gets the accent (icon + marker,
 * no background); toggles (chat, terminal...) only get a brighter icon.
 *
 * Keyboard: a vertical toolbar, one Tab stop; ↑/↓, Home and End move between buttons and
 * Alt+↑/↓ reorders a pinned one. Pinned buttons also reorder by dragging, and each movable
 * button has a context menu (pin, unpin, move up, move down).
 */
export function ActivityBar() {
  const { items, sidebar, browserActive, whatsappActive } = useBarItems();
  // Panels the first-run questionnaire picked for this person (or pinned later): always in the bar.
  const pinnedKeys = usePinned();
  const pinned = pinnedKeys.flatMap((k) => {
    const it = (items as Record<string, BarItem | undefined>)[k];
    return it ? [it] : [];
  });
  const listRef = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // A pinned button that just moved gets the focus back (moving a node in the DOM drops it).
  const refocus = useRef<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  useLayoutEffect(() => {
    const key = refocus.current;
    if (!key) return;
    refocus.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-bar-key="${key}"]`)?.focus();
  });
  // The browser and WhatsApp are native views drawn above the page: over them the custom
  // tooltip would be hidden, so the system one is used instead.
  const nativeOver = (browserActive || whatsappActive) && !sidebar;
  // Shortcut of each button (with the user's own ones from Settings), shown in its tooltip.
  const keysById = new Map(commands().flatMap((c) => (c.keys ? [[c.id, c.keys] as const] : [])));
  const keysOf = (key: string) =>
    keysById.get(`view.${key}`) ?? keysById.get(`app.${key}`) ?? keysById.get(key);
  const canPin = getProfile() !== null;
  const move = (key: string, delta: number) => {
    const from = pinnedKeys.indexOf(key);
    if (from < 0) return;
    const to = from + delta;
    if (to < 0 || to >= pinnedKeys.length) return;
    refocus.current = key;
    setPinned(movePinned(pinnedKeys, key, to));
  };
  const menuOf = (it: BarItem): MenuItem[] => {
    const isPinned = pinnedKeys.includes(it.key);
    const at = pinnedKeys.indexOf(it.key);
    const list: MenuItem[] = [
      {
        label: isPinned ? t('abUnpin') : t('abPin'),
        disabled: !canPin || (!isPinned && pinnedKeys.length >= MAX_PINNED),
        onSelect: () => setPinned(togglePinned(pinnedKeys, it.key)),
      },
    ];
    if (isPinned)
      list.push(
        { type: 'separator' },
        { label: t('abMoveUp'), disabled: at <= 0, onSelect: () => move(it.key, -1) },
        {
          label: t('abMoveDown'),
          disabled: at >= pinnedKeys.length - 1,
          onSelect: () => move(it.key, 1),
        },
      );
    return list;
  };
  const dragProps = (it: BarItem) =>
    pinnedKeys.includes(it.key)
      ? {
          draggable: true,
          onDragStart: (e: DragEvent<HTMLButtonElement>) => {
            e.dataTransfer.setData(DRAG_TYPE, it.key);
            e.dataTransfer.effectAllowed = 'move';
            setDragKey(it.key);
          },
          onDragEnd: () => setDragKey(null),
          onDragOver: (e: DragEvent<HTMLButtonElement>) => {
            if (!dragKey || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          },
          onDrop: (e: DragEvent<HTMLButtonElement>) => {
            const key = e.dataTransfer.getData(DRAG_TYPE) || dragKey;
            setDragKey(null);
            if (!key || key === it.key) return;
            e.preventDefault();
            e.stopPropagation();
            setPinned(movePinned(pinnedKeys, key, pinnedKeys.indexOf(it.key)));
          },
        }
      : {};
  const sep = (key: string) => <div key={key} className="activity-sep" aria-hidden="true" />;
  // Integrations open right now get a button next to "Más" while they are open.
  const openNow = [
    items.testing,
    items.design,
    items.video,
    items.studio3d,
    items.vercel,
    items.supabase,
    items.gcloud,
    items.mail,
    items.docker,
    items.extensions,
    items.hardware,
    items.mobile,
    items.games,
    items.cad,
    items.sketchup,
    items.graphics,
    items.whatsapp,
    items.browser,
    items.security,
    items.playground,
  ].filter((it) => it.on && !pinnedKeys.includes(it.key));
  // The watcher and automations sit in "Más" too, but come back to the bar while they are
  // open or have something to show (new reports, tasks running).
  const withNews = [items.watch, items.automations].filter(
    (it) => (it.on || it.badge) && !pinnedKeys.includes(it.key),
  );
  const showMax = Boolean(sidebar && sidebar !== 'design');
  // Every button in the order the bar draws it, to give the single Tab stop to one of them.
  const order = [
    items.explorer,
    items.git,
    items.run,
    items.debug,
    items.chat,
    items.terminal,
    ...pinned,
    items.more,
    ...withNews,
    ...openNow,
    ...(showMax ? [items.maximize] : []),
    items.settings,
  ].map((it) => it.key);
  const tabKey = focusKey && order.includes(focusKey) ? focusKey : order[0];
  const button = (it: BarItem) => {
    const n = it.badge ?? 0;
    const label = n ? t('badgeCount', { title: it.title, n: n > 99 ? '99+' : n }) : it.title;
    const keys = keysOf(it.key);
    const btn = (
      <IconButton
        key={it.key}
        data-bar-key={it.key}
        className={`activity${it.on ? ' active' : ''}${it.kind === 'view' ? ' is-view' : ''}${
          dragKey === it.key ? ' is-dragging' : ''
        }`}
        tabIndex={it.key === tabKey ? 0 : -1}
        aria-label={label}
        tooltip={nativeOver ? false : it.title}
        shortcut={keys}
        tooltipSide="right"
        title={nativeOver ? (keys ? `${it.title} (${keys})` : it.title) : undefined}
        aria-keyshortcuts={keys?.replace(/Ctrl/g, 'Control').replace(/⌘/g, 'Meta')}
        pressed={it.kind === 'action' ? undefined : it.on}
        onClick={it.run}
        icon={
          <>
            <Icon name={it.icon} size={18} />
            {n ? (
              <span className={`activity-badge${it.alert ? ' alert' : ''}`} aria-hidden="true">
                {n > 99 ? '99+' : n}
              </span>
            ) : null}
          </>
        }
        {...dragProps(it)}
      />
    );
    return FIXED.has(it.key) ? (
      btn
    ) : (
      <ContextMenu key={it.key} items={menuOf(it)} label={t('abMenu', { title: it.title })}>
        {btn}
      </ContextMenu>
    );
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = listRef.current;
    if (!list) return;
    const btns = [...list.querySelectorAll<HTMLElement>('[data-bar-key]')];
    const i = btns.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const up = e.key === 'ArrowUp';
    if (e.altKey && (up || e.key === 'ArrowDown')) {
      const key = btns[i]!.dataset.barKey!;
      if (!pinnedKeys.includes(key)) return;
      e.preventDefault();
      e.stopPropagation();
      move(key, up ? -1 : 1);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const n = btns.length;
    const next =
      e.key === 'ArrowDown'
        ? (i + 1) % n
        : up
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    btns[next]!.focus();
  };
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).dataset?.barKey;
    if (key && key !== focusKey) setFocusKey(key);
  };
  return (
    <nav className="activity-bar" aria-label={t('appsBar')}>
      <div
        ref={listRef}
        className="activity-list"
        role="toolbar"
        aria-orientation="vertical"
        aria-label={t('appsBar')}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      >
        {button(items.explorer)}
        {button(items.git)}
        {button(items.run)}
        {button(items.debug)}
        {sep('s1')}
        {button(items.chat)}
        {button(items.terminal)}
        {pinned.length > 0 && sep('s15')}
        {pinned.map(button)}
        {sep('s2')}
        {button(items.more)}
        {withNews.map(button)}
        {openNow.map(button)}
        <div className="spacer" />
        {showMax && button(items.maximize)}
        {button(items.settings)}
      </div>
    </nav>
  );
}
