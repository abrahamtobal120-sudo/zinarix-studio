/**
 * 3.1a: dictation in the chat box. The pure parts (WAV, cleaning, insertion, engine choice) and
 * main/transcribe.ts with a fixed WAV (test/fixtures/dictation.wav, "Add a test for the sum
 * function." in the system voice): whisper.cpp is faked by a Node script that checks the WAV it
 * gets, and the provider by a local OpenAI-compatible server.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanDictation,
  DICTATION_MAX_BYTES,
  dictationLang,
  encodeWav,
  insertDictation,
  parseWav,
  pickDictationEngine,
  resample,
  toMono,
  wavPeak,
  type DictationEngine,
} from '../src/shared/dictation';
import { Dictation, type DictationDeps } from '../src/main/transcribe';
import { runText } from '../src/main/video/transcribe';

const FIXTURE = join(__dirname, 'fixtures', 'dictation.wav');

describe('shared/dictation', () => {
  it('encodes a 16 kHz mono WAV and reads it back', () => {
    const tone = new Float32Array(16_000).map((_, i) => Math.sin(i / 10) * 0.5);
    const wav = encodeWav(tone);
    expect(wav.byteLength).toBe(44 + 32_000);
    const info = parseWav(wav);
    expect(info).toMatchObject({ rate: 16_000, channels: 1, bits: 16, dataOffset: 44 });
    expect(info.seconds).toBeCloseTo(1, 5);
    expect(wavPeak(wav)).toBeGreaterThan(0.45);
    expect(wavPeak(encodeWav(new Float32Array(8000)))).toBe(0);
    // Clipped, not wrapped.
    const loud = parseWav(encodeWav(Float32Array.from([2, -2])));
    expect(loud.dataLength).toBe(4);
  });

  it('reads the fixed WAV and refuses what is not PCM WAV', async () => {
    const wav = new Uint8Array(await readFile(FIXTURE));
    const info = parseWav(wav);
    expect(info.rate).toBe(16_000);
    expect(info.channels).toBe(1);
    expect(info.seconds).toBeGreaterThan(1.5);
    expect(info.seconds).toBeLessThan(5);
    expect(wavPeak(wav)).toBeGreaterThan(0.1);
    expect(() => parseWav(new Uint8Array(100))).toThrow(/no es un WAV/);
    const float = wav.slice();
    new DataView(float.buffer).setUint16(34, 32, true);
    expect(() => parseWav(float)).toThrow(/16 bits/);
  });

  it('mixes to mono and resamples', () => {
    expect([...toMono([Float32Array.from([1, 0]), Float32Array.from([0, 0])])]).toEqual([0.5, 0]);
    const r = resample(new Float32Array(48_000).fill(0.25), 48_000, 16_000);
    expect(r.length).toBe(16_000);
    expect(r[100]).toBeCloseTo(0.25);
    expect(resample(new Float32Array(10), 16_000, 16_000).length).toBe(10);
  });

  it('cleans what whisper writes on silence and noise', () => {
    expect(cleanDictation(' [BLANK_AUDIO]\n')).toBe('');
    expect(cleanDictation('[Música] hola  mundo\n(risas) ♪')).toBe('hola mundo');
    expect(cleanDictation('Gracias por ver el video.')).toBe('');
    expect(cleanDictation('Thank you.')).toBe('');
    expect(cleanDictation('Gracias por la ayuda con el parser')).toBe(
      'Gracias por la ayuda con el parser',
    );
    expect(cleanDictation('usa (opcional) el array')).toBe('usa (opcional) el array');
  });

  it('inserts at the caret with spaces and replaces a selection', () => {
    expect(insertDictation('', 0, 0, ' hola ')).toEqual({ value: 'hola', caret: 4 });
    expect(insertDictation('arregla', 7, 7, 'el test')).toEqual({
      value: 'arregla el test',
      caret: 15,
    });
    expect(insertDictation('a b', 1, 1, 'x')).toEqual({ value: 'a x b', caret: 3 });
    expect(insertDictation('fin.', 3, 3, 'al')).toEqual({ value: 'fin al.', caret: 6 });
    expect(insertDictation('cambia ESTO ya', 7, 11, 'aquello').value).toBe('cambia aquello ya');
    expect(insertDictation('abc', 99, 99, '')).toEqual({ value: 'abc', caret: 3 });
  });

  it('picks local whisper first and never a provider in 100 % local mode', () => {
    const eng = (id: DictationEngine['id'], ready: boolean): DictationEngine => ({
      id,
      ready,
      cloud: id !== 'local',
      label: id,
      note: '',
    });
    const all = [eng('local', true), eng('openai', true), eng('groq', true)];
    expect(pickDictationEngine(all, 'auto', false)?.id).toBe('local');
    expect(pickDictationEngine(all, 'groq', false)?.id).toBe('groq');
    expect(pickDictationEngine(all, 'groq', true)?.id).toBe('local');
    const noLocal = [eng('local', false), eng('openai', true)];
    expect(pickDictationEngine(noLocal, 'auto', false)?.id).toBe('openai');
    expect(pickDictationEngine(noLocal, 'auto', true)).toBeNull();
    expect(dictationLang('es')).toBe('es');
    expect(dictationLang('en-US')).toBe('en');
    expect(dictationLang('')).toBeUndefined();
  });
});

/** A whisper.cpp stand-in: checks the WAV like whisper-cli would and writes <of>.txt. */
const FAKE_WHISPER = String.raw`
const fs = require('node:fs');
const a = process.argv.slice(2);
const arg = (k) => a[a.indexOf(k) + 1];
const wav = fs.readFileSync(arg('-f'));
const rate = wav.readUInt32LE(24), ch = wav.readUInt16LE(22), bits = wav.readUInt16LE(34);
if (wav.toString('ascii', 0, 4) !== 'RIFF' || rate !== 16000 || ch !== 1 || bits !== 16) {
  process.stderr.write('error: bad wav ' + rate + ' ' + ch + ' ' + bits);
  process.exit(3);
}
if (!fs.existsSync(arg('-m'))) { process.stderr.write('error: no model'); process.exit(4); }
if (process.env.FAKE_WHISPER_SLEEP) { setTimeout(() => {}, 60000); return; }
const seconds = (wav.length - 44) / 32000;
fs.writeFileSync(arg('-of') + '.txt',
  '[BLANK_AUDIO]\n Add a test for the sum function. (' + a.includes('-nt') + ',' + arg('-l') + ',' + seconds.toFixed(1) + ')\n');
`;

describe('main/transcribe.ts with a fixed WAV', () => {
  let dir: string;
  let script: string;
  let model: string;
  let server: Server;
  let base: string;
  const uploads: { auth?: string; model?: string; lang?: string; type?: string; size: number }[] =
    [];
  let wav: Uint8Array;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'zs-dictation-'));
    script = join(dir, 'fake-whisper.cjs');
    model = join(dir, 'ggml-tiny.bin');
    await writeFile(script, FAKE_WHISPER);
    await writeFile(model, 'model');
    wav = new Uint8Array(await readFile(FIXTURE));
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', async () => {
        if (req.url !== '/v1/audio/transcriptions') {
          res.writeHead(404).end();
          return;
        }
        const form = await new Request('http://x', {
          method: 'POST',
          headers: { 'content-type': req.headers['content-type']! },
          body: Buffer.concat(chunks),
        }).formData();
        const file = form.get('file') as File;
        uploads.push({
          auth: req.headers.authorization,
          model: String(form.get('model')),
          lang: form.get('language') ? String(form.get('language')) : undefined,
          type: file.type,
          size: file.size,
        });
        if (form.get('language') === 'xx') {
          res.writeHead(429, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'no credits' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ text: ' Add a test for the sum function. ' }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const make = (o: {
    local?: boolean;
    connected?: string[];
    localOnly?: boolean;
    env?: Record<string, string>;
  }) => {
    const calls: string[][] = [];
    const deps: DictationDeps = {
      dataDir: dir,
      localOnly: () => o.localOnly ?? false,
      whisper: () => (o.local ? { bin: 'whisper-cli', model } : { bin: null, model: null }),
      run: (_bin, args, timeout, signal) => {
        calls.push(args);
        if (o.env) Object.assign(process.env, o.env);
        try {
          return runText(process.execPath, [script, ...args], timeout, signal);
        } finally {
          if (o.env) for (const k of Object.keys(o.env)) delete process.env[k];
        }
      },
      core: {
        connectedProviders: async () => (o.connected ?? []).map((id) => ({ id })) as never,
        providerConfig: async (id: string) =>
          ({
            id,
            baseUrl: base,
            apiKey: { isEmpty: false, reveal: () => `key-${id}` },
            extraHeaders: {},
            entry: { auth: { type: 'bearer' } },
          }) as never,
      },
    };
    return { d: new Dictation(deps), calls };
  };

  it('transcribes with whisper.cpp on this machine (free, nothing uploaded)', async () => {
    const { d, calls } = make({ local: true, connected: ['openai'] });
    const before = uploads.length;
    const r = await d.transcribe('r1', wav, { lang: 'en-US' });
    expect(r.engine).toBe('whisper.cpp');
    expect(r.text).toBe(`Add a test for the sum function. (true,en,${r.seconds.toFixed(1)})`);
    expect(r.text).not.toContain('BLANK_AUDIO');
    expect(calls[0]).toEqual(expect.arrayContaining(['-m', model, '-l', 'en', '-otxt', '-nt']));
    expect(uploads.length).toBe(before);
  });

  it('uses the provider when whisper.cpp is not installed', async () => {
    const { d } = make({ connected: ['groq'] });
    const r = await d.transcribe('r2', wav, { lang: 'es' });
    expect(r).toMatchObject({
      text: 'Add a test for the sum function.',
      engine: 'groq/whisper-large-v3-turbo',
    });
    expect(uploads.at(-1)).toEqual({
      auth: 'Bearer key-groq',
      model: 'whisper-large-v3-turbo',
      lang: 'es',
      type: 'audio/wav',
      size: wav.byteLength,
    });
    const asked = await make({ local: true, connected: ['openai'] }).d.transcribe('r3', wav, {
      engine: 'openai',
    });
    expect(asked.engine).toBe('openai/whisper-1');
  });

  it('never uploads in 100 % local mode', async () => {
    const before = uploads.length;
    const { d } = make({ connected: ['openai', 'groq'], localOnly: true });
    const engines = await d.engines();
    expect(engines.filter((e) => e.cloud).every((e) => !e.ready)).toBe(true);
    expect(engines[1]!.note).toMatch(/100 % local/);
    await expect(d.transcribe('r4', wav, { engine: 'openai' })).rejects.toThrow(
      /modo 100 % local hace falta whisper\.cpp/,
    );
    const local = await make({ local: true, connected: ['openai'], localOnly: true }).d.transcribe(
      'r5',
      wav,
      { engine: 'openai' },
    );
    expect(local.engine).toBe('whisper.cpp');
    expect(uploads.length).toBe(before);
  });

  it('explains what is missing when there is no engine', async () => {
    const { d } = make({});
    await expect(d.transcribe('r6', wav)).rejects.toThrow(
      /whisper\.cpp \(gratis\) o conectar OpenAI o Groq.*No se encontró whisper-cli/,
    );
  });

  it('does not send silence or a tap of the key', async () => {
    const before = uploads.length;
    const { d, calls } = make({ local: true, connected: ['openai'] });
    expect(await d.transcribe('s1', encodeWav(new Float32Array(32_000)))).toMatchObject({
      text: '',
      engine: '',
    });
    expect(await d.transcribe('s2', encodeWav(new Float32Array(1600).fill(0.5)))).toMatchObject({
      text: '',
    });
    expect(calls).toHaveLength(0);
    expect(uploads.length).toBe(before);
  });

  it('refuses audio that is too long or not a WAV', async () => {
    const { d } = make({ local: true });
    await expect(d.transcribe('b1', new Uint8Array(DICTATION_MAX_BYTES + 1))).rejects.toThrow(
      /demasiado largo/,
    );
    await expect(d.transcribe('b2', new Uint8Array(200))).rejects.toThrow(/no es un WAV/);
  });

  it('reports provider and whisper errors', async () => {
    await expect(
      make({ connected: ['openai'] }).d.transcribe('e1', wav, { lang: 'xx' }),
    ).rejects.toThrow(/no credits|429/);
    const bad = make({ local: true });
    const wav8k = encodeWav(new Float32Array(8000).fill(0.3), 8000);
    await expect(bad.d.transcribe('e2', wav8k)).rejects.toThrow(
      /whisper\.cpp falló: error: bad wav 8000/,
    );
  });

  it('abort() stops a whisper.cpp run', async () => {
    const { d } = make({ local: true, env: { FAKE_WHISPER_SLEEP: '1' } });
    const p = d.transcribe('a1', wav);
    setTimeout(() => d.abort('a1'), 300);
    await expect(p).rejects.toThrow(/Cancelado/);
  });
});
