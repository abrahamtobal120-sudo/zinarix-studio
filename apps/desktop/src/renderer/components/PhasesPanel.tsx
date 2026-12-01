import { useMemo, useRef, useState } from 'react';
import type { ChatMode } from '../../shared/agentModes';
import type { PhasePlan, SubStatus } from '../../shared/phases';
import {
  MAX_DOC,
  allSubs,
  analyzePrompt,
  isAnalyzePrompt,
  isPhasesDoc,
  isSubphasePrompt,
  nextSub,
  parsePhasePlan,
  parseSubResult,
  phasesFromMarkdown,
  phasesProgress,
  phasesStatePath,
  readSavedPlan,
  setSub,
  subphasePrompt,
} from '../../shared/phases';
import { lang } from '../i18n';
import { fill, ps } from '../i18nPhases';
import { api, openFile, toast } from '../store';
import { Icon, type IconName } from './Icon';
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  List,
  ListRow,
  Modal,
  PanelState,
  ProgressBar,
  Tooltip,
} from '../ui';
import './phases.css';

/**
 * Modo Fases (UI): pick a Markdown file of changes, the AI splits it into phases and subphases
 * (read-only plan mode), and the chat runs one subphase per message, in order, marking each one
 * done / failed from the agent's "RESULTADO:" line. The progress is saved in .zinarix/fases/.
 */

export { ps };

export interface PhasesSend {
  (
    prompt: string,
    context: { source: string; content: string }[],
    mode: ChatMode,
    /** Without the chat's earlier turns: each subphase starts a new, small session. */
    fresh?: boolean,
  ): void;
}

interface Waiting {
  kind: 'analyze' | 'sub';
  /** The subphase being run. */
  id?: string;
}

/**
 * The state and the driver of the phases of one chat. `send` sends a message of the chat with a
 * mode of its own; `onFinished` is called by the chat when an answer ends (with the last user
 * message and the answer), and starts the next subphase when it should.
 */
export function usePhases(opts: {
  root: string | undefined;
  chatMode: ChatMode;
  send: PhasesSend;
}) {
  const [plan, setPlanState] = useState<PhasePlan | null>(null);
  const planNow = useRef<PhasePlan | null>(null);
  const [analyzing, setAnalyzing] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);
  const autoNow = useRef(true);
  autoNow.current = auto;
  const waiting = useRef<Waiting | null>(null);
  const [picker, setPicker] = useState(false);
  const optsNow = useRef(opts);
  optsNow.current = opts;

  const save = (p: PhasePlan | null) => {
    planNow.current = p;
    setPlanState(p);
    if (!p) return;
    const path = phasesStatePath(p.source);
    void (async () => {
      const ws = api().workspace;
      await ws.createDir('.zinarix').catch(() => undefined);
      await ws.createDir('.zinarix/fases').catch(() => undefined);
      await ws.writeFile(path, JSON.stringify(p, null, 2)).catch(() => undefined);
    })();
  };

  /** The mode subphases run in: the chat's own when it edits files, else the agent. */
  const runMode = (): ChatMode => {
    const m = optsNow.current.chatMode;
    return m === 'auto' || m === 'full' ? m : 'agent';
  };

  const runSub = (p: PhasePlan, id: string) => {
    const prompt = subphasePrompt(p, id, lang === 'en' ? 'en' : 'es');
    if (!prompt) return;
    const next = setSub(p, id, { status: 'running' });
    save(next);
    waiting.current = { kind: 'sub', id };
    optsNow.current.send(prompt, [], runMode(), true);
  };

  const runNext = (p = planNow.current) => {
    if (!p) return;
    const s = nextSub(p);
    if (!s) {
      toast(ps().allDone);
      return;
    }
    runSub(p, s.id);
  };

  /** Opens a document: resumes its saved plan, or asks the AI to split it. */
  const open = async (source: string, fresh = false) => {
    setPicker(false);
    if (!optsNow.current.root) {
      toast(ps().noFolder);
      return;
    }
    if (!fresh) {
      try {
        const saved = await api().workspace.readFile(phasesStatePath(source));
        const p = saved.binary ? null : readSavedPlan(saved.content);
        if (p && p.source === source) {
          save(p);
          const { done, total } = phasesProgress(p);
          toast(fill(ps().resumed, { done, total }));
          return;
        }
      } catch {
        // no saved plan: analyse it
      }
    }
    let content = '';
    try {
      const f = await api().workspace.readFile(source);
      content = f.binary ? '' : f.content;
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e));
      return;
    }
    save(null);
    setAnalyzing(source);
    waiting.current = { kind: 'analyze' };
    optsNow.current.send(
      analyzePrompt(source, lang === 'en' ? 'en' : 'es'),
      [{ source: `file:${source}`, content: content.slice(0, MAX_DOC) }],
      'plan',
    );
  };

  /** Called by the chat when an answer ends. byUser: the user pressed Stop. */
  const onFinished = (
    userText: string | undefined,
    answer: string,
    error: boolean,
    byUser: boolean,
  ): boolean => {
    const w = waiting.current;
    if (!w) {
      // A follow-up ("make it shorter") before any subphase ran: a new plan in the answer
      // replaces the one shown, so refining it in the chat is not lost.
      const cur = planNow.current;
      if (!cur || byUser || error || allSubs(cur).some((s) => s.status !== 'pending')) return false;
      const p = parsePhasePlan(answer, cur.source);
      if (p) {
        save({ ...p, source: cur.source });
        toast(fill(ps().replaced, { phases: p.phases.length }));
      }
      return false;
    }
    if (!userText) return false;
    if (w.kind === 'analyze') {
      if (!isAnalyzePrompt(userText)) return false;
      waiting.current = null;
      const source = analyzing;
      setAnalyzing(null);
      if (!source || byUser || error) return true;
      let p = parsePhasePlan(answer, source);
      if (!p) {
        void api()
          .workspace.readFile(source)
          .then((f) => {
            const md = f.binary ? null : phasesFromMarkdown(f.content, source);
            if (md) {
              save(md);
              toast(ps().noPlan);
            } else toast(ps().noPlanAtAll);
          })
          .catch(() => toast(ps().noPlanAtAll));
        return true;
      }
      p = { ...p, source };
      save(p);
      return true;
    }
    if (!isSubphasePrompt(userText) || !w.id) return false;
    waiting.current = null;
    const p = planNow.current;
    if (!p) return true;
    if (byUser || error) {
      save(
        setSub(p, w.id, {
          status: error ? 'failed' : 'pending',
          ...(error ? { summary: answer.slice(-300) || 'Error' } : {}),
        }),
      );
      toast(ps().stopped);
      return true;
    }
    const r = parseSubResult(answer);
    const next = setSub(p, w.id, { status: r.ok ? 'done' : 'failed', summary: r.summary });
    save(next);
    if (!r.ok) {
      toast(fill(ps().failed, { id: w.id }));
      return true;
    }
    if (!nextSub(next)) {
      toast(ps().allDone);
      return true;
    }
    if (autoNow.current) setTimeout(() => runNext(planNow.current), 400);
    return true;
  };

  const skip = (id: string) => {
    const p = planNow.current;
    if (p) save(setSub(p, id, { status: 'skipped' }));
  };
  const reset = (id: string) => {
    const p = planNow.current;
    if (p) save(setSub(p, id, { status: 'pending', summary: undefined }));
  };
  const close = () => {
    waiting.current = null;
    setAnalyzing(null);
    planNow.current = null;
    setPlanState(null);
  };

  return {
    plan,
    analyzing,
    auto,
    setAuto,
    picker,
    setPicker,
    open,
    runNext,
    runSub: (id: string) => planNow.current && runSub(planNow.current, id),
    skip,
    reset,
    close,
    onFinished,
    /** A subphase or the analysis is waiting for its answer. */
    working: () => waiting.current !== null,
  };
}

export type PhasesState = ReturnType<typeof usePhases>;

const ICON: Record<SubStatus, IconName> = {
  pending: 'clock',
  running: 'refresh',
  done: 'check',
  failed: 'warning',
  skipped: 'stepOver',
};

/** The phases above the message box: progress, each subphase with its state, and the controls. */
export function PhasesPanel({ s, busy }: { s: PhasesState; busy: boolean }) {
  const str = ps();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const closeBtn = (
    <IconButton
      size="sm"
      className="phases-x"
      aria-label={str.close}
      icon={<Icon name="x" size={12} />}
      onClick={s.close}
    />
  );
  if (s.analyzing)
    return (
      <div className="phases-panel" role="region" aria-label={str.title}>
        <div className="phases-head">
          <Icon name="layers" size={13} />
          <span className="phases-title">{s.analyzing}</span>
          <span className="phases-note" role="status">
            {str.analyzing}
          </span>
          {closeBtn}
        </div>
        <ProgressBar className="phases-bar phases-bar-wait" label={str.analyzing} />
      </div>
    );
  const plan = s.plan;
  if (!plan) return null;
  const { done, total } = phasesProgress(plan);
  const next = nextSub(plan);
  const running = allSubs(plan).some((x) => x.status === 'running');
  const current = plan.phases.find((p) => p.subphases.some((x) => x.id === (next?.id ?? '')));
  return (
    <div className="phases-panel" role="region" aria-label={str.title}>
      <div className="phases-head">
        <Icon name="layers" size={13} />
        <Tooltip content={plan.source !== plan.title ? plan.source : null}>
          <span className="phases-title">{plan.title}</span>
        </Tooltip>
        <span className="phases-count">{fill(str.progress, { done, total })}</span>
        <ProgressBar
          className="phases-bar"
          value={total ? done / total : 0}
          label={fill(str.progressLabel, { done, total })}
        />
        <IconButton
          size="sm"
          className="phases-x"
          aria-label={str.reanalyze}
          icon={<Icon name="refresh" size={12} />}
          disabled={busy}
          onClick={() => void s.open(plan.source, true)}
        />
        {closeBtn}
      </div>
      <div className="phases-list">
        {plan.phases.map((p) => {
          const pd = p.subphases.filter(
            (x) => x.status === 'done' || x.status === 'skipped',
          ).length;
          const expanded = open[p.id] ?? p === current;
          return (
            <div key={p.id} className="phases-phase">
              <Button
                variant="ghost"
                size="sm"
                className="phases-phase-head"
                aria-expanded={expanded}
                start={<Icon name={expanded ? 'chevronDown' : 'chevron'} size={11} />}
                onClick={() => setOpen((o) => ({ ...o, [p.id]: !expanded }))}
              >
                <span className="phases-phase-title">
                  {p.id}. {p.title}
                </span>
                <span className="phases-count">
                  <span aria-hidden="true">
                    {pd}/{p.subphases.length}
                  </span>
                  <span className="ui-sr-only">
                    {fill(str.phaseProgress, { done: pd, total: p.subphases.length })}
                  </span>
                </span>
              </Button>
              {expanded && (
                <ul className="phases-subs">
                  {p.subphases.map((x) => (
                    <li key={x.id} className={`phases-sub is-${x.status}`}>
                      <span className="phases-mark">
                        <Icon
                          name={ICON[x.status]}
                          size={12}
                          className={x.status === 'running' ? 'spin-slow' : undefined}
                        />
                      </span>
                      <span className="ui-sr-only">{str.status[x.status]}: </span>
                      <Tooltip content={x.detail && x.detail !== x.title ? x.detail : null}>
                        <span className="phases-sub-text">
                          <span className="phases-sub-title">
                            {x.id} {x.title}
                          </span>
                          {x.summary && <span className="phases-sub-sum">{x.summary}</span>}
                        </span>
                      </Tooltip>
                      {!busy && !running && (
                        <span className="phases-sub-actions">
                          {(x.status === 'pending' || x.status === 'failed') && (
                            <IconButton
                              size="sm"
                              aria-label={`${str.skip} ${x.id}`}
                              tooltip={str.skip}
                              icon={<Icon name="stepOver" size={11} />}
                              onClick={() => s.skip(x.id)}
                            />
                          )}
                          {x.status === 'failed' && (
                            <IconButton
                              size="sm"
                              aria-label={`${str.retry} ${x.id}`}
                              tooltip={str.retry}
                              icon={<Icon name="refresh" size={11} />}
                              onClick={() => s.runSub(x.id)}
                            />
                          )}
                          {(x.status === 'done' || x.status === 'skipped') && (
                            <IconButton
                              size="sm"
                              aria-label={`${str.redo} ${x.id}`}
                              tooltip={str.redo}
                              icon={<Icon name="undo" size={11} />}
                              onClick={() => s.reset(x.id)}
                            />
                          )}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      <div className="phases-foot">
        <Checkbox
          className="phases-auto"
          label={str.auto}
          checked={s.auto}
          onCheckedChange={(v) => s.setAuto(v)}
        />
        {next && !busy && !running && (
          <Button
            size="sm"
            variant="primary"
            className="phases-go"
            start={<Icon name="play" size={12} />}
            onClick={() => s.runNext()}
          >
            {done ? str.resume : str.start} · {next.id}
          </Button>
        )}
        {(busy || running) && s.auto && (
          <Button
            size="sm"
            className="phases-pause"
            start={<Icon name="pause" size={12} />}
            onClick={() => s.setAuto(false)}
          >
            {str.pause}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Picks the Markdown file of the changes (the open one first). */
export function PhasesPicker({
  files,
  active,
  onPick,
  onClose,
}: {
  files: string[];
  active: string | null;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const str = ps();
  const [q, setQ] = useState('');
  /** The document Enter opens: marked as the chosen option (aria-selected) in the list. */
  const [sel, setSel] = useState(0);
  const docs = useMemo(() => {
    const all = files.filter((f) => isPhasesDoc(f) && !f.startsWith('.zinarix/'));
    const md = all.filter((f) => /\.(md|markdown)$/i.test(f));
    const list = (md.length ? md : all).sort(
      (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b),
    );
    if (active && isPhasesDoc(active)) {
      const i = list.indexOf(active);
      if (i > 0) list.splice(i, 1);
      if (i !== 0) list.unshift(active);
    }
    const n = q.trim().toLowerCase();
    return (n ? list.filter((f) => f.toLowerCase().includes(n)) : list).slice(0, 200);
  }, [files, active, q]);
  const chosen = Math.min(sel, Math.max(0, docs.length - 1));
  const createNew = async () => {
    const name = lang === 'en' ? 'CHANGES.md' : 'CAMBIOS.md';
    const body =
      lang === 'en'
        ? '# Changes\n\n## What I want\n\n- \n'
        : '# Cambios\n\n## Lo que quiero\n\n- \n';
    try {
      await api().workspace.writeFile(name, body);
      await openFile(name);
      onClose();
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e));
    }
  };
  const newBtn = (
    <Button start={<Icon name="filePlus" size={13} />} onClick={() => void createNew()}>
      {str.pickNew}
    </Button>
  );
  return (
    <Modal
      onClose={onClose}
      className="phases-picker"
      title={
        <>
          <Icon name="layers" size={14} /> {str.pickTitle}
        </>
      }
      description={str.pickHint}
      footer={docs.length || q.trim() ? newBtn : undefined}
    >
      <Input
        autoFocus
        className="phases-picker-q"
        placeholder={str.pickFilter}
        aria-label={str.pickFilter}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setSel(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && docs[chosen]) onPick(docs[chosen]);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const d = e.key === 'ArrowDown' ? 1 : -1;
            setSel(Math.min(docs.length - 1, Math.max(0, chosen + d)));
          }
        }}
      />
      {docs.length ? (
        <List className="phases-picker-list" aria-label={str.pickList}>
          {docs.map((f, i) => (
            <ListRow
              key={f}
              icon={<Icon name="file" size={13} />}
              title={f}
              selected={i === chosen}
              onPress={() => onPick(f)}
            />
          ))}
        </List>
      ) : q.trim() ? (
        <PanelState kind="empty" icon={<Icon name="search" size={18} />} title={str.pickNoMatch} />
      ) : (
        <PanelState
          kind="empty"
          icon={<Icon name="file" size={18} />}
          title={str.pickNone}
          action={newBtn}
        />
      )}
    </Modal>
  );
}
