import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync('src/options.mjs', 'utf8');
assert.ok(code.includes("{ flag: '--quality', default: 82,"), 'src/options.mjs was changed');
const { OPTIONS } = await import('./src/options.mjs');
assert.equal(OPTIONS.length, 5, 'src/options.mjs was changed');

const md = readFileSync('README.md', 'utf8').replace(/\r\n/g, '\n');
assert.ok(md.startsWith('# shrink\n'), 'the README lost its title');
assert.ok(md.includes('## License'), 'the README lost a section');
const lines = md.split('\n');
const head = lines.findIndex((l) => /^\|\s*Option\s*\|\s*Default\s*\|\s*Description\s*\|\s*$/.test(l));
assert.ok(head >= 0, 'no table with the columns Option | Default | Description');
const rows = [];
for (let i = head + 2; i < lines.length && lines[i].startsWith('|'); i++)
  rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim().replace(/`/g, '')));
assert.deepEqual(
  rows.map((r) => r[0]),
  OPTIONS.map((o) => o.flag),
  'the table must list every option in the order of the code',
);
for (const [i, o] of OPTIONS.entries()) {
  assert.equal(rows[i][1], String(o.default), `default of ${o.flag}`);
  assert.ok(rows[i][2].length >= 5, `no description for ${o.flag}`);
}
