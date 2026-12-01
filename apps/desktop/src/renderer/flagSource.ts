// Rediseño F7.4.6: the light half of the renderer flags, for helpers far below the store
// (motion.ts, Markdown.tsx). It does not import the store: flags.ts hands it the preferences when
// it loads (App.tsx imports it at start). Until then — or in a test that never loads flags.ts —
// every flag is at its default, as with developer mode off.
import { isFlagOn, type FlagId, type FlagPrefs } from '../shared/flags';

let read: () => FlagPrefs = () => undefined;

/** Called once by flags.ts with a reader of the current preferences. */
export function bindFlagPrefs(reader: () => FlagPrefs): void {
  read = reader;
}

/** Whether a flag is on now (outside React: effects, helpers like withViewTransition). */
export function flagOn(id: FlagId): boolean {
  return isFlagOn(id, read());
}
