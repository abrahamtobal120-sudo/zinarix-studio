import { announce } from '../../announce';
import { confirmDialog } from '../../confirm';
import { DEV_TAB, GALLERY_TAB, api, closeTab, getState, updatePrefs } from '../../store';
import { tdev } from './devStrings';

/** Runs a call whose failure (or a missing bridge) does not matter. */
async function quiet(call: () => Promise<unknown>): Promise<void> {
  try {
    await call();
  } catch {
    // the main process refused or is gone: nothing left to stop
  }
}

/**
 * Turns developer mode off from anywhere (the panel, the palette, Settings → About), with nothing
 * left behind and no restart (Rediseño F7.4.1):
 * - stops following the log and erases the requests kept in memory, while the main process still
 *   answers (its `dev:*` channels refuse once the mode is off);
 * - saves `devMode: false` (the `flags` preferences are kept, they just stop applying);
 * - closes the panel tab and the component gallery.
 *
 * `ask` shows a confirmation first. Resolves false when the user cancels.
 */
export async function disableDevMode({ ask = true }: { ask?: boolean } = {}): Promise<boolean> {
  if (ask) {
    const ok = await confirmDialog(tdev('disableAsk'), {
      danger: true,
      title: tdev('disableTitle'),
      okLabel: tdev('disableOk'),
    });
    if (!ok) return false;
  }
  if (getState().prefs.devMode) {
    // Best effort: a failure here must not keep the mode on.
    await quiet(() => api().dev.logFollow(false));
    await quiet(() => api().dev.requestsClear());
    await updatePrefs({ devMode: false });
  }
  for (const path of [DEV_TAB, GALLERY_TAB])
    if (getState().tabs.some((x) => x.path === path)) await closeTab(path);
  announce(tdev('announceOff'));
  return true;
}
