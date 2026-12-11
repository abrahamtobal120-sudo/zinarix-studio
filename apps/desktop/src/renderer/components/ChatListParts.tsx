import { useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { ConversationView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { t } from '../i18n';
import { api, setState, toastError } from '../store';
import { PanelState } from '../ui';
import { Icon } from './Icon';
import './chat-list.css';

/**
 * Pieces of the side chat list (Chat.tsx): compact one-line rows like ChatGPT's sidebar, a
 * limited number per section with "Ver más", and the saved chats grouped by date.
 */

/** Rows shown per section before "Mostrar N más". */
export const CHAT_LIST_LIMIT = 8;

/**
 * A saved chat (or a folder) unused for longer than this leaves the side list; it stays in the
 * history (the clock button of the chat header), where it can be searched and opened again.
 */
export const CHAT_LIST_MAX_AGE = 7 * 86_400_000;

/** Used in the last week: still shown in the side list. */
export const isRecent = (ts: number): boolean => ts >= Date.now() - CHAT_LIST_MAX_AGE;

/** Text match for the filter of the side list: ignores case and accents. */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function matchesFilter(text: string, query: string): boolean {
  const q = fold(query.trim());
  return !q || fold(text).includes(q);
}

/* Pinned saved chats (by conversation id): always on top and never sent to the history. */
const PINS_KEY = 'zs.chatPins';
const pinListeners = new Set<() => void>();
let pinsCache: string[] | null = null;
function readPins(): string[] {
  if (pinsCache) return pinsCache;
  try {
    const v = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]') as unknown;
    pinsCache = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    pinsCache = [];
  }
  return pinsCache;
}
export function togglePin(id: string): void {
  const cur = readPins();
  pinsCache = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pinsCache));
  } catch {
    // storage unavailable: the pin lasts for this session only
  }
  for (const l of pinListeners) l();
}
/** The pinned conversation ids, newest pin first. */
export function usePins(): string[] {
  return useSyncExternalStore((l) => {
    pinListeners.add(l);
    return () => pinListeners.delete(l);
  }, readPins);
}

/** Star on hover of a saved row: pins / unpins it. */
export function PinButton({ conv }: { conv: ConversationView }) {
  const pinned = usePins().includes(conv.id);
  const label = pinned ? t('chatUnpin') : t('chatPin');
  return (
    <button
      className={`chat-list-pin ${pinned ? 'is-pinned' : ''}`}
      title={label}
      aria-label={`${label}: ${conv.title}`}
      aria-pressed={pinned}
      onClick={(e) => {
        e.stopPropagation();
        togglePin(conv.id);
      }}
    >
      <Icon name={pinned ? 'starFilled' : 'star'} size={12} />
    </button>
  );
}

/** Quiet link at the end of a section: what left the list, and the way to the history. */
export function InHistoryLink({ label, chatId }: { label: string; chatId: string }) {
  return (
    <button
      className="chat-list-more chat-list-history"
      onClick={() => setState({ chatHistoryFor: chatId })}
    >
      <Icon name="history" size={11} />
      <span>{label}</span>
    </button>
  );
}

/** Colour of a folder (from its name, always the same) for its initial in the list. */
export function folderHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/*
 * Folders whose logo the user turned off ("Usar la inicial"): they keep the coloured initial even
 * when the project has a favicon or app icon.
 */
const LOGO_OFF_KEY = 'zs.folderLogoOff';
const logoOffListeners = new Set<() => void>();
let logoOffCache: string[] | null = null;
function readLogoOff(): string[] {
  if (logoOffCache) return logoOffCache;
  try {
    const v = JSON.parse(localStorage.getItem(LOGO_OFF_KEY) ?? '[]') as unknown;
    logoOffCache = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    logoOffCache = [];
  }
  return logoOffCache;
}
export function setLogoOff(folder: string, off: boolean): void {
  const cur = readLogoOff().filter((x) => x !== folder);
  logoOffCache = off ? [...cur, folder] : cur;
  try {
    localStorage.setItem(LOGO_OFF_KEY, JSON.stringify(logoOffCache));
  } catch {
    // storage unavailable: the choice lasts for this session only
  }
  for (const l of logoOffListeners) l();
}
/** Whether the user chose the initial instead of the logo for this folder. */
export function useLogoOff(folder: string): boolean {
  return useSyncExternalStore((l) => {
    logoOffListeners.add(l);
    return () => logoOffListeners.delete(l);
  }, readLogoOff).includes(folder);
}

/**
 * Small square that tells the folders apart at a glance: the folder's logo when it has one, or
 * its initial on a colour taken from its name.
 */
export function FolderAvatar({ name, logo }: { name: string; logo?: string | null }) {
  if (logo) return <img className="chat-list-avatar is-logo" src={logo} alt="" draggable={false} />;
  const initial = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toUpperCase();
  return (
    <span
      className="chat-list-avatar"
      aria-hidden="true"
      style={{ '--avatar-hue': folderHue(name) } as CSSProperties}
    >
      {initial}
    </span>
  );
}

/**
 * Date group of a saved chat: today, yesterday, last 7 days, last 30 days, older. The one used
 * by the side list and the history.
 */
export function chatBucket(ts: number): string {
  const day = 86_400_000;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  if (ts >= today) return t('histToday');
  if (ts >= today - day) return t('histYesterday');
  if (ts >= today - 6 * day) return t('histWeek');
  if (ts >= today - 29 * day) return t('chatLast30');
  return t('chatOlder');
}

function MoreToggle({
  all,
  hidden,
  onToggle,
}: {
  all: boolean;
  hidden: number;
  onToggle: () => void;
}) {
  return (
    <button className="chat-list-more" aria-expanded={all} onClick={onToggle}>
      <Icon name="chevronDown" size={11} />
      {all ? t('chatShowLess') : t('chatShowMore', { n: hidden })}
    </button>
  );
}

/**
 * The first `limit` items with a "Ver más" toggle for the rest. Items for which `keep` is true
 * (the chat in view) always show, even past the limit.
 */
export function LimitedList<T>({
  items,
  limit = CHAT_LIST_LIMIT,
  keep,
  children,
}: {
  items: T[];
  limit?: number;
  keep?: (item: T) => boolean;
  children: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const shown =
    all || items.length <= limit ? items : items.filter((x, i) => i < limit || keep?.(x));
  const hidden = items.length - shown.length;
  return (
    <>
      {shown.map((x) => children(x))}
      {(hidden > 0 || (all && items.length > limit)) && (
        <MoreToggle all={all} hidden={hidden} onToggle={() => setAll(!all)} />
      )}
    </>
  );
}

/** Saved chats, newest first, under date headers (Hoy, Ayer, Últimos 7 días...). */
export function RecentChats({
  items,
  limit = CHAT_LIST_LIMIT,
  children,
}: {
  items: ConversationView[];
  limit?: number;
  children: (conv: ConversationView) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const sorted = [...items].sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = all ? sorted : sorted.slice(0, limit);
  const groups: [string, ConversationView[]][] = [];
  for (const v of shown) {
    const b = chatBucket(v.updatedAt);
    const g = groups.find((x) => x[0] === b);
    if (g) g[1].push(v);
    else groups.push([b, [v]]);
  }
  return (
    <>
      {groups.map(([label, vs]) => (
        <div key={label} className="chat-list-bucket" role="group" aria-label={label}>
          <div className="chat-list-sub">{label}</div>
          {vs.map((v) => children(v))}
        </div>
      ))}
      {sorted.length > limit && (
        <MoreToggle all={all} hidden={sorted.length - shown.length} onToggle={() => setAll(!all)} />
      )}
    </>
  );
}

/** Hover button of a saved row: deletes the conversation (asks first, like the history). */
export function DeleteSavedChat({
  conv,
  onDeleted,
}: {
  conv: ConversationView;
  onDeleted: (id: string) => void;
}) {
  return (
    <button
      className="chat-list-del"
      title={t('histDelete')}
      aria-label={`${t('histDelete')}: ${conv.title}`}
      onClick={(e) => {
        e.stopPropagation();
        void (async () => {
          if (
            !(await confirmDialog(t('histDeleteConfirm', { title: conv.title }), { danger: true }))
          )
            return;
          try {
            await api().ai.deleteConversation(conv.id);
            onDeleted(conv.id);
          } catch (err) {
            toastError(t('histDeleteFailed', { err: errText(err) }));
          }
        })();
      }}
    >
      <Icon name="trash" size={12} />
    </button>
  );
}

/** The saved chats of a section could not be read: says so, with "Retry" (never as empty). */
export function SavedLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <PanelState
      kind="error"
      className="chat-list-error"
      message={t('chatSavedLoadFailed')}
      onRetry={onRetry}
    />
  );
}
