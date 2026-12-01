// E6 / Fase 3.5: commit messages someone can read later (CONTRIBUTING.md, "Mensajes de commit").
//   node scripts/check-commits.mjs <range>       e.g. origin/main..HEAD (what a pull request adds)
//   node scripts/check-commits.mjs --message "…" checks one message (tests, a commit-msg hook)
// Commits from before the rule (CUTOFF) are not checked: the history keeps its one-letter
// commits, new ones follow the guide. Merge commits and Dependabot's are skipped.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CUTOFF = '2026-12-01T00:00:00Z';

/** Problems of one commit message (empty when it is fine). */
export function messageProblems(message) {
  const lines = message.replace(/\r/g, '').split('\n');
  const subject = (lines[0] ?? '').trim();
  const out = [];
  if (subject.length < 10)
    out.push(`el título tiene ${subject.length} caracteres: di qué cambia (10 como mínimo)`);
  if (subject.length > 100)
    out.push(`el título tiene ${subject.length} caracteres (100 como máximo)`);
  if (
    /^(wip|fix|fixes|update|updates|cambios|arreglos?|varios|misc|temp|test|tmp)\b\.?$/i.test(
      subject,
    )
  )
    out.push(`"${subject}" no dice qué cambia`);
  if (/^[a-z]$|^\W+$/.test(subject)) out.push('el título no puede ser una letra o solo signos');
  if (lines.length > 1 && lines[1].trim() !== '')
    out.push('deja una línea en blanco entre el título y el cuerpo');
  return out;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--message') {
    const p = messageProblems(argv[1] ?? '');
    for (const x of p) console.error(`✗ ${x}`);
    process.exit(p.length ? 1 : 0);
  }
  const range = argv[0] ?? 'origin/main..HEAD';
  const raw = git('log', '--no-merges', `--since=${CUTOFF}`, '--format=%H%x1f%an%x1f%B%x1e', range);
  let bad = 0;
  let seen = 0;
  for (const rec of raw.split('\x1e')) {
    const [sha, author, body] = rec.replace(/^\n/, '').split('\x1f');
    if (!sha || author === 'dependabot[bot]') continue;
    seen++;
    const p = messageProblems(body ?? '');
    if (!p.length) continue;
    bad++;
    console.log(`✗ ${sha.slice(0, 7)} "${(body ?? '').split('\n')[0]}"`);
    for (const x of p) console.log(`    ${x}`);
  }
  console.log(
    bad
      ? `\n${bad} de ${seen} commits no siguen la guía (CONTRIBUTING.md)`
      : `${seen} commits revisados: bien`,
  );
  process.exit(bad ? 1 : 0);
}
