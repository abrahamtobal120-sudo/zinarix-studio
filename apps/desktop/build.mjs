// Bundles the Electron main process (ESM) and the sandboxed preload (CJS) with esbuild,
// and ships the provider catalog next to them. The renderer is built by Vite.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuildInfo } from './scripts/build-info.mjs';
import { writeKnowledge } from './scripts/helper-knowledge.mjs';
import { writeMainPackages } from './scripts/notices.mjs';
import { homedir } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));

/**
 * Copies a model file into `dir`. It is kept in node_modules/.cache after the first download
 * and always checked with SHA-256. Without internet on a first build the app still works: the
 * background-removal model is downloaded when first used, and without the embedding model the
 * project search uses BM25 (or the provider model chosen in Settings).
 */
async function bundleModel(dir, file, url, sha, what) {
  const { createHash } = await import('node:crypto');
  const { writeFileSync } = await import('node:fs');
  const cache = join(root, 'node_modules/.cache/zinarix-models', file);
  const ok = (p) =>
    existsSync(p) && createHash('sha256').update(readFileSync(p)).digest('hex') === sha;
  if (!ok(cache)) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (createHash('sha256').update(buf).digest('hex') !== sha)
        throw new Error('SHA-256 mismatch');
      mkdirSync(dirname(cache), { recursive: true });
      writeFileSync(cache, buf);
    } catch (e) {
      console.error(`[build] ${what} not bundled (${e.message}).`);
      return;
    }
  }
  cpSync(cache, join(dir, file));
}

/** Fase 1B: the fast background-removal model (4.6 MB, Apache-2.0). */
const bundleFastModel = (dir) =>
  bundleModel(
    dir,
    'u2netp.onnx',
    'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
    '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    'fast background model',
  );

/** Fase 1B: Real-ESRGAN general x4v3 (official weights, 4.9 MB, BSD-3); the app makes the ONNX. */
const bundleUpscaleModel = (dir) =>
  bundleModel(
    dir,
    'realesr-general-x4v3.pth',
    'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth',
    '8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292',
    'upscale model',
  );

/** 0A.2: the built-in embedding model (all-MiniLM-L6-v2, int8, 23 MB, Apache-2.0) and its vocabulary. */
async function bundleEmbedModel(dir) {
  const hf = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main';
  await bundleModel(
    dir,
    'all-MiniLM-L6-v2-q8.onnx',
    `${hf}/onnx/model_quantized.onnx`,
    'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
    'embedding model',
  );
  await bundleModel(
    dir,
    'all-MiniLM-L6-v2-vocab.txt',
    `${hf}/vocab.txt`,
    '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3',
    'embedding vocabulary',
  );
}
const require = createRequire(import.meta.url);
const external = ['electron', '@lydell/node-pty', '@napi-rs/keyring'];

rmSync(join(root, 'dist/main'), { recursive: true, force: true });
rmSync(join(root, 'dist/preload'), { recursive: true, force: true });

/**
 * The "Sign in with Google" client built into the installer, so customers never configure
 * one: ZINARIX_GOOGLE_CLIENT_ID/_SECRET (CI secrets) or ~/.zinarix-private/google-oauth.json.
 */
const googleClient = (() => {
  const env = {
    clientId: process.env.ZINARIX_GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.ZINARIX_GOOGLE_CLIENT_SECRET ?? '',
  };
  if (env.clientId) return env;
  // Kept outside the project so the security audit of the repo never finds the secret
  // (~/.zinarix-private/google-oauth.json); the old place inside apps/desktop still works.
  const file = [
    join(homedir(), '.zinarix-private', 'google-oauth.json'),
    join(root, 'google-oauth.local.json'),
  ].find((f) => existsSync(f));
  if (!file) return env;
  const j = JSON.parse(readFileSync(file, 'utf8'));
  // Also accepts the JSON Google downloads ({ "installed": { client_id, client_secret } }).
  const c = j.installed ?? j;
  return {
    clientId: c.clientId ?? c.client_id ?? '',
    clientSecret: c.clientSecret ?? c.client_secret ?? '',
  };
})();

// Commit, branch and date of this build, for "About" and the diagnostics (shared/buildInfo.ts).
const buildInfo = readBuildInfo({ cwd: root });

const mainBuild = await build({
  entryPoints: [join(root, 'src/main/main.ts')],
  metafile: true,
  outfile: join(root, 'dist/main/main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  // Maps for stack traces only: no source text inside (it ships with the app).
  sourcemap: true,
  sourcesContent: false,
  external,
  // The edition (scripts/build-editions.mjs): standard, pro, ai or proai.
  define: {
    'process.env.ZINARIX_EDITION': JSON.stringify(process.env.ZINARIX_EDITION ?? ''),
    'process.env.ZINARIX_GOOGLE_CLIENT_ID': JSON.stringify(googleClient.clientId),
    'process.env.ZINARIX_GOOGLE_CLIENT_SECRET': JSON.stringify(googleClient.clientSecret),
    // A string, not an object: esbuild turns an object into a shared module with an init call
    // in every file of the bundle. buildInfo() parses it.
    __BUILD_INFO__: JSON.stringify(JSON.stringify(buildInfo)),
  },
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});

const preloadBuild = await build({
  entryPoints: [join(root, 'src/preload/preload.ts')],
  metafile: true,
  outfile: join(root, 'dist/preload/preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  logLevel: 'warning',
});

// The editing script of the visual editor, served only inside its sandboxed preview frame.
const designBuild = await build({
  entryPoints: [join(root, 'src/preload/designPreview.ts')],
  metafile: true,
  outfile: join(root, 'dist/preload/designPreview.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome140',
  logLevel: 'warning',
});

// 0C.2: the sandboxed frame that draws notebook widgets (ipywidgets' html-manager, BSD-3) and
// Plotly figures (plotly.js strict build, MIT: no eval, so the frame's CSP needs no
// 'unsafe-eval'). Served from znb://frame/ (main.ts), never inside the window itself.
const nbFrameDir = join(root, 'dist/nbframe');
rmSync(nbFrameDir, { recursive: true, force: true });
const nbFrameBuild = await build({
  entryPoints: [join(root, 'src/nbframe/frame.ts')],
  metafile: true,
  outfile: join(nbFrameDir, 'frame.js'),
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome140',
  // html-manager's own dependencies (fontawesome, lumino, jquery…) sit next to it in pnpm's store.
  nodePaths: [
    dirname(
      dirname(
        dirname(
          createRequire(import.meta.url).resolve('@jupyter-widgets/html-manager/package.json'),
        ),
      ),
    ),
  ],
  loader: {
    '.woff': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
    '.eot': 'file',
    '.svg': 'file',
    '.png': 'file',
    '.gif': 'file',
  },
  assetNames: 'assets/[name]-[hash]',
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  logLevel: 'warning',
});
cpSync(
  join(root, 'node_modules/plotly.js-strict-dist-min/plotly-strict.min.js'),
  join(nbFrameDir, 'plotly.min.js'),
);
cpSync(join(root, 'src/nbframe/frame.html'), join(nbFrameDir, 'frame.html'));

// Fase 7: the built-in OpenSCAD (WebAssembly, GPL-2.0-or-later). Like FFmpeg it ships as a separate
// program next to the app (resources/openscad, see package.json), never inside the app bundle, with
// its license, notice and source; it runs as its own process so a long render never blocks main.
await build({
  entryPoints: [join(root, 'src/main/cad/cadWorker.ts')],
  metafile: true,
  outfile: join(root, 'dist/openscad/cadWorker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
cpSync(
  join(root, 'node_modules/openscad-wasm-prebuilt/COPYING'),
  join(root, 'dist/openscad/COPYING.GPLv2.txt'),
);
for (const f of ['OPENSCAD-NOTICE.txt', 'OPENSCAD-SOURCE.txt'])
  cpSync(join(root, 'build/openscad', f), join(root, 'dist/openscad', f));

// Fase 1B: background removal on this PC. ONNX Runtime Web (WebAssembly, MIT) bundled into its
// own program next to the app (resources/bgremove, outside the app archive so its threads can load
// their files), with the fast U²-Net model (Apache-2.0) when the build has it (cache below).
// 0A.2: the built-in embedding model runs the same way, in its own long-lived process, with the
// same ORT files (same folder).
await build({
  entryPoints: [join(root, 'src/main/knowledge/embedWorker.ts')],
  outfile: join(root, 'dist/bgremove/embedWorker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
await build({
  entryPoints: [join(root, 'src/main/media/bgWorker.ts')],
  outfile: join(root, 'dist/bgremove/bgWorker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});
{
  const ortDist = join(root, 'node_modules/onnxruntime-web/dist');
  for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
    cpSync(join(ortDist, f), join(root, 'dist/bgremove', f));
  cpSync(
    join(root, 'build/bgremove/MODELS-NOTICE.txt'),
    join(root, 'dist/bgremove/MODELS-NOTICE.txt'),
  );
  await bundleFastModel(join(root, 'dist/bgremove'));
  await bundleEmbedModel(join(root, 'dist/bgremove'));
  await bundleUpscaleModel(join(root, 'dist/bgremove'));
}

// 0A.4: TypeScript's server (Apache-2.0) for the agent's code tools (go_to_definition,
// rename_symbol, get_diagnostics…), outside the app archive (resources/typescript): it runs as
// its own process and reads its lib.*.d.ts files. Only what tsserver loads, no compiler CLI.
{
  const tsDir = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
  const out = join(root, 'dist/typescript');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'lib'), { recursive: true });
  for (const f of ['package.json', 'LICENSE.txt', 'ThirdPartyNoticeText.txt'])
    cpSync(join(tsDir, f), join(out, f));
  for (const f of readdirSync(join(tsDir, 'lib')))
    if (
      /^lib\..*\.d\.ts$/.test(f) ||
      ['tsserver.js', '_tsserver.js', 'typescript.js', 'typesMap.json', 'watchGuard.js'].includes(f)
    )
      cpSync(join(tsDir, 'lib', f), join(out, 'lib', f));
}

// Fase 6: the Phaser build (MIT) for the "web-phaser" game template, so it works offline.
mkdirSync(join(root, 'dist/vendor'), { recursive: true });
cpSync(
  join(root, 'node_modules/phaser/dist/phaser.min.js'),
  join(root, 'dist/vendor/phaser.min.js'),
);

const catalogDir = dirname(require.resolve('@omni/catalog/providers.json'));
mkdirSync(join(root, 'dist/catalog/keys'), { recursive: true });
// 4.3b: plugins.json is the plugin store's catalog (signed with the same key).
for (const f of [
  'providers.json',
  'providers.json.sig',
  'plugins.json',
  'plugins.json.sig',
  'keys/catalog.pub',
]) {
  cpSync(join(catalogDir, f), join(root, 'dist/catalog', f));
}
// What "Ayuda de Zinarix" knows about the app (dist/helper/knowledge.json, packaged with dist/**).
writeKnowledge(join(root, 'dist/helper/knowledge.json'));
// The npm packages main/preload bundle; Vite adds the renderer's and writes the notices.
writeMainPackages([
  mainBuild.metafile,
  preloadBuild.metafile,
  designBuild.metafile,
  nbFrameBuild.metafile,
]);
process.stdout.write('main + preload built\n');
