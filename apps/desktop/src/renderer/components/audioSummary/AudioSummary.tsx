/**
 * 3.3: "Escuchar el resumen". A dialog that asks main for the spoken summary of a chat, a
 * background task or the day, plays it as soon as it is ready and shows what it says. It starts
 * with the free system voice; a paid voice is used only when the user picks it and presses the
 * button that shows its cost.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AudioSummaryVoice } from '../../../shared/api';
import {
  SYSTEM_VOICE,
  type AudioSummaryResult,
  type AudioSummarySource,
  type AudioVoiceChoice,
} from '../../../shared/audioSummary';
import { api } from '../../store';
import { Button, Modal, Select, Spinner } from '../../ui';
import { tsum } from './audioSummaryStrings';
import './audioSummary.css';

// ---------------- Who is open ----------------

let current: { source: AudioSummarySource; n: number } | null = null;
let counter = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Opens the dialog and starts the summary of `source`. */
export function openAudioSummary(source: AudioSummarySource): void {
  current = { source, n: ++counter };
  emit();
}

function closeAudioSummary(): void {
  current = null;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Mounted once (Modals): shows the dialog while one is open. */
export function AudioSummaryHost() {
  const open = useSyncExternalStore(subscribe, () => current);
  if (!open) return null;
  return <AudioSummaryDialog key={open.n} source={open.source} />;
}

// ---------------- The dialog ----------------

type Stage = 'gather' | 'write' | 'voice';

const keyOf = (v: Pick<AudioVoiceChoice, 'provider' | 'model'>) => `${v.provider}/${v.model}`;
const money = (usd: number) => (usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2));

function AudioSummaryDialog({ source }: { source: AudioSummarySource }) {
  const [voices, setVoices] = useState<AudioSummaryVoice[]>([]);
  const [localOnly, setLocalOnly] = useState(false);
  const [choice, setChoice] = useState(keyOf(SYSTEM_VOICE));
  const [stage, setStage] = useState<Stage | null>(null);
  const [result, setResult] = useState<AudioSummaryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const run = useRef<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  const make = async (voice?: AudioVoiceChoice) => {
    const id = `sum-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (run.current) void api().audioSummary.abort(run.current);
    run.current = id;
    setError(null);
    setStage('gather');
    try {
      const r = await api().audioSummary.make(id, source, voice);
      if (run.current !== id) return;
      setResult(r);
    } catch (e) {
      if (run.current !== id) return;
      setError(
        String(e instanceof Error ? e.message : e).replace(
          /^Error invoking remote method '[^']+': (Error: )?/,
          '',
        ),
      );
    } finally {
      if (run.current === id) {
        run.current = null;
        setStage(null);
      }
    }
  };

  useEffect(() => {
    const off = api().on((ev) => {
      if (ev.type === 'audioSummary' && ev.requestId === run.current) setStage(ev.stage);
    });
    void api()
      .audioSummary.voices()
      .then((v) => {
        setVoices(v.voices);
        setLocalOnly(v.localOnly);
      })
      .catch(() => undefined);
    void make();
    return () => {
      off();
      if (run.current) void api().audioSummary.abort(run.current);
      run.current = null;
    };
    // Once per opening (the host remounts the dialog for a new source).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The audio: a blob URL of the bytes main sent; it plays on its own when it arrives.
  useEffect(() => {
    if (!result) return;
    const u = URL.createObjectURL(new Blob([result.bytes as BlobPart], { type: result.mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [result]);
  useEffect(() => {
    if (!url) return;
    try {
      // Plays on its own; a browser that blocks it leaves the controls to the user.
      void Promise.resolve(audio.current?.play()).catch(() => undefined);
    } catch {
      /* no autoplay here */
    }
  }, [url]);

  const byKey = useMemo(() => new Map(voices.map((v) => [keyOf(v), v])), [voices]);
  const picked = byKey.get(choice);
  const paid = !!picked && !picked.local;
  const options = [
    { value: keyOf(SYSTEM_VOICE), label: tsum('systemVoice') },
    ...voices
      .filter((v) => keyOf(v) !== keyOf(SYSTEM_VOICE))
      .map((v) => ({
        value: keyOf(v),
        label: `${v.providerName} · ${v.label}${
          v.local
            ? ` (${tsum('free')})`
            : v.estimate.usd !== null
              ? ` (${tsum('cost', { usd: money(v.estimate.usd) })})`
              : ''
        }`,
      })),
  ];

  const busy = stage !== null;
  const usedKey = result ? keyOf(result.voice) : null;
  const writer = result
    ? result.writer
      ? tsum('writtenBy', { m: result.writer })
      : result.writerNote === 'no-model'
        ? tsum('plainNoModel')
        : result.writerNote === 'failed'
          ? tsum('plainFailed')
          : tsum('plain')
    : '';
  const secs = result?.seconds ? tsum('seconds', { s: Math.round(result.seconds) }) : '';

  return (
    <Modal
      size="md"
      title={result?.title ? `${tsum('title')}: ${result.title}` : tsum('title')}
      onClose={closeAudioSummary}
      className="asum"
      footer={
        <div className="asum-foot">
          {busy ? (
            <Button
              onClick={() => {
                if (run.current) void api().audioSummary.abort(run.current);
              }}
            >
              {tsum('cancel')}
            </Button>
          ) : (
            <Button
              variant={paid && choice !== usedKey ? 'primary' : 'secondary'}
              onClick={() => {
                const v = picked ?? null;
                void make(
                  v && keyOf(v) !== keyOf(SYSTEM_VOICE)
                    ? { provider: v.provider, model: v.model }
                    : undefined,
                );
              }}
            >
              {paid && choice !== usedKey
                ? `${tsum('makeWith')}${
                    picked!.estimate.usd !== null
                      ? ` (${tsum('cost', { usd: money(picked!.estimate.usd) })})`
                      : ''
                  }`
                : tsum('remake')}
            </Button>
          )}
        </div>
      }
    >
      <div className="asum-body">
        <div className="asum-voice">
          <label htmlFor="asum-voice">{tsum('voiceLabel')}</label>
          <Select
            id="asum-voice"
            value={choice}
            disabled={busy || localOnly}
            options={options}
            onChange={(e) => setChoice(e.target.value)}
          />
        </div>
        {localOnly && <p className="asum-note">{tsum('localOnly')}</p>}
        {paid && picked && (
          <p className="asum-note">{tsum('paidNote', { p: picked.providerName })}</p>
        )}

        <div className="asum-status" role="status" aria-live="polite">
          {busy ? (
            <span className="asum-stage">
              <Spinner size="sm" />
              {tsum(stage)}
            </span>
          ) : result ? (
            tsum('ready', { s: secs })
          ) : null}
        </div>
        {error && (
          <p className="asum-error" role="alert">
            {tsum('failed', { e: error })}
          </p>
        )}

        {result && url && (
          <>
            <audio
              ref={audio}
              className="asum-audio"
              controls
              src={url}
              aria-label={tsum('player')}
            />
            <div className="asum-meta">
              <span>{writer}</span>
              {result.usd > 0 && <span>{tsum('spent', { usd: money(result.usd) })}</span>}
            </div>
            <h3 className="asum-h">{tsum('transcript')}</h3>
            <p className="asum-text">{result.text}</p>
            <div className="asum-file">
              <span className="asum-path" title={result.path}>
                {tsum('savedAt', { path: result.path })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void api().audioSummary.reveal(result.path)}
              >
                {tsum('reveal')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
