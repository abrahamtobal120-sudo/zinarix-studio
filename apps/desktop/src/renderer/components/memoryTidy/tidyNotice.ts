import type { MemoryTidyState } from '../../../shared/api';
import { getState, setState } from '../../store';
import { pushToast } from '../../ui/Toast';
import { ttidy } from './memoryTidyStrings';

/**
 * Fase 2.4a: a run found new proposals: a notice with "Review" that opens Settings › Memories
 * (only in the window in front, and not when that screen is already open).
 */
export function tidyNotice(state: MemoryTidyState, fresh: number): void {
  if (fresh <= 0 || !state.proposals.length) return;
  if (typeof document !== 'undefined' && !document.hasFocus()) return;
  const modal = getState().modal as { kind?: string; section?: string } | null | undefined;
  if (modal?.kind === 'settings') return;
  pushToast(ttidy('toastFresh', { n: state.proposals.length }), {
    action: {
      label: ttidy('toastReview'),
      run: () => setState({ modal: { kind: 'settings', section: 'memories' } }),
    },
    duration: 12_000,
  });
}
