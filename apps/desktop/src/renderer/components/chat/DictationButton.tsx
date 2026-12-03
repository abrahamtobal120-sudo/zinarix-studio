import './dictation.css';
import { IconButton } from '../../ui';
import { Icon } from '../Icon';
import { tdict } from './dictationStrings';
import type { DictationState } from './useDictation';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * 3.1a: the 🎤 button of the chat box. While recording it shows that the microphone is open
 * (red dot, time and level) with buttons to finish and to cancel.
 */
export function DictationButton({
  state,
  level,
  elapsed,
  onStart,
  onStop,
  onCancel,
  startLabel = tdict('start'),
  hint = tdict('hint'),
  shortcut = 'Ctrl+Space',
}: {
  state: DictationState;
  level: number;
  elapsed: number;
  onStart: () => void;
  onStop: () => void;
  onCancel: () => void;
  /** 3.1b: the editor and Ctrl+K say what is dictated and use their own shortcut. */
  startLabel?: string;
  hint?: string;
  shortcut?: string;
}) {
  const live = state === 'recording' || state === 'starting';
  return (
    <span className={`dictation${live ? ' is-live' : ''}`} data-state={state}>
      {live && (
        <span className="dictation-live" role="status">
          <span className="dictation-dot" aria-hidden="true" />
          <span className="ui-sr-only">{tdict('recordingLive')}</span>
          <span className="dictation-time" aria-hidden="true">
            {clock(elapsed)}
          </span>
          <span
            className="dictation-meter"
            role="meter"
            aria-label={tdict('level')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
          >
            <span style={{ transform: `scaleX(${Math.max(0.04, level)})` }} />
          </span>
        </span>
      )}
      {live && (
        <IconButton
          className="bar-btn dictation-cancel"
          label={tdict('cancel')}
          shortcut="Esc"
          icon={<Icon name="close" size={14} />}
          onClick={onCancel}
        />
      )}
      {state === 'transcribing' ? (
        <IconButton
          className="bar-btn dictation-btn"
          label={tdict('transcribing')}
          tooltip={tdict('transcribing')}
          loading
          icon={<Icon name="mic" size={15} />}
          onClick={onCancel}
        />
      ) : (
        <IconButton
          className={`bar-btn dictation-btn${live ? ' is-recording' : ''}`}
          label={live ? tdict('stop') : startLabel}
          hint={live ? undefined : hint}
          shortcut={live ? undefined : shortcut}
          pressed={live}
          variant={live ? 'danger' : 'ghost'}
          icon={<Icon name={live ? 'stop' : 'mic'} size={live ? 13 : 15} />}
          onClick={live ? onStop : onStart}
        />
      )}
      <span className="ui-sr-only" aria-live="polite">
        {state === 'transcribing' ? tdict('transcribing') : ''}
      </span>
    </span>
  );
}
