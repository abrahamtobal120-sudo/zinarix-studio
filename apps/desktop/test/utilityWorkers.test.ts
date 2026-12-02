// The helper processes that used to run as Electron-with-ELECTRON_RUN_AS_NODE (tsserver, the
// built-in embeddings, "Mejorar resolución") now run as utility processes, because the
// installers ship with the RunAsNode fuse off. These tests drive the utility-process path with
// a Node stand-in for utilityProcess.fork (process.parentPort messages, like Electron's).
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ProcessEmbedder } from '../src/main/knowledge/localEmbed.js';
import { TSSERVER_HOST, TsServer } from '../src/main/lsp/tsserver.js';
import { nodeForkUtility } from './helpers/nodeForkUtility.js';

const root = mkdtempSync(join(tmpdir(), 'zx-utility-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

describe('helpers as utility processes (RunAsNode fuse off)', () => {
  it('tsserver answers through the parentPort host (--useNodeIpc)', async () => {
    expect(TSSERVER_HOST).toContain('--useNodeIpc');
    const ws = join(root, 'ts');
    mkdirSync(join(ws, 'src'), { recursive: true });
    writeFileSync(
      join(ws, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['src'] }),
    );
    writeFileSync(join(ws, 'src/a.ts'), 'export function hola(n: number) {\n  return n * 2;\n}\n');
    writeFileSync(join(ws, 'src/b.ts'), "import { hola } from './a';\nexport const x = hola(2);\n");
    const tsserverPath = createRequire(import.meta.url).resolve('typescript/lib/tsserver.js');
    const ts = new TsServer(ws, { tsserverPath, fork: nodeForkUtility });
    try {
      const defs = await ts.definition(join(ws, 'src/b.ts'), { line: 2, col: 18 });
      expect(defs[0]?.file.replace(/\\/g, '/')).toMatch(/src\/a\.ts$/);
      expect(defs[0]?.start.line).toBe(1);
    } finally {
      await ts.dispose();
    }
  }, 60_000);

  const built = join(__dirname, '../dist/bgremove');
  it.skipIf(!existsSync(join(built, 'embedWorker.mjs')))(
    'the built-in embeddings answer batches over parentPort',
    async () => {
      const e = new ProcessEmbedder(built, process.execPath, {}, nodeForkUtility);
      try {
        const [a, b] = await Promise.all([
          e.embed(['el total de la factura', 'invoice total']),
          e.embed(['colores del tema']),
        ]);
        expect(a).toHaveLength(2);
        expect(b).toHaveLength(1);
        expect(a[0]!.length).toBeGreaterThan(100);
      } finally {
        e.dispose();
      }
    },
    120_000,
  );
});
