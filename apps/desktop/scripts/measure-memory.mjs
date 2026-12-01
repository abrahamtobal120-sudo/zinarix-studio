// F8.2.1: memory at rest. Opens the built app on a small project, waits (default 5 minutes)
// without touching it and adds up the working set of every process (main, renderer, GPU,
// utility…) from app.getAppMetrics().
//   node scripts/measure-memory.mjs [--seconds 300] [--app <dir with dist/>] [--json <file>]
// --app measures another checkout (a worktree of the baseline commit, say).
import { _electron as electron } from 'playwright';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i < 0 ? def : argv[i + 1];
};
const seconds = Number(opt('--seconds', '300'));
const appDir = resolve(opt('--app', join(dirname(fileURLToPath(import.meta.url)), '..')));
const out = opt('--json', '');
const require = createRequire(join(appDir, 'package.json'));

const proj = join(mkdtempSync(join(tmpdir(), 'zs-mem-')), 'demo');
mkdirSync(join(proj, 'src'), { recursive: true });
writeFileSync(join(proj, 'README.md'), '# Demo\n');
writeFileSync(join(proj, 'src', 'index.ts'), 'export const a = 1;\n');

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', proj],
  cwd: appDir,
  env: {
    ...process.env,
    OMNI_HOME: mkdtempSync(join(tmpdir(), 'zs-mem-home-')),
    OMNI_NO_KEYCHAIN: '1',
    ZINARIX_NO_UPDATES: '1',
  },
});
const win = await app.firstWindow();
await win.waitForSelector('.status-bar', { timeout: 60_000 });
// The first-run questionnaire: skipped so the app rests on the editor, as it would.
await win
  .getByRole('button', { name: /^(Saltar|Skip)$/ })
  .click({ timeout: 8000 })
  .catch(() => {});
console.log(`resting ${seconds} s…`);
await new Promise((r) => setTimeout(r, seconds * 1000));
const metrics = await app.evaluate(({ app }) =>
  app.getAppMetrics().map((m) => ({ type: m.type, kb: m.memory.workingSetSize })),
);
const byType = {};
for (const m of metrics) byType[m.type] = (byType[m.type] ?? 0) + m.kb;
const totalMB = +(metrics.reduce((n, m) => n + m.kb, 0) / 1024).toFixed(1);
const result = {
  seconds,
  totalMB,
  processes: metrics.length,
  byTypeMB: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, +(v / 1024).toFixed(1)])),
};
console.log(JSON.stringify(result));
if (out) writeFileSync(out, JSON.stringify(result, null, 1));
await app.evaluate(({ app }) => setTimeout(() => app.exit(0), 50)).catch(() => {});
process.exit(0);
