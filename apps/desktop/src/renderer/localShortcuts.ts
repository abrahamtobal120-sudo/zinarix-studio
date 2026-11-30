/**
 * Redesign F6.1.4: shortcuts that act only inside one area (the message box of the chat, Video
 * Studio). They are in the command table with a `when` that says where, so Settings → Shortcuts
 * lists them and lets you change them; the area itself listens for the keys and asks here which
 * command a key press is. The app-wide listener (App.tsx) leaves them alone.
 *
 * Also the rule for single-key shortcuts (WCAG 2.1.4): a plain letter, digit or symbol only acts
 * with `prefs.singleKeyShortcuts` on and the focus inside that editor.
 */
import { lang } from './i18n';
import { comboFromEvent, isSingleKeyCombo } from './keys';
import { getState } from './store';

/** Where a local shortcut acts. */
export type KeyZone = 'chat' | 'videoStudio';

export interface LocalShortcut {
  id: string;
  when: KeyZone;
  label: string;
  keys: string;
  /** A second built-in shortcut (Ctrl+B also splits, Backspace also deletes). */
  altKeys?: string;
}

const mod =
  typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac')
    ? '⌘'
    : 'Ctrl';
const L = (es: string, en: string) => (lang === 'en' ? en : es);

export function localShortcuts(): LocalShortcut[] {
  return [
    {
      id: 'chat.sendParallel',
      when: 'chat',
      label: L('Chat: enviar en paralelo', 'Chat: send in parallel'),
      keys: `${mod}+Enter`,
    },
    {
      id: 'chat.cycleMode',
      when: 'chat',
      label: L('Chat: cambiar de modo', 'Chat: change mode'),
      keys: 'Shift+Tab',
    },
    {
      id: 'chat.stop',
      when: 'chat',
      label: L('Chat: detener la respuesta', 'Chat: stop the answer'),
      keys: 'Esc',
    },
    // F6.2.2: moving between the messages of the chat (also from a message, not only the box).
    {
      id: 'chat.prevTurn',
      when: 'chat',
      label: L('Chat: ir al mensaje anterior', 'Chat: go to the previous message'),
      keys: 'Alt+Up',
    },
    {
      id: 'chat.nextTurn',
      when: 'chat',
      label: L('Chat: ir al mensaje siguiente', 'Chat: go to the next message'),
      keys: 'Alt+Down',
    },
    {
      id: 'chat.focusInput',
      when: 'chat',
      label: L('Chat: ir a la caja de mensaje', 'Chat: go to the message box'),
      keys: 'Alt+End',
    },
    // F6.2.3: to the approval (or question, or plan) the agent waits for.
    {
      id: 'agent.focusApproval',
      when: 'chat',
      label: L('Agente: ir a la aprobación pendiente', 'Agent: go to the pending approval'),
      keys: 'Alt+A',
    },
    {
      id: 'video.playPause',
      when: 'videoStudio',
      label: L('Video Studio: reproducir o pausar', 'Video Studio: play or pause'),
      keys: 'Space',
    },
    {
      id: 'video.split',
      when: 'videoStudio',
      label: L('Video Studio: dividir clip', 'Video Studio: split clip'),
      keys: 'S',
      altKeys: `${mod}+B`,
    },
    {
      id: 'video.delete',
      when: 'videoStudio',
      label: L('Video Studio: borrar lo elegido', 'Video Studio: delete the selection'),
      keys: 'Delete',
      altKeys: 'Backspace',
    },
    {
      id: 'video.undo',
      when: 'videoStudio',
      label: L('Video Studio: deshacer', 'Video Studio: undo'),
      keys: `${mod}+Z`,
    },
    {
      id: 'video.export',
      when: 'videoStudio',
      label: L('Video Studio: exportar', 'Video Studio: export'),
      keys: `${mod}+E`,
    },
    {
      id: 'video.marker',
      when: 'videoStudio',
      label: L('Video Studio: poner un marcador', 'Video Studio: add a marker'),
      keys: 'M',
    },
    // F6.4.3: with a clip of the timeline focused (timelineKeys.ts).
    ...CLIP_KEYS.map(([id, es, en, keys, altKeys]) => ({
      id,
      when: 'videoStudio' as const,
      label: L(`Video Studio, clip: ${es}`, `Video Studio, clip: ${en}`),
      keys,
      ...(altKeys ? { altKeys } : {}),
    })),
  ];
}

/** F6.4.3: the keys of a focused timeline clip: id, label (es, en), keys, second keys. */
const CLIP_KEYS: [string, string, string, string, string?][] = [
  ['video.clipPrev', 'ir al anterior de la pista', 'go to the previous one on the track', 'Left'],
  ['video.clipNext', 'ir al siguiente de la pista', 'go to the next one on the track', 'Right'],
  ['video.clipUp', 'ir a la pista de arriba', 'go to the track above', 'Up'],
  ['video.clipDown', 'ir a la pista de abajo', 'go to the track below', 'Down'],
  ['video.clipSelect', 'elegirlo', 'choose it', 'Enter', 'Space'],
  ['video.clipBack', 'mover un cuadro antes', 'move one frame earlier', 'Alt+Left'],
  ['video.clipFwd', 'mover un cuadro después', 'move one frame later', 'Alt+Right'],
  ['video.clipBackSec', 'mover un segundo antes', 'move one second earlier', 'Alt+Shift+Left'],
  ['video.clipFwdSec', 'mover un segundo después', 'move one second later', 'Alt+Shift+Right'],
  ['video.clipTrackUp', 'pasar a la pista de arriba', 'move to the track above', 'Alt+Up'],
  ['video.clipTrackDown', 'pasar a la pista de abajo', 'move to the track below', 'Alt+Down'],
  [
    'video.clipTrimStart',
    'recortar el inicio hasta el cabezal',
    'trim the start to the playhead',
    '[',
  ],
  ['video.clipTrimEnd', 'recortar el final hasta el cabezal', 'trim the end to the playhead', ']'],
];
/** Ids of the commands that only act on a focused timeline clip. */
export const CLIP_COMMAND_IDS: ReadonlySet<string> = new Set(CLIP_KEYS.map(([id]) => id));

const LOCAL_IDS = new Set(localShortcuts().map((s) => s.id));
/** A command that only acts inside its area (the app-wide listener must not run it). */
export function isLocalCommand(id: string): boolean {
  return LOCAL_IDS.has(id);
}

/**
 * The shortcuts of a local command right now: the user's own one, else the built-in ones minus
 * any the user gave to another command of the same area.
 */
export function localKeysOf(
  s: LocalShortcut,
  own: Readonly<Record<string, string>> = getState().prefs.keybindings,
): string[] {
  if (own[s.id]) return [own[s.id]!];
  const taken = new Set(
    localShortcuts()
      .filter((x) => x.when === s.when && x.id !== s.id && own[x.id])
      .map((x) => own[x.id]!),
  );
  return [s.keys, s.altKeys].filter((k): k is string => !!k && !taken.has(k));
}

/** The shortcuts of a local command by id (labels and the shortcuts list). */
export function localKeysById(
  id: string,
  own: Readonly<Record<string, string>> = getState().prefs.keybindings,
): string[] {
  const s = localShortcuts().find((x) => x.id === id);
  return s ? localKeysOf(s, own) : [];
}

/** Single-key shortcuts are allowed (Settings → Accessibility; on unless turned off). */
export function singleKeysOn(): boolean {
  return getState().prefs.singleKeyShortcuts !== false;
}

/**
 * Whether a key press may act as a single-key shortcut of the editor `root`: always for
 * combinations and non-character keys; for a plain letter, digit or symbol only with the
 * preference on and the focus inside the editor (or nowhere, over a full-screen editor).
 */
export function singleKeyAllowed(
  e: KeyboardEvent,
  root: Element | null,
  active: Element | null = document.activeElement,
): boolean {
  const combo = comboFromEvent(e, true);
  if (!combo || !isSingleKeyCombo(combo)) return true;
  if (!singleKeysOn() || !root) return false;
  return !active || active === document.body || root.contains(active);
}

/** The local command of `zone` this key press is, or null; `only` limits which commands count. */
export function localCommandFor(
  e: KeyboardEvent,
  zone: KeyZone,
  only?: (id: string) => boolean,
): string | null {
  const combo = comboFromEvent(e, true);
  if (!combo) return null;
  if (isSingleKeyCombo(combo) && !singleKeysOn()) return null;
  const own = getState().prefs.keybindings;
  return (
    localShortcuts().find(
      (s) => s.when === zone && (!only || only(s.id)) && localKeysOf(s, own).includes(combo),
    )?.id ?? null
  );
}

/** What each local command does, set by its area while it is on screen (palette, keybindings.json). */
const handlers = new Map<string, () => void>();
export function setLocalHandlers(map: Record<string, () => void>): () => void {
  for (const [id, fn] of Object.entries(map)) handlers.set(id, fn);
  return () => {
    for (const [id, fn] of Object.entries(map)) if (handlers.get(id) === fn) handlers.delete(id);
  };
}
export function runLocal(id: string): void {
  handlers.get(id)?.();
}
