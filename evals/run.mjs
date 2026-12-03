#!/usr/bin/env node
// Task bench for the Zinarix agent (A10 of docs/README-ESTUDIO.md, 0A.8 of docs/README-LO-QUE-FALTA.md).
//
//   node evals/run.mjs --selfcheck                 every task fails as shipped and passes
//                                                  with its reference solution (no model used)
//   node evals/run.mjs --list                      the tasks, with their category
//   node evals/run.mjs --model provider/model      run the agent (`omni agent`) on every task
//       [--task 01,07] [--category python,tests] [--runs 3] [--max-steps 25] [--timeout 600]
//       [--keep] [--label name] [--plugin <folder>]
//   --plugin puts a plugin (skills and hooks) into every task's copy first (4.3c; see
//   evals/plugin.mjs, and evals/compare-plugin.mjs to run with and without it)
//
// A task is a folder in evals/tasks/<id>/:
//   task.json     { title, category, prompt, approve?: "full" | "auto-edit" | "read-only",
//                   crlf?: [paths], requires?: ["python" | "typescript"], unchanged?: true,
//                   maxSteps?, timeout?, checkTimeout? }
//   repo/         the project the agent works on (copied to a temp folder for each run)
//   setup.mjs     optional: runs in the copy before the agent starts (generates big projects
//                 so git does not have to store them)
//   check.mjs     hidden check: copied in only after the agent finished; exit code 0 = solved
//   solution/     reference solution laid over repo/ (used by --selfcheck), and/or
//   solution.mjs  a script that applies it in the copy (for generated files)
// The agent's final answer is written to __answer__.txt before the check runs. Checks get
// EVAL_PYTHON (a working Python 3) and EVAL_TSC (TypeScript's tsc.js) in their environment.
// "unchanged": true fails the run when any file of the project was changed, created or removed.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlugin, stagePlugin } from './plugin.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const tasksDir = join(here, 'tasks');
// EVALS_CLI and EVALS_RESULTS exist for the bench's own test (a fake agent, a temp folder).
export const cli = process.env.EVALS_CLI || join(root, 'apps/cli/dist/index.js');
export const resultsDir = process.env.EVALS_RESULTS || join(here, 'results');

/** What the bench is meant to cover; a task outside this list is a typo. */
export const CATEGORIES = [
  'bugfix',
  'feature',
  'multi-file',
  'refactor',
  'read-only',
  'format',
  'cli',
  'tests',
  'typescript',
  'python',
  'large',
];
const APPROVALS = ['full', 'auto-edit', 'read-only'];
const REQUIREMENTS = ['python', 'typescript'];
/** The size the plan asks for (docs/README-LO-QUE-FALTA.md, Fase 0). */
const MIN_TASKS = 30;
const MAX_TASKS = 50;
/**
 * Files the bench and the checks write into the copy (__answer__.txt, __check__.mjs, probes
 * and hidden tests): their names start with "__" and they never count as the agent's changes.
 */
const isBenchFile = (rel) => rel.split('/').some((part) => part.startsWith('__'));

function parseArgs(argv) {
  const opts = { runs: 1, maxSteps: 25, timeout: 600 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--selfcheck') opts.selfcheck = true;
    else if (a === '--list') opts.list = true;
    else if (a === '--keep') opts.keep = true;
    else if (a === '--model' || a === '-m') opts.model = value();
    else if (a === '--task') opts.tasks = value().split(',');
    else if (a === '--category') opts.categories = value().split(',');
    else if (a === '--runs') opts.runs = Number(value());
    else if (a === '--max-steps') opts.maxSteps = Number(value());
    else if (a === '--timeout') opts.timeout = Number(value());
    else if (a === '--label') opts.label = value();
    else if (a === '--plugin') opts.plugin = value();
    else throw new Error(`unknown option: ${a}`);
  }
  for (const k of ['runs', 'maxSteps', 'timeout'])
    if (!Number.isInteger(opts[k]) || opts[k] < 1)
      throw new Error(`--${k} must be a positive integer`);
  for (const c of opts.categories ?? [])
    if (!CATEGORIES.includes(c))
      throw new Error(`unknown category: ${c} (${CATEGORIES.join(', ')})`);
  return opts;
}

/** Problems with a task definition, empty when it is fine. */
function validate(id, dir, def) {
  const bad = [];
  if (typeof def.title !== 'string' || !def.title) bad.push('no title');
  if (typeof def.prompt !== 'string' || def.prompt.length < 20) bad.push('no prompt');
  if (!CATEGORIES.includes(def.category))
    bad.push(`category must be one of ${CATEGORIES.join(', ')}`);
  if (def.approve !== undefined && !APPROVALS.includes(def.approve))
    bad.push(`approve must be one of ${APPROVALS.join(', ')}`);
  for (const r of def.requires ?? [])
    if (!REQUIREMENTS.includes(r)) bad.push(`unknown requirement ${r}`);
  for (const k of ['maxSteps', 'timeout', 'checkTimeout'])
    if (def[k] !== undefined && !(Number.isInteger(def[k]) && def[k] > 0))
      bad.push(`${k} must be a positive integer`);
  if (!existsSync(join(dir, 'repo'))) bad.push('no repo/');
  if (!existsSync(join(dir, 'check.mjs'))) bad.push('no check.mjs');
  if (!existsSync(join(dir, 'solution')) && !existsSync(join(dir, 'solution.mjs')))
    bad.push('no solution/ or solution.mjs');
  if (!/^\d{2}-[a-z0-9-]+$/.test(id)) bad.push('the folder name must look like 07-short-name');
  return bad;
}

export function loadTasks(opts = {}) {
  const ids = readdirSync(tasksDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const all = ids.map((id) => {
    const dir = join(tasksDir, id);
    const def = JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8'));
    return {
      id,
      dir,
      approve: 'full',
      crlf: [],
      requires: [],
      ...def,
      problems: validate(id, dir, def),
    };
  });
  const wanted = all.filter(
    (t) =>
      (!opts.tasks || opts.tasks.some((f) => t.id.startsWith(f))) &&
      (!opts.categories || opts.categories.includes(t.category)),
  );
  if (!wanted.length) throw new Error('no task matches');
  return { all, wanted };
}

/** The tools a check may need, found once. */
const tools = {
  python: (() => {
    for (const cmd of ['python3', 'python']) {
      // On Windows "python3" can be the Microsoft Store stub, which fails: ask for a version.
      const r = spawnSync(cmd, ['-c', 'import sys; print(sys.version_info[0])'], {
        encoding: 'utf8',
        timeout: 20_000,
      });
      if (r.status === 0 && r.stdout.trim() === '3') return cmd;
    }
    return null;
  })(),
  typescript: (() => {
    try {
      return createRequire(join(root, 'package.json')).resolve('typescript/lib/tsc.js');
    } catch {
      return null;
    }
  })(),
};
const missing = (task) => task.requires.filter((r) => !tools[r]);
const checkEnv = () => ({
  ...process.env,
  EVAL_PYTHON: tools.python ?? '',
  EVAL_TSC: tools.typescript ?? '',
});

/** Git stores the fixtures with LF; tasks about Windows line endings get CRLF back here. */
function applyCrlf(work, files) {
  for (const rel of files) {
    const file = join(work, rel);
    if (!existsSync(file)) continue;
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
}

function runScript(task, work, name) {
  const r = spawnSync(process.execPath, [join(task.dir, name)], {
    cwd: work,
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0)
    throw new Error(`${task.id}/${name} failed: ${(r.stderr || r.stdout).trim()}`);
}

function prepare(task) {
  const work = mkdtempSync(join(tmpdir(), `zinarix-eval-${task.id}-`));
  cpSync(join(task.dir, 'repo'), work, { recursive: true });
  if (existsSync(join(task.dir, 'setup.mjs'))) runScript(task, work, 'setup.mjs');
  applyCrlf(work, task.crlf);
  return work;
}

/** Hash of every file of the project, to tell whether the agent changed anything. */
function snapshot(work) {
  const out = new Map();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = relative(work, p).replace(/\\/g, '/');
        if (!isBenchFile(rel))
          out.set(rel, createHash('sha1').update(readFileSync(p)).digest('hex'));
      }
    }
  };
  walk(work);
  return out;
}

function changesSince(before, work) {
  const after = snapshot(work);
  const changed = [];
  for (const [p, h] of after) if (before.get(p) !== h) changed.push(p);
  for (const p of before.keys()) if (!after.has(p)) changed.push(p);
  return changed.sort();
}

/** `changed`: what the agent changed (for "unchanged" tasks). */
function check(task, work, changed = []) {
  if (task.unchanged) {
    if (changed.length)
      return {
        pass: false,
        detail: `the task must not change files; changed: ${changed.join(', ')}`,
      };
  }
  cpSync(join(task.dir, 'check.mjs'), join(work, '__check__.mjs'));
  const r = spawnSync(process.execPath, ['__check__.mjs'], {
    cwd: work,
    encoding: 'utf8',
    env: checkEnv(),
    timeout: (task.checkTimeout ?? 60) * 1000,
  });
  const detail =
    r.error?.code === 'ETIMEDOUT'
      ? `the check took more than ${task.checkTimeout ?? 60}s`
      : failureText(r.stderr || r.stdout || '');
  return { pass: r.status === 0, detail: r.status === 0 ? '' : detail };
}

/** What a failed check printed, starting at the error message (not Node's internal frames). */
export function failureText(out) {
  const lines = out.trim().split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*(\w*Error\b|\w+Error \[|Traceback|not ok)/.test(l));
  return lines.slice(Math.max(at, 0), Math.max(at, 0) + 8).join('\n');
}

function applySolution(task, work) {
  if (existsSync(join(task.dir, 'solution')))
    cpSync(join(task.dir, 'solution'), work, { recursive: true });
  if (existsSync(join(task.dir, 'solution.mjs'))) runScript(task, work, 'solution.mjs');
  applyCrlf(work, task.crlf);
}

function selfcheck({ all, wanted }, opts) {
  let bad = 0; // tasks that are not sound
  let bench = 0; // problems of the bench as a whole
  if (!opts.tasks && !opts.categories && (all.length < MIN_TASKS || all.length > MAX_TASKS)) {
    console.log(`FAIL the bench has ${all.length} tasks; it must have ${MIN_TASKS}–${MAX_TASKS}`);
    bench++;
  }
  const covered = new Set(all.map((t) => t.category));
  const empty = CATEGORIES.filter((c) => !covered.has(c));
  if (!opts.tasks && !opts.categories && empty.length) {
    console.log(`FAIL no task covers: ${empty.join(', ')}`);
    bench++;
  }
  let skipped = 0;
  for (const task of wanted) {
    if (task.problems.length) {
      bad++;
      console.log(`FAIL ${task.id} — task.json: ${task.problems.join('; ')}`);
      continue;
    }
    const lack = missing(task);
    if (lack.length) {
      skipped++;
      console.log(`skip ${task.id} — needs ${lack.join(', ')}`);
      continue;
    }
    const work = prepare(task);
    try {
      const start = snapshot(work);
      const before = check(task, work, changesSince(start, work));
      applySolution(task, work);
      const after = check(task, work, changesSince(start, work));
      const ok = !before.pass && after.pass;
      if (!ok) bad++;
      const why = before.pass
        ? 'the check passes on the untouched repo'
        : after.pass
          ? ''
          : `the reference solution fails:\n${after.detail}`;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${task.id} [${task.category}]${why ? ` — ${why}` : ''}`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  const sound = wanted.length - bad - skipped;
  console.log(
    `${sound}/${wanted.length} tasks are sound${skipped ? ` (${skipped} skipped: a tool is missing)` : ''}`,
  );
  // CI must not quietly skip whole categories: there every tool is expected.
  if (skipped && process.env.CI) {
    console.log('FAIL tasks were skipped on CI');
    return false;
  }
  return bad === 0 && bench === 0;
}

/**
 * The agent's result from its event stream (one JSON object per line). A run that was
 * killed has no final "result" event: what it did until then is rebuilt from the events,
 * with `stuckAt` telling where it stopped.
 */
export function fromEvents(stdout) {
  const partial = {
    text: '',
    steps: 0,
    tools: [],
    filesChanged: [],
    usage: { inputTokens: 0, outputTokens: 0, usd: 0 },
  };
  let last = '';
  // `omni agent -m auto` says first which model it picked and why (Fase 1.5b).
  let auto;
  for (const line of stdout.split('\n')) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.type === 'auto') {
      auto = { ref: ev.ref, kind: ev.kind, tier: ev.tier, why: ev.why, reason: ev.reason };
      continue;
    }
    if (ev.type === 'result') return auto ? { ...ev, auto } : ev;
    if (ev.type === 'text') {
      partial.text += ev.delta;
      last = `writing step ${partial.steps + 1} (${partial.text.length} characters so far)`;
      continue;
    }
    if (ev.type === 'step') {
      partial.steps = ev.step;
      partial.usage.inputTokens += ev.inputTokens;
      partial.usage.outputTokens += ev.outputTokens;
      partial.usage.usd =
        partial.usage.usd === null || ev.usd === null ? null : partial.usage.usd + ev.usd;
      partial.text = '';
    } else if (ev.type === 'tool_result')
      partial.tools.push({ name: ev.name, ok: ev.ok, ...(ev.denied ? { denied: ev.denied } : {}) });
    else if (ev.type === 'file_changed') partial.filesChanged.push(ev.path);
    last = JSON.stringify(ev).slice(0, 300);
  }
  if (auto) partial.auto = auto;
  return last ? { ...partial, stuckAt: last } : auto ? partial : null;
}

function runAgent(task, work, opts) {
  const args = [
    cli,
    'agent',
    '--approve',
    task.approve,
    '--stream-json',
    '--quiet',
    '-C',
    work,
    '-m',
    opts.model,
    '--max-steps',
    String(task.maxSteps ?? opts.maxSteps),
    '-p',
    task.prompt,
  ];
  const limit = Math.max(task.timeout ?? 0, opts.timeout);
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, limit * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const result = fromEvents(stdout);
      resolve({ code, result, stderr: stderr.trim(), timedOut, wallMs: Date.now() - started });
    });
  });
}

export async function runOne(task, opts) {
  const lack = missing(task);
  if (lack.length)
    return { task: task.id, category: task.category, skipped: `needs ${lack.join(', ')}` };
  const work = prepare(task);
  try {
    // 4.3c: the plugin is part of the project the agent gets (taken before the snapshot).
    if (opts.plugin) stagePlugin(readPluginOnce(opts.plugin), work);
    const before = snapshot(work);
    const run = await runAgent(task, work, opts);
    const r = run.result;
    const changed = changesSince(before, work);
    writeFileSync(join(work, '__answer__.txt'), r?.text ?? '');
    const verdict = check(task, work, changed);
    const used = r?.tools ?? [];
    return {
      task: task.id,
      category: task.category,
      pass: verdict.pass,
      stop: run.timedOut ? 'timeout' : (r?.stop ?? 'crash'),
      steps: r?.steps ?? 0,
      toolCalls: used.length,
      toolErrors: used.filter((t) => !t.ok && !t.denied).length,
      denied: used.filter((t) => t.denied).length,
      filesChanged: changed.length,
      inputTokens: r?.usage?.inputTokens ?? 0,
      outputTokens: r?.usage?.outputTokens ?? 0,
      usd: r?.usage?.usd ?? null,
      seconds: Math.round(run.wallMs / 100) / 10,
      error:
        r?.error ??
        (r?.stuckAt ? `stuck at: ${r.stuckAt}` : undefined) ??
        (r ? undefined : run.stderr.split('\n').slice(-3).join(' ')),
      checkDetail: verdict.detail || undefined,
      ...(r?.auto ? { auto: r.auto } : {}),
      ...(opts.keep ? { dir: work } : {}),
    };
  } finally {
    if (!opts.keep) rmSync(work, { recursive: true, force: true });
  }
}

const plugins = new Map();
/** A plugin folder read once per run (`opts.plugin` is a path, or what readPlugin returned). */
function readPluginOnce(p) {
  if (typeof p !== 'string') return p;
  if (!plugins.has(p)) plugins.set(p, readPlugin(p));
  return plugins.get(p);
}

const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
const kTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const usd = (n) => (n === null ? '–' : `$${n.toFixed(4)}`);
const rate = (passed, n) => (n ? Math.round((passed / n) * 1000) / 10 : 0);

/** Totals of a group of runs (skipped ones are not counted). */
export function totals(rows) {
  const ran = rows.filter((r) => !r.skipped);
  const passed = ran.filter((r) => r.pass).length;
  const priced = ran.every((r) => r.usd !== null);
  return {
    runs: ran.length,
    passed,
    passRate: rate(passed, ran.length),
    inputTokens: sum(ran, 'inputTokens'),
    outputTokens: sum(ran, 'outputTokens'),
    usd: priced ? Math.round(sum(ran, 'usd') * 10000) / 10000 : null,
    seconds: Math.round(sum(ran, 'seconds')),
    steps: sum(ran, 'steps'),
    toolErrors: sum(ran, 'toolErrors'),
    timeouts: ran.filter((r) => r.stop === 'timeout').length,
  };
}

export function report(rows, opts) {
  const lines = [
    `| Task | Category | Result | Stop | Steps | Tools (errors) | Tokens in → out | Cost | Time |`,
    `|---|---|---|---|---|---|---|---|---|`,
  ];
  for (const r of rows)
    lines.push(
      r.skipped
        ? `| ${r.task} | ${r.category} | skip | ${r.skipped} | | | | | |`
        : `| ${r.task} | ${r.category} | ${r.pass ? 'pass' : 'FAIL'} | ${r.stop} | ${r.steps} | ${r.toolCalls} (${r.toolErrors}) | ${kTok(r.inputTokens)} → ${kTok(r.outputTokens)} | ${usd(r.usd)} | ${r.seconds}s |`,
    );
  const byCategory = {};
  for (const c of CATEGORIES) {
    const group = rows.filter((r) => r.category === c);
    if (group.length) byCategory[c] = totals(group);
  }
  // A task run several times: how many of its runs passed (flaky tasks show up here).
  const byTask = {};
  for (const r of rows.filter((x) => !x.skipped)) {
    const t = (byTask[r.task] ??= { runs: 0, passed: 0 });
    t.runs++;
    if (r.pass) t.passed++;
  }
  const all = totals(rows);
  const plugin = opts.plugin ? readPluginOnce(opts.plugin) : null;
  const summary = {
    model: opts.model,
    label: opts.label,
    ...(plugin
      ? {
          plugin: {
            name: plugin.name,
            version: plugin.version,
            skills: plugin.skills.map((s) => s.name),
            hooks: Object.values(plugin.hooks).reduce((n, g) => n + g.length, 0),
            notEvaluated: plugin.notEvaluated,
          },
        }
      : {}),
    date: new Date().toISOString(),
    tasks: Object.keys(byTask).length,
    repeats: opts.runs,
    skipped: rows.filter((r) => r.skipped).length,
    ...all,
    byCategory,
    byTask,
  };
  lines.push('', '| Category | Solved | Cost | Time |', '|---|---|---|---|');
  for (const [c, t] of Object.entries(byCategory))
    lines.push(
      `| ${c} | ${t.passed}/${t.runs} (${t.passRate} %) | ${usd(t.usd)} | ${t.seconds}s |`,
    );
  lines.push(
    '',
    `**${opts.model}**: ${all.passed}/${all.runs} solved (${all.passRate} %) · ${kTok(all.inputTokens)} → ${kTok(all.outputTokens)} tokens · ${usd(all.usd)} · ${all.seconds}s · ${all.steps} steps · ${all.toolErrors} tool errors${all.timeouts ? ` · ${all.timeouts} timeouts` : ''}`,
  );
  return { text: lines.join('\n'), summary };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const set = loadTasks(opts);
  if (opts.list) {
    for (const t of set.wanted)
      console.log(`${t.id.padEnd(30)} ${t.category.padEnd(11)} ${t.title}`);
    console.log(`${set.wanted.length} tasks`);
    return;
  }
  if (opts.selfcheck) process.exit(selfcheck(set, opts) ? 0 : 1);
  if (!opts.model) throw new Error('give --model provider/model, or --selfcheck');
  if (opts.plugin) {
    const p = readPluginOnce(opts.plugin);
    console.error(
      `plugin ${p.name}: ${p.skills.length} skill(s), ${Object.values(p.hooks).flat().length} hook(s) in every task`,
    );
  }
  if (!existsSync(cli)) throw new Error(`build the CLI first (pnpm build): ${cli} is missing`);
  const broken = set.wanted.filter((t) => t.problems.length);
  if (broken.length) throw new Error(`fix task.json first: ${broken.map((t) => t.id).join(', ')}`);

  const rows = [];
  for (let run = 1; run <= opts.runs; run++) {
    for (const task of set.wanted) {
      const row = await runOne(task, opts);
      rows.push({ run, ...row });
      console.error(
        row.skipped
          ? `skip ${task.id} · ${row.skipped}`
          : `${row.pass ? 'pass' : 'FAIL'} ${task.id} · ${row.stop} · ${row.steps} steps · ${row.seconds}s${row.error ? ` · ${row.error}` : ''}`,
      );
    }
  }
  const { text, summary } = report(rows, opts);
  console.log(text);
  const outDir = resultsDir;
  mkdirSync(outDir, { recursive: true });
  const name = `${summary.date.slice(0, 16).replace(/[:T]/g, '-')}-${(opts.label ?? opts.model).replace(/[^a-zA-Z0-9._-]+/g, '_')}.json`;
  writeFileSync(join(outDir, name), JSON.stringify({ summary, rows }, null, 2) + '\n');
  console.error(`saved ${relative(root, join(outDir, name)).replace(/\\/g, '/')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(2);
  });
