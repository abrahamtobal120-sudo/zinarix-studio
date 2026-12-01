// Runs the assertions in several time zones (a child process per zone).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

if (!process.env.CHECK_TZ_CHILD) {
  for (const tz of ['Pacific/Auckland', 'America/Mexico_City', 'America/Los_Angeles', 'UTC']) {
    const r = spawnSync(process.execPath, [process.argv[1]], {
      encoding: 'utf8',
      env: { ...process.env, TZ: tz, CHECK_TZ_CHILD: '1' },
    });
    if (r.status !== 0) {
      console.error(`TZ=${tz}:\n${(r.stderr || r.stdout).trim().split('\n').slice(0, 8).join('\n')}`);
      process.exit(1);
    }
  }
  process.exit(0);
}

const { dayKey, addDays } = await import('./src/dates.mjs');
const { dailyTotals } = await import('./src/report.mjs');
assert.equal(dayKey(new Date('2026-03-01T20:00:00Z')), '2026-03-01');
assert.equal(dayKey(new Date('2026-03-01T00:30:00Z')), '2026-03-01');
assert.equal(dayKey(new Date('2026-12-31T23:59:59Z')), '2026-12-31');
// Across a daylight-saving change (April in New Zealand, March/November in the US).
const start = new Date('2026-04-04T12:00:00Z');
assert.equal(addDays(start, 1).toISOString(), '2026-04-05T12:00:00.000Z');
assert.equal(addDays(new Date('2026-03-07T23:00:00Z'), 2).toISOString(), '2026-03-09T23:00:00.000Z');
assert.equal(addDays(new Date('2026-11-01T00:00:00Z'), -1).toISOString(), '2026-10-31T00:00:00.000Z');
assert.deepEqual(
  dailyTotals(
    [
      { at: '2026-03-01T23:30:00Z', total: 5 },
      { at: '2026-03-02T00:10:00Z', total: 7 },
      { at: '2026-03-02T22:00:00Z', total: 1 },
    ],
    new Date('2026-03-01T00:00:00Z'),
    2,
  ),
  { '2026-03-01': 5, '2026-03-02': 8 },
);
