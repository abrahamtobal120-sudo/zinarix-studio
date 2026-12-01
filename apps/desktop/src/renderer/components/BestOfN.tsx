/**
 * 1.3b "Juez y comparación": the view of a best-of-N group (opened from its card on the
 * "Agentes" board). Runs the tests in every worktree and asks a judge model (main/judge.ts),
 * then shows a table (tests, files, lines, cost, time, verdict), the judge's proposal (a
 * winner or a mix) and the diffs side by side, one file at a time. The user chooses: merge a
 * run, or apply the mix (the base run continues with the judge's plan).
 */
import { useEffect, useMemo, useState } from 'react';
import type { JudgeReportView } from '../../shared/api';
import {
  diffFiles,
  judged,
  splitDiff,
  testsText,
  type JudgeRowView,
  type JudgeVerdictView,
} from '../../shared/judge';
import { fmtElapsed, fmtUsd, type BoardCard } from '../../shared/agentsBoard';
import { modelShort } from '../../shared/tasks';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { lang } from '../i18n';
import { api, refreshModels, toast, useStore } from '../store';
import { Badge, Button, Checkbox, Field, Input, Modal, Spinner } from '../ui';
import { Icon } from './Icon';
import { mergeTask } from './TasksPanel';
import { tbon as tb } from './agents/bestOfNStrings';
import './agents/best-of-n.css';

const FINISHED = new Set(['review', 'done', 'failed']);

/** Which badge a row gets from the verdict. */
function roleOf(v: JudgeVerdictView | undefined, id: string): 'winner' | 'base' | 'from' | null {
  if (!v) return null;
  if (v.pick === 'winner' && v.winner === id) return 'winner';
  if (v.pick === 'mix' && v.winner === id) return 'base';
  if (v.pick === 'mix' && v.mixFrom?.includes(id)) return 'from';
  return null;
}

export function BestOfN({
  group,
  title,
  members,
  onClose,
}: {
  /** The group's id (the card's sourceId). */
  group: string;
  title: string;
  /** The runs as the board has them now (live state). */
  members: readonly BoardCard[];
  onClose: () => void;
}) {
  const [report, setReport] = useState<JudgeReportView | null>(null);
  const [command, setCommand] = useState<string | null>(null);
  const [detected, setDetected] = useState<string | null>(null);
  const [judgeModel, setJudgeModel] = useState('');
  const [useModel, setUseModel] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const models = useStore((s) => s.models);

  useEffect(() => {
    if (!models.length) void refreshModels().catch(() => undefined);
  }, [models.length]);

  useEffect(() => {
    let on = true;
    const off = api().on((ev) => {
      if (ev.type === 'judge' && ev.report.group === group) setReport(ev.report);
    });
    api()
      .tasks.judgeInfo(group)
      .then((r) => {
        if (!on) return;
        setReport(r.report);
        setDetected(r.command);
        setCommand((c) => c ?? r.report?.command ?? r.command ?? '');
      })
      .catch((e: unknown) => on && toast(errText(e)))
      .finally(() => on && setLoading(false));
    return () => {
      on = false;
      off();
    };
  }, [group]);

  const working = report?.state === 'testing' || report?.state === 'judging';
  const ready = members.filter((m) => FINISHED.has(m.state)).length >= 2;
  const memberOf = (taskId: string) => members.find((m) => m.sourceId === taskId);

  const start = async () => {
    setBusy(true);
    try {
      await api().tasks.judge(group, {
        command: command ?? '',
        ...(judgeModel.trim() ? { model: judgeModel.trim() } : {}),
        useModel,
      });
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const merge = (row: JudgeRowView) => void mergeTask(row.taskId, row.branch);

  const applyMix = async (v: JudgeVerdictView) => {
    const rows = report?.rows ?? [];
    const name = (id?: string) => rows.find((r) => r.taskId === id)?.model ?? '?';
    const from = (v.mixFrom ?? []).map(name).join(', ');
    if (!(await confirmDialog(tb('applyMixConfirm', { model: name(v.winner), from })))) return;
    try {
      await api().tasks.applyMix(group);
      toast(tb('mixStarted', { model: name(v.winner) }));
    } catch (e) {
      toast(errText(e));
    }
  };

  return (
    <Modal size="full" title={tb('title', { title })} onClose={onClose} className="bon">
      <div className="bon-body">
        <p className="bon-intro">{tb('intro')}</p>
        <form
          className="bon-controls"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <Field
            label={tb('command')}
            hint={detected === null && !command ? tb('noCommand') : tb('commandHint')}
          >
            <Input
              className="bon-command"
              value={command ?? ''}
              placeholder={detected ?? tb('commandPh')}
              spellCheck={false}
              onChange={(e) => setCommand(e.target.value)}
            />
          </Field>
          <Field label={tb('judgeModel')} hint={tb('judgeModelHint')}>
            <Input
              list="bon-models"
              value={judgeModel}
              placeholder={tb('judgeModelPh')}
              disabled={!useModel}
              onChange={(e) => setJudgeModel(e.target.value)}
            />
          </Field>
          <datalist id="bon-models">
            {models.map((m) => (
              <option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`} />
            ))}
          </datalist>
          <Checkbox
            label={tb('useModel')}
            checked={useModel}
            onCheckedChange={(c) => setUseModel(c)}
          />
          <div className="bon-buttons">
            {working ? (
              <Button
                variant="danger"
                start={<Icon name="stop" size={12} />}
                onClick={() => void api().tasks.judgeStop(group)}
              >
                {tb('stop')}
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !ready || loading}
                start={<Icon name="play" size={12} />}
              >
                {report ? tb('rerun') : tb('run')}
              </Button>
            )}
          </div>
        </form>
        {!ready && <p className="bon-note">{tb('notReady')}</p>}

        <Status report={report} loading={loading} />

        {report && (
          <>
            <Table report={report} memberOf={memberOf} busy={working} onMerge={merge} />
            {report.verdict && (
              <Verdict
                report={report}
                v={report.verdict}
                busy={working}
                onMerge={merge}
                onMix={applyMix}
              />
            )}
            <Diffs report={report} />
          </>
        )}
      </div>
    </Modal>
  );
}

function Status({ report, loading }: { report: JudgeReportView | null; loading: boolean }) {
  if (loading)
    return (
      <p className="bon-status" aria-busy="true">
        <Spinner size="sm" />
      </p>
    );
  if (!report) return <p className="bon-status">{tb('never')}</p>;
  const { state } = report;
  if (state === 'testing' || state === 'judging')
    return (
      <p className="bon-status" role="status" aria-live="polite">
        <Spinner size="sm" /> {report.step ?? tb(`state_${state}`)}
      </p>
    );
  if (state === 'failed')
    return (
      <p className="bon-status bon-error" role="alert">
        {tb('state_failed', { error: report.error ?? '' })}
      </p>
    );
  if (state === 'stopped') return <p className="bon-status">{tb('state_stopped')}</p>;
  return null;
}

function Table({
  report,
  memberOf,
  busy,
  onMerge,
}: {
  report: JudgeReportView;
  memberOf: (taskId: string) => BoardCard | undefined;
  busy: boolean;
  onMerge: (row: JudgeRowView) => void;
}) {
  const v = report.verdict;
  const l = lang === 'en' ? 'en' : 'es';
  return (
    <div className="bon-table-wrap">
      <table className="bon-table">
        <caption className="ui-sr-only">{tb('table')}</caption>
        <thead>
          <tr>
            <th scope="col">{tb('colModel')}</th>
            <th scope="col">{tb('colTests')}</th>
            <th scope="col">{tb('colFiles')}</th>
            <th scope="col">{tb('colLines')}</th>
            <th scope="col">{tb('colCost')}</th>
            <th scope="col">{tb('colTime')}</th>
            <th scope="col">{tb('colVerdict')}</th>
            <th scope="col">
              <span className="ui-sr-only">{tb('colActions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((r) => {
            const role = roleOf(v, r.taskId);
            const live = memberOf(r.taskId);
            // Merged, kept or discarded since it was judged: nothing to merge any more.
            const canMerge = !r.skipped && live?.state === 'review';
            return (
              <tr
                key={r.taskId}
                data-role={role ?? undefined}
                data-skipped={r.skipped ? '' : undefined}
              >
                <th scope="row" title={r.branch}>
                  <span className="bon-num">{r.index}</span> {r.model}
                </th>
                {r.skipped ? (
                  <td colSpan={6} className="bon-dim">
                    {tb('skipped', { why: r.skipped })}
                  </td>
                ) : (
                  <>
                    <td data-ok={r.tests ? String(r.tests.ok) : undefined}>
                      {r.tests ? (
                        <details>
                          <summary>
                            <Icon name={r.tests.ok ? 'check' : 'x'} size={12} />{' '}
                            {testsText(r.tests, l)}
                          </summary>
                          <pre aria-label={tb('testsOutput', { model: r.model })}>
                            {r.tests.tail || '—'}
                          </pre>
                        </details>
                      ) : (
                        <span className="bon-dim">{tb('noTests')}</span>
                      )}
                    </td>
                    <td>{r.files.length}</td>
                    <td>
                      <span className="bon-add">+{r.added}</span>{' '}
                      <span className="bon-del">−{r.removed}</span>
                    </td>
                    <td>{fmtUsd(r.usd)}</td>
                    <td>{fmtElapsed(r.workedMs)}</td>
                    <td>
                      {role === 'winner' && <Badge tone="ok">{tb('winnerBadge')}</Badge>}
                      {role === 'base' && <Badge tone="accent">{tb('baseBadge')}</Badge>}
                      {role === 'from' && <Badge tone="info">{tb('fromBadge')}</Badge>}
                      {v?.reasons[r.taskId] && <p className="bon-reason">{v.reasons[r.taskId]}</p>}
                    </td>
                  </>
                )}
                <td>
                  {canMerge && (
                    <Button
                      size="sm"
                      variant={role === 'winner' ? 'primary' : 'secondary'}
                      disabled={busy}
                      aria-label={tb('mergeThis', { model: r.model })}
                      start={<Icon name="branch" size={12} />}
                      onClick={() => onMerge(r)}
                    >
                      {tb('merge')}
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Verdict({
  report,
  v,
  busy,
  onMerge,
  onMix,
}: {
  report: JudgeReportView;
  v: JudgeVerdictView;
  busy: boolean;
  onMerge: (row: JudgeRowView) => void;
  onMix: (v: JudgeVerdictView) => void;
}) {
  const row = (id?: string) => report.rows.find((r) => r.taskId === id);
  const base = row(v.winner);
  const from = (v.mixFrom ?? []).map((id) => row(id)?.model ?? '?').join(', ');
  const headline =
    v.pick === 'winner'
      ? tb('pick_winner', { model: base?.model ?? '?' })
      : v.pick === 'mix'
        ? tb('pick_mix', { model: base?.model ?? '?', from })
        : tb('pick_none');
  return (
    <section className="bon-verdict" data-pick={v.pick} aria-labelledby="bon-verdict-h">
      <h2 id="bon-verdict-h">
        <Icon name={v.pick === 'none' ? 'warning' : 'check'} size={14} /> {headline}
      </h2>
      {v.summary && <p>{v.summary}</p>}
      {v.pick === 'mix' && v.plan && (
        <details open>
          <summary>{tb('plan')}</summary>
          <p className="bon-plan">{v.plan}</p>
        </details>
      )}
      <p className="bon-dim">
        {v.by === 'model' ? tb('byModel', { model: v.judgeModel ?? '?' }) : tb('byRules')}
        {v.by === 'model' && v.usd != null ? ` · ${tb('judgeCost', { usd: fmtUsd(v.usd) })}` : ''}
      </p>
      {v.note && <p className="bon-dim">{v.note}</p>}
      <p className="bon-dim">{tb('youChoose')}</p>
      <div className="bon-buttons">
        {v.pick === 'winner' && base && !base.skipped && (
          <Button
            variant="primary"
            disabled={busy}
            start={<Icon name="branch" size={12} />}
            onClick={() => onMerge(base)}
          >
            {tb('mergeThis', { model: base.model })}
          </Button>
        )}
        {v.pick === 'mix' && base && (
          <Button
            variant="primary"
            disabled={busy}
            start={<Icon name="play" size={12} />}
            onClick={() => onMix(v)}
          >
            {tb('applyMix', { model: modelShort(base.model) })}
          </Button>
        )}
      </div>
    </section>
  );
}

/** One line of a diff, colored by its first character. */
function DiffLines({ text }: { text: string }) {
  return (
    <pre className="bon-diff">
      {text.split('\n').map((line, i) => {
        const kind = line.startsWith('@@')
          ? 'hunk'
          : line.startsWith('+')
            ? 'add'
            : line.startsWith('-')
              ? 'del'
              : undefined;
        return (
          <span key={i} className="bon-line" data-kind={kind}>
            {line || ' '}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}

function Diffs({ report }: { report: JudgeReportView }) {
  const rows = useMemo(() => judged(report.rows), [report.rows]);
  const files = useMemo(() => diffFiles(rows), [rows]);
  const pieces = useMemo(() => new Map(rows.map((r) => [r.taskId, splitDiff(r.diff)])), [rows]);
  const [file, setFile] = useState<string | null>(null);
  const shown = file && files.some((f) => f.file === file) ? file : (files[0]?.file ?? null);
  if (!rows.length || report.state === 'testing') return null;
  return (
    <section className="bon-diffs" aria-labelledby="bon-diffs-h">
      <h2 id="bon-diffs-h">{tb('diffs')}</h2>
      {!files.length ? (
        <p className="bon-dim">{tb('noChanges')}</p>
      ) : (
        <div className="bon-diffs-body">
          <ul className="bon-files" aria-label={tb('file')}>
            {files.map((f) => (
              <li key={f.file}>
                <button
                  type="button"
                  className="bon-file"
                  aria-pressed={f.file === shown}
                  title={f.file}
                  onClick={() => setFile(f.file)}
                >
                  <span className="bon-file-name">{f.file}</span>
                  <span className="bon-dim">
                    {tb('touchedBy', { n: f.by.length, of: rows.length })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div
            className="bon-cols"
            style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(16rem, 1fr))` }}
          >
            {rows.map((r) => {
              const piece = shown ? pieces.get(r.taskId)?.get(shown) : undefined;
              return (
                <div
                  key={r.taskId}
                  className="bon-col"
                  data-role={roleOf(report.verdict, r.taskId) ?? undefined}
                >
                  <h3>
                    <span className="bon-num">{r.index}</span> {r.model}
                  </h3>
                  {piece ? (
                    <DiffLines text={piece} />
                  ) : (
                    <p className="bon-dim">{tb('untouched')}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
