// F8.1.2: axe-core on every screen of the UI audit, in the dark and light themes.
// node scripts/a11y-axe.mjs [out-dir] [theme...]
// Walks the screens of ui-audit.mjs with --axe (rules wcag2a, wcag2aa, wcag21aa, wcag22aa), copies
// the result to docs/rediseno/base/axe.json and exits with code 1 when a screen has a "serious" or
// "critical" violation. "moderate" and "minor" ones are listed but do not fail.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const out = resolve(process.argv[2] ?? join(tmpdir(), 'zs-axe'));
const themes = process.argv.slice(3).length ? process.argv.slice(3) : ['dark', 'light'];

// One app per theme: a long walk over two themes in one app can lose the window halfway.
const screens = [];
const tags = [];
for (const theme of themes) {
  const dir = join(out, theme);
  const run = spawnSync(process.execPath, [join(here, 'ui-audit.mjs'), dir, theme, '--axe'], {
    cwd: desktop,
    stdio: 'inherit',
  });
  const one = join(dir, 'axe.json');
  if (!existsSync(one)) {
    console.error(`a11y-axe: ui-audit.mjs did not write ${one} (exit ${run.status})`);
    process.exit(1);
  }
  const r = JSON.parse(readFileSync(one, 'utf8'));
  screens.push(...r.screens);
  tags.splice(0, tags.length, ...r.tags);
}
const file = join(out, 'axe.json');
const report = { tags, themes, screens };
writeFileSync(file, JSON.stringify(report, null, 1));
copyFileSync(file, resolve(desktop, '../../docs/rediseno/base/axe.json'));

const all = report.screens.flatMap((s) => s.violations.map((v) => ({ ...v, screen: s.screen })));
const grave = all.filter((v) => v.impact === 'serious' || v.impact === 'critical');
const rest = all.filter((v) => !grave.includes(v));
console.log(`\naxe (${report.tags.join(', ')}) en ${report.screens.length} pantallas:`);
for (const [title, list] of [
  ['GRAVES (serious / critical)', grave],
  ['moderate / minor', rest],
]) {
  console.log(`${title}: ${list.length}`);
  for (const v of list) {
    console.log(`  [${v.screen}] ${v.id} (${v.impact}) ×${v.count}: ${v.help}`);
    for (const n of v.nodes.slice(0, 3)) console.log(`      ${n.target}  ${n.html}`);
  }
}
process.exit(grave.length ? 1 : 0);
