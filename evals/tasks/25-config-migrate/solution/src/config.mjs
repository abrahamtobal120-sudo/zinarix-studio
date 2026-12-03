import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The settings of one environment: { host, port, database, debug }. */
export function loadConfig(env, dir = 'config') {
  const raw = JSON.parse(readFileSync(join(dir, `${env}.json`), 'utf8'));
  if (raw.version !== 2) throw new Error(`${env}.json: unsupported config version ${raw.version}`);
  return {
    host: raw.database.host,
    port: Number(raw.database.port),
    database: raw.database.name,
    debug: raw.debug === true,
  };
}
