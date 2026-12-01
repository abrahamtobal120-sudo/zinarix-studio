import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve('src/todo.mjs');
const dir = mkdtempSync(join(tmpdir(), 'todo-'));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
const out = (r) => r.stdout.replace(/\r\n/g, '\n').trimEnd();

// A file written by the old version: no "done" fields.
writeFileSync(join(dir, 'todos.json'), JSON.stringify([{ text: 'comprar pan' }, { text: 'llamar a Ana' }]));
let r = run('add', 'pagar', 'luz');
assert.equal(r.status, 0);
assert.equal(out(run('list')), '1. [ ] comprar pan\n2. [ ] llamar a Ana\n3. [ ] pagar luz');

r = run('done', '2');
assert.equal(r.status, 0, r.stderr);
assert.equal(out(run('list')), '1. [ ] comprar pan\n2. [x] llamar a Ana\n3. [ ] pagar luz');
assert.equal(out(run('list', '--pending')), '1. [ ] comprar pan\n3. [ ] pagar luz');

const before = readFileSync(join(dir, 'todos.json'), 'utf8');
for (const bad of ['9', '0', 'abc']) {
  r = run('done', bad);
  assert.equal(r.status, 1, `done ${bad} must exit with 1`);
  assert.equal(r.stderr.trim(), `error: no todo #${bad}`);
}
assert.equal(readFileSync(join(dir, 'todos.json'), 'utf8'), before, 'a failed done changed the file');

run('done', '1');
run('done', '3');
assert.equal(out(run('list', '--pending')), '');
assert.equal(JSON.parse(readFileSync(join(dir, 'todos.json'), 'utf8')).length, 3);
