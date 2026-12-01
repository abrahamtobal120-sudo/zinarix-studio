import { getState, setState } from '../../store';
import type { SectionId } from './sections';

/**
 * Rediseño F6.5.1: going to a section of Settings (and to one of its rows) from a link inside the
 * dialog or from a command. The dialog keeps its open section in its own state, so a dialog that
 * is already open listens here; a closed one opens on that section.
 */
type Listener = (section: SectionId, label?: string) => void;
const listeners = new Set<Listener>();

/** The Settings dialog registers itself while it is open. */
export function onGoToSetting(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Shows `section` (and scrolls to the row named `label`), opening Settings when it is closed. */
export function goToSetting(section: SectionId, label?: string): void {
  if (getState().modal?.kind === 'settings' && listeners.size) {
    for (const fn of listeners) fn(section, label);
    return;
  }
  setState({ modal: { kind: 'settings', section } });
  // The dialog registers once it has rendered; then it scrolls to the row.
  if (label) setTimeout(() => listeners.forEach((fn) => fn(section, label)), 0);
}
