/**
 * 3.2b: during a voice conversation the agent tells its progress aloud, an approval is
 * answered by saying "sí" (with the choices of its card: approvalPolicy's rule) and speaking
 * cuts the voice. The pure part (shared/voiceNarration.ts and the state machine) and the
 * sessions of main/voiceSession.ts with SIMULATED TRANSCRIPTIONS: the dictation engine is a
 * fake that returns the next scripted text for every utterance the voice detector cuts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { approvalChoices } from '../src/shared/agentsBoard';
import { alwaysAsks, riskyAsks } from '../src/shared/approvalPolicy';
import {
  approvalHint,
  approvalQuestion,
  commandWords,
  isEcho,
  parseSpokenAnswer,
  ProgressNarrator,
  progressOf,
  resolveSpokenApproval,
  sayProgress,
  type VoiceStep,
} from '../src/shared/voiceNarration';
import {
  acceptsAudio,
  bytesFromPcm,
  pcmFromBytes,
  Vad,
  VOICE_OFF,
  voiceReduce,
  type VoiceEvent,
  type VoiceServerEvent,
  type VoiceSnapshot,
  type VoiceState,
} from '../src/shared/voiceSession';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeWav, parseWav } from '../src/shared/dictation';
import { VoiceSessions, type VoiceDeps } from '../src/main/voiceSession';

const run = (events: VoiceEvent[], from: VoiceSnapshot = VOICE_OFF) =>
  events.reduce<VoiceSnapshot>((s, e) => voiceReduce(s, e), from);

const step = (
  id: string,
  name: string,
  args: Record<string, unknown>,
  status: VoiceStep['status'] = 'ok',
): VoiceStep => ({ id, name, args, status });

/* ---------- the pure part ---------- */

describe('state machine (3.2b)', () => {
  const speaking = run([{ type: 'start' }, { type: 'ready' }, { type: 'replyStart' }]);

  it('speaking over the answer cuts it: back to hearing, counted', () => {
    const cut = voiceReduce(speaking, { type: 'speechStart' });
    expect(cut).toMatchObject({
      state: 'hearing',
      interrupted: 1,
      replyDone: false,
      played: false,
    });
    // The rest of the cut answer changes nothing; what the user says goes on as usual.
    expect(voiceReduce(cut, { type: 'replyDone' })).toBe(cut);
    expect(voiceReduce(cut, { type: 'played' })).toBe(cut);
    expect(voiceReduce(cut, { type: 'speechEnd' }).state).toBe('thinking');
    // Half-sent answers too (replyDone already came).
    const half = voiceReduce(speaking, { type: 'replyDone' });
    expect(voiceReduce(half, { type: 'speechStart' })).toMatchObject({
      state: 'hearing',
      replyDone: false,
    });
  });

  it('an approval while working waits for a "sí", then the agent goes on', () => {
    const working = run([{ type: 'start' }, { type: 'ready' }, { type: 'ask' }]);
    const asking = voiceReduce(working, { type: 'approval' });
    expect(asking.state).toBe('confirming');
    // Nothing else moves it but the answer, the agent ending, stop and errors.
    for (const e of [
      'speechStart',
      'speechEnd',
      'replyStart',
      'replyDone',
      'ask',
      'approval',
    ] as const)
      expect(voiceReduce(asking, { type: e })).toBe(asking);
    expect(voiceReduce(asking, { type: 'decided' }).state).toBe('working');
    expect(voiceReduce(asking, { type: 'answered' }).state).toBe('thinking');
    expect(voiceReduce(asking, { type: 'stop' })).toEqual(VOICE_OFF);
    expect(voiceReduce(asking, { type: 'error', message: 'x' }).state).toBe('error');
    // An approval only comes while the agent works; decided only while one waits.
    for (const s of [speaking, run([{ type: 'start' }, { type: 'ready' }])]) {
      expect(voiceReduce(s, { type: 'approval' })).toBe(s);
      expect(voiceReduce(s, { type: 'decided' })).toBe(s);
    }
    expect(voiceReduce(VOICE_OFF, { type: 'approval' })).toBe(VOICE_OFF);
  });

  it('never takes audio without a session, while connecting or while thinking', () => {
    const all: VoiceState[] = [
      'off',
      'error',
      'connecting',
      'listening',
      'hearing',
      'thinking',
      'working',
      'speaking',
      'confirming',
    ];
    expect(all.filter((s) => !acceptsAudio(s))).toEqual(['off', 'error', 'connecting', 'thinking']);
  });

  it('while the app speaks, only a clear and longer voice starts speech (not the echo)', () => {
    const tone = (ms: number, amp: number) =>
      Int16Array.from({ length: 16 * ms }, (_, i) =>
        Math.round(Math.sin((2 * Math.PI * 220 * i) / 16000) * amp * 32767),
      );
    const relaxed = new Vad();
    expect(relaxed.feed(tone(100, 0.04)).some((e) => e.type === 'start')).toBe(true);
    const strict = new Vad();
    strict.strict = true;
    // A soft echo (RMS ≈ 0.03) and a short knock do not cut the answer…
    expect(strict.feed(tone(1000, 0.04))).toEqual([]);
    expect(strict.feed(tone(150, 0.3))).toEqual([]);
    // …a clear voice of a quarter second does.
    expect(strict.feed(tone(300, 0.3)).some((e) => e.type === 'start')).toBe(true);
    // Real speech has short dips between syllables: they do not reset it.
    const syllables = new Vad();
    syllables.strict = true;
    const words: Int16Array[] = [];
    for (let i = 0; i < 4; i++) words.push(tone(80, 0.3), new Int16Array(16 * 40));
    expect(words.flatMap((w) => syllables.feed(w)).some((e) => e.type === 'start')).toBe(true);
  });

  it('a real voice (the fixture of 3.1a) cuts it wherever the chunks fall', () => {
    const wav = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'dictation.wav')));
    const pcm = pcmFromBytes(wav.subarray(parseWav(wav).dataOffset));
    // The microphone's chunks start anywhere in a 20 ms frame (that made it flaky).
    for (let shift = 0; shift < 320; shift += 16) {
      const v = new Vad();
      v.strict = true;
      v.feed(new Int16Array(shift));
      const ev: string[] = [];
      for (let i = 0; i < pcm.length; i += 2048)
        ev.push(...v.feed(pcm.subarray(i, i + 2048)).map((e) => e.type));
      expect([shift, ev[0]]).toEqual([shift, 'start']);
    }
  });
});

describe('progress said aloud', () => {
  const steps: VoiceStep[] = [
    step('1', 'read_file', { path: 'src/sum.ts' }),
    step('2', 'read_file', { path: 'src/sum.ts' }),
    step('3', 'read_many_files', { paths: ['a.ts', 'b.ts'] }),
    step('4', 'search', { query: 'sum' }),
    step('5', 'edit_file', { path: 'src/sum.ts' }),
    step('6', 'apply_patch', {
      patch: '*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: src/c.ts\n*** End Patch',
    }),
    step('7', 'edit_file', { path: 'src/x.ts' }, 'running'),
    step('8', 'write_file', { path: 'src/y.ts' }, 'error'),
  ];

  it('counts what was finished (each file once; running and failed steps do not count)', () => {
    expect(progressOf(steps)).toEqual({
      read: 3,
      changed: 3,
      searched: 1,
      commands: [],
      other: 0,
      failed: 1,
    });
    expect(sayProgress(progressOf(steps))).toBe(
      'Ya leí 3 archivos, busqué en el proyecto y cambié 3 archivos.',
    );
    expect(sayProgress(progressOf(steps), 'en')).toBe(
      'I read 3 files, searched the project and changed 3 files.',
    );
    expect(sayProgress(progressOf([step('1', 'edit_file', { path: 'a' })]))).toBe(
      'Ya cambié 1 archivo.',
    );
    expect(sayProgress(progressOf([]))).toBe('');
  });

  it('commands are said by their first words, without paths or flags', () => {
    expect(commandWords('npm test -- --run src/x.test.ts')).toBe('npm test');
    expect(commandWords('cd app && pnpm vitest run')).toBe('cd app');
    expect(commandWords('FOO=1 node ./scripts/a.mjs --x')).toBe('node');
    expect(sayProgress(progressOf([step('1', 'run_command', { command: 'npm run build' })]))).toBe(
      'Ya corrí npm run build.',
    );
  });

  it('the approval question: "ya cambié 3 archivos, ¿corro las pruebas?"', () => {
    const test = step('9', 'run_command', { command: 'npm test' }, 'approval');
    const done = [
      step('1', 'edit_file', { path: 'a.ts' }),
      step('2', 'edit_file', { path: 'b.ts' }),
      step('3', 'write_file', { path: 'c.ts' }),
      test,
    ];
    expect(approvalQuestion(test, done)).toBe(
      'Ya cambié 3 archivos. ¿Corro las pruebas (npm test)?',
    );
    expect(approvalQuestion(test, done, 'en')).toBe(
      'I changed 3 files. Shall I run the tests (npm test)?',
    );
    expect(
      approvalQuestion(step('x', 'edit_file', { path: 'src/deep/app.ts' }, 'approval'), []),
    ).toBe('¿Cambio app.ts?');
    expect(
      approvalQuestion(step('x', 'run_command', { command: 'git push' }, 'approval'), []),
    ).toBe('¿Corro git push?');
    expect(approvalQuestion(step('x', 'mail_send', {}, 'approval'), [])).toBe(
      '¿Uso la herramienta mail send?',
    );
  });

  it('how to answer depends on the choices of the card, or on the screen', () => {
    expect(approvalHint(['approve', 'always', 'deny'], true)).toBe('Di sí, no o siempre.');
    expect(approvalHint(['approve', 'deny'], true)).toBe('Di sí o no.');
    expect(approvalHint(['approve', 'deny'], false)).toBe('Apruébalo o recházalo en la pantalla.');
    expect(approvalHint([], true)).toBe('Apruébalo o recházalo en la pantalla.');
  });

  it('a long task is not narrated step by step: only new progress, every few seconds', () => {
    const n = new ProgressNarrator('es', 8000, 0);
    const a = [step('1', 'read_file', { path: 'a' })];
    // Not right after it starts.
    expect(n.next(a, 3000)).toBeNull();
    expect(n.next(a, 9000)).toBe('Ya leí 1 archivo.');
    // Nothing new: nothing said.
    expect(n.next(a, 30_000)).toBeNull();
    const b = [...a, step('2', 'edit_file', { path: 'b' })];
    expect(n.next(b, 31_000)).toBe('Ya leí 1 archivo y cambié 1 archivo.');
    const c = [...b, step('3', 'edit_file', { path: 'c' })];
    // Too soon after the last one.
    expect(n.next(c, 35_000)).toBeNull();
    // An approval question leads with the progress not said yet, then marks it as said.
    expect(n.unsaid(b)).toBe('');
    expect(n.unsaid(c)).toBe('Ya leí 1 archivo y cambié 2 archivos.');
    n.mark(c, 36_000);
    expect(n.unsaid(c)).toBe('');
    expect(n.next(c, 50_000)).toBeNull();
  });
});

describe('what the user says (simulated transcriptions)', () => {
  it('yes, no, always and stop, in Spanish and English, as whisper writes them', () => {
    const cases: [string, string | null][] = [
      ['Sí.', 'approve'],
      ['sí, dale', 'approve'],
      [' Claro que sí ', 'approve'],
      ['Adelante.', 'approve'],
      ['Ok', 'approve'],
      ['Órale', 'approve'],
      ['Yes, go ahead.', 'approve'],
      ['No.', 'deny'],
      ['No, mejor no.', 'deny'],
      ['Todavía no', 'deny'],
      ['rechazalo', 'deny'],
      ['Nope', 'deny'],
      ['Sí, siempre.', 'always'],
      ['Siempre', 'always'],
      ['No me vuelvas a preguntar', 'always'],
      ['Always.', 'always'],
      ['No, siempre no.', 'deny'],
      ['¡Para!', 'stop'],
      ['Detente ya', 'stop'],
      ['Alto', 'stop'],
      ['Stop.', 'stop'],
      ['Mmm, no sé.', null],
      ['Mmm', null],
      ['¿Qué archivo?', null],
      ['', null],
      ['[BLANK_AUDIO]', null],
      ['Sí, pero antes revisa que el archivo de configuración tenga las rutas bien puestas', null],
    ];
    for (const [text, want] of cases) expect([text, parseSpokenAnswer(text)]).toEqual([text, want]);
  });

  it('a spoken answer only counts with the choices the card offers (approvalPolicy)', () => {
    // A normal edit: Aprobar, Siempre, Rechazar.
    const normal = approvalChoices({ name: 'edit_file' });
    expect(resolveSpokenApproval('Sí', normal)).toEqual({ kind: 'decision', decision: 'approve' });
    expect(resolveSpokenApproval('siempre', normal)).toEqual({
      kind: 'decision',
      decision: 'always',
    });
    expect(resolveSpokenApproval('no', normal)).toEqual({ kind: 'decision', decision: 'deny' });
    // git push always asks and takes no "Always" (approvalPolicy): saying "siempre" asks again.
    const push = { command: 'git push origin main' };
    expect(alwaysAsks('run_command', push)).toBe(true);
    const noAlways = approvalChoices({ name: 'run_command', noAlways: true });
    expect(noAlways).toEqual(['approve', 'deny']);
    expect(resolveSpokenApproval('Sí, siempre', noAlways)).toEqual({
      kind: 'retry',
      reason: 'noAlways',
    });
    expect(resolveSpokenApproval('sí', noAlways)).toEqual({
      kind: 'decision',
      decision: 'approve',
    });
    // High risk (deleting) is the same.
    expect(riskyAsks('run_command', { command: 'rm -rf build' })).toBe(true);
    // ask_user is a question, not an approval: nothing is decided by voice.
    expect(resolveSpokenApproval('sí', approvalChoices({ name: 'ask_user' }))).toEqual({
      kind: 'retry',
      reason: 'unclear',
    });
    // Not clear: asked again, never approved on a guess.
    expect(resolveSpokenApproval('eh', normal)).toEqual({ kind: 'retry', reason: 'unclear' });
    expect(resolveSpokenApproval('para', normal)).toEqual({ kind: 'stop' });
  });

  it("the app's own voice coming back through the microphone is not an answer", () => {
    const said = 'Ya cambié 3 archivos. ¿Corro las pruebas (npm test)? Di sí o no.';
    // Whisper writes numbers in words: still the echo.
    expect(isEcho('ya cambié tres archivos corro las pruebas', said)).toBe(true);
    // An answer that repeats some words is not.
    expect(isEcho('sí, corre las pruebas', said)).toBe(false);
    expect(isEcho('¿Corro las pruebas? Di sí o no.', said)).toBe(true);
    expect(isEcho('Sí.', said)).toBe(false);
    expect(isEcho('sí dale', said)).toBe(false);
  });
});

/* ---------- sessions with simulated transcriptions ---------- */

const tone = (ms: number, amp = 0.3) =>
  Int16Array.from({ length: 16 * ms }, (_, i) =>
    Math.round(Math.sin((2 * Math.PI * 220 * i) / 16000) * amp * 32767),
  );
const silence = (ms: number) => new Int16Array(16 * ms);

/** The user saying something: 0.4 s of voice and 1 s of silence, in 0.1 s chunks. */
function speak(v: VoiceSessions, key: string) {
  const takes: boolean[] = [];
  for (let i = 0; i < 4; i++) takes.push(v.audio(key, bytesFromPcm(tone(100))));
  for (let i = 0; i < 10; i++) takes.push(v.audio(key, bytesFromPcm(silence(100))));
  return takes;
}

function recorder() {
  const events: VoiceServerEvent[] = [];
  const waiters: { pred: (e: VoiceServerEvent) => boolean; res: (e: VoiceServerEvent) => void }[] =
    [];
  return {
    events,
    sink: (e: VoiceServerEvent) => {
      events.push(e);
      for (const w of [...waiters])
        if (w.pred(e)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.res(e);
        }
    },
    state: () => events.filter((e) => e.type === 'state').at(-1)?.snapshot,
    waitFor: (pred: (e: VoiceServerEvent) => boolean, ms = 3000) => {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise<VoiceServerEvent>((res, rej) => {
        const t = setTimeout(() => rej(new Error('timeout waiting for a voice event')), ms);
        waiters.push({ pred, res: (e) => (clearTimeout(t), res(e)) });
      });
    },
    /** Waits for an event after the ones already recorded. */
    next(pred: (e: VoiceServerEvent) => boolean, ms = 3000) {
      const from = events.length;
      return this.waitFor((e) => events.indexOf(e) >= from && pred(e), ms).catch(() =>
        this.waitFor(pred, 1),
      );
    },
  };
}
const isState = (s: VoiceState) => (e: VoiceServerEvent) =>
  e.type === 'state' && e.snapshot.state === s;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/** Half a second of the system voice. */
const voiceWav = encodeWav(
  new Float32Array(11025).map((_, i) => Math.sin(i / 8) * 0.4),
  22050,
);

function deps() {
  /** What "whisper" hears, one per utterance, in order. */
  const script: string[] = [];
  const heard: string[] = [];
  const spoken: string[] = [];
  const d: VoiceDeps = {
    core: {
      connectedProviders: async () => [],
      providerConfig: async () => {
        throw new Error('no provider');
      },
    } as unknown as VoiceDeps['core'],
    localOnly: () => false,
    dictation: {
      engines: async () =>
        [
          {
            id: 'local',
            label: 'whisper.cpp',
            ready: true,
            cloud: false,
            note: '',
          },
        ] as never,
      transcribe: async (_id, wav) => {
        expect(wav.byteLength).toBeGreaterThan(44);
        const text = script.shift() ?? '';
        heard.push(text);
        return { text } as never;
      },
      abort: () => undefined,
    },
    speak: async (text) => {
      spoken.push(text);
      return voiceWav;
    },
    canSpeak: async () => true,
    prefs: () => ({ backend: 'local' }),
  };
  return { d, script, heard, spoken };
}

/** A local session where the user asked something and the agent is working on it. */
async function working(key = 'w:1') {
  const x = deps();
  const v = new VoiceSessions(x.d);
  const r = recorder();
  await v.start(key, 1, r.sink, { lang: 'es' });
  x.script.push('Arregla la suma y corre las pruebas.');
  speak(v, key);
  const ask = (await r.waitFor((e) => e.type === 'ask')) as Extract<
    VoiceServerEvent,
    { type: 'ask' }
  >;
  expect(ask.text).toBe('Arregla la suma y corre las pruebas.');
  expect(r.state()?.state).toBe('working');
  return { ...x, v, r, ask, key };
}

describe('VoiceSessions: progress, approvals by voice and interrupting', () => {
  let open: VoiceSessions[] = [];
  afterEach(() => {
    for (const v of open) v.stopOwner(1);
    open = [];
  });

  it('says the progress while the agent works (only then)', async () => {
    const s = await working();
    open.push(s.v);
    expect(s.v.narrate(s.key, 'Ya leí 2 archivos.')).toBe(true);
    await s.r.waitFor((e) => e.type === 'wav');
    expect(s.spoken).toEqual(['Ya leí 2 archivos.']);
    expect(s.r.events).toContainEqual({
      type: 'caption',
      who: 'assistant',
      text: 'Ya leí 2 archivos.',
      final: true,
    });
    // Another session (or none) says nothing.
    expect(s.v.narrate('w:other', 'x')).toBe(false);
  });

  it('"sí" said aloud approves with the card\'s choices; "siempre" where not offered asks again', async () => {
    const s = await working();
    open.push(s.v);
    const q = 'Ya cambié 3 archivos. ¿Corro las pruebas (npm test)?';
    expect(s.v.approval(s.key, 'call-1', q, ['approve', 'deny'])).toBe(true);
    await s.r.waitFor(isState('confirming'));
    await s.r.waitFor((e) => e.type === 'wav');
    expect(s.spoken.at(-1)).toBe(`${q} Di sí o no.`);
    await tick(900); // the question finished playing

    // "Siempre" is not one of the choices (git push, high risk…): asked again, nothing decided.
    s.script.push('Sí, siempre.');
    expect(speak(s.v, s.key).every(Boolean)).toBe(true);
    await s.r.next((e) => e.type === 'caption' && e.who === 'assistant');
    expect(s.spoken.at(-1)).toBe('Esto se aprueba una vez cada vez. Di sí o no.');
    expect(s.r.events.some((e) => e.type === 'decision')).toBe(false);
    expect(s.r.state()?.state).toBe('confirming');
    await tick(900);

    // Not clear: asked again.
    s.script.push('Mmm.');
    speak(s.v, s.key);
    await s.r.next((e) => e.type === 'caption' && e.who === 'assistant');
    expect(s.spoken.at(-1)).toBe('No te entendí. Di sí o no.');
    await tick(900);

    // "Sí": the decision goes to the chat (which applies it on the card) and the agent goes on.
    s.script.push('Sí, dale.');
    speak(s.v, s.key);
    const d = await s.r.waitFor((e) => e.type === 'decision');
    expect(d).toEqual({ type: 'decision', id: 'call-1', decision: 'approve' });
    await s.r.next(isState('working'));
    expect(s.r.events).toContainEqual({
      type: 'caption',
      who: 'user',
      text: 'Sí, dale.',
      final: true,
    });
    await s.r.next((e) => e.type === 'caption' && e.who === 'assistant');
    expect(s.spoken.at(-1)).toBe('Va.');
    expect(s.heard).toEqual([
      'Arregla la suma y corre las pruebas.',
      'Sí, siempre.',
      'Mmm.',
      'Sí, dale.',
    ]);
  });

  it('"siempre" and "no" where the card offers them', async () => {
    const s = await working();
    open.push(s.v);
    s.v.approval(s.key, 'c1', '¿Cambio app.ts?', ['approve', 'always', 'deny']);
    await s.r.waitFor((e) => e.type === 'wav');
    expect(s.spoken.at(-1)).toBe('¿Cambio app.ts? Di sí, no o siempre.');
    await tick(900);
    s.script.push('Siempre.');
    speak(s.v, s.key);
    expect(await s.r.waitFor((e) => e.type === 'decision')).toEqual({
      type: 'decision',
      id: 'c1',
      decision: 'always',
    });
    await s.r.next(isState('working'));
    await tick(900);
    s.v.approval(s.key, 'c2', '¿Borro build?', ['approve', 'deny']);
    await s.r.next(isState('confirming'));
    await tick(900);
    s.script.push('No, mejor no.');
    speak(s.v, s.key);
    expect(await s.r.waitFor((e) => e.type === 'decision' && e.id === 'c2')).toEqual({
      type: 'decision',
      id: 'c2',
      decision: 'deny',
    });
  });

  it('the question coming back through the speakers does not answer it', async () => {
    const s = await working();
    open.push(s.v);
    s.v.approval(s.key, 'c1', '¿Corro npm test?', ['approve', 'deny']);
    await s.r.waitFor((e) => e.type === 'wav');
    await tick(900);
    s.script.push('Corro npm test. Di sí o no.');
    speak(s.v, s.key);
    await tick(200);
    expect(s.heard.at(-1)).toBe('Corro npm test. Di sí o no.');
    expect(s.r.events.some((e) => e.type === 'decision')).toBe(false);
    expect(
      s.r.events.some(
        (e) => e.type === 'caption' && e.who === 'user' && e.text.startsWith('Corro'),
      ),
    ).toBe(false);
    expect(s.r.state()?.state).toBe('confirming');
  });

  it('answered on the screen: the question stops and the agent goes on', async () => {
    const s = await working();
    open.push(s.v);
    s.v.approval(s.key, 'c1', '¿Corro npm test?', ['approve', 'deny']);
    await s.r.waitFor((e) => e.type === 'wav');
    s.v.approvalDone(s.key, 'other'); // another approval: nothing
    expect(s.r.state()?.state).toBe('confirming');
    s.v.approvalDone(s.key, 'c1');
    expect(s.r.state()?.state).toBe('working');
    // It was still being said: it stops playing.
    const i = s.r.events.findIndex((e) => e.type === 'wav');
    expect(s.r.events.slice(i).some((e) => e.type === 'flush')).toBe(true);
    // A late "sí" decides nothing.
    await tick(900);
    s.script.push('Sí.');
    speak(s.v, s.key);
    await tick(200);
    expect(s.r.events.some((e) => e.type === 'decision')).toBe(false);
  });

  it('"para" stops the agent, while it works and while it waits for an approval', async () => {
    const s = await working();
    open.push(s.v);
    // Other things said while it works are not new requests.
    s.script.push('Oye, ¿cuánto falta?');
    speak(s.v, s.key);
    await tick(200);
    expect(s.r.events.filter((e) => e.type === 'ask')).toHaveLength(1);
    expect(s.r.events.some((e) => e.type === 'stopAgent')).toBe(false);
    s.script.push('¡Para!');
    speak(s.v, s.key);
    await s.r.waitFor((e) => e.type === 'stopAgent');
    await s.r.next((e) => e.type === 'caption' && e.who === 'assistant');
    expect(s.spoken.at(-1)).toBe('Detengo al agente.');

    const t = await working('w:2');
    open.push(t.v);
    t.v.approval(t.key, 'c1', '¿Corro npm test?', ['approve', 'deny']);
    await t.r.waitFor((e) => e.type === 'wav');
    await tick(900);
    t.script.push('Detente.');
    speak(t.v, t.key);
    await t.r.waitFor((e) => e.type === 'stopAgent');
    expect(t.r.events.some((e) => e.type === 'decision')).toBe(false);
    // The chat stops the agent and answers: the session goes on to say it.
    t.v.answer(t.key, t.ask.id, 'Detenido.');
    await t.r.waitFor(isState('thinking'));
  });

  it('speaking over the narration cuts it at once', async () => {
    const s = await working();
    open.push(s.v);
    s.v.narrate(s.key, 'Ya leí 4 archivos y cambié 2.');
    await s.r.waitFor((e) => e.type === 'wav');
    const before = s.r.events.length;
    s.script.push('Oye.');
    for (let i = 0; i < 4; i++) s.v.audio(s.key, bytesFromPcm(tone(100)));
    expect(s.r.events.slice(before)).toContainEqual({ type: 'flush' });
  });

  it('speaking over the answer cuts it and what was said is the next request', async () => {
    const s = await working();
    open.push(s.v);
    s.v.answer(s.key, s.ask.id, 'Listo: cambié sum.ts y pasaron las 12 pruebas del proyecto.');
    await s.r.waitFor(isState('speaking'));
    await s.r.waitFor((e) => e.type === 'wav');
    // A knock or the echo of the speakers does not cut it.
    s.v.audio(s.key, bytesFromPcm(tone(100)));
    s.v.audio(s.key, bytesFromPcm(tone(100, 0.03)));
    for (let i = 0; i < 5; i++) s.v.audio(s.key, bytesFromPcm(silence(100)));
    expect(s.r.state()?.state).toBe('speaking');
    // The user speaks: the answer stops and they are heard.
    s.script.push('Espera, mejor corre solo las pruebas de suma.');
    const from = s.r.events.length;
    speak(s.v, s.key);
    const cut = await s.r.waitFor(
      (e) => e.type === 'state' && e.snapshot.state === 'hearing' && e.snapshot.interrupted === 1,
    );
    const after = s.r.events.slice(from);
    expect(after[after.indexOf(cut) + 1]).toEqual({ type: 'flush' });
    const ask2 = (await s.r.waitFor((e) => e.type === 'ask' && e.id !== s.ask.id)) as Extract<
      VoiceServerEvent,
      { type: 'ask' }
    >;
    expect(ask2.text).toBe('Espera, mejor corre solo las pruebas de suma.');
  });

  it('stopping the conversation ends everything: no more audio, narration or decisions', async () => {
    const s = await working();
    s.v.approval(s.key, 'c1', '¿Corro npm test?', ['approve', 'deny']);
    s.v.stop(s.key);
    expect(s.r.state()).toEqual(VOICE_OFF);
    expect(s.v.audio(s.key, bytesFromPcm(tone(100)))).toBe(false);
    expect(s.v.narrate(s.key, 'x')).toBe(false);
    expect(s.v.approval(s.key, 'c2', 'x', ['approve'])).toBe(false);
    s.v.approvalDone(s.key, 'c1');
    expect(s.r.events.some((e) => e.type === 'decision')).toBe(false);
  });
});
