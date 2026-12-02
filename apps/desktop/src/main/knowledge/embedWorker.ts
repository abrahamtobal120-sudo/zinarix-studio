/**
 * 0A.2: the embedding model that ships with the app (all-MiniLM-L6-v2, int8, Apache-2.0) run
 * with ONNX Runtime Web (WebAssembly, MIT). build.mjs bundles it into dist/bgremove/embedWorker.mjs
 * next to ORT's WebAssembly files (shared with background removal) and the model; it runs as its
 * own process at low priority, so indexing a big project never freezes the app. It stays up
 * between batches. In the app it is an Electron utility process (the RunAsNode fuse is off):
 * requests ({id, texts}) arrive on process.parentPort and the answers ({id, vectors: base64
 * float32, dim}) go back the same way. As a plain Node program (the tests) it reads one JSON
 * request per line on stdin and writes one answer per line on stdout. No network.
 */
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EMBED_MODEL_FILE, EMBED_VOCAB_FILE, encode, meanPool, parseVocab } from './wordpiece.js';
/** Tokens per text: what the model was trained with. */
const MAX_TOKENS = 256;

export interface EmbedRequest {
  id: number;
  texts: string[];
}

export interface EmbedResponse {
  id: number;
  /** base64 of float32 [texts × dim], each row of length 1. */
  vectors?: string;
  dim?: number;
  error?: string;
}

export type EmbedFn = (texts: string[]) => Promise<Float32Array[]>;

/** Loads the model of `modelDir` (WebAssembly files in `wasmDir`) and returns its embed function. */
export async function loadEmbedder(
  modelDir: string,
  wasmDir: string,
  threads = 2,
): Promise<EmbedFn> {
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = Math.max(1, Math.min(threads, availableParallelism() - 1));
  ort.env.wasm.wasmPaths = pathToFileURL(`${wasmDir}/`).href;
  const vocab = parseVocab(readFileSync(join(modelDir, EMBED_VOCAB_FILE), 'utf8'));
  const session = await ort.InferenceSession.create(
    readFileSync(join(modelDir, EMBED_MODEL_FILE)),
    {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    },
  );
  const out = session.outputNames.includes('last_hidden_state')
    ? 'last_hidden_state'
    : session.outputNames[0]!;
  return async (texts) => {
    if (!texts.length) return [];
    // Similar lengths together: less padding to compute.
    const enc = texts.map((t, i) => ({ i, ids: encode(t, vocab, MAX_TOKENS) }));
    const result: Float32Array[] = new Array(texts.length);
    const sorted = [...enc].sort((a, b) => a.ids.length - b.ids.length);
    for (let s = 0; s < sorted.length; s += 16) {
      const group = sorted.slice(s, s + 16);
      const seq = group.at(-1)!.ids.length;
      const n = group.length * seq;
      const ids = new BigInt64Array(n);
      const mask = new BigInt64Array(n);
      group.forEach((g, b) => {
        g.ids.forEach((id, t) => {
          ids[b * seq + t] = BigInt(id);
          mask[b * seq + t] = 1n;
        });
        for (let t = g.ids.length; t < seq; t++) ids[b * seq + t] = BigInt(vocab.pad);
      });
      const feeds: Record<string, InstanceType<typeof ort.Tensor>> = {
        input_ids: new ort.Tensor('int64', ids, [group.length, seq]),
        attention_mask: new ort.Tensor('int64', mask, [group.length, seq]),
      };
      if (session.inputNames.includes('token_type_ids'))
        feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(n), [group.length, seq]);
      const res = await session.run(feeds);
      const hidden = res[out]!;
      const dim = Number(hidden.dims.at(-1));
      const vecs = meanPool(
        hidden.data as Float32Array,
        group.map((g) => g.ids.length),
        seq,
        dim,
      );
      group.forEach((g, b) => (result[g.i] = vecs[b]!));
    }
    return result;
  };
}

export function packRows(rows: Float32Array[]): { vectors: string; dim: number } {
  const dim = rows[0]?.length ?? 0;
  const all = new Float32Array(rows.length * dim);
  rows.forEach((r, i) => all.set(r, i * dim));
  return { vectors: Buffer.from(all.buffer).toString('base64'), dim };
}

interface PortLike {
  on(event: 'message', listener: (e: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

const parentPort = (): PortLike | undefined =>
  (process as unknown as { parentPort?: PortLike }).parentPort;

async function main(): Promise<void> {
  const dir = dirname(fileURLToPath(import.meta.url));
  let embed: Promise<EmbedFn> | undefined;
  const answer = async (id: number, texts: unknown[]): Promise<EmbedResponse> => {
    try {
      embed ??= loadEmbedder(dir, dir);
      return { id, ...packRows(await (await embed)(texts.map(String))) };
    } catch (err) {
      return { id, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const port = parentPort();
  if (port) {
    // One batch at a time, in order: the model is not re-entrant.
    let queue = Promise.resolve();
    port.on('message', (e) => {
      const req = e.data as EmbedRequest;
      queue = queue.then(async () => port.postMessage(await answer(req.id, req.texts)));
    });
    return;
  }
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let res: EmbedResponse;
    try {
      const req = JSON.parse(line) as EmbedRequest;
      res = await answer(req.id, req.texts);
    } catch (err) {
      res = { id: -1, error: err instanceof Error ? err.message : String(err) };
    }
    process.stdout.write(`${JSON.stringify(res)}\n`);
  }
  process.exit(0);
}

// Only when run as the program: a utility process in the app, or a Node child in the tests
// (which also import loadEmbedder).
if (parentPort() || (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url))
  void main();
