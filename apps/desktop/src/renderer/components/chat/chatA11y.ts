/**
 * Redesign F6.2.2: the chat for screen readers.
 *
 * - The message list is a `role="log"` without a live region (it would read every token). What
 *   is said goes through the central announcer: "<model> está respondiendo" when an answer
 *   starts, "Respuesta lista" when it ends (with `prefs.announce === 'full'`, also its first 500
 *   characters), and the error, urgent, when it fails.
 * - Every message is an `<article>` named "Tú, 14:32" or "<model>, 14:33", so the reader's own
 *   keys jump between them; Alt+↑ / Alt+↓ move the focus to the previous / next one and Alt+End
 *   goes back to the message box (local shortcuts of the chat, changeable in Settings).
 */
import { announce, getAnnounceMode } from '../../announce';
import { lang } from '../../i18n';
import { setLocalHandlers } from '../../localShortcuts';
import { focusedChat } from '../../store';
import type { Turn } from './types';

const es = {
  you: 'Tú',
  assistant: 'Respuesta',
  responding: '{model} está respondiendo',
  respondingNoModel: 'Respondiendo',
  ready: 'Respuesta lista',
  readyIn: 'Respuesta lista en {chat}',
  failed: 'Error: {error}',
  more: '…sigue',
  code: '(bloque de código)',
  image: '(imagen)',
};

const en: typeof es = {
  you: 'You',
  assistant: 'Answer',
  responding: '{model} is answering',
  respondingNoModel: 'Answering',
  ready: 'Answer ready',
  readyIn: 'Answer ready in {chat}',
  failed: 'Error: {error}',
  more: '…continues',
  code: '(code block)',
  image: '(image)',
};

export type ChatA11yKey = keyof typeof es;

export function tca(key: ChatA11yKey, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Longest part of an answer read aloud with announcements on 'full'. */
export const SPOKEN_MAX = 500;

/** "anthropic/claude-x" → "claude-x" (the provider is noise when read aloud). */
export function modelName(model: string | null | undefined): string {
  if (!model) return '';
  return model.split('/').slice(1).join('/') || model;
}

/** "14:32" in the app's language. */
export function clock(at: number): string {
  return new Date(at).toLocaleTimeString(lang === 'en' ? 'en-US' : 'es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** The name of a message for screen readers: "Tú, 14:32" or "<model>, 14:33". */
export function turnLabel(turn: Turn, defaultModel?: string | null): string {
  const who =
    turn.role === 'user'
      ? tca('you')
      : modelName(turn.model ?? defaultModel ?? undefined) || tca('assistant');
  return turn.at ? `${who}, ${clock(turn.at)}` : who;
}

/** Markdown as it should be heard: no marks, code blocks named instead of read. */
export function speakable(md: string, max = SPOKEN_MAX): string {
  const text = md
    .replace(/```[\s\S]*?(```|$)/g, ` ${tca('code')} `)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ` ${tca('image')} `)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|\*|~~)(\S[^]*?\S|\S)\1/g, '$2')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.8 ? cut.slice(0, space) : cut).trimEnd()} ${tca('more')}`;
}

/** An answer started (said only in the chat the user is in). */
export function announceAnswerStart(model: string | null | undefined): void {
  const name = modelName(model);
  announce(name ? tca('responding', { model: name }) : tca('respondingNoModel'));
}

/**
 * An answer ended: its error (urgent), or "Respuesta lista" (with the start of the text when
 * the user asked for everything). `chat` names the chat when it is not the one on screen.
 * A stopped answer says nothing: the user stopped it.
 */
export function announceAnswerEnd(turn: Turn | undefined, chat?: string): void {
  if (!turn) return;
  if (turn.error) {
    announce(tca('failed', { error: turn.error }), { urgent: true });
    return;
  }
  if (turn.stopped) return;
  const ready = chat ? tca('readyIn', { chat }) : tca('ready');
  const body = getAnnounceMode() === 'full' ? speakable(turn.content) : '';
  // One message: two in a row would be cut to the last one by the announcer's 500 ms gap.
  announce(body ? `${ready}. ${body}` : ready);
}

// ---------------------------------------------------------------------------------------------
// Moving between messages (Alt+↑ / Alt+↓ / Alt+End).
// ---------------------------------------------------------------------------------------------

/** The chat the keys act on: the one holding the focus, else the focused pane of the chat. */
function chatRoot(from: Element | null = document.activeElement): HTMLElement | null {
  const own = from?.closest<HTMLElement>('.chat-session');
  if (own) return own;
  return document.getElementById(`chat-pane-${focusedChat()}`);
}

/**
 * Moves the focus to the previous (-1) or next (1) message of the chat. From the message box,
 * ↑ goes to the last message. Past the last one, ↓ goes back to the box. Returns whether it moved.
 */
export function moveTurnFocus(dir: -1 | 1, from: Element | null = document.activeElement): boolean {
  const root = chatRoot(from);
  if (!root) return false;
  const turns = [...root.querySelectorAll<HTMLElement>('.chat-scroll article.turn')];
  if (!turns.length) return false;
  const here = from?.closest<HTMLElement>('article.turn');
  const i = here ? turns.indexOf(here) : -1;
  let next: HTMLElement | undefined;
  if (i < 0) next = dir < 0 ? turns[turns.length - 1] : undefined;
  else next = turns[i + dir];
  if (!next) {
    if (dir > 0 && i >= 0) return focusChatInput(root);
    return false;
  }
  next.focus();
  next.scrollIntoView?.({ block: 'nearest' });
  return true;
}

/** Puts the focus in the message box of the chat. */
export function focusChatInput(root: Element | null = chatRoot()): boolean {
  const box = root?.querySelector<HTMLTextAreaElement>('textarea[data-chat-input]');
  if (!box) return false;
  box.focus();
  return true;
}

/** The local commands of these keys, run from the shortcut or from the palette. */
export const TURN_COMMANDS: Record<string, () => void> = {
  'chat.prevTurn': () => void moveTurnFocus(-1),
  'chat.nextTurn': () => void moveTurnFocus(1),
  'chat.focusInput': () => void focusChatInput(),
};

/** Runs a local command of the chat if it is one of these; false when it is not. */
export function runTurnCommand(id: string | null, from?: Element | null): boolean {
  if (id === 'chat.prevTurn') moveTurnFocus(-1, from);
  else if (id === 'chat.nextTurn') moveTurnFocus(1, from);
  else if (id === 'chat.focusInput') focusChatInput(chatRoot(from));
  else return false;
  return true;
}

setLocalHandlers(TURN_COMMANDS);
