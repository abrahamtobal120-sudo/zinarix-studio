/**
 * 3.2a: talking with the agent by voice. The state machine (shared/voiceSession.ts) and the
 * sessions of main/voiceSession.ts with each engine:
 * - the local fallback with the real Dictation (whisper.cpp faked by a function that checks the
 *   WAV), the fixed WAV of 3.1a as the microphone and a fake system voice;
 * - OpenAI Realtime and Gemini Live against a small WebSocket server written here, which checks
 *   the key, the setup, the audio format and the ask_agent round trip.
 * And the privacy rule: audio is only taken while a session listens.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { encodeWav, parseWav } from '../src/shared/dictation';
import {
  acceptsAudio,
  bytesFromPcm,
  pcmFromBytes,
  pickVoiceBackend,
  resamplePcm,
  speakable,
  Vad,
  VOICE_IDLE_MS,
  VOICE_OFF,
  voiceLive,
  voiceReduce,
  type VoiceBackendInfo,
  type VoiceEvent,
  type VoiceServerEvent,
  type VoiceSnapshot,
  type VoiceState,
} from '../src/shared/voiceSession';
import { Dictation } from '../src/main/transcribe';
import { VoiceSessions, type VoiceDeps } from '../src/main/voiceSession';

const FIXTURE = join(__dirname, 'fixtures', 'dictation.wav');

const run = (events: VoiceEvent[], from: VoiceSnapshot = VOICE_OFF) =>
  events.reduce<VoiceSnapshot>((s, e) => voiceReduce(s, e), from);
const states = (events: VoiceEvent[]) => {
  const out: VoiceState[] = [];
  events.reduce<VoiceSnapshot>((s, e) => {
    const n = voiceReduce(s, e);
    out.push(n.state);
    return n;
  }, VOICE_OFF);
  return out;
};

describe('state machine', () => {
  it('goes through a whole exchange and back to listening', () => {
    expect(
      states([
        { type: 'start' },
        { type: 'ready' },
        { type: 'speechStart' },
        { type: 'speechEnd' },
        { type: 'ask' },
        { type: 'answered' },
        { type: 'replyStart' },
        { type: 'replyDone' },
        { type: 'played' },
      ]),
    ).toEqual([
      'connecting',
      'listening',
      'hearing',
      'thinking',
      'working',
      'thinking',
      'speaking',
      'speaking',
      'listening',
    ]);
    const s = run([
      { type: 'start' },
      { type: 'ready' },
      { type: 'speechStart' },
      { type: 'speechEnd' },
      { type: 'replyStart' },
      { type: 'replyDone' },
      { type: 'played' },
    ]);
    expect(s).toMatchObject({ state: 'listening', replies: 1, replyDone: false, played: false });
  });

  it('an answer ends only when it was all sent and all played (either order)', () => {
    const speaking = run([{ type: 'start' }, { type: 'ready' }, { type: 'replyStart' }]);
    expect(speaking.state).toBe('speaking');
    const a = voiceReduce(speaking, { type: 'played' });
    expect(a).toMatchObject({ state: 'speaking', played: true });
    expect(voiceReduce(a, { type: 'replyDone' }).state).toBe('listening');
    const b = voiceReduce(speaking, { type: 'replyDone' });
    expect(b).toMatchObject({ state: 'speaking', replyDone: true });
    expect(voiceReduce(b, { type: 'played' }).state).toBe('listening');
  });

  it('ignores events that do not fit (a late message never reopens a session)', () => {
    for (const e of [
      'ready',
      'speechStart',
      'speechEnd',
      'replyStart',
      'replyDone',
      'played',
      'ask',
      'answered',
      'nothing',
    ] as const)
      expect(voiceReduce(VOICE_OFF, { type: e })).toBe(VOICE_OFF);
    const listening = run([{ type: 'start' }, { type: 'ready' }]);
    expect(voiceReduce(listening, { type: 'answered' })).toBe(listening);
    expect(voiceReduce(listening, { type: 'played' })).toBe(listening);
    const working = run([{ type: 'start' }, { type: 'ready' }, { type: 'ask' }]);
    // While the agent works, nothing the engine says changes the state but its answer.
    for (const e of ['speechStart', 'replyStart', 'replyDone', 'played'] as const)
      expect(voiceReduce(working, { type: e })).toBe(working);
    // start while on does nothing.
    expect(voiceReduce(listening, { type: 'start' })).toBe(listening);
  });

  it('stop ends from any state; an error ends with its message', () => {
    const all: VoiceEvent[][] = [
      [{ type: 'start' }],
      [{ type: 'start' }, { type: 'ready' }],
      [{ type: 'start' }, { type: 'ready' }, { type: 'speechStart' }],
      [{ type: 'start' }, { type: 'ready' }, { type: 'speechStart' }, { type: 'speechEnd' }],
      [{ type: 'start' }, { type: 'ready' }, { type: 'ask' }],
      [{ type: 'start' }, { type: 'ready' }, { type: 'replyStart' }],
    ];
    for (const evs of all) {
      const s = run(evs);
      expect(voiceLive(s.state)).toBe(true);
      expect(voiceReduce(s, { type: 'stop' })).toEqual(VOICE_OFF);
      expect(voiceReduce(s, { type: 'error', message: 'x' })).toMatchObject({
        state: 'error',
        error: 'x',
      });
    }
    // After an error, a new start works.
    const err = run([{ type: 'start' }, { type: 'error', message: 'x' }]);
    expect(voiceReduce(err, { type: 'start' }).state).toBe('connecting');
  });

  it('nothing heard goes back to listening; a reply with no audio too', () => {
    expect(
      run([{ type: 'start' }, { type: 'ready' }, { type: 'speechStart' }, { type: 'nothing' }])
        .state,
    ).toBe('listening');
    expect(
      run([
        { type: 'start' },
        { type: 'ready' },
        { type: 'speechStart' },
        { type: 'speechEnd' },
        { type: 'nothing' },
      ]).state,
    ).toBe('listening');
    expect(
      run([{ type: 'start' }, { type: 'ready' }, { type: 'speechEnd' }, { type: 'replyDone' }])
        .state,
    ).toBe('listening');
  });

  it('the microphone may be open only while on, and audio counts only when it can be used', () => {
    const live: VoiceState[] = [
      'connecting',
      'listening',
      'hearing',
      'thinking',
      'working',
      'speaking',
      'confirming',
    ];
    for (const s of live) expect(voiceLive(s)).toBe(true);
    expect(voiceLive('off')).toBe(false);
    expect(voiceLive('error')).toBe(false);
    const takes = (['off', 'error', ...live] as VoiceState[]).filter(acceptsAudio);
    // 3.2b: also while it speaks (to be interrupted), works ("para") and waits for a "sí".
    expect(takes).toEqual(['listening', 'hearing', 'working', 'speaking', 'confirming']);
  });
});

describe('engine choice', () => {
  const list = (
    ready: Partial<Record<'openai' | 'gemini' | 'local', boolean>>,
  ): VoiceBackendInfo[] => [
    { id: 'openai', label: 'o', cloud: true, ready: !!ready.openai, note: '' },
    { id: 'gemini', label: 'g', cloud: true, ready: !!ready.gemini, note: '' },
    { id: 'local', label: 'l', cloud: false, ready: !!ready.local, note: '' },
  ];
  it('auto: OpenAI, then Gemini, then local; a fixed one or nothing', () => {
    expect(
      pickVoiceBackend(list({ openai: true, gemini: true, local: true }), 'auto', false)?.id,
    ).toBe('openai');
    expect(pickVoiceBackend(list({ gemini: true, local: true }), 'auto', false)?.id).toBe('gemini');
    expect(pickVoiceBackend(list({ local: true }), 'auto', false)?.id).toBe('local');
    expect(pickVoiceBackend(list({ openai: true, local: true }), 'local', false)?.id).toBe('local');
    expect(pickVoiceBackend(list({ local: true }), 'gemini', false)).toBeNull();
    expect(pickVoiceBackend(list({}), 'auto', false)).toBeNull();
  });
  it('100 % local mode never picks a cloud engine', () => {
    expect(pickVoiceBackend(list({ openai: true, gemini: true }), 'auto', true)).toBeNull();
    expect(pickVoiceBackend(list({ openai: true, local: true }), 'openai', true)).toBeNull();
    expect(pickVoiceBackend(list({ openai: true, local: true }), 'auto', true)?.id).toBe('local');
  });
});

/** PCM16 16 kHz: silence or a tone. */
const tone = (ms: number, amp = 0.3, f = 220) =>
  Int16Array.from({ length: (16 * ms) | 0 }, (_, i) =>
    Math.round(Math.sin((2 * Math.PI * f * i) / 16000) * amp * 32767),
  );
const silence = (ms: number) => new Int16Array((16 * ms) | 0);
const noise = (ms: number, amp = 0.002) =>
  Int16Array.from({ length: (16 * ms) | 0 }, () =>
    Math.round((Math.random() * 2 - 1) * amp * 32767),
  );

describe('voice activity (local fallback)', () => {
  it('cuts one utterance with the start kept, ends after the silence', () => {
    const vad = new Vad();
    const evs = [...vad.feed(noise(500)), ...vad.feed(tone(800)), ...vad.feed(silence(400))];
    expect(evs.map((e) => e.type)).toEqual(['start']);
    const end = vad.feed(silence(600));
    expect(end.map((e) => e.type)).toEqual(['end']);
    const u = end[0] as Extract<(typeof end)[0], { type: 'end' }>;
    // The tone, the pre-roll before it and the silence that ended it.
    expect(u.seconds).toBeGreaterThan(0.8 + 0.25);
    expect(u.seconds).toBeLessThan(0.8 + 0.4 + 0.8 + 0.1);
  });
  it('background noise and clicks do not start speech', () => {
    const vad = new Vad();
    expect(vad.feed(noise(3000))).toEqual([]);
    expect(vad.feed(tone(30))).toEqual([]);
    expect(vad.feed(silence(500))).toEqual([]);
    expect(vad.active).toBe(false);
  });
  it('a long monologue is cut at the limit', () => {
    const vad = new Vad({ maxMs: 2000 });
    const evs = vad.feed(tone(2600));
    // Cut at 2 s; the voice goes on, so a second utterance starts.
    expect(evs.map((e) => e.type)).toEqual(['start', 'end', 'start']);
    expect((evs[1] as { seconds: number }).seconds).toBeCloseTo(2, 1);
  });
});

describe('audio helpers and what is said', () => {
  it('PCM round trip and 16 → 24 kHz', () => {
    const p = Int16Array.from([0, 1000, -1000, 32767, -32768]);
    expect([...pcmFromBytes(bytesFromPcm(p))]).toEqual([...p]);
    const up = resamplePcm(tone(100), 16_000, 24_000);
    expect(up.length).toBe(2400);
  });
  it('speakable: no Markdown or code, short, cut at a sentence', () => {
    const md =
      '## Listo\n\nCambié **3 archivos**:\n\n- `src/a.ts`\n- [b.ts](src/b.ts)\n\n```ts\nconst x = 1;\n```\n\nVer https://example.com para más.';
    const s = speakable(md);
    expect(s).not.toMatch(/[#*`[\]]|const x|https?:/);
    expect(s).toContain('Cambié 3 archivos');
    expect(s).toContain('src/a.ts');
    expect(s).toContain('el código está en el chat');
    const long = Array.from({ length: 60 }, (_, i) => `Esta es la frase número ${i}.`).join(' ');
    const cut = speakable(long);
    expect(cut.length).toBeLessThan(700);
    expect(cut).toMatch(/\.\s+El resto está en el chat\.$/);
    expect(speakable('```\nonly code\n```').trim()).toBe('(el código está en el chat)');
  });
});

/* ---------- sessions ---------- */

interface Rec {
  events: VoiceServerEvent[];
  sink: (e: VoiceServerEvent) => void;
  states: () => VoiceState[];
  waitFor: (pred: (e: VoiceServerEvent) => boolean, ms?: number) => Promise<VoiceServerEvent>;
}
function recorder(): Rec {
  const events: VoiceServerEvent[] = [];
  const waiters: { pred: (e: VoiceServerEvent) => boolean; res: (e: VoiceServerEvent) => void }[] =
    [];
  return {
    events,
    sink: (e) => {
      events.push(e);
      for (const w of [...waiters])
        if (w.pred(e)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.res(e);
        }
    },
    states: () => events.flatMap((e) => (e.type === 'state' ? [e.snapshot.state] : [])),
    waitFor: (pred, ms = 5000) => {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('timeout waiting for a voice event')), ms);
        waiters.push({
          pred,
          res: (e) => {
            clearTimeout(t);
            res(e);
          },
        });
      });
    },
  };
}
const isState = (s: VoiceState) => (e: VoiceServerEvent) =>
  e.type === 'state' && e.snapshot.state === s;

/** A 16 kHz WAV of the system voice saying something, in 0.1 s chunks. */
async function fixtureChunks(): Promise<Uint8Array[]> {
  const wav = new Uint8Array(await readFile(FIXTURE));
  const info = parseWav(wav);
  expect(info.rate).toBe(16_000);
  const pcm = wav.subarray(info.dataOffset);
  const out: Uint8Array[] = [];
  for (let i = 0; i < pcm.byteLength; i += 3200) out.push(pcm.slice(i, i + 3200));
  return out;
}

type Provider = {
  id: string;
  base: string;
  auth: { type: 'bearer' } | { type: 'header'; header: string };
};
function fakeCore(providers: Provider[]) {
  return {
    connectedProviders: async () => providers.map((p) => ({ id: p.id })),
    providerConfig: async (id: string) => {
      const p = providers.find((x) => x.id === id)!;
      return {
        baseUrl: p.base,
        extraHeaders: {},
        entry: { auth: p.auth },
        apiKey: { isEmpty: false, reveal: () => `key-${id}` },
      };
    },
  } as unknown as VoiceDeps['core'];
}

const speakWav = encodeWav(
  new Float32Array(22050 / 2).map((_, i) => Math.sin(i / 8) * 0.4),
  22050,
);

function localDeps(over: Partial<VoiceDeps> & { heard?: string } = {}) {
  const wavs: { seconds: number; peak: number }[] = [];
  const dictation = new Dictation({
    core: fakeCore([]) as never,
    dataDir: '/nowhere',
    localOnly: () => false,
    whisper: () => ({ bin: 'whisper-cli', model: 'ggml-base.bin' }),
    run: async (_bin, args) => {
      // The utterance reaches whisper as a 16 kHz mono WAV with the voice in it.
      const file = args[args.indexOf('-f') + 1]!;
      const w = new Uint8Array(await readFile(file));
      const info = parseWav(w);
      let peak = 0;
      const v = new DataView(w.buffer, w.byteOffset + info.dataOffset);
      for (let i = 0; i + 1 < w.byteLength - info.dataOffset; i += 2)
        peak = Math.max(peak, Math.abs(v.getInt16(i, true)) / 32768);
      wavs.push({ seconds: info.seconds, peak });
      expect(info).toMatchObject({ rate: 16_000, channels: 1 });
      return { code: 0, out: over.heard ?? 'Add a test for the sum function.', err: '' };
    },
  });
  const spoken: string[] = [];
  const deps: VoiceDeps = {
    core: fakeCore([]),
    localOnly: () => false,
    dictation,
    speak: async (text) => {
      spoken.push(text);
      return speakWav;
    },
    canSpeak: async () => true,
    prefs: () => ({ backend: 'auto' }),
    ...over,
  };
  return { deps, wavs, spoken };
}

describe('VoiceSessions: local fallback (whisper + the chat + the system voice)', () => {
  afterEach(() => vi.useRealTimers());

  it('hears the WAV, asks the chat, says the answer and listens again', async () => {
    const { deps, wavs, spoken } = localDeps();
    const v = new VoiceSessions(deps);
    const r = recorder();
    // No session: the microphone's audio is not taken.
    expect(v.audio('w:c', bytesFromPcm(tone(100)))).toBe(false);
    const started = await v.start('w:c', 1, r.sink, { lang: 'en' });
    expect(started.backend).toBe('local');
    expect(r.states()).toEqual(['connecting', 'listening']);
    for (const c of await fixtureChunks()) expect(v.audio('w:c', c)).toBe(true);
    for (let i = 0; i < 12; i++) v.audio('w:c', bytesFromPcm(silence(100)));
    const ask = (await r.waitFor((e) => e.type === 'ask')) as Extract<
      VoiceServerEvent,
      { type: 'ask' }
    >;
    expect(ask.text).toBe('Add a test for the sum function.');
    expect(r.states()).toEqual(['connecting', 'listening', 'hearing', 'thinking', 'working']);
    expect(wavs).toHaveLength(1);
    expect(wavs[0]!.seconds).toBeGreaterThan(1);
    expect(wavs[0]!.peak).toBeGreaterThan(0.05);
    expect(r.events).toContainEqual({ type: 'caption', who: 'user', text: ask.text, final: true });
    // 3.2b: while the agent works the audio goes to the side detector (to hear "para"), not
    // to whisper as a new request.
    expect(v.audio('w:c', bytesFromPcm(tone(100)))).toBe(true);
    expect(wavs).toHaveLength(1);
    v.answer(
      'w:c',
      ask.id,
      '## Done\n\nI added `sum.test.ts`:\n\n```ts\nexpect(sum(1, 2)).toBe(3);\n```',
    );
    const wav = await r.waitFor((e) => e.type === 'wav');
    expect(wav).toEqual({ type: 'wav', data: speakWav });
    expect(spoken).toEqual(['Done. I added sum.test.ts: (the code is in the chat)']);
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'speaking' && e.snapshot.replyDone,
    );
    // 3.2b: taken while it speaks (to hear an interruption); a 0.1 s sound does not cut it.
    expect(v.audio('w:c', bytesFromPcm(tone(100)))).toBe(true);
    expect(r.states().at(-1)).toBe('speaking');
    v.played('w:c');
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'listening' && e.snapshot.replies === 1,
    );
    expect(v.audio('w:c', bytesFromPcm(silence(100)))).toBe(true);
    // An answer for an old ask is ignored.
    v.answer('w:c', ask.id, 'again');
    expect(spoken).toHaveLength(1);
    v.stop('w:c');
    expect(r.states().at(-1)).toBe('off');
    expect(r.events.at(-1)).toEqual({ type: 'flush' });
    expect(v.audio('w:c', bytesFromPcm(tone(100)))).toBe(false);
    expect(v.active).toBe(0);
  });

  it('silence and empty transcripts go back to listening without asking', async () => {
    const { deps, wavs } = localDeps({ heard: '[BLANK_AUDIO]' });
    const v = new VoiceSessions(deps);
    const r = recorder();
    await v.start('k', 1, r.sink);
    for (let i = 0; i < 20; i++) v.audio('k', bytesFromPcm(noise(100)));
    expect(wavs).toHaveLength(0);
    v.audio('k', bytesFromPcm(tone(700)));
    v.audio('k', bytesFromPcm(silence(1000)));
    await r.waitFor(
      (e) =>
        e.type === 'state' && e.snapshot.state === 'listening' && r.states().includes('thinking'),
    );
    expect(r.events.some((e) => e.type === 'ask')).toBe(false);
    v.stop('k');
  });

  it('without whisper or the system voice it does not start, and says why', async () => {
    const noStt = localDeps();
    noStt.deps.dictation = {
      engines: async () => [
        {
          id: 'local',
          label: 'w',
          ready: false,
          cloud: false,
          note: 'No se encontró whisper-cli.',
        },
      ],
      transcribe: async () => ({ text: '', engine: '', seconds: 0 }),
      abort: () => undefined,
    };
    const v = new VoiceSessions(noStt.deps);
    const r = recorder();
    await expect(v.start('k', 1, r.sink)).rejects.toThrow(/OpenAI o Gemini|whisper/);
    expect(r.states()).toEqual(['connecting', 'error']);
    expect(v.audio('k', bytesFromPcm(tone(100)))).toBe(false);
    const mute = localDeps({ canSpeak: async () => false });
    const v2 = new VoiceSessions(mute.deps);
    await expect(v2.start('k', 1, recorder().sink, { backend: 'local' })).rejects.toThrow(
      /voz del sistema/,
    );
  });

  it('ends by itself after minutes with nobody speaking, and with its window', async () => {
    vi.useFakeTimers();
    const { deps } = localDeps();
    const v = new VoiceSessions(deps);
    const r = recorder();
    await v.start('1:a', 1, r.sink);
    await vi.advanceTimersByTimeAsync(VOICE_IDLE_MS + 10);
    expect(r.states().at(-1)).toBe('off');
    expect(r.events.some((e) => e.type === 'caption' && /5 minutos/.test(e.text))).toBe(true);
    vi.useRealTimers();
    const r2 = recorder();
    const r3 = recorder();
    await v.start('1:b', 1, r2.sink);
    await v.start('2:b', 2, r3.sink);
    v.stopOwner(1);
    expect(r2.states().at(-1)).toBe('off');
    expect(r3.states().at(-1)).toBe('listening');
    v.stop('2:b');
  });

  it('a new start of the same chat ends the old session first', async () => {
    const { deps } = localDeps();
    const v = new VoiceSessions(deps);
    const a = recorder();
    const b = recorder();
    await v.start('k', 1, a.sink);
    await v.start('k', 1, b.sink);
    expect(a.states().at(-1)).toBe('off');
    expect(v.active).toBe(1);
    v.stop('k');
  });
});

/* ---------- a tiny WebSocket server ---------- */

interface Conn {
  req: IncomingMessage;
  got: Record<string, unknown>[];
  send: (o: unknown) => void;
  close: () => void;
  waitFor: (
    pred: (m: Record<string, unknown>) => boolean,
    ms?: number,
  ) => Promise<Record<string, unknown>>;
}

function frame(text: string): Buffer {
  const body = Buffer.from(text, 'utf8');
  const head =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : body.length < 65536
        ? Buffer.from([0x81, 126, body.length >> 8, body.length & 255])
        : (() => {
            const h = Buffer.alloc(10);
            h[0] = 0x81;
            h[1] = 127;
            h.writeBigUInt64BE(BigInt(body.length), 2);
            return h;
          })();
  return Buffer.concat([head, body]);
}

function wsServer(onConn: (c: Conn) => void): Promise<{ server: Server; port: number }> {
  const server = createServer((_q, s) => s.writeHead(426).end());
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const key = String(req.headers['sec-websocket-key']);
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buf = Buffer.alloc(0);
    const got: Record<string, unknown>[] = [];
    const waiters: {
      pred: (m: Record<string, unknown>) => boolean;
      res: (m: Record<string, unknown>) => void;
    }[] = [];
    const c: Conn = {
      req,
      got,
      send: (o) => socket.write(frame(JSON.stringify(o))),
      close: () => {
        socket.write(Buffer.from([0x88, 2, 0x03, 0xe8]));
        socket.end();
      },
      waitFor: (pred, ms = 5000) => {
        const hit = got.find(pred);
        if (hit) return Promise.resolve(hit);
        return new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('timeout waiting for a client message')), ms);
          waiters.push({ pred, res: (m) => (clearTimeout(t), res(m)) });
        });
      },
    };
    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const op = buf[0]! & 0x0f;
        let len = buf[1]! & 0x7f;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          at = 10;
        }
        const masked = (buf[1]! & 0x80) !== 0;
        const mask = masked ? buf.subarray(at, at + 4) : null;
        if (masked) at += 4;
        if (buf.length < at + len) return;
        const payload = Buffer.from(buf.subarray(at, at + len));
        if (mask) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!;
        buf = buf.subarray(at + len);
        if (op === 8) {
          socket.end();
          return;
        }
        if (op !== 1) continue;
        const m = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
        got.push(m);
        for (const w of [...waiters])
          if (w.pred(m)) {
            waiters.splice(waiters.indexOf(w), 1);
            w.res(m);
          }
      }
    });
    socket.on('error', () => undefined);
    onConn(c);
  });
  return new Promise((res) =>
    server.listen(0, '127.0.0.1', () =>
      res({ server, port: (server.address() as AddressInfo).port }),
    ),
  );
}

const b64pcm = (p: Int16Array) => Buffer.from(bytesFromPcm(p)).toString('base64');

describe('VoiceSessions: OpenAI Realtime', () => {
  let server: Server;
  let port: number;
  const conns: Conn[] = [];
  beforeAll(async () => {
    ({ server, port } = await wsServer((c) => conns.push(c)));
  });
  afterAll(() => server.close());

  const deps = (): VoiceDeps => ({
    ...localDeps().deps,
    core: fakeCore([
      { id: 'openai', base: `http://127.0.0.1:${port}/v1`, auth: { type: 'bearer' } },
    ]),
  });

  it('connects with the key, sets up ask_agent, streams 24 kHz audio and says the answer', async () => {
    const v = new VoiceSessions(deps());
    const r = recorder();
    const started = await v.start('w:o', 1, r.sink, { lang: 'es' });
    expect(started).toEqual({ backend: 'openai', label: 'OpenAI Realtime' });
    const c = conns.at(-1)!;
    expect(c.req.url).toBe('/v1/realtime?model=gpt-realtime');
    expect(c.req.headers.authorization).toBe('Bearer key-openai');
    const setup = (await c.waitFor((m) => m.type === 'session.update')) as {
      session: {
        instructions: string;
        audio: {
          input: { format: { rate: number }; turn_detection: { type: string } };
          output: { format: { rate: number } };
        };
        tools: { type: string; name: string; parameters: { required: string[] } }[];
      };
    };
    expect(setup.session.instructions).toMatch(/ask_agent/);
    expect(setup.session.audio.input.format.rate).toBe(24_000);
    expect(setup.session.audio.input.turn_detection.type).toBe('server_vad');
    expect(setup.session.tools).toEqual([
      expect.objectContaining({
        type: 'function',
        name: 'ask_agent',
        parameters: expect.objectContaining({ required: ['request'] }),
      }),
    ]);
    // 0.1 s at 16 kHz arrives as 0.1 s at 24 kHz.
    expect(v.audio('w:o', bytesFromPcm(tone(100)))).toBe(true);
    const app = (await c.waitFor((m) => m.type === 'input_audio_buffer.append')) as {
      audio: string;
    };
    expect(Buffer.from(app.audio, 'base64').byteLength).toBe(2400 * 2);

    c.send({ type: 'input_audio_buffer.speech_started' });
    await r.waitFor(isState('hearing'));
    c.send({ type: 'input_audio_buffer.speech_stopped' });
    await r.waitFor(isState('thinking'));
    c.send({
      type: 'conversation.item.input_audio_transcription.completed',
      transcript: 'corre las pruebas',
    });
    c.send({ type: 'response.created' });
    c.send({
      type: 'response.function_call_arguments.done',
      call_id: 'call_1',
      name: 'ask_agent',
      arguments: JSON.stringify({ request: 'Corre las pruebas del proyecto' }),
    });
    c.send({
      type: 'response.done',
      response: {
        output: [{ type: 'function_call', call_id: 'call_1', name: 'ask_agent', arguments: '{}' }],
      },
    });
    const ask = (await r.waitFor((e) => e.type === 'ask')) as Extract<
      VoiceServerEvent,
      { type: 'ask' }
    >;
    expect(ask).toEqual({ type: 'ask', id: 'call_1', text: 'Corre las pruebas del proyecto' });
    await r.waitFor(isState('working'));
    // The same call in response.done is not asked twice, and the audio does not go to
    // OpenAI meanwhile (3.2b: it goes to the side detector that hears "sí" and "para").
    expect(r.events.filter((e) => e.type === 'ask')).toHaveLength(1);
    const appends = c.got.filter((m) => m.type === 'input_audio_buffer.append').length;
    expect(v.audio('w:o', bytesFromPcm(tone(100)))).toBe(true);
    await new Promise((res) => setTimeout(res, 50));
    expect(c.got.filter((m) => m.type === 'input_audio_buffer.append')).toHaveLength(appends);
    expect(r.events).toContainEqual({
      type: 'caption',
      who: 'user',
      text: 'corre las pruebas',
      final: true,
    });

    v.answer('w:o', 'call_1', 'Pasaron 12 de 12 pruebas.');
    const out = (await c.waitFor((m) => m.type === 'conversation.item.create')) as {
      item: { type: string; call_id: string; output: string };
    };
    expect(out.item).toEqual({
      type: 'function_call_output',
      call_id: 'call_1',
      output: 'Pasaron 12 de 12 pruebas.',
    });
    await c.waitFor((m) => m.type === 'response.create');
    await r.waitFor(isState('thinking'));

    c.send({ type: 'response.created' });
    c.send({ type: 'response.output_audio.delta', delta: b64pcm(tone(200)) });
    c.send({ type: 'response.output_audio_transcript.delta', delta: 'Pasaron ' });
    c.send({
      type: 'response.output_audio_transcript.done',
      transcript: 'Pasaron todas las pruebas.',
    });
    c.send({ type: 'response.done', response: { output: [{ type: 'message' }] } });
    const pcm = (await r.waitFor((e) => e.type === 'pcm')) as Extract<
      VoiceServerEvent,
      { type: 'pcm' }
    >;
    expect(pcm.rate).toBe(24_000);
    expect(pcm.data.byteLength).toBe(3200 * 2);
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'speaking' && e.snapshot.replyDone,
    );
    expect(r.events).toContainEqual({
      type: 'caption',
      who: 'assistant',
      text: 'Pasaron todas las pruebas.',
      final: true,
    });
    v.played('w:o');
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'listening' && e.snapshot.replies === 1,
    );
    v.stop('w:o');
    // The socket is closed with the session.
    await new Promise<void>((res) =>
      c.req.socket.destroyed ? res() : c.req.socket.once('close', () => res()),
    );
  });

  it('an error from the server ends the session (and the microphone)', async () => {
    const v = new VoiceSessions(deps());
    const r = recorder();
    await v.start('w:e', 1, r.sink);
    const c = conns.at(-1)!;
    c.send({ type: 'error', error: { message: 'insufficient_quota' } });
    const end = (await r.waitFor(isState('error'))) as Extract<VoiceServerEvent, { type: 'state' }>;
    expect(end.snapshot.error).toMatch(/insufficient_quota/);
    expect(v.audio('w:e', bytesFromPcm(tone(100)))).toBe(false);
  });

  it('the server closing the connection ends the session', async () => {
    const v = new VoiceSessions(deps());
    const r = recorder();
    await v.start('w:x', 1, r.sink);
    conns.at(-1)!.close();
    const end = (await r.waitFor(isState('error'))) as Extract<VoiceServerEvent, { type: 'state' }>;
    expect(end.snapshot.error).toMatch(/OpenAI cerró la conexión/);
  });

  it('100 % local mode never connects to OpenAI', async () => {
    const before = conns.length;
    const d = { ...deps(), localOnly: () => true };
    const v = new VoiceSessions(d);
    const r = recorder();
    const s = await v.start('w:l', 1, r.sink);
    expect(s.backend).toBe('local');
    expect(conns.length).toBe(before);
    v.stop('w:l');
    await expect(
      new VoiceSessions(d).start('w:l', 1, recorder().sink, { backend: 'openai' }),
    ).rejects.toThrow(/no está disponible/);
    expect(conns.length).toBe(before);
  });

  it('3.2b: speaking over the answer cuts it and truncates what the model remembers', async () => {
    const v = new VoiceSessions(deps());
    const r = recorder();
    await v.start('w:i', 1, r.sink, { lang: 'es' });
    const c = conns.at(-1)!;
    const setup = (await c.waitFor((m) => m.type === 'session.update')) as {
      session: { audio: { input: { turn_detection: { interrupt_response: boolean } } } };
    };
    expect(setup.session.audio.input.turn_detection.interrupt_response).toBe(true);
    c.send({ type: 'input_audio_buffer.speech_started' });
    c.send({ type: 'input_audio_buffer.speech_stopped' });
    await r.waitFor(isState('thinking'));
    c.send({ type: 'response.created', response: { id: 'resp_1' } });
    c.send({
      type: 'response.output_audio.delta',
      response_id: 'resp_1',
      item_id: 'item_1',
      delta: b64pcm(tone(500)),
    });
    await r.waitFor(isState('speaking'));
    // While it speaks, the microphone goes to OpenAI (its voice detector hears the user).
    const before = c.got.filter((m) => m.type === 'input_audio_buffer.append').length;
    expect(v.audio('w:i', bytesFromPcm(tone(100)))).toBe(true);
    await c.waitFor(
      () => c.got.filter((m) => m.type === 'input_audio_buffer.append').length > before,
    );
    const pcmsBefore = r.events.filter((e) => e.type === 'pcm').length;
    c.send({ type: 'input_audio_buffer.speech_started' });
    const cut = await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'hearing' && e.snapshot.interrupted === 1,
    );
    expect(cut).toBeTruthy();
    // The renderer stops playing at once.
    const i = r.events.indexOf(cut);
    expect(r.events[i + 1]).toEqual({ type: 'flush' });
    const tr = (await c.waitFor((m) => m.type === 'conversation.item.truncate')) as {
      item_id: string;
      content_index: number;
      audio_end_ms: number;
    };
    expect(tr.item_id).toBe('item_1');
    expect(tr.content_index).toBe(0);
    expect(tr.audio_end_ms).toBeGreaterThanOrEqual(0);
    expect(tr.audio_end_ms).toBeLessThanOrEqual(500);
    // The rest of the cut answer is not played, nor does it reopen "speaking".
    c.send({
      type: 'response.output_audio.delta',
      response_id: 'resp_1',
      item_id: 'item_1',
      delta: b64pcm(tone(200)),
    });
    c.send({ type: 'response.done', response: { id: 'resp_1', status: 'cancelled' } });
    // Cancelling an answer that already ended is not an error.
    c.send({ type: 'error', error: { code: 'response_cancel_not_active', message: 'x' } });
    await new Promise((res) => setTimeout(res, 80));
    expect(r.events.filter((e) => e.type === 'pcm')).toHaveLength(pcmsBefore);
    expect(r.states().at(-1)).toBe('hearing');
    // What the user said is answered as usual.
    c.send({ type: 'input_audio_buffer.speech_stopped' });
    await r.waitFor(isState('thinking'));
    c.send({ type: 'response.created', response: { id: 'resp_2' } });
    c.send({
      type: 'response.output_audio.delta',
      response_id: 'resp_2',
      item_id: 'item_2',
      delta: b64pcm(tone(100)),
    });
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'speaking' && e.snapshot.interrupted === 1,
    );
    v.stop('w:i');
  });
});

describe('VoiceSessions: Gemini Live', () => {
  let server: Server;
  let port: number;
  const conns: Conn[] = [];
  beforeAll(async () => {
    ({ server, port } = await wsServer((c) => {
      conns.push(c);
      void c.waitFor((m) => 'setup' in m).then(() => c.send({ setupComplete: {} }));
    }));
  });
  afterAll(() => server.close());

  it('sets up with the key header, streams 16 kHz audio, plays the answer and runs ask_agent', async () => {
    const v = new VoiceSessions({
      ...localDeps().deps,
      core: fakeCore([
        {
          id: 'google-gemini',
          base: `http://127.0.0.1:${port}/v1beta`,
          auth: { type: 'header', header: 'x-goog-api-key' },
        },
      ]),
    });
    const r = recorder();
    const started = await v.start('w:g', 1, r.sink, { lang: 'en' });
    expect(started.backend).toBe('gemini');
    const c = conns.at(-1)!;
    expect(c.req.url).toBe(
      '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    );
    expect(c.req.headers['x-goog-api-key']).toBe('key-google-gemini');
    const setup = (c.got[0] as { setup: Record<string, unknown> }).setup as {
      model: string;
      generationConfig: { responseModalities: string[] };
      tools: { functionDeclarations: { name: string }[] }[];
      inputAudioTranscription: object;
    };
    expect(setup.model).toBe('models/gemini-3.1-flash-live-preview');
    expect(setup.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(setup.tools[0]!.functionDeclarations[0]!.name).toBe('ask_agent');
    expect(setup.inputAudioTranscription).toEqual({});
    expect(r.states()).toEqual(['connecting', 'listening']);

    expect(v.audio('w:g', bytesFromPcm(tone(100)))).toBe(true);
    const a = (await c.waitFor((m) => 'realtimeInput' in m)) as {
      realtimeInput: { audio: { data: string; mimeType: string } };
    };
    expect(a.realtimeInput.audio.mimeType).toBe('audio/pcm;rate=16000');
    expect(Buffer.from(a.realtimeInput.audio.data, 'base64').byteLength).toBe(3200);

    c.send({ serverContent: { inputTranscription: { text: 'what changed' } } });
    await r.waitFor(isState('hearing'));
    c.send({
      toolCall: {
        functionCalls: [{ id: 'fc1', name: 'ask_agent', args: { request: 'What changed today?' } }],
      },
    });
    const ask = (await r.waitFor((e) => e.type === 'ask')) as Extract<
      VoiceServerEvent,
      { type: 'ask' }
    >;
    expect(ask).toEqual({ type: 'ask', id: 'fc1', text: 'What changed today?' });
    await r.waitFor(isState('working'));
    v.answer('w:g', 'fc1', 'Three files.');
    const tr = (await c.waitFor((m) => 'toolResponse' in m)) as {
      toolResponse: {
        functionResponses: { id: string; name: string; response: { result: string } }[];
      };
    };
    expect(tr.toolResponse.functionResponses[0]).toEqual({
      id: 'fc1',
      name: 'ask_agent',
      response: { result: 'Three files.' },
    });
    await r.waitFor(isState('thinking'));
    c.send({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: b64pcm(tone(150)) } }],
        },
        outputTranscription: { text: 'Three files changed.' },
      },
    });
    const pcm = (await r.waitFor((e) => e.type === 'pcm')) as Extract<
      VoiceServerEvent,
      { type: 'pcm' }
    >;
    expect(pcm.rate).toBe(24_000);
    c.send({ serverContent: { turnComplete: true } });
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'speaking' && e.snapshot.replyDone,
    );
    expect(r.events).toContainEqual({
      type: 'caption',
      who: 'user',
      text: 'what changed',
      final: true,
    });
    expect(r.events).toContainEqual({
      type: 'caption',
      who: 'assistant',
      text: 'Three files changed.',
      final: true,
    });
    v.played('w:g');
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'listening' && e.snapshot.replies === 1,
    );
    v.stop('w:g');
  });

  it('3.2b: Gemini stops its answer when the user speaks over it', async () => {
    const v = new VoiceSessions({
      ...localDeps().deps,
      core: fakeCore([
        {
          id: 'google-gemini',
          base: `http://127.0.0.1:${port}/v1beta`,
          auth: { type: 'header', header: 'x-goog-api-key' },
        },
      ]),
    });
    const r = recorder();
    await v.start('w:gi', 1, r.sink, { lang: 'es' });
    const c = conns.at(-1)!;
    const audio = (ms: number) => ({
      serverContent: {
        modelTurn: {
          parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: b64pcm(tone(ms)) } }],
        },
      },
    });
    c.send(audio(400));
    await r.waitFor(isState('speaking'));
    // The microphone goes to Gemini while it speaks: it is the one that hears the user.
    const before = c.got.filter((m) => 'realtimeInput' in m).length;
    expect(v.audio('w:gi', bytesFromPcm(tone(100)))).toBe(true);
    await c.waitFor(() => c.got.filter((m) => 'realtimeInput' in m).length > before);
    c.send({ serverContent: { interrupted: true } });
    const cut = await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'hearing' && e.snapshot.interrupted === 1,
    );
    expect(r.events[r.events.indexOf(cut) + 1]).toEqual({ type: 'flush' });
    // The end of the cut turn does not move on: the user is still being heard.
    c.send({ serverContent: { turnComplete: true } });
    await new Promise((res) => setTimeout(res, 80));
    expect(r.states().at(-1)).toBe('hearing');
    // Its next answer plays as usual.
    c.send(audio(100));
    c.send({ serverContent: { turnComplete: true } });
    await r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'speaking' && e.snapshot.replyDone,
    );
    v.stop('w:gi');
  });
});
