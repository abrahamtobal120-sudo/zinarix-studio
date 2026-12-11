import { useEffect, useRef, useState } from 'react';
import type {
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import type { ConversationView } from '../../../shared/api';
import { pressable } from '../../a11y';
import { errText } from '../../errText';
import { t } from '../../i18n';
import {
  api,
  chatFolder,
  forgetProject,
  newChat,
  newChatInFolder,
  newQuestionChat,
  rememberProject,
  selectChat,
  toast,
  updateChat,
  useStore,
  type ChatTab,
} from '../../store';
import { Icon } from '../Icon';
import { ProviderLogo } from '../ProviderLogo';
import {
  DeleteSavedChat,
  FolderAvatar,
  InHistoryLink,
  isRecent,
  LimitedList,
  matchesFilter,
  PinButton,
  RecentChats,
  SavedLoadError,
  setLogoOff,
  useLogoOff,
  usePins,
} from '../ChatListParts';
import { ContextMenu, Menu, type MenuItem } from '../../ui';
import { useDragHover } from './dragHover';
import { requestCloseChat } from './handles';

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * What a chat is doing, as a small icon (tabs, the side list and a folded project, which passes
 * what its chats are doing together and no model).
 */
export function ChatStatus({
  c,
}: {
  c: Pick<ChatTab, 'waiting' | 'busy' | 'unread'> & { model?: ChatTab['model'] };
}) {
  return (
    <span className="chat-tab-status" data-waiting={c.waiting ? '' : undefined}>
      {c.waiting ? (
        <Icon name="pause" size={11} />
      ) : c.busy ? (
        <span className="chat-tab-spin" />
      ) : c.unread ? (
        <span className="chat-tab-dot" />
      ) : c.model ? (
        <ProviderLogo id={c.model.split('/')[0]!} size={12} />
      ) : (
        <Icon name="message" size={12} />
      )}
    </span>
  );
}

export function chatStatusText(c: ChatTab): string {
  return c.waiting ? t('chatWaiting') : c.busy ? t('chatRunning') : c.unread ? t('chatDoneBg') : '';
}

export const OPEN_KEY = 'zs.chatProjectsOpen';

export function savedOpen(): Record<string, boolean> {
  try {
    return (JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') as Record<string, boolean>) ?? {};
  } catch {
    return {};
  }
}

/** A chat being dragged between projects of the side list: an open one or a saved one. */
export interface ChatDrag {
  chat?: string;
  conv?: string;
  from: string | undefined;
}

export const CHAT_DRAG = 'application/x-zinarix-chat';

export function startChatDrag(e: DragEvent, drag: ChatDrag): void {
  e.dataTransfer.setData(CHAT_DRAG, JSON.stringify(drag));
  e.dataTransfer.effectAllowed = 'move';
  // The row being dragged lifts (shadow and 1.02 scale, styles/16-cloud.css) until the drag ends.
  const row = e.currentTarget as HTMLElement;
  row.classList.add('is-dragged');
  row.addEventListener('dragend', () => row.classList.remove('is-dragged'), { once: true });
}

export function readChatDrag(e: DragEvent): ChatDrag | null {
  try {
    return JSON.parse(e.dataTransfer.getData(CHAT_DRAG)) as ChatDrag;
  } catch {
    return null;
  }
}

/** One open chat of the side list. */
function OpenChatRow({
  c,
  n,
  folder,
  focusedId,
}: {
  c: ChatTab;
  n: number;
  folder: string | undefined;
  focusedId: string;
}) {
  const chats = useStore((s) => s.chats);
  const activeChat = useStore((s) => s.activeChat);
  const split = useStore((s) => s.chatSplit);
  const label = c.title || t('chatTabN', { n });
  const status = chatStatusText(c);
  const shown = c.id === activeChat || c.id === split;
  const modelName = c.model ? c.model.split('/').pop() : t('chatNoModel');
  return (
    // eslint-disable-next-line no-restricted-syntax -- the name inside is the keyboard button of the row
    <div
      className={`chat-list-item ${shown ? 'on' : ''} ${c.id === focusedId ? 'focus' : ''} ${c.waiting ? 'waiting' : ''}`}
      title={`${label}\n${status ? `${status} · ` : ''}${modelName}`}
      draggable
      onDragStart={(e) => startChatDrag(e, { chat: c.id, from: folder })}
      // Mouse: the whole row. Keyboard: the name is the button (the row holds the
      // close button, and a button cannot hold another).
      onClick={() => selectChat(c.id)}
      onAuxClick={(e) => {
        if (e.button === 1) void requestCloseChat(c.id);
      }}
    >
      {(c.busy || c.waiting || c.unread) && (
        <span className="chat-list-state">
          <ChatStatus c={c} />
        </span>
      )}
      <span
        className="chat-list-main"
        role="button"
        tabIndex={0}
        aria-current={shown ? 'true' : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectChat(c.id);
          } else if (e.key === 'Delete' && chats.length > 1) {
            e.preventDefault();
            void requestCloseChat(c.id);
          }
        }}
      >
        <span className="chat-tab-label">{label}</span>
      </span>
      {c.queued.length > 0 && (
        <em className="chat-list-count" title={t('chatQueued')}>
          +{c.queued.length}
        </em>
      )}
      {chats.length > 1 && (
        <button
          className="chat-tab-x"
          aria-label={t('chatCloseTab')}
          title={t('chatCloseTab')}
          onClick={(e) => {
            e.stopPropagation();
            void requestCloseChat(c.id);
          }}
        >
          <Icon name="x" size={11} />
        </button>
      )}
    </div>
  );
}

/** One saved (closed) chat of the side list: a click opens it again. */
function SavedChatRow({
  v,
  folder,
  onOpen,
  onDeleted,
}: {
  v: ConversationView;
  folder: string | undefined;
  onOpen: () => void;
  onDeleted: (id: string) => void;
}) {
  return (
    <div
      className="chat-list-item past"
      title={`${v.title}\n${new Date(v.updatedAt).toLocaleString()} · ${t('histMessages', { n: v.messageCount })}${v.model ? ` · ${v.model.split('/').pop()}` : ''}${folder ? `\n${t('chatDragHint')}` : ''}`}
      draggable
      onDragStart={(e) => startChatDrag(e, { conv: v.id, from: folder })}
      {...pressable(onOpen)}
    >
      <span className="chat-list-main">
        <span className="chat-tab-label">{v.title}</span>
      </span>
      <PinButton conv={v} />
      <DeleteSavedChat conv={v} onDeleted={onDeleted} />
    </div>
  );
}

/**
 * The chats that belong to no folder, like ChatGPT: loose rows under a "Chats" header (no
 * folder row to unfold), the open ones first and then the saved ones by date.
 */
function LooseChats({
  items,
  focusedId,
  moved,
  query,
}: {
  items: { c: ChatTab; n: number }[];
  focusedId: string;
  moved: number;
  query: string;
}) {
  const pins = usePins();
  const chats = useStore((s) => s.chats);
  const activeChat = useStore((s) => s.activeChat);
  const split = useStore((s) => s.chatSplit);
  const windowRoot = useStore((s) => s.workspace?.root);
  const [saved, setSaved] = useState<ConversationView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const running = items.filter((x) => x.c.busy).length;
  useEffect(() => {
    void api()
      .ai.conversations('', false)
      .then((list) => {
        setSaved(list.filter((v) => !v.project));
        setFailed(false);
      })
      // A failure is shown with "Retry", never as an empty list.
      .catch(() => setFailed(true));
  }, [running, items.length, moved, retry]);
  // Saved, not open and not pinned (pinned ones live in "Fijados").
  const past = (saved ?? []).filter(
    (v) => !chats.some((c) => c.conversationId === v.id) && !pins.includes(v.id),
  );
  // Only the last week stays in the list; the rest is in the history.
  const recent = past.filter((v) => isRecent(v.updatedAt));
  const older = past.length - recent.length;
  const shownOpen = items.filter(({ c, n }) =>
    matchesFilter(c.title || t('chatTabN', { n }), query),
  );
  const shownPast = recent.filter((v) => matchesFilter(v.title, query));
  if (query && !shownOpen.length && !shownPast.length) return null;
  return (
    <Section
      id="loose"
      className="chat-list-loose"
      title={t('chatLooseHead')}
      forceOpen={Boolean(query)}
      action={
        <button
          aria-label={t('chatNewLoose')}
          title={t('chatNewLoose')}
          // With a folder open in the window, a chat that stays without one.
          onClick={() => newChat(windowRoot ? { noFolder: true } : {})}
        >
          <Icon name="plus" size={12} />
        </button>
      }
    >
      <LimitedList
        items={shownOpen}
        keep={({ c }) => c.id === focusedId || c.id === activeChat || c.id === split}
      >
        {({ c, n }) => (
          <OpenChatRow key={c.id} c={c} n={n} folder={undefined} focusedId={focusedId} />
        )}
      </LimitedList>
      <RecentChats items={shownPast}>
        {(v) => (
          <SavedChatRow
            key={v.id}
            v={v}
            folder={undefined}
            onOpen={() =>
              newChat({
                conversationId: v.id,
                title: v.title.slice(0, 60),
                // With a folder open in the window it must stay a chat without one.
                ...(windowRoot ? { noFolder: true } : {}),
              })
            }
            onDeleted={(id) => setSaved((s) => (s ? s.filter((x) => x.id !== id) : s))}
          />
        )}
      </RecentChats>
      {failed && <SavedLoadError onRetry={() => setRetry((n) => n + 1)} />}
      {!failed && !query && !items.length && saved !== null && !recent.length && !older && (
        <div className="chat-list-empty">{t('chatProjectEmpty')}</div>
      )}
      {!query && older > 0 && (
        <InHistoryLink label={t('chatOlderInHistory', { n: older })} chatId={focusedId} />
      )}
    </Section>
  );
}

/** One project of the side list: its open chats and, when unfolded, its saved ones. */
export function ChatProject({
  folder,
  items,
  focusedId,
  open,
  onToggle,
  moved,
  onMove,
  query,
  onStale,
}: {
  folder: string;
  items: { c: ChatTab; n: number }[];
  focusedId: string;
  open: boolean;
  onToggle: () => void;
  /** Bumped when a chat moves between projects, so the saved list reloads. */
  moved: number;
  onMove: (drag: ChatDrag, to: string) => void;
  query: string;
  /** Tells the list whether this folder left it (a week without use). */
  onStale: (folder: string, stale: boolean) => void;
}) {
  const pins = usePins();
  const chats = useStore((s) => s.chats);
  const activeChat = useStore((s) => s.activeChat);
  const split = useStore((s) => s.chatSplit);
  const windowRoot = useStore((s) => s.workspace?.root);
  const [saved, setSaved] = useState<ConversationView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const dropHere = useDragHover((e) => e.dataTransfer.types.includes(CHAT_DRAG));
  const own = folder !== windowRoot ? folder : undefined;
  // The folder's logo: its own (.zinarix/logo.*) or the project's icon. Read again when a chat
  // ends, so a logo the agent just made shows up while the project advances.
  const [logo, setLogo] = useState<string | null>(null);
  const logoOff = useLogoOff(folder);
  // Reloaded when a chat of the project ends (its conversation was just saved).
  const running = items.filter((x) => x.c.busy).length;
  // Read even while folded: it tells whether the folder was used in the last week.
  useEffect(() => {
    void api()
      .ai.projectConversations(folder)
      .then((list) => {
        setSaved(list);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [folder, running, items.length, moved, retry]);
  useEffect(() => {
    if (logoOff) return;
    let live = true;
    void api()
      .ai.folderLogo(folder)
      .then((url) => live && setLogo(url))
      .catch(() => live && setLogo(null));
    return () => {
      live = false;
    };
  }, [folder, running, items.length, logoOff]);
  const pickLogo = async () => {
    try {
      const url = await api().ai.pickFolderLogo(folder);
      if (!url) return;
      setLogoOff(folder, false);
      setLogo(url);
    } catch (err) {
      toast(errText(err));
    }
  };
  const logoMenu: MenuItem[] = [
    {
      label: t('chatLogoPick'),
      icon: <Icon name="image" size={13} />,
      onSelect: () => void pickLogo(),
    },
    logoOff
      ? { label: t('chatLogoShow'), onSelect: () => setLogoOff(folder, false) }
      : {
          label: t('chatLogoInitial'),
          disabled: !logo,
          onSelect: () => {
            setLogoOff(folder, true);
            void api()
              .ai.clearFolderLogo(folder)
              .catch(() => undefined);
          },
        },
  ];

  const busy = items.some((x) => x.c.busy);
  const waiting = items.some((x) => x.c.waiting);
  const unread = items.some((x) => x.c.unread);
  const past = (saved ?? []).filter(
    (v) => !chats.some((c) => c.conversationId === v.id) && !pins.includes(v.id),
  );
  const recent = past.filter((v) => isRecent(v.updatedAt));
  const older = past.length - recent.length;
  // A week without use (no chat open, nothing saved lately): it goes to the history. The
  // window's own folder always stays.
  const stale =
    saved !== null &&
    folder !== windowRoot &&
    !items.length &&
    !saved.some((v) => isRecent(v.updatedAt) || pins.includes(v.id));
  useEffect(() => onStale(folder, stale), [folder, stale, onStale]);

  const name = folderName(folder);
  const nameHit = Boolean(query) && matchesFilter(name, query);
  const shownOpen =
    query && !nameHit
      ? items.filter(({ c, n }) => matchesFilter(c.title || t('chatTabN', { n }), query))
      : items;
  const shownPast =
    query && !nameHit ? recent.filter((v) => matchesFilter(v.title, query)) : recent;
  // While filtering, a folder shows when its name or one of its chats matches, unfolded.
  const unfolded = query ? !nameHit || open : open;

  // A chat of another project dropped here moves to this folder.
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!dropHere.onOver(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDragLeave: dropHere.onLeave,
    onDrop: (e: DragEvent) => {
      dropHere.end();
      const drag = readChatDrag(e);
      if (!drag) return;
      e.preventDefault();
      if (drag.from !== folder) onMove(drag, folder);
    },
  };

  if (stale) return null;
  if (query && !nameHit && !shownOpen.length && !shownPast.length) return null;

  return (
    <div
      className={`chat-list-group ${unfolded ? 'open' : ''} ${dropHere.over ? 'drop' : ''}`}
      {...dropProps}
    >
      <ContextMenu items={logoMenu} label={name}>
        <div
          className={`chat-list-folder ${items.some((x) => x.c.id === focusedId) ? 'has-focus' : ''}`}
          title={`${folder}
${t('chatLogoHint')}`}
        >
          {/* The row's own button (fold / unfold); its actions are siblings, not nested in it. */}
          <button className="chat-list-folder-main" aria-expanded={unfolded} onClick={onToggle}>
            <span className="chat-list-chevron">
              <Icon name={unfolded ? 'chevronDown' : 'chevron'} size={10} />
            </span>
            <FolderAvatar name={name} logo={logoOff ? null : logo} />
            <span className="chat-list-folder-name">{name}</span>
            {!unfolded && (waiting || busy || unread) && (
              <ChatStatus c={{ waiting, busy, unread }} />
            )}
            {items.length > 0 && <em className="chat-list-count">{items.length}</em>}
          </button>
          <button
            aria-label={t('chatNewHere')}
            title={t('chatNewHere')}
            onClick={(e) => {
              e.stopPropagation();
              newChat({ folder: own });
            }}
          >
            <Icon name="plus" size={12} />
          </button>
          {!items.length && folder !== windowRoot && (
            <button
              title={t('chatProjectHide')}
              aria-label={t('chatProjectHide')}
              onClick={(e) => {
                e.stopPropagation();
                forgetProject(folder);
              }}
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
      </ContextMenu>
      {unfolded && (
        <div className="chat-list-children">
          {shownOpen.length > 0 && shownPast.length > 0 && (
            <div className="chat-list-sub">{t('chatOpenNow')}</div>
          )}
          <LimitedList
            items={shownOpen}
            keep={({ c }) => c.id === focusedId || c.id === activeChat || c.id === split}
          >
            {({ c, n }) => (
              <OpenChatRow key={c.id} c={c} n={n} folder={folder} focusedId={focusedId} />
            )}
          </LimitedList>
          {/* Saved chats under date headers (Hoy, Ayer, Últimos 7 días...). */}
          <RecentChats items={shownPast}>
            {(v) => (
              <SavedChatRow
                key={v.id}
                v={v}
                folder={folder}
                onOpen={() =>
                  newChat({ conversationId: v.id, title: v.title.slice(0, 60), folder: own })
                }
                onDeleted={(id) => setSaved((s) => (s ? s.filter((x) => x.id !== id) : s))}
              />
            )}
          </RecentChats>
          {failed && <SavedLoadError onRetry={() => setRetry((n) => n + 1)} />}
          {!failed && !query && !items.length && saved !== null && !recent.length && !older && (
            <div className="chat-list-empty">{t('chatProjectEmpty')}</div>
          )}
          {!query && older > 0 && (
            <InHistoryLink label={t('chatOlderInHistory', { n: older })} chatId={focusedId} />
          )}
        </div>
      )}
    </div>
  );
}

const SECTIONS_KEY = 'zs.chatSectionsClosed';

function closedSections(): Record<string, boolean> {
  try {
    return (
      (JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') as Record<string, boolean>) ?? {}
    );
  } catch {
    return {};
  }
}

/**
 * A section of the side list (Fijados, Proyectos, Chats): its header stays on top while its
 * rows scroll, and a click on it folds the section (remembered).
 */
function Section({
  id,
  title,
  action,
  forceOpen,
  className = '',
  children,
}: {
  id: string;
  title: string;
  className?: string;
  action?: ReactNode;
  /** While filtering every section shows. */
  forceOpen?: boolean;
  children: ReactNode;
}) {
  const [closed, setClosed] = useState(() => closedSections()[id] === true);
  const open = forceOpen || !closed;
  const toggle = () => {
    const next = !closed;
    setClosed(next);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify({ ...closedSections(), [id]: next }));
    } catch {
      // storage unavailable: it unfolds again next time
    }
  };
  return (
    <section
      className={`chat-list-section ${className} ${open ? '' : 'is-closed'}`}
      aria-label={title}
    >
      <div className="chat-list-head chat-list-section-head">
        <button
          className="chat-list-section-toggle"
          aria-expanded={open}
          title={t('chatSectionToggle', { name: title })}
          onClick={toggle}
        >
          <Icon name={open ? 'chevronDown' : 'chevron'} size={10} />
          <span>{title}</span>
        </button>
        {action}
      </div>
      {open && children}
    </section>
  );
}

/** "Fijados": the chats the user pinned, from any folder; they never go to the history. */
function PinnedChats({
  pins,
  tabs,
  focusedId,
  moved,
  query,
}: {
  pins: string[];
  tabs: { c: ChatTab; n: number }[];
  focusedId: string;
  moved: number;
  query: string;
}) {
  const windowRoot = useStore((s) => s.workspace?.root);
  const [saved, setSaved] = useState<ConversationView[]>([]);
  const key = pins.join(',');
  useEffect(() => {
    if (!key) return;
    void api()
      .ai.conversations('', false)
      .then((list) => setSaved(list.filter((v) => key.split(',').includes(v.id))))
      .catch(() => setSaved([]));
  }, [key, moved, tabs.length]);
  const rows = pins
    .map((id) => ({
      id,
      tab: tabs.find((x) => x.c.conversationId === id),
      conv: saved.find((v) => v.id === id),
    }))
    .filter((r) => r.tab || r.conv)
    .filter((r) =>
      matchesFilter(r.tab ? r.tab.c.title || t('chatTabN', { n: r.tab.n }) : r.conv!.title, query),
    );
  if (!rows.length) return null;
  return (
    <Section id="pinned" title={t('chatPinned')} forceOpen={Boolean(query)}>
      {rows.map((r) =>
        r.tab ? (
          <OpenChatRow
            key={r.id}
            c={r.tab.c}
            n={r.tab.n}
            folder={chatFolder(r.tab.c)}
            focusedId={focusedId}
          />
        ) : (
          <SavedChatRow
            key={r.id}
            v={r.conv!}
            folder={r.conv!.project ?? undefined}
            onOpen={() => {
              const v = r.conv!;
              const own = v.project && v.project !== windowRoot ? v.project : undefined;
              newChat({
                conversationId: v.id,
                title: v.title.slice(0, 60),
                ...(own ? { folder: own } : {}),
                ...(!v.project && windowRoot ? { noFolder: true } : {}),
              });
            }}
            onDeleted={(id) => setSaved((s) => s.filter((x) => x.id !== id))}
          />
        ),
      )}
    </Section>
  );
}

const WIDTH_KEY = 'zs.chatListWidth';
const MIN_W = 190;
const MAX_W = 440;
const clampW = (w: number) => Math.min(MAX_W, Math.max(MIN_W, Math.round(w)));

function savedWidth(): number {
  const w = Number(localStorage.getItem(WIDTH_KEY));
  return Number.isFinite(w) && w > 0 ? clampW(w) : 248;
}

/**
 * The open chats beside the conversation, in sections: Fijados, Proyectos (one per folder) and
 * Chats (no folder). A filter on top searches them; what was not used in a week leaves the list
 * and is found in the history.
 */
export function ChatList({ focusedId }: { focusedId: string }) {
  const chats = useStore((s) => s.chats);
  const windowRoot = useStore((s) => s.workspace?.root);
  const known = useStore((s) => s.chatProjects);
  const pins = usePins();
  const [openMap, setOpenMap] = useState(savedOpen);
  const [moved, setMoved] = useState(0);
  const [query, setQuery] = useState('');
  const [staleFolders, setStaleFolders] = useState<Record<string, boolean>>({});
  const [width, setWidth] = useState(savedWidth);
  const groups: { folder: string; items: { c: ChatTab; n: number }[] }[] = [];
  const group = (folder: string) => {
    let g = groups.find((x) => x.folder === folder);
    if (!g) groups.push((g = { folder, items: [] }));
    return g;
  };
  // Chats without a folder are not a project: they go loose under "Chats", like ChatGPT.
  // Pinned ones go to "Fijados" instead of their folder.
  const loose: { c: ChatTab; n: number }[] = [];
  const pinnedTabs: { c: ChatTab; n: number }[] = [];
  chats.forEach((c, i) => {
    if (c.conversationId && pins.includes(c.conversationId)) {
      pinnedTabs.push({ c, n: i + 1 });
      return;
    }
    const f = chatFolder(c);
    (f ? group(f).items : loose).push({ c, n: i + 1 });
  });
  if (windowRoot) group(windowRoot);
  for (const f of known) group(f);
  const focusedFolder = chatFolder(chats.find((c) => c.id === focusedId));
  // Unfolded by the user, or (until they choose) the project of the chat they are in.
  const isOpen = (f: string | undefined) => openMap[f ?? ''] ?? f === focusedFolder;
  const toggle = (f: string | undefined) => {
    const next = { ...openMap, [f ?? '']: !isOpen(f) };
    setOpenMap(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: projects just unfold as before next time
    }
  };
  const move = async (drag: ChatDrag, to: string) => {
    const tab = drag.chat ? chats.find((c) => c.id === drag.chat) : undefined;
    if (tab?.busy || tab?.waiting) {
      toast(t('chatMoveBusy'));
      return;
    }
    // The project it leaves stays in the list, even with no chat open there.
    if (drag.from !== windowRoot) rememberProject(drag.from);
    try {
      const conv = tab ? tab.conversationId : drag.conv;
      if (conv) await api().ai.moveConversation(conv, to);
    } catch (err) {
      toast(errText(err));
      return;
    }
    if (tab)
      updateChat(tab.id, { folder: to === windowRoot ? undefined : to, noFolder: undefined });
    if (!isOpen(to)) toggle(to);
    setMoved((n) => n + 1);
    toast(t('chatMoved', { folder: folderName(to) }));
  };
  const onStale = useStableStale(setStaleFolders);
  const staleCount = groups.filter((g) => staleFolders[g.folder]).length;
  const q = query.trim();

  // Drag the right edge (or arrows on it) to make the list wider or narrower.
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    let last = w0;
    const onMoveP = (ev: PointerEvent) => {
      last = clampW(w0 + ev.clientX - x0);
      setWidth(last);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMoveP);
      window.removeEventListener('pointerup', onUp);
      try {
        localStorage.setItem(WIDTH_KEY, String(last));
      } catch {
        // storage unavailable: the width lasts for this session
      }
    };
    window.addEventListener('pointermove', onMoveP);
    window.addEventListener('pointerup', onUp);
  };
  const resizeKey = (e: ReactKeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
    if (!step) return;
    e.preventDefault();
    const w = clampW(width + step);
    setWidth(w);
    try {
      localStorage.setItem(WIDTH_KEY, String(w));
    } catch {
      // storage unavailable
    }
  };

  return (
    <nav className="chat-list" aria-label={t('chatListTitle')} style={{ width }}>
      {/* One primary "New chat"; the other ways to start one live in its split menu. */}
      <div className="chat-list-new-split">
        <button className="chat-list-top-new" onClick={() => newChat()}>
          <Icon name="edit" size={14} /> {t('chatNewShort')}
        </button>
        <Menu
          align="end"
          label={t('chatNewMore')}
          trigger={
            <button
              type="button"
              className="chat-list-top-more"
              aria-label={t('chatNewMore')}
              title={t('chatNewMore')}
            >
              <Icon name="chevronDown" size={13} />
            </button>
          }
          items={[
            {
              label: t('chatNewQuestionShort'),
              title: t('chatNewQuestion'),
              icon: <Icon name="message" size={14} />,
              onSelect: () => newQuestionChat(),
            },
            {
              label: t('chatNewInFolder'),
              icon: <Icon name="folderPlus" size={14} />,
              onSelect: () => void newChatInFolder(),
            },
          ]}
        />
      </div>
      <label className="chat-list-filter">
        <Icon name="search" size={12} />
        <input
          type="search"
          value={query}
          placeholder={t('chatFilter')}
          aria-label={t('chatFilter')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
      </label>
      <div className="chat-list-scroll">
        <PinnedChats pins={pins} tabs={pinnedTabs} focusedId={focusedId} moved={moved} query={q} />
        {groups.length > 0 && (
          <Section id="projects" title={t('chatProjects')} forceOpen={Boolean(q)}>
            {groups.map((g) => (
              <ChatProject
                key={g.folder}
                folder={g.folder}
                items={g.items}
                focusedId={focusedId}
                open={isOpen(g.folder)}
                onToggle={() => toggle(g.folder)}
                moved={moved}
                onMove={(drag, to) => void move(drag, to)}
                query={q}
                onStale={onStale}
              />
            ))}
            {!q && staleCount > 0 && (
              <InHistoryLink
                label={t('chatOlderFoldersInHistory', { n: staleCount })}
                chatId={focusedId}
              />
            )}
          </Section>
        )}
        <LooseChats items={loose} focusedId={focusedId} moved={moved} query={q} />
        {q && <InHistoryLink label={t('chatFilterInHistory', { q })} chatId={focusedId} />}
      </div>
      <div
        className="chat-list-resize"
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-valuemin={MIN_W}
        aria-valuemax={MAX_W}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={resizeKey}
        onDoubleClick={() => {
          setWidth(248);
          localStorage.removeItem(WIDTH_KEY);
        }}
      />
    </nav>
  );
}

/** One stable callback for every folder to report whether it left the list. */
function useStableStale(
  set: (fn: (m: Record<string, boolean>) => Record<string, boolean>) => void,
) {
  const ref = useRef((folder: string, stale: boolean) =>
    set((m) => (Boolean(m[folder]) === stale ? m : { ...m, [folder]: stale })),
  );
  return ref.current;
}
