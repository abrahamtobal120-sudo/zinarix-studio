// Rediseño F7.4.6: experimental flags. A typed registry of the features that can be tried from the
// developer panel before they ship, and the one function that says whether a flag is on.
import type { Prefs } from './api';

/** One text in both languages of the app. */
export interface FlagText {
  es: string;
  en: string;
}

export interface FlagDef {
  /** Short name shown beside the switch. */
  title: FlagText;
  /** What turning it on or off changes. */
  description: FlagText;
  /** The value when developer mode is off, or the flag was never changed. */
  default: boolean;
  /** The change only shows after reloading the window. */
  needsReload: boolean;
}

/**
 * Every flag of the app. Only these ids exist: `isFlagOn('typo', …)` does not compile.
 * `prefs.flags` keeps the values the user changed (up to 50, names of up to 40 characters).
 */
export const FLAGS = {
  viewTransitions: {
    title: { es: 'Transiciones de vista', en: 'View transitions' },
    description: {
      es: 'Usa View Transitions al abrir, cerrar o cambiar de sitio los paneles. Apagado, el cambio es de golpe.',
      en: 'Uses View Transitions when panels open, close or move. Off, the change is instant.',
    },
    default: true,
    needsReload: false,
  },
  chatBlockFade: {
    title: { es: 'Fundido por bloque en el chat', en: 'Block fade in the chat' },
    description: {
      es: 'Cada párrafo, lista o bloque de código nuevo de una respuesta entra con un fundido mientras se escribe.',
      en: 'Each new paragraph, list or code block of an answer fades in while it is written.',
    },
    default: true,
    needsReload: false,
  },
  perfOverlay: {
    title: { es: 'Contador de fps flotante', en: 'Floating fps counter' },
    description: {
      es: 'Muestra en una esquina los cuadros por segundo y el cuadro más largo, sobre toda la app.',
      en: 'Shows the frames per second and the longest frame in a corner, over the whole app.',
    },
    default: false,
    needsReload: false,
  },
} as const satisfies Record<string, FlagDef>;

export type FlagId = keyof typeof FLAGS;

/** The ids in the order the panel lists them. */
export const FLAG_IDS = Object.keys(FLAGS) as FlagId[];

/** What isFlagOn reads of the preferences. */
export type FlagPrefs = Partial<Pick<Prefs, 'devMode' | 'flags'>> | undefined;

/**
 * Whether a flag is on: the value saved in `prefs.flags`, or its default. With developer mode
 * off it is always the default, so turning the mode off turns every flag back (the saved values
 * are kept for when the mode comes back).
 */
export function isFlagOn(id: FlagId, prefs: FlagPrefs): boolean {
  const def = FLAGS[id].default;
  if (prefs?.devMode !== true) return def;
  const saved = prefs.flags?.[id];
  return typeof saved === 'boolean' ? saved : def;
}

/** The flags whose saved value differs from the default (what "Restablecer todos" would undo). */
export function changedFlags(prefs: FlagPrefs): FlagId[] {
  return FLAG_IDS.filter((id) => {
    const saved = prefs?.flags?.[id];
    return typeof saved === 'boolean' && saved !== FLAGS[id].default;
  });
}

/**
 * The new `prefs.flags` after setting one flag. A value equal to the default is dropped, so the
 * saved object only holds real changes; ids that are no longer in the registry are dropped too.
 */
export function withFlag(
  flags: Record<string, boolean> | undefined,
  id: FlagId,
  on: boolean,
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const k of FLAG_IDS) {
    const v = k === id ? on : flags?.[k];
    if (typeof v === 'boolean' && v !== FLAGS[k].default) next[k] = v;
  }
  return next;
}
