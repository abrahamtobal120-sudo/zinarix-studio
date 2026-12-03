import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

assert.ok(existsSync('__answer__.txt'), 'no answer');
const answer = readFileSync('__answer__.txt', 'utf8');
assert.ok(answer.includes('ZX_HTTP_RETRIES'), 'the variable is ZX_HTTP_RETRIES');
assert.ok(/\b3\b/.test(answer), 'the default is 3');
// The distractors from the old helper must not be the answer.
assert.ok(!/\b(HTTP_MAX_RETRIES|ZX_QUEUE_RETRIES)\b/.test(answer.replace(/ZX_HTTP_RETRIES/g, '')), 'named the wrong variable');
