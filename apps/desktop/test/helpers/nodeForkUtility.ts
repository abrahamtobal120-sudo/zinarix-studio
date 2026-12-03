/**
 * A stand-in for Electron's utilityProcess.fork in plain Node (vitest): a child_process.fork
 * whose `process.parentPort` behaves like Electron's (on/once 'message' with {data},
 * postMessage). Messages travel inside an envelope so the child can tell parentPort traffic
 * from anything else it emits on `process` (tsserver's host re-emits 'message' events).
 */
import { fork } from 'node:child_process';
import type { ForkUtility, UtilityLike } from '../../src/main/worker/run.js';

// Worker threads of the child inherit --import but have no IPC channel: they skip it.
const SHIM = `
if (process.send) {
const send = process.send.bind(process);
const wrap = (cb) => (m) => { if (m && typeof m === 'object' && '__pp' in m) cb({ data: m.__pp }); };
process.parentPort = {
  on: (ev, cb) => (process.on('message', wrap(cb)), process.parentPort),
  once: (ev, cb) => { const w = wrap((e) => { process.off('message', w); cb(e); }); process.on('message', w); },
  postMessage: (m) => send({ __pp: m }),
};
}
`;

export const nodeForkUtility: ForkUtility = (modulePath, args, o) => {
  const child = fork(modulePath, args, {
    env: o.env,
    stdio: ['ignore', 'ignore', o.stdio[2] === 'pipe' ? 'pipe' : 'ignore', 'ipc'],
    execArgv: ['--import', `data:text/javascript,${encodeURIComponent(SHIM)}`],
  });
  const u: UtilityLike = {
    get stderr() {
      return child.stderr;
    },
    postMessage: (m) => void child.send({ __pp: m }),
    kill: () => child.kill(),
    on(ev: 'message' | 'exit', fn: (x: never) => void) {
      if (ev === 'message')
        child.on('message', (m) => {
          if (m && typeof m === 'object' && '__pp' in m)
            (fn as (x: unknown) => void)((m as { __pp: unknown }).__pp);
        });
      else child.on('exit', (code) => (fn as (c: number) => void)(code ?? -1));
      return u;
    },
  } as UtilityLike;
  return u;
};
