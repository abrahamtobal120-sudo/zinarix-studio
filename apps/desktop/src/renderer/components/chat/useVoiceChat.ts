import { useCallback, useEffect, useRef, useState } from 'react';
import { resample } from '../../../shared/dictation';
import {
  acceptsAudio,
  bytesFromPcm,
  floatToPcm,
  VOICE_IN_RATE,
  VOICE_OFF,
  voiceLive,
  type VoiceBackendId,
  type VoiceServerEvent,
  type VoiceSnapshot,
} from '../../../shared/voiceSession';
import { lang } from '../../i18n';
import { api } from '../../store';

export interface VoiceCaption {
  who: 'user' | 'assistant';
  text: string;
  final: boolean;
}

interface Mic {
  stream: MediaStream;
  ctx: AudioContext;
  node: ScriptProcessorNode;
}

/**
 * 3.2a: "Hablar con el agente". The microphone opens when the user presses the button and is
 * released when the session ends (by the user, an error, the time limits, or the chat going
 * away). Audio is sent only while main says the session is listening.
 */
export function useVoiceChat(
  key: string,
  opts: {
    /** The chat's agent has to do this; answer with `answer(id, text)`. */
    onAsk: (id: string, text: string) => void;
    onError: (kind: 'denied' | 'mic' | 'failed', error: unknown) => void;
    onStarted?: (label: string) => void;
    onEnded?: () => void;
    /** 3.2b: an approval answered by voice; apply it on its card (if it still offers it). */
    onDecision?: (id: string, decision: 'approve' | 'always' | 'deny') => void;
    /** 3.2b: the user said "para". */
    onStopAgent?: () => void;
  },
) {
  const [snap, setSnap] = useState<VoiceSnapshot>(VOICE_OFF);
  const [backend, setBackend] = useState<{ id: VoiceBackendId; label: string } | null>(null);
  const [level, setLevel] = useState(0);
  const [captions, setCaptions] = useState<VoiceCaption[]>([]);
  const snapNow = useRef<VoiceSnapshot>(VOICE_OFF);
  const mic = useRef<Mic | null>(null);
  const out = useRef<{ ctx: AudioContext; at: number; sources: Set<AudioBufferSourceNode> } | null>(
    null,
  );
  /** Audio still being decoded (a WAV): the answer has not finished playing. */
  const decoding = useRef(0);
  const cbs = useRef(opts);
  cbs.current = opts;
  /** Bumped on each start / stop: late results of an older session are ignored. */
  const gen = useRef(0);

  const closeMic = () => {
    const m = mic.current;
    mic.current = null;
    if (!m) return;
    m.node.onaudioprocess = null;
    try {
      m.node.disconnect();
    } catch {
      /* gone */
    }
    for (const tr of m.stream.getTracks()) tr.stop();
    void m.ctx.close().catch(() => undefined);
    setLevel(0);
  };

  const flush = () => {
    const o = out.current;
    out.current = null;
    decoding.current = 0;
    if (!o) return;
    for (const s of o.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* not started */
      }
    }
    void o.ctx.close().catch(() => undefined);
  };

  /** Tells main the answer finished playing (once everything was played and it sent all). */
  const maybePlayed = () => {
    const s = snapNow.current;
    if (s.state !== 'speaking' || !s.replyDone || s.played) return;
    if ((out.current?.sources.size ?? 0) > 0 || decoding.current > 0) return;
    void api()
      .voice.played(key)
      .catch(() => undefined);
  };

  const play = (buf: AudioBuffer) => {
    if (!out.current) {
      const ctx = new AudioContext();
      out.current = { ctx, at: 0, sources: new Set() };
    }
    const o = out.current;
    const src = o.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(o.ctx.destination);
    const at = Math.max(o.ctx.currentTime + 0.02, o.at);
    src.start(at);
    o.at = at + buf.duration;
    o.sources.add(src);
    src.onended = () => {
      o.sources.delete(src);
      maybePlayed();
    };
  };

  const onEvent = useCallback(
    (e: VoiceServerEvent) => {
      switch (e.type) {
        case 'state': {
          const was = snapNow.current;
          snapNow.current = e.snapshot;
          setSnap(e.snapshot);
          if (e.backend && e.label) setBackend({ id: e.backend, label: e.label });
          if (!voiceLive(e.snapshot.state)) {
            gen.current++;
            closeMic();
            flush();
            if (voiceLive(was.state)) cbs.current.onEnded?.();
            if (e.snapshot.state === 'error' && e.snapshot.error && voiceLive(was.state))
              cbs.current.onError('failed', new Error(e.snapshot.error));
          } else maybePlayed();
          return;
        }
        case 'pcm': {
          if (!voiceLive(snapNow.current.state)) return;
          const n = e.data.byteLength >> 1;
          if (!n) return;
          const v = new DataView(e.data.buffer, e.data.byteOffset, n * 2);
          if (!out.current) out.current = { ctx: new AudioContext(), at: 0, sources: new Set() };
          const buf = out.current.ctx.createBuffer(1, n, e.rate);
          const ch = buf.getChannelData(0);
          for (let i = 0; i < n; i++) ch[i] = v.getInt16(i * 2, true) / 0x8000;
          play(buf);
          return;
        }
        case 'wav': {
          if (!voiceLive(snapNow.current.state)) return;
          if (!out.current) out.current = { ctx: new AudioContext(), at: 0, sources: new Set() };
          const o = out.current;
          const g = gen.current;
          decoding.current++;
          const copy = e.data.slice().buffer;
          void o.ctx
            .decodeAudioData(copy)
            .then((buf) => {
              if (g !== gen.current || out.current !== o) return;
              decoding.current--;
              play(buf);
            })
            .catch(() => {
              if (g !== gen.current) return;
              decoding.current--;
              maybePlayed();
            });
          return;
        }
        case 'caption':
          setCaptions((cur) => {
            const last = cur.at(-1);
            const next =
              last && last.who === e.who && !last.final
                ? [...cur.slice(0, -1), { who: e.who, text: e.text, final: e.final }]
                : [...cur, { who: e.who, text: e.text, final: e.final }];
            return next.slice(-6);
          });
          return;
        case 'ask':
          cbs.current.onAsk(e.id, e.text);
          return;
        case 'flush':
          flush();
          return;
        case 'decision':
          cbs.current.onDecision?.(e.id, e.decision);
          return;
        case 'stopAgent':
          cbs.current.onStopAgent?.();
          return;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  useEffect(
    () =>
      api().on((ev) => {
        if (ev.type === 'voice' && ev.key === key) onEvent(ev.event);
      }),
    [key, onEvent],
  );

  const start = useCallback(async () => {
    if (voiceLive(snapNow.current.state) || mic.current) return;
    const g = ++gen.current;
    setCaptions([]);
    const connecting: VoiceSnapshot = { ...VOICE_OFF, state: 'connecting' };
    snapNow.current = connecting;
    setSnap(connecting);
    // The microphone first: without permission nothing is connected (and nothing is billed).
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e) {
      if (g === gen.current) {
        snapNow.current = VOICE_OFF;
        setSnap(VOICE_OFF);
      }
      const name = e instanceof DOMException ? e.name : '';
      cbs.current.onError(
        name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'mic',
        e,
      );
      return;
    }
    if (g !== gen.current) {
      for (const tr of stream.getTracks()) tr.stop();
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: VOICE_IN_RATE });
    } catch {
      ctx = new AudioContext();
    }
    const node = ctx.createScriptProcessor(2048, 1, 1);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(silent);
    silent.connect(ctx.destination);
    node.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (const x of input) sum += x * x;
      setLevel(Math.min(1, Math.sqrt(sum / input.length) * 4));
      // Only while main listens; the rest is never sent anywhere.
      if (!acceptsAudio(snapNow.current.state)) return;
      const mono =
        ctx.sampleRate === VOICE_IN_RATE
          ? input
          : resample(new Float32Array(input), ctx.sampleRate, VOICE_IN_RATE);
      void api()
        .voice.audio(key, bytesFromPcm(floatToPcm(mono)))
        .catch(() => undefined);
    };
    mic.current = { stream, ctx, node };
    try {
      const r = await api().voice.start(key, { lang: lang === 'en' ? 'en' : 'es' });
      if (g !== gen.current) return;
      setBackend({ id: r.backend, label: r.label });
      cbs.current.onStarted?.(r.label);
    } catch (e) {
      if (g !== gen.current) return;
      gen.current++;
      closeMic();
      flush();
      snapNow.current = VOICE_OFF;
      setSnap(VOICE_OFF);
      cbs.current.onError('failed', e);
    }
  }, [key]);

  const stop = useCallback(() => {
    gen.current++;
    closeMic();
    flush();
    const was = snapNow.current;
    snapNow.current = VOICE_OFF;
    setSnap(VOICE_OFF);
    void api()
      .voice.stop(key)
      .catch(() => undefined);
    if (voiceLive(was.state)) cbs.current.onEnded?.();
  }, [key]);

  const answer = useCallback(
    (id: string, text: string) =>
      void api()
        .voice.answer(key, id, text)
        .catch(() => undefined),
    [key],
  );

  // The chat goes away (closed tab, window): the microphone never stays open.
  useEffect(
    () => () => {
      gen.current++;
      const live = mic.current || voiceLive(snapNow.current.state);
      closeMic();
      flush();
      if (live)
        void api()
          .voice.stop(key)
          .catch(() => undefined);
    },
    [key],
  );

  /** 3.2b: the agent's progress, said aloud while it works. */
  const narrate = useCallback(
    (text: string) =>
      void api()
        .voice.narrate(key, text)
        .catch(() => undefined),
    [key],
  );
  /** 3.2b: an approval of the agent, asked aloud. */
  const approval = useCallback(
    (id: string, question: string, choices: ('approve' | 'always' | 'deny')[]) =>
      void api()
        .voice.approval(key, id, question, choices)
        .catch(() => undefined),
    [key],
  );
  const approvalDone = useCallback(
    (id: string) =>
      void api()
        .voice.approvalDone(key, id)
        .catch(() => undefined),
    [key],
  );

  return {
    snap,
    live: voiceLive(snap.state),
    backend,
    level,
    captions,
    start,
    stop,
    answer,
    narrate,
    approval,
    approvalDone,
  };
}
