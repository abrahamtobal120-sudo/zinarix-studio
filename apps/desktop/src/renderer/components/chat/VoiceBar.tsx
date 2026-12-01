import './voice.css';
import type { VoiceBackendId, VoiceSnapshot } from '../../../shared/voiceSession';
import { Button, IconButton } from '../../ui';
import { Icon } from '../Icon';
import type { VoiceCaption } from './useVoiceChat';
import { tvoice } from './voiceStrings';

const STATE_LABEL = {
  connecting: 'connecting',
  listening: 'listening',
  hearing: 'hearing',
  thinking: 'thinking',
  working: 'working',
  speaking: 'speaking',
  confirming: 'confirming',
} as const;

/** 3.2a: the "Hablar" button of the chat box bar. */
export function VoiceButton({
  live,
  onStart,
  onStop,
}: {
  live: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <IconButton
      className={`bar-btn voice-btn${live ? ' is-live' : ''}`}
      label={live ? tvoice('stop') : tvoice('start')}
      hint={live ? undefined : tvoice('hint')}
      pressed={live}
      variant={live ? 'danger' : 'ghost'}
      icon={<Icon name="waves" size={15} />}
      onClick={live ? onStop : onStart}
    />
  );
}

/**
 * 3.2a: while a voice conversation is on, a bar above the message box says clearly that the
 * microphone is open, what is happening (listening, thinking, the agent working, speaking),
 * where the voice goes, the last things said, and how to end it.
 */
export function VoiceBar({
  snap,
  backend,
  level,
  captions,
  onStop,
}: {
  snap: VoiceSnapshot;
  backend: { id: VoiceBackendId; label: string } | null;
  level: number;
  captions: VoiceCaption[];
  onStop: () => void;
}) {
  const st = snap.state;
  if (st === 'off' || st === 'error') return null;
  const label = tvoice(STATE_LABEL[st]);
  const shown = captions.slice(-2);
  return (
    <section className="voice-bar" data-state={st} aria-label={tvoice('region')}>
      <div className="voice-bar-head">
        <span className="voice-bar-mic">
          <span className="voice-dot" aria-hidden="true" />
          <strong>{tvoice('micOpen')}</strong>
        </span>
        <span className="voice-bar-state" role="status">
          {label}
          {st === 'speaking' && (
            <span className="voice-bar-hint"> · {tvoice('interruptHint')}</span>
          )}
        </span>
        <span
          className="voice-meter"
          role="meter"
          aria-label={tvoice('level')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level * 100)}
        >
          <span style={{ transform: `scaleX(${Math.max(0.04, level)})` }} />
        </span>
        {backend && (
          <span className="voice-bar-engine" title={backend.label}>
            {backend.label} · {tvoice(backend.id === 'local' ? 'local' : 'cloud')}
          </span>
        )}
        <Button
          size="sm"
          variant="danger"
          className="voice-bar-stop"
          start={<Icon name="stop" size={12} />}
          onClick={onStop}
        >
          {tvoice('stop')}
        </Button>
      </div>
      {shown.length > 0 && (
        <ul className="voice-captions" aria-live="polite">
          {shown.map((c, i) => (
            <li key={`${i}-${c.who}`} className={`voice-caption is-${c.who}`}>
              <span className="voice-caption-who">{tvoice(c.who === 'user' ? 'you' : 'ai')}</span>
              <span className="voice-caption-text">{c.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
