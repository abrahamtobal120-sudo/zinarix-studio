/**
 * Fase 3.3 (D3): the worker side of worker/run.ts. In the app the worker is an Electron utility
 * process: the request arrives on `process.parentPort` and the answer goes back the same way (the
 * parent kills the process once it has it). Run as a plain Node program (the unit tests), it reads
 * the request on stdin and writes the answer on stdout. Bundled into each worker program, so it
 * must not import anything from the app.
 */
import { pathToFileURL } from 'node:url';

interface ParentPortLike {
  once(event: 'message', listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

function parentPort(): ParentPortLike | undefined {
  return (process as unknown as { parentPort?: ParentPortLike }).parentPort;
}

/** True when the module at `moduleUrl` is the program being run (not imported by a test). */
export function isWorkerMain(moduleUrl: string): boolean {
  if (parentPort()) return true;
  const entry = process.argv[1];
  return !!entry && pathToFileURL(entry).href === moduleUrl;
}

/** Answers one request with `handle` (which must not throw: wrap errors into the answer). */
export function serveOnce<Req, Res>(handle: (req: Req) => Promise<Res>): void {
  const port = parentPort();
  if (port) {
    port.once('message', (e) => {
      void handle(e.data as Req).then((res) => port.postMessage(res));
    });
    return;
  }
  const chunks: Buffer[] = [];
  process.stdin.on('data', (d: Buffer) => chunks.push(d));
  process.stdin.on('end', () => {
    void (async () => {
      let req: Req;
      try {
        req = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Req;
      } catch {
        process.exit(2);
      }
      const res = await handle(req);
      process.stdout.write(JSON.stringify(res), () => process.exit(0));
    })();
  });
}
