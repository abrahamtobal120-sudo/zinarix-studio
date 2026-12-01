import { useEffect, useState } from 'react';
import type { DragEvent } from 'react';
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
import { when } from '../ChatHistory';
import { DeleteSavedChat, LimitedList, RecentChats, SavedLoadError } from '../ChatListParts';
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
      <span className="chat-list-when">{when(v.updatedAt)}</span>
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
}: {
  items: { c: ChatTab; n: number }[];
  focusedId: string;
  moved: number;
}) {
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
        setSaved(list.filter((v) => !v.project).slice(0, 30));
        setFailed(false);
      })
      // A failure is shown with "Retry", never as an empty list.
      .catch(() => setFailed(true));
  }, [running, items.length, moved, retry]);
  const past = (saved ?? []).filter((v) => !chats.some((c) => c.conversationId === v.id));
  return (
    <div className="chat-list-loose">
      <div className="chat-list-head chat-list-loose-head">
        <span>{t('chatLooseHead')}</span>
        <button
          aria-label={t('chatNewLoose')}
          title={t('chatNewLoose')}
          // With a folder open in the window, a chat that stays without one.
          onClick={() => newChat(windowRoot ? { noFolder: true } : {})}
        >
          <Icon name="plus" size={12} />
        </button>
      </div>
      <LimitedList
        items={items}
        keep={({ c }) => c.id === focusedId || c.id === activeChat || c.id === split}
      >
        {({ c, n }) => (
          <OpenChatRow key={c.id} c={c} n={n} folder={undefined} focusedId={focusedId} />
        )}
      </LimitedList>
      <RecentChats items={past}>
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
      {!failed && !items.length && saved !== null && !past.length && (
        <div className="chat-list-empty">{t('chatProjectEmpty')}</div>
      )}
    </div>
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
}: {
  folder: string;
  items: { c: ChatTab; n: number }[];
  focusedId: string;
  open: boolean;
  onToggle: () => void;
  /** Bumped when a chat moves between projects, so the saved list reloads. */
  moved: number;
  onMove: (drag: ChatDrag, to: string) => void;
}) {
  const chats = useStore((s) => s.chats);
  const activeChat = useStore((s) => s.activeChat);
  const split = useStore((s) => s.chatSplit);
  const windowRoot = useStore((s) => s.workspace?.root);
  const [saved, setSaved] = useState<ConversationView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const dropHere = useDragHover((e) => e.dataTransfer.types.includes(CHAT_DRAG));
  const own = folder !== windowRoot ? folder : undefined;
  // Reloaded when a chat of the project ends (its conversation was just saved).
  const running = items.filter((x) => x.c.busy).length;
  useEffect(() => {
    if (!open) return;
    void api()
      .ai.projectConversations(folder)
      .then((list) => {
        setSaved(list);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [open, folder, running, items.length, moved, retry]);

  const busy = items.some((x) => x.c.busy);
  const waiting = items.some((x) => x.c.waiting);
  const unread = items.some((x) => x.c.unread);
  const past = (saved ?? []).filter((v) => !chats.some((c) => c.conversationId === v.id));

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

  return (
    <div
      className={`chat-list-group ${open ? 'open' : ''} ${dropHere.over ? 'drop' : ''}`}
      {...dropProps}
    >
      <div
        className={`chat-list-folder ${items.some((x) => x.c.id === focusedId) ? 'has-focus' : ''}`}
        title={folder}
      >
        {/* The row's own button (fold / unfold); its actions are siblings, not nested in it. */}
        <button className="chat-list-folder-main" aria-expanded={open} onClick={onToggle}>
          <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
          <Icon name="folder" size={13} />
          <span>{folderName(folder)}</span>
          {!open && (waiting || busy || unread) && <ChatStatus c={{ waiting, busy, unread }} />}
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
      {open && (
        <>
          {items.length > 0 && past.length > 0 && (
            <div className="chat-list-sub">{t('chatOpenNow')}</div>
          )}
          <LimitedList
            items={items}
            keep={({ c }) => c.id === focusedId || c.id === activeChat || c.id === split}
          >
            {({ c, n }) => (
              <OpenChatRow key={c.id} c={c} n={n} folder={folder} focusedId={focusedId} />
            )}
          </LimitedList>
          {/* Saved chats under date headers (Hoy, Ayer, Últimos 7 días...). */}
          <RecentChats items={past}>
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
          {!failed && !items.length && saved !== null && !past.length && (
            <div className="chat-list-empty">{t('chatProjectEmpty')}</div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The open chats beside the conversation, as projects: one per folder. A click on a project
 * shows its chats (the open ones and the saved ones) and a click on a chat opens it.
 */
export function ChatList({ focusedId }: { focusedId: string }) {
  const chats = useStore((s) => s.chats);
  const windowRoot = useStore((s) => s.workspace?.root);
  const known = useStore((s) => s.chatProjects);
  const [openMap, setOpenMap] = useState(savedOpen);
  const [moved, setMoved] = useState(0);
  const groups: { folder: string; items: { c: ChatTab; n: number }[] }[] = [];
  const group = (folder: string) => {
    let g = groups.find((x) => x.folder === folder);
    if (!g) groups.push((g = { folder, items: [] }));
    return g;
  };
  // Chats without a folder are not a project: they go loose under "Chats", like ChatGPT.
  const loose: { c: ChatTab; n: number }[] = [];
  chats.forEach((c, i) => {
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
  return (
    <nav className="chat-list" aria-label={t('chatListTitle')}>
      <button className="chat-list-top-new" onClick={() => newChat()}>
        <Icon name="edit" size={14} /> {t('chatNewShort')}
      </button>
      <button
        className="chat-list-top-new chat-list-top-question"
        title={t('chatNewQuestion')}
        onClick={() => newQuestionChat()}
      >
        <Icon name="message" size={14} /> {t('chatNewQuestionShort')}
      </button>
      <div className="chat-list-scroll">
        {groups.length > 0 && <div className="chat-list-head">{t('chatProjects')}</div>}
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
          />
        ))}
        <LooseChats items={loose} focusedId={focusedId} moved={moved} />
      </div>
      <button className="chat-list-new" onClick={() => void newChatInFolder()}>
        <Icon name="folderPlus" size={13} /> {t('chatNewInFolder')}
      </button>
    </nav>
  );
}
