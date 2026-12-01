// Moves the file and rewrites the imports the way a careful person would.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

mkdirSync('src/text', { recursive: true });
renameSync('src/utils/strings.mjs', 'src/text/strings.mjs');
const edits = {
  'src/utils/numbers.mjs': ["'./strings.mjs'", "'../text/strings.mjs'"],
  'src/views/card.mjs': ["'../utils/strings.mjs'", "'../text/strings.mjs'"],
  'src/app.mjs': ["'./utils/strings.mjs'", "'./text/strings.mjs'"],
  'test/strings.test.mjs': ["'../src/utils/strings.mjs'", "'../src/text/strings.mjs'"],
  'docs/api.md': ['src/utils/strings.mjs', 'src/text/strings.mjs'],
};
for (const [file, [from, to]] of Object.entries(edits))
  writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
