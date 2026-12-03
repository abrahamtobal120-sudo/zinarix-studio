#!/usr/bin/env node
// Fase 1.5b of docs/README-LO-QUE-FALTA.md: calibrate the "Auto" model with the bench.
// Runs every task twice, once with `omni agent -m auto` (Auto picks the model from the task's
// prompt, with the rules of the config) and once with a fixed model, and compares them per
// task and per kind of task (short question, edit, big refactor). From the losses and the
// costs it suggests rule changes (suggestAutoRules in packages/core/src/autoRouter.ts) and
// prints the `omni config set autoRules …` that applies them.
//
//   node evals/compare-auto.mjs --fixed provider/model
//       [--task 01,11] [--category bugfix,read-only] [--runs 2] [--max-steps 25]
//       [--timeout 600] [--keep] [--label name] [--lang es|en]
//   node evals/compare-auto.mjs --fixed provider/model --dry
//       what Auto would pick for every task, without running anything (free)
//   node evals/compare-auto.mjs --from auto-report.json fixed-report.json
//       compare two reports of run.mjs (the first one run with --model auto)
//
// Saves evals/results/<date>-auto-vs-<fixed>.json: { summary: { auto, fixed, byKind,
// suggestions, rulesBefore, rulesAfter, command }, rows }.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cli, loadTasks, resultsDir, runOne, totals } from './run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

async function core() {
  const dist = join(root, 'packages/core/dist/index.js');
  if (!existsSync(dist)) throw new Error(`build packages/core first (pnpm build): ${dist}`);
  return import(pathToFileURL(dist).href);
}

function parseArgs(argv) {
  const opts = { runs: 1, maxSteps: 25, timeout: 600, lang: 'es' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--fixed') opts.fixed = value();
    else if (a === '--dry') opts.dry = true;
    else if (a === '--keep') opts.keep = true;
    else if (a === '--from') opts.from = [value(), value()];
    else if (a === '--task') opts.tasks = value().split(',');
    else if (a === '--category') opts.categories = value().split(',');
    else if (a === '--runs') opts.runs = Number(value());
    else if (a === '--max-steps') opts.maxSteps = Number(value());
    else if (a === '--timeout') opts.timeout = Number(value());
    else if (a === '--label') opts.label = value();
    else if (a === '--lang') opts.lang = value() === 'en' ? 'en' : 'es';
    else throw new Error(`unknown option: ${a}`);
  }
  for (const k of ['runs', 'maxSteps', 'timeout'])
    if (!Number.isInteger(opts[k]) || opts[k] < 1)
      throw new Error(`--${k} must be a positive integer`);
  if (!opts.from && !/^[a-z0-9][a-z0-9-]*\/\S+$/.test(opts.fixed ?? ''))
    throw new Error('give --fixed provider/model (the model to compare Auto with), or --from');
  if (opts.fixed && opts.fixed.toLowerCase() === 'auto')
    throw new Error('--fixed must be a real model, not auto');
  return opts;
}

/** The rules Auto runs with: the config's (OMNI_HOME or the usual place). */
async function currentRules(c) {
  const omni = c.OmniCore.open();
  try {
    return { rules: omni.autoRules(), omni };
  } catch (e) {
    omni.close();
    throw e;
  }
}

const usd = (n) => (n === null || n === undefined ? '–' : `$${n.toFixed(4)}`);

/** Pairs the auto run and the fixed run of each task (same run number). */
export function pairRows(autoRows, fixedRows, kindOf) {
  const out = [];
  for (const a of autoRows) {
    if (a.skipped) continue;
    const f = fixedRows.find((x) => x.task === a.task && (x.run ?? 1) === (a.run ?? 1));
    if (!f || f.skipped) continue;
    out.push({
      task: a.task,
      run: a.run ?? 1,
      category: a.category,
      kind: a.auto?.kind ?? kindOf(a.task),
      autoRef: a.auto?.ref ?? null,
      autoWhy: a.auto?.why ?? [],
      autoPass: !!a.pass,
      autoUsd: a.usd ?? null,
      autoSeconds: a.seconds ?? 0,
      fixedPass: !!f.pass,
      fixedUsd: f.usd ?? null,
      fixedSeconds: f.seconds ?? 0,
    });
  }
  return out;
}

/** The comparison report: a markdown text and the JSON summary. */
export function compare(pairs, autoRows, fixedRows, { fixed, rules, lang, suggestAutoRules }) {
  const cal = suggestAutoRules(pairs, rules, fixed, lang);
  const lines = [
    `| Task | Kind | Auto picked | Auto | ${fixed} | Cost Auto | Cost fixed | Time Auto | Time fixed |`,
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const p of pairs)
    lines.push(
      `| ${p.task} | ${p.kind} | ${p.autoRef ?? '–'} | ${p.autoPass ? 'pass' : 'FAIL'} | ${p.fixedPass ? 'pass' : 'FAIL'} | ${usd(p.autoUsd)} | ${usd(p.fixedUsd)} | ${p.autoSeconds}s | ${p.fixedSeconds}s |`,
    );
  lines.push('', '| Kind | Tier | Runs | Auto | Fixed | Lost | Won | Cost Auto | Cost fixed |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const k of cal.byKind)
    lines.push(
      `| ${k.kind} | ${k.tier} | ${k.runs} | ${k.autoPassed} | ${k.fixedPassed} | ${k.lost} | ${k.won} | ${usd(k.autoUsd)} | ${usd(k.fixedUsd)} |`,
    );
  const ta = totals(autoRows.filter((r) => pairs.some((p) => p.task === r.task)));
  const tf = totals(fixedRows.filter((r) => pairs.some((p) => p.task === r.task)));
  lines.push(
    '',
    `**Auto**: ${ta.passed}/${ta.runs} (${ta.passRate} %) · ${usd(ta.usd)} · ${ta.seconds}s`,
    `**${fixed}**: ${tf.passed}/${tf.runs} (${tf.passRate} %) · ${usd(tf.usd)} · ${tf.seconds}s`,
    '',
    lang === 'es' ? 'Sugerencias:' : 'Suggestions:',
    ...cal.suggestions.map((s) => `- ${s.change === 'keep' ? '=' : '→'} ${s.reason}`),
  );
  return { text: lines.join('\n'), cal, auto: ta, fixed: tf };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const c = await core();

  if (opts.from) {
    const [a, f] = opts.from.map((file) => JSON.parse(readFileSync(resolve(file), 'utf8')));
    const fixed = opts.fixed ?? f.summary?.model;
    if (!fixed) throw new Error('the fixed report has no model: give --fixed');
    const { rules, omni } = await currentRules(c).catch(() => ({ rules: c.DEFAULT_AUTO_RULES }));
    omni?.close();
    const prompts = new Map(loadTasks({}).all.map((t) => [t.id, t.prompt]));
    const kindOf = (id) =>
      c.classifyTask({ text: prompts.get(id) ?? '', needTools: true }, rules).kind;
    const pairs = pairRows(a.rows ?? [], f.rows ?? [], kindOf);
    if (!pairs.length) throw new Error('the two reports have no task in common');
    return finish(opts, fixed, rules, pairs, a.rows, f.rows, c);
  }

  const set = loadTasks(opts);
  const broken = set.wanted.filter((t) => t.problems.length);
  if (broken.length) throw new Error(`fix task.json first: ${broken.map((t) => t.id).join(', ')}`);
  const { rules, omni } = await currentRules(c);
  // How Auto classifies each task's prompt (the same rules the agent will use).
  const kinds = new Map(
    set.wanted.map((t) => [t.id, c.classifyTask({ text: t.prompt, needTools: true }, rules)]),
  );

  if (opts.dry) {
    try {
      console.log(`| Task | Category | Kind | Auto would pick | Why |\n|---|---|---|---|---|`);
      for (const t of set.wanted) {
        const d = await omni
          .autoPreview({ text: t.prompt, needTools: true }, 'agent')
          .catch((e) => ({ ref: `– (${e.message})`, kind: kinds.get(t.id).kind, reason: '' }));
        console.log(`| ${t.id} | ${t.category} | ${d.kind} | ${d.ref} | ${d.reason} |`);
      }
    } finally {
      omni.close();
    }
    return;
  }
  omni.close();
  if (!existsSync(cli)) throw new Error(`build the CLI first (pnpm build): ${cli} is missing`);

  const autoRows = [];
  const fixedRows = [];
  for (let run = 1; run <= opts.runs; run++) {
    for (const task of set.wanted) {
      for (const [model, rows] of [
        ['auto', autoRows],
        [opts.fixed, fixedRows],
      ]) {
        const row = await runOne(task, { ...opts, model });
        rows.push({ run, ...row });
        console.error(
          row.skipped
            ? `skip ${task.id} · ${row.skipped}`
            : `${row.pass ? 'pass' : 'FAIL'} ${task.id} · ${model}${row.auto ? ` → ${row.auto.ref}` : ''} · ${row.stop} · ${row.seconds}s${row.error ? ` · ${row.error}` : ''}`,
        );
      }
    }
  }
  const pairs = pairRows(autoRows, fixedRows, (id) => kinds.get(id)?.kind ?? 'edit');
  return finish(opts, opts.fixed, rules, pairs, autoRows, fixedRows, c);
}

function finish(opts, fixed, rules, pairs, autoRows, fixedRows, c) {
  const r = compare(pairs, autoRows, fixedRows, {
    fixed,
    rules,
    lang: opts.lang,
    suggestAutoRules: c.suggestAutoRules,
  });
  const diff = c.diffAutoRules(r.cal.rules);
  const command = r.cal.changed ? `omni config set autoRules '${JSON.stringify(diff)}'` : null;
  console.log(r.text);
  console.log(
    command
      ? `\n${opts.lang === 'es' ? 'Para aplicarlas' : 'To apply them'}:\n  ${command}\n${opts.lang === 'es' ? '(o en Zinarix: Ajustes → Modelo Auto)' : '(or in Zinarix: Settings → Auto model)'}`
      : `\n${opts.lang === 'es' ? 'Las reglas actuales se quedan como están.' : 'The current rules stay as they are.'}`,
  );
  const summary = {
    kind: 'auto-vs-fixed',
    fixed,
    label: opts.label,
    date: new Date().toISOString(),
    tasks: new Set(pairs.map((p) => p.task)).size,
    repeats: opts.runs,
    auto: r.auto,
    fixedTotals: r.fixed,
    byKind: r.cal.byKind,
    suggestions: r.cal.suggestions,
    rulesBefore: c.diffAutoRules(c.normalizeAutoRules(rules)),
    rulesAfter: diff,
    command,
  };
  mkdirSync(resultsDir, { recursive: true });
  const name = `${summary.date.slice(0, 16).replace(/[:T]/g, '-')}-${(opts.label ?? `auto-vs-${fixed}`).replace(/[^a-zA-Z0-9._-]+/g, '_')}.json`;
  writeFileSync(
    join(resultsDir, name),
    JSON.stringify({ summary, rows: pairs, autoRows, fixedRows }, null, 2) + '\n',
  );
  console.error(`saved ${relative(root, join(resultsDir, name)).replace(/\\/g, '/')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
  });
