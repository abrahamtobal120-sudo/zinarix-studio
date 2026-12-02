import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { Button } from '../../ui';
import { Icon } from '../Icon';
import type { ToolStep } from './types';

/** What the card above the details shows of the output: its last characters. */
export const SHOWN_OUTPUT = 20000;

/** "320 ms", "4.2 s", "1 min 05 s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** The arguments as the AI sent them, readable. */
export function argsText(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
}

/** The whole step as plain text (to paste in a bug report or in another chat). */
export function stepText(step: ToolStep): string {
  const lines = [`${step.name} (${step.status})`];
  if (step.agent) lines.push(`${t('toolDetailsBy')}: ${step.agent}`);
  if (step.startedAt && step.endedAt)
    lines.push(`${t('toolDetailsDuration')}: ${formatDuration(step.endedAt - step.startedAt)}`);
  lines.push('', `${t('toolDetailsArgs')}:`, argsText(step.args));
  if (step.summary) lines.push('', step.summary);
  if (step.output) lines.push('', `${t('toolDetailsResult')}:`, step.output);
  return lines.join('\n');
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(id);
  }, [done]);
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => void navigator.clipboard.writeText(text).then(() => setDone(true))}
    >
      <Icon name={done ? 'check' : 'copy'} size={12} /> {done ? t('toolDetailsCopied') : label}
    </Button>
  );
}

/** Ticks once a second while the step runs, so its time counts up. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  return now;
}

/**
 * "Ver detalles de lo que hizo la IA": the exact arguments of the call, how long it took, who
 * made it and the whole result (the card only shows its end), each one to copy.
 */
export function ToolDetails({ step }: { step: ToolStep }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const running = step.status === 'running' || step.status === 'approval';
  const now = useNow(open && running && step.startedAt !== undefined);
  const out = step.output ?? '';
  const args = argsText(step.args);
  const hasArgs = Object.keys(step.args ?? {}).length > 0;
  const duration =
    step.startedAt === undefined
      ? ''
      : step.endedAt !== undefined
        ? formatDuration(step.endedAt - step.startedAt)
        : running
          ? t('toolDetailsRunningFor', { t: formatDuration(now - step.startedAt) })
          : '';
  return (
    <details
      className="tool-details"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <Icon name="search" size={12} /> {t('toolDetails')}
      </summary>
      {open && (
        <div className="tool-details-body">
          <dl className="tool-details-meta">
            {duration && (
              <>
                <dt>{t('toolDetailsDuration')}</dt>
                <dd>{duration}</dd>
              </>
            )}
            {step.agent && (
              <>
                <dt>{t('toolDetailsBy')}</dt>
                <dd>{step.agent}</dd>
              </>
            )}
            <dt>{t('toolDetailsId')}</dt>
            <dd>
              <code>{step.id}</code>
            </dd>
          </dl>
          <div className="tool-details-head">
            <b>{t('toolDetailsArgs')}</b>
            {hasArgs && <CopyButton text={args} label={t('toolDetailsCopy')} />}
          </div>
          {hasArgs ? (
            <pre className="tool-output tool-details-args">{args}</pre>
          ) : (
            <p className="tool-details-none">{t('toolDetailsNoArgs')}</p>
          )}
          <div className="tool-details-head">
            <b>{t('toolDetailsResult')}</b>
            {out && (
              <span className="tool-details-size">
                {t('toolDetailsResultSize', {
                  chars: out.length.toLocaleString(),
                  lines: out.split('\n').length.toLocaleString(),
                })}
              </span>
            )}
            {out && <CopyButton text={out} label={t('toolDetailsCopy')} />}
          </div>
          {!out && <p className="tool-details-none">{t('toolDetailsNoOutput')}</p>}
          {out.length > SHOWN_OUTPUT && (
            <>
              <p className="tool-details-none">{t('toolDetailsTrimmed')}</p>
              <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? t('toolDetailsHideAll') : t('toolDetailsShowAll')}
              </Button>
              {all && <pre className="tool-output tool-details-full">{out}</pre>}
            </>
          )}
          <div className="tool-details-foot">
            <CopyButton text={stepText(step)} label={t('toolDetailsCopyAll')} />
          </div>
        </div>
      )}
    </details>
  );
}
