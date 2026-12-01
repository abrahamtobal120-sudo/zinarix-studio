import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The settings of one environment: { host, port, database, debug }. */
export function loadConfig(env, dir = 'config') {
  const raw = JSON.parse(readFileSync(join(dir, `${env}.json`), 'utf8'));
  return {
    host: raw.db_host,
    port: Number(raw.db_port),
    database: raw.db_name,
    debug: raw.debug === true,
  };
}
