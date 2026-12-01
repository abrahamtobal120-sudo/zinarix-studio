#!/usr/bin/env node
// 4.3c of docs/README-LO-QUE-FALTA.md: evaluate a plugin against the bench, with and without it.
// Runs every task twice with the same model, once on the plain project and once with the
// plugin's skills and hooks in it (evals/plugin.mjs), and compares per task: what it helped
// solve, what it broke, and what it costs in tokens, money and time.
//
//   node evals/compare-plugin.mjs --plugin <folder> --model provider/model
//       [--task 01,11] [--category bugfix,tests] [--runs 2] [--max-steps 25]
//       [--timeout 600] [--keep] [--label name] [--lang es|en]
//   node evals/compare-plugin.mjs --from without-report.json with-report.json [--lang es|en]
//       compare two reports of run.mjs (the second one run with --plugin)
//
// Saves evals/results/<date>-plugin-<name>-<model>.json: { summary: { model, plugin, without,
// with, delta, helped, hurt, verdict }, rows }.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlugin } from './plugin.mjs';
import { cli, loadTasks, resultsDir, runOne, totals } from './run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

function parseArgs(argv) {
  const opts = { runs: 1, maxSteps: 25, timeout: 600, lang: 'es' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--plugin') opts.plugin = value();
    else if (a === '--model' || a === '-m') opts.model = value();
    else if (a === '--from') opts.from = [value(), value()];
    else if (a === '--keep') opts.keep = true;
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
  if (!opts.from) {
    if (!opts.plugin) throw new Error('give --plugin <folder> (the plugin to evaluate), or --from');
    if (!/^[a-z0-9][a-z0-9-]*\/\S+$/.test(opts.model ?? ''))
      throw new Error('give --model provider/model');
  }
  return opts;
}

const usd = (n) => (n === null || n === undefined ? '–' : `$${n.toFixed(4)}`);
const signed = (n, f = (x) => String(x)) => (n > 0 ? `+${f(n)}` : n < 0 ? `-${f(-n)}` : f(0));
const kTok = (n) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

/** Pairs the run without and with the plugin of each task (same run number). */
export function pairRows(withoutRows, withRows) {
  const key = (r) => `${r.run ?? 1}|${r.task}`;
  const other = new Map(withRows.map((r) => [key(r), r]));
  const out = [];
  for (const a of withoutRows) {
    const b = other.get(key(a));
    if (!b || a.skipped || b.skipped) continue;
    out.push({ run: a.run ?? 1, task: a.task, category: a.category, without: a, with: b });
  }
  return out;
}

/**
 * The comparison: totals of each side, the differences (with − without; tokens and time per
 * task), the tasks the plugin helped (failed without, passed with) and hurt (the other way),
 * and a verdict: "better", "worse" or "same".
 */
export function compare(pairs) {
  const without = totals(pairs.map((p) => p.without));
  const withP = totals(pairs.map((p) => p.with));
  const n = Math.max(1, pairs.length);
  const helped = pairs.filter((p) => !p.without.pass && p.with.pass).map((p) => p.task);
  const hurt = pairs.filter((p) => p.without.pass && !p.with.pass).map((p) => p.task);
  const delta = {
    passed: withP.passed - without.passed,
    passRate: Math.round((withP.passRate - without.passRate) * 10) / 10,
    inputTokensPerTask: Math.round((withP.inputTokens - without.inputTokens) / n),
    outputTokensPerTask: Math.round((withP.outputTokens - without.outputTokens) / n),
    usd:
      withP.usd === null || without.usd === null
        ? null
        : Math.round((withP.usd - without.usd) * 10000) / 10000,
    secondsPerTask: Math.round(((withP.seconds - without.seconds) / n) * 10) / 10,
    steps: withP.steps - without.steps,
  };
  const verdict =
    helped.length > hurt.length ? 'better' : hurt.length > helped.length ? 'worse' : 'same';
  return { without, with: withP, delta, helped, hurt, verdict };
}

const T = {
  es: {
    title: (p, m) => `Plugin «${p}» con ${m}`,
    head: '| Tarea | Sin el plugin | Con el plugin | Tokens de entrada | Costo | Tiempo |',
    pass: 'resuelta',
    fail: 'FALLA',
    total: (s, w) =>
      `Sin el plugin: ${s.passed}/${s.runs} (${s.passRate} %) · Con el plugin: ${w.passed}/${w.runs} (${w.passRate} %)`,
    tokens: (d) =>
      `Por tarea, el plugin cambió los tokens de entrada en ${signed(d.inputTokensPerTask, kTok)} y el tiempo en ${signed(d.secondsPerTask)} s; el costo total en ${d.usd === null ? '– (el proveedor no da precio)' : signed(d.usd, (x) => `$${x.toFixed(4)}`)}.`,
    helped: (t) => `Ayudó a resolver: ${t.join(', ')}`,
    hurt: (t) => `Empeoró: ${t.join(', ')}`,
    verdict: {
      better: 'Veredicto: MEJORA — resuelve más tareas con el plugin.',
      worse: 'Veredicto: EMPEORA — resuelve menos tareas con el plugin.',
      same: 'Veredicto: IGUAL — resuelve las mismas tareas; decide por el costo de arriba.',
    },
    notEvaluated: (n) =>
      `No se evaluó (omni agent no lo usa): ${[
        n.agents ? `${n.agents} subagente(s)` : '',
        n.commands ? `${n.commands} comando(s) «/»` : '',
        n.mcp ? `${n.mcp} servidor(es) MCP` : '',
      ]
        .filter(Boolean)
        .join(', ')}.`,
    adds: (p) => `El plugin pone en cada tarea: ${p.skills.length} skill(s) y ${p.hooks} hook(s).`,
  },
  en: {
    title: (p, m) => `Plugin "${p}" with ${m}`,
    head: '| Task | Without the plugin | With the plugin | Input tokens | Cost | Time |',
    pass: 'pass',
    fail: 'FAIL',
    total: (s, w) =>
      `Without the plugin: ${s.passed}/${s.runs} (${s.passRate} %) · With the plugin: ${w.passed}/${w.runs} (${w.passRate} %)`,
    tokens: (d) =>
      `Per task, the plugin changed the input tokens by ${signed(d.inputTokensPerTask, kTok)} and the time by ${signed(d.secondsPerTask)} s; the total cost by ${d.usd === null ? '– (the provider gives no price)' : signed(d.usd, (x) => `$${x.toFixed(4)}`)}.`,
    helped: (t) => `Helped solve: ${t.join(', ')}`,
    hurt: (t) => `Made worse: ${t.join(', ')}`,
    verdict: {
      better: 'Verdict: BETTER — it solves more tasks with the plugin.',
      worse: 'Verdict: WORSE — it solves fewer tasks with the plugin.',
      same: 'Verdict: SAME — it solves the same tasks; decide by the cost above.',
    },
    notEvaluated: (n) =>
      `Not evaluated (omni agent does not use them): ${[
        n.agents ? `${n.agents} subagent(s)` : '',
        n.commands ? `${n.commands} "/" command(s)` : '',
        n.mcp ? `${n.mcp} MCP server(s)` : '',
      ]
        .filter(Boolean)
        .join(', ')}.`,
    adds: (p) =>
      `The plugin puts into every task: ${p.skills.length} skill(s) and ${p.hooks} hook(s).`,
  },
};

export function reportText(pairs, cmp, info, lang = 'es') {
  const t = T[lang];
  const lines = [
    t.title(info.plugin?.name ?? '?', info.model),
    '',
    t.head,
    '|---|---|---|---|---|---|',
  ];
  for (const p of pairs) {
    const a = p.without;
    const b = p.with;
    lines.push(
      `| ${p.task}${p.run > 1 ? ` #${p.run}` : ''} | ${a.pass ? t.pass : t.fail} | ${b.pass ? t.pass : t.fail} | ${kTok(a.inputTokens)} → ${kTok(b.inputTokens)} | ${usd(a.usd)} → ${usd(b.usd)} | ${a.seconds}s → ${b.seconds}s |`,
    );
  }
  lines.push('', t.total(cmp.without, cmp.with), t.tokens(cmp.delta));
  if (cmp.helped.length) lines.push(t.helped(cmp.helped));
  if (cmp.hurt.length) lines.push(t.hurt(cmp.hurt));
  if (info.plugin) {
    lines.push(t.adds(info.plugin));
    const n = info.plugin.notEvaluated ?? {};
    if (n.agents || n.commands || n.mcp) lines.push(t.notEvaluated(n));
  }
  lines.push('', t.verdict[cmp.verdict]);
  return lines.join('\n');
}

function save(info, cmp, pairs) {
  mkdirSync(resultsDir, { recursive: true });
  const date = new Date().toISOString();
  const tag = (info.label ?? `plugin-${info.plugin?.name ?? 'x'}-${info.model}`).replace(
    /[^a-zA-Z0-9._-]+/g,
    '_',
  );
  const file = join(resultsDir, `${date.slice(0, 16).replace(/[:T]/g, '-')}-${tag}.json`);
  const summary = { date, model: info.model, plugin: info.plugin, ...cmp };
  writeFileSync(file, JSON.stringify({ summary, rows: pairs }, null, 2) + '\n');
  console.error(`saved ${relative(root, file).replace(/\\/g, '/')}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.from) {
    const [a, b] = opts.from.map((f) => JSON.parse(readFileSync(resolve(f), 'utf8')));
    if (!b.summary?.plugin)
      throw new Error('the second report must be a run.mjs run with --plugin');
    const pairs = pairRows(a.rows, b.rows);
    if (!pairs.length) throw new Error('the two reports have no task in common');
    const cmp = compare(pairs);
    const info = { model: b.summary.model, plugin: b.summary.plugin, label: opts.label };
    console.log(reportText(pairs, cmp, info, opts.lang));
    save(info, cmp, pairs);
    return;
  }
  if (!existsSync(cli)) throw new Error(`build the CLI first (pnpm build): ${cli} is missing`);
  const plugin = readPlugin(opts.plugin);
  const info = {
    model: opts.model,
    label: opts.label,
    plugin: {
      name: plugin.name,
      version: plugin.version,
      skills: plugin.skills.map((s) => s.name),
      hooks: Object.values(plugin.hooks).reduce((n, g) => n + g.length, 0),
      notEvaluated: plugin.notEvaluated,
    },
  };
  console.error(
    `plugin ${plugin.name}: ${plugin.skills.length} skill(s), ${info.plugin.hooks} hook(s); every task runs without it and with it`,
  );
  const { wanted } = loadTasks(opts);
  const broken = wanted.filter((t) => t.problems.length);
  if (broken.length) throw new Error(`fix task.json first: ${broken.map((t) => t.id).join(', ')}`);
  const withoutRows = [];
  const withRows = [];
  for (let run = 1; run <= opts.runs; run++)
    for (const task of wanted) {
      const a = { run, ...(await runOne(task, { ...opts, plugin: undefined })) };
      const b = { run, ...(await runOne(task, { ...opts, plugin })) };
      withoutRows.push(a);
      withRows.push(b);
      const mark = (r) => (r.skipped ? 'skip' : r.pass ? 'pass' : 'FAIL');
      console.error(
        `${task.id} · without ${mark(a)} (${a.seconds ?? 0}s) · with ${mark(b)} (${b.seconds ?? 0}s)${b.error ? ` · ${b.error}` : ''}`,
      );
    }
  const pairs = pairRows(withoutRows, withRows);
  const cmp = compare(pairs);
  console.log(reportText(pairs, cmp, info, opts.lang));
  save(info, cmp, pairs);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
