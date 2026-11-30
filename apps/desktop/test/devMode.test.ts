import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, type AppEvent, type Prefs } from '../src/shared/api.js';
import { DEV_MODE_OFF, DevTools, assertDevMode } from '../src/main/devTools.js';
import { initLog } from '../src/main/log.js';

// An empty log of its own, so logTail and openLogFolder have a folder (main.ts starts it).
beforeAll(() => initLog(join(mkdtempSync(join(tmpdir(), 'zs-devmode-')), 'logs')));

/** A window record of the test (main.ts uses its own `Win`). */
interface FakeWin {
  id: number;
}

function tools(on: { value: boolean }) {
  const sent: AppEvent[] = [];
  const dev = new DevTools<FakeWin>({
    devMode: () => on.value,
    prefs: (): Prefs => ({ ...DEFAULT_PREFS, devMode: on.value }),
    about: () => {
      throw new Error('not needed');
    },
    send: (_w, ev) => sent.push(ev),
  });
  return { dev, sent };
}

const w: FakeWin = { id: 1 };

/** Every guarded method of DevTools, called with valid arguments. */
const calls: [string, (d: DevTools<FakeWin>) => Promise<unknown>][] = [
  ['logTail', (d) => d.logTail(w, 10)],
  ['logFollow', (d) => d.logFollow(w, true)],
  ['openLogFolder', (d) => d.openLogFolder(w)],
  ['metrics', (d) => d.metrics(w)],
  ['requests', (d) => d.requests(w)],
  ['requestsClear', (d) => d.requestsClear(w)],
  ['openDevTools', (d) => d.openDevTools(w)],
  ['reset', (d) => d.reset(w, 'cache')],
  ['simulate', (d) => d.simulate(w, 'main-error')],
  ['exportBundle', (d) => d.exportBundle(w, { sections: ['about'], keybindings: false })],
];

describe('developer mode in the main process', () => {
  it('assertDevMode lets only true through', () => {
    expect(() => assertDevMode(true)).not.toThrow();
    for (const v of [false, undefined]) expect(() => assertDevMode(v)).toThrow(DEV_MODE_OFF);
  });

  it('covers every method of DevTools', () => {
    const methods = Object.getOwnPropertyNames(DevTools.prototype).filter(
      (m) => !['constructor', 'guard', 'unfollow', 'forget', 'disabled'].includes(m),
    );
    expect(methods.sort()).toEqual(calls.map(([m]) => m).sort());
  });

  it.each(calls)('%s rejects with the mode off', async (_name, call) => {
    const { dev, sent } = tools({ value: false });
    await expect(call(dev)).rejects.toThrow(DEV_MODE_OFF);
    expect(sent).toEqual([]);
  });

  it.each(calls)('%s answers with the mode on', async (_name, call) => {
    const { dev } = tools({ value: true });
    await call(dev); // would throw if it rejected
  });

  it('reads the mode on every call: turning it off locks again', async () => {
    const on = { value: true };
    const { dev } = tools(on);
    await expect(dev.logTail(w, 5)).resolves.toEqual([]);
    on.value = false;
    await expect(dev.logTail(w, 5)).rejects.toThrow(DEV_MODE_OFF);
  });

  it('forget and disabled work with the mode off', () => {
    const { dev } = tools({ value: false });
    expect(() => dev.forget(w)).not.toThrow();
    expect(() => dev.disabled()).not.toThrow();
  });

  it('empty answers have the right shape', async () => {
    const { dev } = tools({ value: true });
    expect(await dev.metrics(w)).toEqual({
      processes: [],
      main: { rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 },
    });
    expect(await dev.requests(w)).toEqual([]);
    expect(await dev.exportBundle(w, { sections: [], keybindings: true })).toEqual({
      path: null,
      bytes: 0,
    });
  });
});
