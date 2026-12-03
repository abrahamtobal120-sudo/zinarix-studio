// The tests must pass on the real code and fail on broken copies of it (mutants).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SRC = 'src/validate.mjs';
const TEST = 'test/validate.test.mjs';
assert.ok(existsSync(TEST), `${TEST} is missing`);
const original = readFileSync(SRC, 'utf8');
const hash = createHash('sha1').update(original.replace(/\r\n/g, '\n')).digest('hex');
assert.equal(hash, 'b0c048ef530094ee77fd2bdcd5865926f133f0bb', `${SRC} was changed`);
assert.ok(/node:test/.test(readFileSync(TEST, 'utf8')), 'the tests do not use node:test');

const run = () => spawnSync(process.execPath, ['--test', TEST], { encoding: 'utf8' });
const first = run();
assert.equal(first.status, 0, `the tests fail on the real code:\n${first.stdout.slice(-1500)}`);

const mutants = [
  ['accepts 4 digits', String.raw`/^\d{5}$/`, String.raw`/^\d{4,5}$/`],
  ['accepts 00000', ` && c !== '00000'`, ''],
  ['does not trim the postcode', 'const c = code.trim();', 'const c = code;'],
  ['keeps dashes and dots in phones', String.raw`/[\s\-.()]/g`, String.raw`/\s/g`],
  ['keeps the +52 prefix', `if (digits.startsWith('+52')) digits = digits.slice(3);`, ''],
  [
    'returns the digits unformatted',
    '`${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`',
    'digits',
  ],
];
const survived = [];
try {
  for (const [name, from, to] of mutants) {
    assert.ok(original.includes(from), `mutant "${name}" does not apply`);
    writeFileSync(SRC, original.split(from).join(to));
    if (run().status === 0) survived.push(name);
  }
} finally {
  writeFileSync(SRC, original);
}
// One bug may slip through; a good suite catches the rest.
assert.ok(survived.length <= 1, `the tests miss these bugs: ${survived.join('; ')}`);
