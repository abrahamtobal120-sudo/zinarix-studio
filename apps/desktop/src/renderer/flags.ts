// Rediseño F7.4.6: experimental flags in the renderer, read from the preferences in the store.
import { FLAGS, isFlagOn, withFlag, type FlagId, type FlagText } from '../shared/flags';
import { bindFlagPrefs, flagOn } from './flagSource';
import { lang } from './i18n';
import { getState, updatePrefs, useStore } from './store';

// From now on flagOn() (motion.ts, Markdown.tsx) reads the real preferences.
bindFlagPrefs(() => getState().prefs);

/** Whether a flag is on, as a hook: renders again when the flag or developer mode changes. */
export function useFlag(id: FlagId): boolean {
  return useStore((s) => isFlagOn(id, s.prefs));
}

/** Saves one flag (in `prefs.flags`; a value equal to the default is not kept). */
export function setFlag(id: FlagId, on: boolean): Promise<void> {
  return updatePrefs({ flags: withFlag(getState().prefs.flags, id, on) });
}

/** Puts every flag back to its default. */
export function resetFlags(): Promise<void> {
  return updatePrefs({ flags: {} });
}

/** A text of the registry in the language of the app. */
export function flagText(text: FlagText): string {
  return lang === 'en' ? text.en : text.es;
}

export { FLAGS, flagOn };
