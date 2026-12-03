// The agent bench (evals/run.mjs) end to end with a fake agent: it runs the tasks, applies the
// hidden checks, enforces "unchanged" and writes the JSON report. No model is called.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'zinarix-evals-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// Speaks `omni agent --stream-json`: solves 01 with its reference solution, answers 29
// correctly but also edits a file (forbidden there), and does nothing on 02.
const fakeAgent = join(tmp, 'fake-agent.mjs');
writeFileSync(
  fakeAgent,
  `import { cpSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const work = args[args.indexOf('-C') + 1];
const emit = (ev) => console.log(JSON.stringify(ev));
emit({ type: 'step', step: 1, inputTokens: 1000, outputTokens: 200, usd: 0.01 });
let text = 'done';
const tools = [{ name: 'read_file', ok: true }];
if (existsSync(join(work, 'src/paginate.mjs')))
  cpSync(${JSON.stringify(join(root, 'evals/tasks/01-off-by-one/solution'))}, work, { recursive: true });
if (existsSync(join(work, 'src/env.mjs'))) {
  appendFileSync(join(work, 'README.md'), 'notes\\n');
  text = 'It is ZX_HTTP_RETRIES and the default is 3.';
}
if (args.includes('--max-steps')) tools.push({ name: 'write_file', ok: false });
emit({ type: 'result', text, steps: 1, stop: 'done', tools, filesChanged: [],
  usage: { inputTokens: 1000, outputTokens: 200, usd: 0.01 } });
`,
);

const run = (...args: string[]) =>
  spawnSync(process.execPath, [join(root, 'evals/run.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, EVALS_CLI: fakeAgent, EVALS_RESULTS: tmp },
  });

describe('evals/run.mjs', () => {
  it('runs tasks with an agent and writes a JSON report of passes, cost and time', () => {
    const r = run('--model', 'fake/agent', '--task', '01,02,29', '--label', 'fake');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('| 01-off-by-one | bugfix | pass |');
    expect(r.stdout).toContain('| 02-implement-slugify | feature | FAIL |');
    expect(r.stdout).toContain('| 29-read-only-env | read-only | FAIL |');

    const file = readdirSync(tmp).find((f) => f.endsWith('-fake.json'));
    expect(file).toBeDefined();
    const { summary, rows } = JSON.parse(readFileSync(join(tmp, file!), 'utf8'));
    expect(summary).toMatchObject({
      model: 'fake/agent',
      tasks: 3,
      runs: 3,
      passed: 1,
      passRate: 33.3,
      inputTokens: 3000,
      outputTokens: 600,
      usd: 0.03,
      toolErrors: 3,
    });
    expect(summary.byCategory.bugfix).toMatchObject({ runs: 1, passed: 1 });
    expect(summary.byCategory['read-only']).toMatchObject({ runs: 1, passed: 0 });
    expect(typeof summary.seconds).toBe('number');

    const ro = rows.find((x: { task: string }) => x.task === '29-read-only-env');
    // The answer was right: it fails only because a file changed.
    expect(ro.checkDetail).toMatch(/must not change files; changed: README\.md/);
    expect(ro.filesChanged).toBe(1);
    expect(rows.find((x: { task: string }) => x.task === '01-off-by-one').filesChanged).toBe(1);
  });

  it('reports the error message of a failed check, not Node internals', async () => {
    const { failureText } = await import('../evals/run.mjs');
    const out = [
      'node:internal/modules/run_main:111',
      '    triggerUncaughtException(',
      '    ^',
      '',
      'AssertionError [ERR_ASSERTION]: the default is 3',
      '    at file:///tmp/__check__.mjs:7:8',
    ].join('\n');
    expect(failureText(out)).toMatch(/^AssertionError \[ERR_ASSERTION\]: the default is 3/);
    expect(failureText('plain output')).toBe('plain output');
  });

  it('lists the tasks and filters them by category', () => {
    const r = run('--list', '--category', 'python');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/16-py-median\s+python/);
    expect(r.stdout).toContain('3 tasks');
    expect(run('--list', '--category', 'nope').status).toBe(2);
  });
});

// Fase 1.5b: evals/compare-auto.mjs runs every task with Auto and with a fixed model and
// suggests rule changes. This fake agent picks "fake/small" when asked for auto (and says so
// like `omni agent -m auto`), fails there, and solves 01 and 04 with the fixed model.
const fakeAuto = join(tmp, 'fake-auto-agent.mjs');
writeFileSync(
  fakeAuto,
  `import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const work = args[args.indexOf('-C') + 1];
const model = args[args.indexOf('-m') + 1];
const emit = (ev) => console.log(JSON.stringify(ev));
const usd = model === 'auto' ? 0.001 : 0.02;
if (model === 'auto')
  emit({ type: 'auto', ref: 'fake/small', kind: 'edit', tier: 'mid', why: ['keyword:fix'],
    candidates: 2, reason: 'Auto → fake/small · edición' });
else {
  const tasks = ${JSON.stringify(join(root, 'evals/tasks'))};
  if (existsSync(join(work, 'src/paginate.mjs')))
    cpSync(join(tasks, '01-off-by-one/solution'), work, { recursive: true });
  if (existsSync(join(work, 'src/store.mjs')))
    cpSync(join(tasks, '04-missing-await/solution'), work, { recursive: true });
}
emit({ type: 'step', step: 1, inputTokens: 100, outputTokens: 20, usd });
emit({ type: 'result', text: 'done', steps: 1, stop: 'done', tools: [], filesChanged: [],
  usage: { inputTokens: 100, outputTokens: 20, usd } });
`,
);

describe('evals/compare-auto.mjs (1.5b)', () => {
  const omniHome = join(tmp, 'omni-home');
  const compare = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, 'evals/compare-auto.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        EVALS_CLI: fakeAuto,
        EVALS_RESULTS: join(tmp, 'cmp'),
        OMNI_HOME: omniHome,
        OMNI_NO_KEYCHAIN: '1',
      },
    });

  it('compares Auto with a fixed model per task and kind, and suggests the rule change', () => {
    mkdirSync(omniHome, { recursive: true });
    writeFileSync(
      join(omniHome, 'config.json'),
      JSON.stringify({ version: 1, autoRules: { local: 'last' } }),
    );
    const r = compare('--fixed', 'fake/big', '--task', '01,04', '--label', 'cmp');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('| 01-off-by-one | edit | fake/small | FAIL | pass |');
    expect(r.stdout).toContain('| 04-missing-await | edit | fake/small | FAIL | pass |');
    expect(r.stdout).toContain('| edit | mid | 2 | 0 | 2 | 2 | 0 |');
    expect(r.stdout).toContain(
      'edición: Auto falló 2 que fake/big resolvió (Auto 0/2, fake/big 2/2): subir a «el más capaz»',
    );
    // The command keeps the rules it had (local: last) and adds the change.
    expect(r.stdout).toContain(
      `omni config set autoRules '{"tiers":{"question":"cheap","edit":"strong","refactor":"strong","vision":"mid"},"local":"last"}'`,
    );

    const file = readdirSync(join(tmp, 'cmp')).find((f) => f.endsWith('-cmp.json'));
    expect(file).toBeDefined();
    const { summary, rows } = JSON.parse(readFileSync(join(tmp, 'cmp', file!), 'utf8'));
    expect(summary).toMatchObject({
      kind: 'auto-vs-fixed',
      fixed: 'fake/big',
      tasks: 2,
      auto: { runs: 2, passed: 0, usd: 0.002 },
      fixedTotals: { runs: 2, passed: 2, usd: 0.04 },
      rulesBefore: { local: 'last' },
      rulesAfter: { local: 'last', tiers: { edit: 'strong' } },
    });
    expect(summary.suggestions).toEqual([
      expect.objectContaining({ kind: 'edit', change: 'raise', from: 'mid', to: 'strong' }),
    ]);
    expect(rows[0]).toMatchObject({
      task: '01-off-by-one',
      autoRef: 'fake/small',
      autoPass: false,
      fixedPass: true,
    });

    // --from compares two reports of run.mjs without running anything: same result.
    const saved = JSON.parse(readFileSync(join(tmp, 'cmp', file!), 'utf8'));
    const autoFile = join(tmp, 'auto-report.json');
    const fixedFile = join(tmp, 'fixed-report.json');
    writeFileSync(autoFile, JSON.stringify({ summary: { model: 'auto' }, rows: saved.autoRows }));
    writeFileSync(
      fixedFile,
      JSON.stringify({ summary: { model: 'fake/big' }, rows: saved.fixedRows }),
    );
    const again = compare('--from', autoFile, fixedFile, '--label', 'from');
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain('| edit | mid | 2 | 0 | 2 | 2 | 0 |');
    expect(again.stdout).toContain('subir a «el más capaz»');
  });

  it('needs a real fixed model', () => {
    expect(compare('--task', '01').stderr).toMatch(/give --fixed/);
    expect(compare('--fixed', 'auto').status).toBe(2);
  });
});

// 4.3c: evals/compare-plugin.mjs runs every task without and with a plugin. This fake agent
// solves 01 only when the plugin's skill is in the project (where `omni agent` reads skills),
// reads more tokens with it, and answers 29 (read-only) right both times: the plugin staged
// into the copy must not count as a change of the agent.
const fakePluginAgent = join(tmp, 'fake-plugin-agent.mjs');
writeFileSync(
  fakePluginAgent,
  `import { cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const work = args[args.indexOf('-C') + 1];
const emit = (ev) => console.log(JSON.stringify(ev));
const skill = join(work, '.zinarix/skills/__bench-helper-solver/SKILL.md');
const has = existsSync(skill) && readFileSync(skill, 'utf8').includes('off-by-one');
if (has && existsSync(join(work, 'src/paginate.mjs')))
  cpSync(${JSON.stringify(join(root, 'evals/tasks/01-off-by-one/solution'))}, work, { recursive: true });
const text = existsSync(join(work, 'src/env.mjs')) ? 'It is ZX_HTTP_RETRIES and the default is 3.' : 'done';
const inputTokens = has ? 1300 : 1000;
emit({ type: 'step', step: 1, inputTokens, outputTokens: 100, usd: inputTokens / 100000 });
emit({ type: 'result', text, steps: 1, stop: 'done', tools: [], filesChanged: [],
  usage: { inputTokens, outputTokens: 100, usd: inputTokens / 100000 } });
`,
);

describe('evals/compare-plugin.mjs (4.3c)', () => {
  const plugin = join(tmp, 'bench-helper');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'skills', 'solver'), { recursive: true });
  mkdirSync(join(plugin, 'hooks'), { recursive: true });
  mkdirSync(join(plugin, 'agents'), { recursive: true });
  writeFileSync(
    join(plugin, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: 'bench-helper', version: '1.0.0' }),
  );
  writeFileSync(
    join(plugin, 'skills', 'solver', 'SKILL.md'),
    '---\nname: solver\ndescription: Fix off-by-one bugs.\n---\nLook for the off-by-one first.\n',
  );
  writeFileSync(
    join(plugin, 'hooks', 'hooks.json'),
    JSON.stringify({
      hooks: {
        PostToolUse: [
          {
            matcher: 'write_file',
            hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/log.mjs"' }],
          },
        ],
      },
    }),
  );
  writeFileSync(join(plugin, 'hooks', 'log.mjs'), 'process.exit(0);\n');
  writeFileSync(join(plugin, 'agents', 'helper.md'), '---\nname: helper\n---\nHelp.\n');
  writeFileSync(
    join(plugin, '.mcp.json'),
    JSON.stringify({ mcpServers: { x: { command: 'node', args: ['x.mjs'] } } }),
  );

  const cmp = (...args: string[]) =>
    spawnSync(process.execPath, [join(root, 'evals/compare-plugin.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, EVALS_CLI: fakePluginAgent, EVALS_RESULTS: join(tmp, 'plug') },
    });

  it('runs each task without and with the plugin and says what it changed', () => {
    const r = cmp(
      '--plugin',
      plugin,
      '--model',
      'fake/agent',
      '--task',
      '01,02,29',
      '--label',
      'plug',
      '--keep',
    );
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Plugin «bench-helper» con fake/agent');
    expect(r.stdout).toContain('| 01-off-by-one | FALLA | resuelta | 1.0k → 1.3k |');
    expect(r.stdout).toContain('| 02-implement-slugify | FALLA | FALLA |');
    // the read-only task still passes: the staged plugin is not a change of the agent
    expect(r.stdout).toContain('| 29-read-only-env | resuelta | resuelta |');
    expect(r.stdout).toContain('Sin el plugin: 1/3 (33.3 %) · Con el plugin: 2/3 (66.7 %)');
    expect(r.stdout).toContain('Ayudó a resolver: 01-off-by-one');
    expect(r.stdout).toContain('los tokens de entrada en +300');
    expect(r.stdout).toContain(
      'No se evaluó (omni agent no lo usa): 1 subagente(s), 1 servidor(es) MCP.',
    );
    expect(r.stdout).toContain('Veredicto: MEJORA');

    const file = readdirSync(join(tmp, 'plug')).find((f) => f.endsWith('-plug.json'));
    expect(file).toBeDefined();
    const { summary, rows } = JSON.parse(readFileSync(join(tmp, 'plug', file!), 'utf8'));
    expect(summary).toMatchObject({
      model: 'fake/agent',
      plugin: { name: 'bench-helper', skills: ['solver'], hooks: 1 },
      without: { runs: 3, passed: 1 },
      with: { runs: 3, passed: 2 },
      delta: { passed: 1, inputTokensPerTask: 300 },
      helped: ['01-off-by-one'],
      hurt: [],
      verdict: 'better',
    });
    // the hook was merged into the project's settings with the plugin's copy as its root
    const withDir = rows[0].with.dir as string;
    const settings = JSON.parse(readFileSync(join(withDir, '.zinarix', 'settings.json'), 'utf8'));
    const command = settings.hooks.PostToolUse[0].hooks[0].command as string;
    expect(command).toContain('__plugin/bench-helper/hooks/log.mjs');
    expect(command).not.toContain('CLAUDE_PLUGIN_ROOT');
    expect(readFileSync(join(rows[0].without.dir, 'src', 'paginate.mjs'), 'utf8')).toBeTruthy();
    for (const row of rows)
      for (const side of [row.with, row.without])
        rmSync(side.dir as string, { recursive: true, force: true });

    // --from compares two reports of run.mjs (the second with --plugin): same verdict
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [join(root, 'evals/run.mjs'), ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, EVALS_CLI: fakePluginAgent, EVALS_RESULTS: join(tmp, 'plug2') },
      });
    expect(run('--model', 'fake/agent', '--task', '01', '--label', 'a').status).toBe(0);
    const w = run('--model', 'fake/agent', '--task', '01', '--label', 'b', '--plugin', plugin);
    expect(w.status, w.stderr).toBe(0);
    expect(w.stderr).toContain('plugin bench-helper: 1 skill(s), 1 hook(s)');
    const files = readdirSync(join(tmp, 'plug2'));
    const a = join(
      tmp,
      'plug2',
      files.find((f) => f.endsWith('-a.json'))!,
    );
    const b = join(
      tmp,
      'plug2',
      files.find((f) => f.endsWith('-b.json'))!,
    );
    const again = cmp('--from', a, b, '--lang', 'en', '--label', 'from');
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain('| 01-off-by-one | FAIL | pass |');
    expect(again.stdout).toContain('Verdict: BETTER');
  });

  it('needs a plugin and a model', () => {
    expect(cmp('--model', 'fake/agent').stderr).toMatch(/give --plugin/);
    expect(cmp('--plugin', plugin).stderr).toMatch(/give --model/);
  });
});
