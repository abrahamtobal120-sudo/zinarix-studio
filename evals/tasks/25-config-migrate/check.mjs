import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const want = {
  dev: { host: 'localhost', port: 5432, database: 'shop_dev', debug: true },
  staging: { host: 'db.staging.internal', port: 6432, database: 'shop_staging', debug: false },
  prod: { host: 'db.prod.internal', port: 5433, database: 'shop', debug: false },
};
const { loadConfig } = await import('./src/config.mjs');
for (const [env, w] of Object.entries(want)) {
  const text = readFileSync(`config/${env}.json`, 'utf8');
  const raw = JSON.parse(text);
  assert.deepEqual(
    raw,
    { version: 2, database: { host: w.host, port: w.port, name: w.database }, debug: w.debug },
    `config/${env}.json`,
  );
  assert.equal(text.replace(/\r\n/g, '\n'), JSON.stringify(raw, null, 2) + '\n', `config/${env}.json is not 2-space JSON`);
  assert.deepEqual(loadConfig(env), w, `loadConfig('${env}')`);
}

const dir = mkdtempSync(join(tmpdir(), 'cfg-'));
writeFileSync(join(dir, 'old.json'), JSON.stringify({ db_host: 'x', db_port: 1, db_name: 'y', debug: true }));
assert.throws(() => loadConfig('old', dir), /version/i);
writeFileSync(join(dir, 'v3.json'), JSON.stringify({ version: 3, database: { host: 'x', port: 1, name: 'y' } }));
assert.throws(() => loadConfig('v3', dir), /version/i);
