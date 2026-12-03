import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

assert.ok(!existsSync('src/utils/strings.mjs'), 'the old file still exists');
assert.ok(existsSync('src/text/strings.mjs'), 'src/text/strings.mjs is missing');
assert.ok(existsSync('src/utils/numbers.mjs'), 'src/utils/numbers.mjs was removed');

const files = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true }))
    if (e.isDirectory()) walk(join(d, e.name));
    else if (!e.name.startsWith('__')) files.push(join(d, e.name));
};
for (const d of ['src', 'test', 'docs']) walk(d);
for (const f of files) {
  const t = readFileSync(f, 'utf8');
  assert.ok(!t.includes('utils/strings'), `${f} still points at utils/strings`);
  if (f.endsWith('numbers.mjs')) assert.ok(!t.includes("'./strings.mjs'"), `${f} still imports ./strings.mjs`);
}
assert.ok(readFileSync('docs/api.md', 'utf8').includes('src/text/strings.mjs'), 'docs/api.md not updated');

const { capitalize, initials } = await import('./src/text/strings.mjs');
assert.equal(capitalize('hola'), 'Hola');
assert.equal(initials('ana  maría lópez'), 'AML');
const { page } = await import('./src/app.mjs');
assert.equal(page([{ name: 'Ana Ruiz', role: 'editor', posts: 2 }]), 'Team\n[AR] Editor · 2 Posts');
const t = spawnSync(process.execPath, ['--test', 'test/strings.test.mjs'], { encoding: 'utf8' });
assert.equal(t.status, 0, 'the tests fail');
