// Rediseño F7.4.3: the live log of the developer panel, main-process side. log.ts tells its
// listeners about every line after the redactor; DevTools sends them to the windows that follow
// the log (`dev:log` events) and stops on logFollow(false), on window close, when developer mode
// goes off and when the mode is found off. No line carries a key.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type AppEvent, type Prefs } from '../src/shared/api.js';
import { DevTools } from '../src/main/devTools.js';
import {
  initLog,
  logDir,
  logError,
  logInfo,
  logTailLines,
  logWarn,
  onLogLine,
} from '../src/main/log.js';
import {
  appendCapped,
  clock,
  entryText,
  filterEntries,
  LOG_LEVELS,
  parseLine,
} from '../src/renderer/components/dev/logLine.js';

interface FakeWin {
  id: number;
}

/** Shapes of real keys, built at run time so no scanner mistakes this file for a leak. */
const OPENAI = ['sk', 'proj', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'].join('-');
const ANTHROPIC = ['sk', 'ant', 'api03', 'Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0'].join('-');

let dir = '';
beforeAll(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'zs-devlog-')), 'logs');
  initLog(dir);
});

function tools(on = { value: true }, opened: string[] = []) {
  const sent: { w: FakeWin; ev: AppEvent }[] = [];
  const dev = new DevTools<FakeWin>({
    devMode: () => on.value,
    prefs: (): Prefs => ({ ...DEFAULT_PREFS, devMode: on.value }),
    about: () => {
      throw new Error('not needed');
    },
    send: (w, ev) => sent.push({ w, ev }),
    openFolder: async (p) => {
      opened.push(p);
      return '';
    },
  });
  const lines = (w?: FakeWin) =>
    sent
      .filter((s) => !w || s.w === w)
      .map((s) => (s.ev.type === 'dev:log' ? s.ev.line : `other:${s.ev.type}`));
  return { dev, sent, lines, on, opened };
}

const a: FakeWin = { id: 1 };
const b: FakeWin = { id: 2 };

describe('live log in the main process (F7.4.3)', () => {
  it('a key written to the log reaches the panel redacted, and the file too', async () => {
    const { dev, lines } = tools();
    await dev.logFollow(a, true);
    logInfo('test', `calling with ${OPENAI}`, { header: `Bearer ${ANTHROPIC}` });
    logError('test', new Error(`failed for ${ANTHROPIC}`));
    const got = lines(a);
    expect(got).toHaveLength(2);
    for (const l of got) {
      expect(l).not.toContain(OPENAI);
      expect(l).not.toContain(ANTHROPIC);
      expect(l).not.toMatch(/sk-(proj|ant)-[A-Za-z0-9]{6}/);
      expect(l).toContain('[REDACTADO]');
    }
    const first = JSON.parse(got[0]!) as { level: string; msg: string; data: unknown };
    expect(first.level).toBe('info');
    expect(first.msg).toMatch(/^\[test\] calling with /);
    expect(JSON.parse(got[1]!).level).toBe('error');
    // The panel gets the same line the file got.
    const file = readFileSync(join(dir, 'main.log'), 'utf8');
    expect(file).toContain(got[0]!);
    expect(file).not.toContain(OPENAI);
    // And reading the end of the log back is redacted as well.
    const tail = await dev.logTail(a, 10);
    expect(tail.slice(-2)).toEqual(got);
    await dev.logFollow(a, false);
  });

  it('logTail gives at most n JSON lines, oldest first, and caps n at 2000', async () => {
    for (let i = 0; i < 5; i++) logWarn('tail', `line ${i}`);
    const { dev } = tools();
    const last3 = await dev.logTail(a, 3);
    expect(last3.map((l) => JSON.parse(l).msg)).toEqual([
      '[tail] line 2',
      '[tail] line 3',
      '[tail] line 4',
    ]);
    expect(logTailLines(5000).length).toBeLessThanOrEqual(2000);
    expect(logTailLines(0)).toEqual([]);
  });

  it('follows once per window, and stops on false, on forget and on disabled', async () => {
    const { dev, lines } = tools();
    await dev.logFollow(a, true);
    await dev.logFollow(a, true);
    await dev.logFollow(b, true);
    logInfo('x', 'one');
    expect(lines(a)).toHaveLength(1);
    expect(lines(b)).toHaveLength(1);

    await dev.logFollow(a, false);
    logInfo('x', 'two');
    expect(lines(a)).toHaveLength(1);
    expect(lines(b)).toHaveLength(2);

    dev.forget(b);
    logInfo('x', 'three');
    expect(lines(b)).toHaveLength(2);

    await dev.logFollow(a, true);
    await dev.logFollow(b, true);
    dev.disabled();
    logInfo('x', 'four');
    expect(lines()).toHaveLength(3);
  });

  it('with the mode found off, sends nothing more and stops following', async () => {
    const t = tools();
    await t.dev.logFollow(a, true);
    t.on.value = false;
    logInfo('x', 'hidden');
    t.on.value = true;
    logInfo('x', 'after');
    expect(t.lines(a)).toEqual([]);
  });

  it('a line logged while sending is not sent again (no loop), and a broken listener is skipped', async () => {
    const seen: string[] = [];
    const stopBroken = onLogLine(() => {
      throw new Error('broken');
    });
    const stopLoop = onLogLine((line) => {
      seen.push(line);
      logWarn('loop', 'logged by a listener');
    });
    expect(() => logInfo('x', 'start')).not.toThrow();
    stopBroken();
    stopLoop();
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]!).msg).toBe('[x] start');
    // The nested line still went to the file.
    expect(readFileSync(join(dir, 'main.log'), 'utf8')).toContain('logged by a listener');
  });

  it('"Abrir carpeta de registros" opens the log folder, and reports a failure', async () => {
    const opened: string[] = [];
    const { dev } = tools({ value: true }, opened);
    await dev.openLogFolder(a);
    expect(opened).toEqual([logDir()]);
    expect(logDir()).toBe(dir);
    const failing = new DevTools<FakeWin>({
      devMode: () => true,
      prefs: () => ({ ...DEFAULT_PREFS, devMode: true }),
      about: () => {
        throw new Error('not needed');
      },
      send: () => undefined,
      openFolder: async () => 'no file manager',
    });
    await expect(failing.openLogFolder(a)).rejects.toThrow('no file manager');
  });
});

describe('log lines in the panel (F7.4.3)', () => {
  it('parses a JSON line into time, level, source, message and data', () => {
    const ts = '2026-11-30T15:04:05.123Z';
    const e = parseLine(
      JSON.stringify({ ts, level: 'warn', msg: '[renderer:window] boom\n  at x', data: { a: 1 } }),
    );
    expect(e).toMatchObject({
      time: clock(ts),
      level: 'warn',
      scope: 'renderer:window',
      msg: 'boom\n  at x',
      data: '{"a":1}',
    });
    expect(e.time).toMatch(/^\d\d:\d\d:\d\d\.\d{3}$/);
    expect(entryText(e)).toBe(`${e.time} WARN [renderer:window] boom\n  at x {"a":1}`);
  });

  it('keeps a line that is not JSON whole, and counts debug as info', () => {
    expect(parseLine('plain text')).toMatchObject({ level: 'info', scope: '', msg: 'plain text' });
    expect(parseLine('{"ts":"x","level":"debug","msg":"m"}').level).toBe('info');
  });

  it('keeps the last 5000 lines and filters by level and text', () => {
    const many = Array.from({ length: 5003 }, (_, i) => parseLine(`{"level":"info","msg":"${i}"}`));
    const kept = appendCapped([], many);
    expect(kept).toHaveLength(5000);
    expect(kept[0]!.msg).toBe('3');
    const list = [
      parseLine('{"level":"info","msg":"[a] hello"}'),
      parseLine('{"level":"warn","msg":"[b] careful"}'),
      parseLine('{"level":"error","msg":"[c] broke","data":{"code":"E42"}}'),
    ];
    expect(filterEntries(list, new Set(LOG_LEVELS), '').map((e) => e.scope)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(filterEntries(list, new Set(['warn', 'error'] as const), '')).toHaveLength(2);
    expect(filterEntries(list, new Set(LOG_LEVELS), 'e42').map((e) => e.scope)).toEqual(['c']);
    expect(filterEntries(list, new Set(LOG_LEVELS), 'CAREFUL').map((e) => e.scope)).toEqual(['b']);
  });
});
