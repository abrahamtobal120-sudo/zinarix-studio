import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkgText = readFileSync('package.json', 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(pkgText);
assert.equal(pkg.version, '1.3.0');
assert.deepEqual(
  { ...pkg, version: '1.2.3' },
  {
    name: 'orders-sync',
    version: '1.2.3',
    description: 'Copies orders from the shop to the ERP',
    type: 'module',
    bin: { 'orders-sync': 'src/cli.mjs' },
    scripts: { test: 'node --test' },
    license: 'MIT',
  },
  'something else changed in package.json',
);
assert.equal(pkgText, JSON.stringify(pkg, null, 2) + '\n', 'package.json lost its formatting');

const { VERSION, USER_AGENT } = await import('./src/version.mjs');
assert.equal(VERSION, '1.3.0');
assert.equal(USER_AGENT, 'orders-sync/1.3.0');

const log = readFileSync('CHANGELOG.md', 'utf8').replace(/\r\n/g, '\n');
const heads = log.split('\n').filter((l) => l.startsWith('## '));
assert.deepEqual(
  heads.map((h) => h.split(' ')[1]),
  ['1.3.0', '1.2.3', '1.2.0', '1.1.0'],
  'the new section must be the first one, and the old ones stay',
);
assert.match(heads[0], /^## 1\.3\.0 [—–-] 2026-11-29$/);
const section = log.split('## 1.3.0')[1].split('\n## ')[0];
assert.match(section, /^- Add the --dry-run flag\.?$/m);
assert.ok(log.includes('- Retry the ERP once when it answers 503.'), 'old entries were changed');
