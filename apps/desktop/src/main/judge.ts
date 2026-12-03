/**
 * 1.3b "Juez y comparación": judges a best-of-N group (TaskManager.bestOfN). For every finished
 * run it runs the test command in its worktree, takes its diff, cost and time, and asks a judge
 * model to propose a winner or a mix (shared/judge.ts); when there is no model or its answer
 * cannot be read, the rules decide. The user chooses in BestOfN.tsx: merge one run, or apply the
 * mix (the base run gets a follow-up with the judge's plan and the other diffs).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  JUDGE_DIFF_MAX,
  JUDGE_TAIL,
  diffStats,
  judgeMessages,
  judged,
  mixPrompt,
  parseTestCounts,
  parseVerdict,
  pickTestCommand,
  rulesVerdict,
  type JudgeOptionsView,
  type JudgeReportView,
  type JudgeRowView,
  type JudgeTestsView,
  type TestProbe,
} from '../shared/judge.js';
import { RUNNING, bestOfGroup, modelShort, type TaskView } from '../shared/tasks.js';

export interface JudgeDeps {
  /** The tasks as TaskManager has them now. */
  tasks: () => TaskView[];
  diff: (taskId: string) => Promise<string>;
  /** Gives a finished run a follow-up (TaskManager.resume): applies a mix. */
  resume: (taskId: string, prompt: string) => void;
  runTests: (
    command: string,
    cwd: string,
    signal: AbortSignal,
    port: number,
  ) => Promise<{ code: number; output: string; timedOut: boolean }>;
  /** One answer of a model without tools (AiService core.complete). */
  complete: (
    req: {
      model?: string;
      messages: { role: 'system' | 'user'; content: string }[];
      maxTokens: number;
    },
    signal: AbortSignal,
  ) => Promise<{ text: string; usd: number | null; model: string }>;
  onChange?: (report: JudgeReportView) => void;
  /** Where reports are kept between sessions (unset: memory only). */
  file?: string;
  lang?: () => 'es' | 'en';
}

const KEEP = 30;
/** Runs that are not finished yet are not judged. */
const UNFINISHED = new Set<string>([...RUNNING, 'queued', 'paused']);

export class Judge {
  private readonly reports = new Map<string, JudgeReportView>();
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly d: JudgeDeps) {
    for (const r of this.load()) {
      // Stopped halfway by a restart: it says so instead of spinning forever.
      if (r.state === 'testing' || r.state === 'judging')
        Object.assign(r, { state: 'stopped', step: undefined });
      this.reports.set(r.group, r);
    }
  }

  report(group: string): JudgeReportView | null {
    return this.reports.get(group) ?? null;
  }

  /** The test command of the group's project, guessed from its files (first worktree). */
  detectCommand(group: string): string | null {
    const runs = bestOfGroup(this.d.tasks(), group);
    const dir = runs.find((t) => !t.closed && existsSync(t.path))?.path ?? runs[0]?.repo;
    return dir ? (pickTestCommand(probe(dir)) ?? null) : null;
  }

  stop(group: string): void {
    this.running.get(group)?.abort();
  }

  /** Tests every finished run, then the verdict. Resolves with the final report. */
  async run(group: string, opts: JudgeOptionsView = {}): Promise<JudgeReportView> {
    if (this.running.has(group)) throw new Error('Ya se está juzgando este grupo.');
    const runs = bestOfGroup(this.d.tasks(), group);
    if (runs.length < 2) throw new Error('Ese grupo de «Mejor de N» no existe.');
    const command =
      opts.command === undefined ? (this.detectCommand(group) ?? undefined) : opts.command.trim();
    const rows: JudgeRowView[] = runs.map((t) => ({
      taskId: t.id,
      index: t.bestOf!.index,
      model: t.model ?? '?',
      branch: t.branch,
      state: t.state,
      ...(skipReason(t) ? { skipped: skipReason(t) } : {}),
      files: [],
      added: 0,
      removed: 0,
      usd: t.usd,
      workedMs: t.workedMs,
      diff: '',
    }));
    if (judged(rows).length < 2)
      throw new Error('Hacen falta al menos 2 corridas terminadas para comparar.');
    const report: JudgeReportView = {
      group,
      prompt: runs[0]!.prompt,
      repo: runs[0]!.repo,
      state: 'testing',
      ...(command ? { command } : {}),
      rows,
      startedAt: Date.now(),
    };
    const ctrl = new AbortController();
    this.running.set(group, ctrl);
    this.reports.set(group, report);
    this.emit(report);
    try {
      for (const row of judged(rows)) {
        if (ctrl.signal.aborted) break;
        const t = runs.find((x) => x.id === row.taskId)!;
        report.step = `Diff de ${modelShort(row.model)}…`;
        this.emit(report);
        const diff = await this.d.diff(t.id).catch(() => '');
        Object.assign(row, diffStats(diff), {
          diff:
            diff.length > JUDGE_DIFF_MAX
              ? `${diff.slice(0, JUDGE_DIFF_MAX)}\n… (diff cortado)`
              : diff,
        });
        if (command) {
          report.step = `Pruebas en ${modelShort(row.model)}: ${command}`;
          this.emit(report);
          row.tests = await this.test(command, t, ctrl.signal);
        }
        this.emit(report);
      }
      if (ctrl.signal.aborted) return this.finish(report, 'stopped');
      report.state = 'judging';
      report.step = 'El juez compara las corridas…';
      this.emit(report);
      report.verdict = await this.verdict(report, opts, ctrl.signal);
      if (ctrl.signal.aborted) return this.finish(report, 'stopped');
      return this.finish(report, 'done');
    } catch (e) {
      if (ctrl.signal.aborted) return this.finish(report, 'stopped');
      report.error = e instanceof Error ? e.message : String(e);
      return this.finish(report, 'failed');
    } finally {
      this.running.delete(group);
    }
  }

  /** "Aplicar la mezcla": the base run continues with the judge's plan and the other diffs. */
  applyMix(group: string): string {
    const r = this.reports.get(group);
    if (!r?.verdict) throw new Error('Todavía no hay veredicto para este grupo.');
    const prompt = mixPrompt(r);
    const base = r.verdict.winner!;
    this.d.resume(base, prompt);
    return base;
  }

  private async test(command: string, t: TaskView, signal: AbortSignal): Promise<JudgeTestsView> {
    const start = Date.now();
    try {
      const r = await this.d.runTests(command, t.path, signal, t.port);
      const counts = parseTestCounts(r.output);
      return {
        command,
        code: r.code,
        ...(counts ?? {}),
        ok: r.code === 0 && !r.timedOut && !(counts && counts.failed > 0),
        ...(r.timedOut ? { timedOut: true } : {}),
        ms: Date.now() - start,
        tail: r.output.slice(-JUDGE_TAIL),
      };
    } catch (e) {
      return {
        command,
        code: null,
        ok: false,
        ms: Date.now() - start,
        tail: e instanceof Error ? e.message : String(e),
      };
    }
  }

  private async verdict(report: JudgeReportView, opts: JudgeOptionsView, signal: AbortSignal) {
    if (opts.useModel === false) return rulesVerdict(report.rows);
    const lang = this.d.lang?.() ?? 'es';
    try {
      const r = await this.d.complete(
        { model: opts.model || undefined, messages: judgeMessages(report, lang), maxTokens: 1500 },
        signal,
      );
      const v = parseVerdict(r.text, report.rows);
      if (!v)
        return rulesVerdict(
          report.rows,
          `El juez (${r.model}) contestó algo que no se pudo leer; decidieron las reglas.`,
        );
      // A run the judge did not explain gets the facts the rules list.
      const facts = rulesVerdict(report.rows).reasons;
      return {
        ...v,
        reasons: { ...facts, ...v.reasons },
        by: 'model' as const,
        judgeModel: r.model,
        usd: r.usd,
      };
    } catch (e) {
      if (signal.aborted) throw e;
      return rulesVerdict(
        report.rows,
        `No se pudo consultar al modelo juez (${e instanceof Error ? e.message : String(e)}); decidieron las reglas.`,
      );
    }
  }

  private finish(report: JudgeReportView, state: JudgeReportView['state']): JudgeReportView {
    report.state = state;
    report.step = undefined;
    report.endedAt = Date.now();
    this.emit(report);
    this.save();
    return report;
  }

  private emit(report: JudgeReportView): void {
    this.d.onChange?.(structuredClone(report));
  }

  private load(): JudgeReportView[] {
    if (!this.d.file || !existsSync(this.d.file)) return [];
    try {
      const v = JSON.parse(readFileSync(this.d.file, 'utf8')) as unknown;
      return Array.isArray(v) ? (v as JudgeReportView[]).filter((r) => r?.group && r.rows) : [];
    } catch {
      return [];
    }
  }

  private save(): void {
    if (!this.d.file) return;
    const all = [...this.reports.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, KEEP);
    try {
      mkdirSync(dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(all));
      renameSync(tmp, this.d.file);
    } catch {
      /* the report stays in memory */
    }
  }
}

function skipReason(t: TaskView): string | undefined {
  if (t.closed) return 'Su worktree ya no existe (se unió, se conservó la rama o se descartó).';
  if (UNFINISHED.has(t.state)) return 'Todavía no termina.';
  if (t.state === 'cancelled') return 'Se detuvo.';
  if (!existsSync(t.path)) return 'Su worktree ya no existe.';
  return undefined;
}

/** What a folder has that tells its test command. */
export function probe(dir: string): TestProbe {
  const has = (f: string) => existsSync(join(dir, f));
  const read = (f: string) => {
    try {
      return readFileSync(join(dir, f), 'utf8').slice(0, 200_000);
    } catch {
      return undefined;
    }
  };
  const pyproject = read('pyproject.toml');
  return {
    packageJson: read('package.json'),
    lock: has('pnpm-lock.yaml')
      ? 'pnpm'
      : has('yarn.lock')
        ? 'yarn'
        : has('bun.lockb') || has('bun.lock')
          ? 'bun'
          : 'npm',
    pytest:
      has('pytest.ini') ||
      has('conftest.py') ||
      Boolean(pyproject && /\[tool\.pytest/.test(pyproject)) ||
      has('tests/conftest.py'),
    cargo: has('Cargo.toml'),
    goMod: has('go.mod'),
    makefile: read('Makefile'),
  };
}
