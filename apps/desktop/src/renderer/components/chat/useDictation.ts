import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DICTATION_MAX_SECONDS,
  DICTATION_MIN_SECONDS,
  DICTATION_RATE,
  encodeWav,
  resample,
  toMono,
} from '../../../shared/dictation';
import { lang } from '../../i18n';
import { api } from '../../store';

export type DictationState = 'idle' | 'starting' | 'recording' | 'transcribing';

/** Decodes the recording and turns it into a 16 kHz mono WAV. */
async function toWav(blob: Blob): Promise<{ wav: Uint8Array; seconds: number }> {
  const bytes = await blob.arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } finally {
    void ctx.close();
  }
  let mono: Float32Array;
  try {
    const frames = Math.max(1, Math.ceil(decoded.duration * DICTATION_RATE));
    const off = new OfflineAudioContext(1, frames, DICTATION_RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    mono = (await off.startRendering()).getChannelData(0);
  } catch {
    const chans = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
      decoded.getChannelData(i),
    );
    mono = resample(toMono(chans), decoded.sampleRate, DICTATION_RATE);
  }
  return { wav: encodeWav(mono, DICTATION_RATE), seconds: decoded.duration };
}

interface Session {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  ctx: AudioContext | null;
  raf: number;
  started: number;
  cancelled: boolean;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Records from the microphone only while asked (button or Ctrl+Space held) and hands the text
 * back. The microphone is released as soon as the recording stops.
 */
export function useDictation(opts: {
  onText: (text: string) => void;
  onEmpty: () => void;
  onError: (kind: 'mic' | 'denied' | 'stt', error: unknown) => void;
  /**
   * 3.1b: what to hint besides the project's names: the file being edited (its names go
   * first) and names near the cursor. Read when the recording ends.
   */
  hint?: () => { path?: string; words?: string[] };
}) {
  const [state, setState] = useState<DictationState>('idle');
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const session = useRef<Session | null>(null);
  const request = useRef<string | null>(null);
  const cbs = useRef(opts);
  cbs.current = opts;
  /** A stop asked for while the microphone was still opening. */
  const stopEarly = useRef<'stop' | 'cancel' | null>(null);

  const release = (s: Session) => {
    cancelAnimationFrame(s.raf);
    clearTimeout(s.timer);
    for (const tr of s.stream.getTracks()) tr.stop();
    void s.ctx?.close().catch(() => undefined);
    setLevel(0);
  };

  const finish = useCallback(async (s: Session) => {
    release(s);
    const seconds = (performance.now() - s.started) / 1000;
    if (s.cancelled || seconds < DICTATION_MIN_SECONDS) {
      setState('idle');
      return;
    }
    setState('transcribing');
    const id = `dict-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    request.current = id;
    try {
      const { wav } = await toWav(new Blob(s.chunks, { type: s.recorder.mimeType }));
      const r = await api().dictation.transcribe(id, wav, { lang, ...cbs.current.hint?.() });
      if (request.current !== id) return;
      if (r.text.trim()) cbs.current.onText(r.text);
      else cbs.current.onEmpty();
    } catch (e) {
      if (request.current === id) cbs.current.onError('stt', e);
    } finally {
      if (request.current === id) {
        request.current = null;
        setState('idle');
      }
    }
  }, []);

  const stop = useCallback(
    (cancel = false) => {
      const s = session.current;
      if (!s) {
        if (stopEarly.current !== 'cancel') stopEarly.current = cancel ? 'cancel' : 'stop';
        return;
      }
      session.current = null;
      s.cancelled = cancel;
      if (s.recorder.state !== 'inactive') s.recorder.stop();
      else void finish(s);
    },
    [finish],
  );

  const start = useCallback(async () => {
    if (session.current || state === 'starting' || state === 'transcribing') return;
    stopEarly.current = null;
    setState('starting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (e) {
      setState('idle');
      const name = e instanceof DOMException ? e.name : '';
      const denied = name === 'NotAllowedError' || name === 'SecurityError';
      cbs.current.onError(denied ? 'denied' : 'mic', e);
      return;
    }
    if (stopEarly.current === 'cancel') {
      for (const tr of stream.getTracks()) tr.stop();
      setState('idle');
      return;
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const s: Session = {
      stream,
      recorder,
      chunks: [],
      ctx: null,
      raf: 0,
      started: performance.now(),
      cancelled: false,
      timer: setTimeout(() => stop(), DICTATION_MAX_SECONDS * 1000),
    };
    recorder.ondataavailable = (ev) => {
      if (ev.data.size) s.chunks.push(ev.data);
    };
    recorder.onstop = () => void finish(s);
    // Level meter: the user sees the microphone is live and hearing them.
    try {
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const tick = () => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const x of buf) sum += x * x;
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
        setElapsed(Math.floor((performance.now() - s.started) / 1000));
        s.raf = requestAnimationFrame(tick);
      };
      s.ctx = ctx;
      s.raf = requestAnimationFrame(tick);
    } catch {
      /* no meter; the recording still works */
    }
    recorder.start(250);
    session.current = s;
    setElapsed(0);
    setState('recording');
    if (stopEarly.current) {
      const cancel = stopEarly.current === 'cancel';
      stopEarly.current = null;
      stop(cancel);
    }
  }, [finish, state, stop]);

  /** Drops the text of a transcription in progress (the run in main is stopped too). */
  const abort = useCallback(() => {
    const id = request.current;
    if (!id) return stop(true);
    request.current = null;
    void api().dictation.abort(id);
    setState('idle');
  }, [stop]);

  useEffect(
    () => () => {
      const s = session.current;
      session.current = null;
      if (s) {
        s.cancelled = true;
        if (s.recorder.state !== 'inactive') s.recorder.stop();
        release(s);
      }
      if (request.current) void api().dictation.abort(request.current);
      request.current = null;
    },
    [],
  );

  return { state, level, elapsed, start, stop, abort };
}

/**
 * Holding a shortcut to dictate: call `hold()` when the keys go down; releasing Space or Ctrl
 * (or the window losing focus) ends the dictation.
 */
export function useDictationHold(stop: () => void) {
  const held = useRef(false);
  useEffect(() => {
    const end = () => {
      if (!held.current) return;
      held.current = false;
      stop();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ' || e.key === 'Control') end();
    };
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', end);
    };
  }, [stop]);
  return held;
}

/** Ctrl+Space with no other modifier (the dictation shortcut of text boxes). */
export const isDictationKey = (e: {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  code: string;
  key: string;
}) => e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.code === 'Space' || e.key === ' ');
