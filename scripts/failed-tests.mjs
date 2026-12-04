// Lists the tests a JUnit report (vitest --reporter=junit) marks as failed, with the start of
// each error, as plain text. Used by .github/workflows/nightly.yml to brief the AI review.
import { readFileSync } from 'node:fs';

const xml = readFileSync(process.argv[2] ?? 'nightly.xml', 'utf8');
const unescape = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const out = [];
for (const m of xml.matchAll(/<testcase\s([^>]*?)(\/?)>([\s\S]*?)(?=<testcase\s|<\/testsuite>)/g)) {
  if (m[2] === '/') continue;
  const fail = m[3].match(/<(failure|error)\b[^>]*?(?:message="([^"]*)")?[^>]*>([\s\S]*?)<\/\1>/);
  if (!fail) continue;
  const attr = (k) => unescape(m[1].match(new RegExp(`(?:^|\\s)${k}="([^"]*)"`))?.[1] ?? '');
  const detail = unescape(fail[3] || fail[2] || '')
    .trim()
    .slice(0, 1500);
  out.push(`## ${attr('classname')} › ${attr('name')}\n${detail}\n`);
}
console.log(out.length ? out.join('\n').slice(0, 12000) : 'No failed tests in the report.');
