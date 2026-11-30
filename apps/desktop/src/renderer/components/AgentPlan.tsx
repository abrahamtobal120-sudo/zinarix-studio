import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ChatMode, Question, Todo } from '../../shared/agentModes';
import { CHAT_MODES, parseTodos, todoProgress } from '../../shared/agentModes';
import { t } from '../i18n';
import type { Key } from '../i18n';
import { announcePlan } from './chat/agentA11y';
import { Icon, type IconName } from './Icon';
import {
  Button,
  Checkbox,
  Input,
  Kbd,
  Menu,
  Modal,
  ProgressBar,
  Textarea,
  Tooltip,
  type MenuItem,
} from '../ui';
import './agent-plan.css';

/**
 * Fase 3 — the chat's mode (ask / plan / agent / auto-approve), the agent's live task list,
 * its multiple-choice questions and the approve / edit / reject bar of a plan.
 */

const MODE_TEXT: Record<ChatMode, { label: Key; hint: Key; icon: IconName }> = {
  ask: { label: 'modeAsk', hint: 'modeAskHint', icon: 'message' },
  plan: { label: 'modePlan', hint: 'modePlanHint', icon: 'eye' },
  agent: { label: 'modeAgent', hint: 'modeAgentHint', icon: 'agent' },
  auto: { label: 'modeAuto', hint: 'modeAutoHint', icon: 'bolt' },
  full: { label: 'modeFull', hint: 'modeFullHint', icon: 'unlock' },
};

export const modeLabel = (m: ChatMode): string => t(MODE_TEXT[m].label);
export const modeHint = (m: ChatMode): string => t(MODE_TEXT[m].hint);

/** The mode pill next to the message box: a menu with the five modes (Shift+Tab cycles the
 * first four; full access is only chosen here). */
export function ModeMenu({ mode, onChange }: { mode: ChatMode; onChange: (m: ChatMode) => void }) {
  const title = t('modeTitle', { mode: modeLabel(mode), hint: modeHint(mode) });
  const items: MenuItem[] = CHAT_MODES.map((m): MenuItem => ({
    type: 'radio',
    checked: m === mode,
    icon: <Icon name={MODE_TEXT[m].icon} size={14} />,
    label: (
      <span className="mode-item-text">
        <b>{modeLabel(m)}</b>
        <span className="dim">{modeHint(m)}</span>
      </span>
    ),
    onSelect: () => onChange(m),
  }));
  items.push({ type: 'separator' }, { type: 'label', label: <Kbd keys="Shift+Tab" /> });
  return (
    <Menu
      side="top"
      label={title}
      className="mode-menu"
      items={items}
      trigger={
        <Button variant="ghost" size="sm" className={`pill mode-pill mode-${mode}`} title={title}>
          <Icon name={MODE_TEXT[mode].icon} size={13} />
          <span>{modeLabel(mode)}</span>
          <Icon name="chevronDown" size={11} />
        </Button>
      }
    />
  );
}

/** The newest task list the agent wrote with todo_write in these messages (null = none). */
export function latestTodos(turns: readonly { parts?: readonly object[] }[]): Todo[] | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const parts = turns[i]!.parts ?? [];
    for (let j = parts.length - 1; j >= 0; j--) {
      const p = parts[j] as { kind?: string; name?: string; status?: string; args?: unknown };
      if (p.kind !== 'tool' || p.name !== 'todo_write' || p.status === 'error') continue;
      const r = parseTodos((p.args as Record<string, unknown> | undefined)?.todos);
      if ('todos' in r) return r.todos;
    }
  }
  return null;
}

const TODO_ICON: Record<Todo['status'], IconName> = {
  pending: 'clock',
  in_progress: 'refresh',
  completed: 'check',
};
const TODO_TEXT: Record<Todo['status'], Key> = {
  pending: 'todoPending',
  in_progress: 'todoInProgress',
  completed: 'todoCompleted',
};

/** The agent's task list, above the message box while there is one. */
export function TaskList({ todos, live }: { todos: Todo[]; live: boolean }) {
  /** null = automatic: open while there is work left, folded once everything is done. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const { done, total } = todoProgress(todos);
  const finished = total > 0 && done === total && !live;
  // A new list (the agent started over) goes back to automatic.
  const first = todos[0]?.content;
  useEffect(() => setChosen(null), [first, total]);
  if (!total) return null;
  const open = chosen ?? !finished;
  const count = t('tasksProgress', { done, total });
  return (
    <section
      className={`task-list ${open ? 'open' : ''} ${finished ? 'finished' : ''}`}
      aria-label={t('tasksTitle')}
    >
      <div className="task-list-head">
        <Button
          variant="ghost"
          size="sm"
          className="task-list-toggle"
          aria-expanded={open}
          start={
            <span className={`tool-chevron ${open ? 'open' : ''}`}>
              <Icon name="chevron" size={12} />
            </span>
          }
          onClick={() => setChosen(!open)}
        >
          <Icon name="flag" size={13} />
          <b>{finished ? t('tasksDone') : t('tasksTitle')}</b>
          <span className="dim">{count}</span>
        </Button>
        <ProgressBar
          className="task-list-bar"
          value={done / total}
          label={`${t('tasksProgressLabel')}: ${count}`}
        />
      </div>
      {open && (
        <ol className="task-list-items">
          {todos.map((x) => (
            <li key={x.content} className={`task ${x.status}`}>
              <Icon
                name={TODO_ICON[x.status]}
                size={12}
                className={x.status === 'in_progress' && live ? 'spin-slow' : undefined}
              />
              <span className="ui-sr-only">{t(TODO_TEXT[x.status])}: </span>
              <span className="task-text">
                {x.status === 'in_progress' && x.activeForm ? x.activeForm : x.content}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * ask_user: the options as buttons (or checkboxes), plus an answer in the user's words. The chat
 * and the tasks panel use this same card.
 */
export function QuestionCard({
  q,
  onAnswer,
  context,
  autoFocus = true,
}: {
  q: Question;
  onAnswer: (answer: string[] | null) => void;
  /** Who asks, shown before the question (the task's title in the tasks panel). */
  context?: ReactNode;
  /** Focus the first option when the card appears. Off where several cards are listed. */
  autoFocus?: boolean;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState('');
  const card = useRef<HTMLDivElement>(null);
  const keysId = useId();
  // Focus the first option so 1–n work at once, unless the user is in the middle of typing.
  // Only when the card appears.
  const focusFirst = useRef(autoFocus);
  useEffect(() => {
    if (!focusFirst.current) return;
    const a = document.activeElement;
    const typing =
      (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && a.value.trim() !== '';
    if (!typing)
      card.current?.querySelector<HTMLElement>('button.ask-option, .ask-option input')?.focus();
  }, []);
  const toggle = (o: string) =>
    setPicked((p) => (p.includes(o) ? p.filter((x) => x !== o) : [...p, o]));
  /** 1–n pick an option (toggle it when several can be picked); not while typing an answer. */
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement && el.type !== 'checkbox') return;
    if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    const o = q.options[Number(e.key) - 1];
    if (!o) return;
    e.preventDefault();
    if (q.multiple) toggle(o);
    else onAnswer([o]);
  };
  const send = () => {
    const all = [...picked, ...(own.trim() ? [own.trim()] : [])];
    if (all.length) onAnswer([...new Set(all)]);
  };
  return (
    <div
      ref={card}
      className="ask-card"
      role="group"
      aria-label={t('askTitle')}
      aria-describedby={keysId}
      onKeyDown={onKey}
    >
      <div className="ask-question">
        <Icon name="info" size={14} />
        {context ? <span className="ask-context">{context}</span> : null}
        <b>{q.question}</b>
        <span id={keysId} className="dim ask-keys">
          {t('askKeys', { n: q.options.length })}
        </span>
      </div>
      <div className="ask-options">
        {q.options.map((o, i) =>
          q.multiple ? (
            <Checkbox
              key={o}
              className={`ask-option${picked.includes(o) ? ' on' : ''}`}
              checked={picked.includes(o)}
              onChange={() => toggle(o)}
              label={
                <>
                  <Kbd keys={String(i + 1)} /> <span>{o}</span>
                </>
              }
            />
          ) : (
            <Button
              key={o}
              className="ask-option"
              start={<Kbd keys={String(i + 1)} />}
              onClick={() => onAnswer([o])}
            >
              {o}
            </Button>
          ),
        )}
      </div>
      <form
        className="ask-own"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Input
          value={own}
          onChange={(e) => setOwn(e.target.value)}
          placeholder={t('askOther')}
          aria-label={t('askOther')}
          maxLength={2000}
        />
        <Button type="submit" variant="primary" disabled={!own.trim() && !picked.length}>
          {t('askSend')}
        </Button>
        <Button variant="ghost" onClick={() => onAnswer(null)}>
          {t('askSkip')}
        </Button>
      </form>
    </div>
  );
}

/** Under a plan the agent proposed: approve (and run), edit, or reject it. */
export function PlanBar({
  state,
  onApprove,
  onApproveAuto,
  onEdit,
  onReject,
  announceKey,
}: {
  state?: 'approved' | 'rejected';
  /**
   * F6.2.3: says "El agente propone un plan" once for this key (the message), when the plan
   * was written in front of the user. Left out for a plan from the history.
   */
  announceKey?: string;
  onApprove: () => void;
  /** Approve and run in auto-approve mode (file edits need no approval). */
  onApproveAuto: () => void;
  onEdit: () => void;
  onReject: () => void;
}) {
  useEffect(() => {
    if (!state && announceKey) announcePlan(announceKey);
  }, [state, announceKey]);
  if (state)
    return (
      <div className={`plan-bar done ${state}`} role="status">
        <Icon name={state === 'approved' ? 'check' : 'x'} size={13} />{' '}
        {state === 'approved' ? t('planApproved') : t('planRejected')}
      </div>
    );
  return (
    <div className="plan-bar" role="group" aria-label={t('modePlan')}>
      <Tooltip content={t('planApproveTitle')}>
        <Button
          size="sm"
          variant="primary"
          start={<Icon name="check" size={14} />}
          onClick={onApprove}
        >
          {t('planApprove')}
        </Button>
      </Tooltip>
      <Tooltip content={t('planApproveAutoTitle')}>
        <Button size="sm" start={<Icon name="bolt" size={14} />} onClick={onApproveAuto}>
          {t('planApproveAuto')}
        </Button>
      </Tooltip>
      <Button size="sm" start={<Icon name="edit" size={14} />} onClick={onEdit}>
        {t('planEdit')}
      </Button>
      <Tooltip content={t('planRejectTitle')}>
        <Button
          size="sm"
          className="plan-reject"
          start={<Icon name="x" size={14} />}
          onClick={onReject}
        >
          {t('planReject')}
        </Button>
      </Tooltip>
    </div>
  );
}

/** Edit the plan before running it. */
export function PlanEditor({
  plan,
  onRun,
  onClose,
}: {
  plan: string;
  onRun: (plan: string, run: 'agent' | 'auto') => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(plan);
  const ready = Boolean(text.trim());
  return (
    <Modal
      onClose={onClose}
      size="lg"
      className="plan-editor"
      title={t('planEditTitle')}
      description={t('planEditHint')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Tooltip content={t('planApproveAutoTitle')}>
            <Button
              disabled={!ready}
              start={<Icon name="bolt" size={14} />}
              onClick={() => onRun(text, 'auto')}
            >
              {t('planRunAuto')}
            </Button>
          </Tooltip>
          <Button
            variant="primary"
            disabled={!ready}
            start={<Icon name="check" size={14} />}
            onClick={() => onRun(text, 'agent')}
          >
            {t('planRun')} <Kbd keys="Ctrl+Enter" />
          </Button>
        </>
      }
    >
      <Textarea
        autoFocus
        value={text}
        spellCheck
        aria-label={t('planEditTitle')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ready) onRun(text, 'agent');
        }}
      />
    </Modal>
  );
}
