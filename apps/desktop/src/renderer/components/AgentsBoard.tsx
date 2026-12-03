/**
 * Fase 1.1c: the "Agentes" board (Ctrl+Shift+A). Every agent of every window (chats, the
 * subagents they launch, background tasks, automations) as a card in six columns, fed by the
 * single source in main (main/agentsBoard.ts, `agents.*`). Filters by project and window;
 * each card has Pausar, Reanudar, Detener, Abrir chat, Ver diff and Unir when they apply.
 * Fase 1.1d: a waiting card answers its approvals right here (Aprobar, Siempre, Rechazar),
 * with the chat's rule: "Siempre" only where approvalPolicy allows it (approvalChoices).
 */
import type { AudioSummarySource } from '../../shared/audioSummary';
import { openAudioSummary } from './audioSummary/AudioSummary';
import { tsum } from './audioSummary/audioSummaryStrings';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AgentsBoardSnapshot } from '../../shared/api';
import {
  approvalChoices,
  buildBoard,
  cardActions,
  cardElapsed,
  fmtElapsed,
  fmtUsd,
  isLive,
  type ApprovalChoice,
  type BoardApproval,
  type BoardCard,
  type BoardFilter,
  type BoardState,
  type CardAction,
} from '../../shared/agentsBoard';
import { confirmDialog } from '../confirm';
import { errText } from '../errText';
import { api, getState, newChat, selectChat, setState, toast, useStore } from '../store';
import { Badge, Button, EmptyState, IconButton, Modal, Select, Spinner } from '../ui';
import type { BadgeTone } from '../ui';
import { Icon, type IconName } from './Icon';
import { TaskDetail, mergeTask, openNewTask } from './TasksPanel';
import { BestOfN } from './BestOfN';
import { AcpLauncher, AcpSession, useAcpLaunchRequest, useAcpSessions } from './acp/AcpSession';
import { tacp } from './acp/acpStrings';
import { tab as ta, type KeyAb } from './agents/agentsBoardStrings';
import './agents/agents-board.css';

const COLUMN_TONE: Record<BoardState, BadgeTone> = {
  queued: 'neutral',
  working: 'info',
  waiting: 'warn',
  review: 'accent',
  done: 'ok',
  failed: 'danger',
};

const ACTION_ICON: Record<Exclude<CardAction, 'approve'>, IconName> = {
  pause: 'pause',
  resume: 'play',
  stop: 'stop',
  open: 'aiChat',
  diff: 'git',
  merge: 'branch',
};

/** The board as main sends it, live while the tab is open. */
function useBoard(): {
  snap: AgentsBoardSnapshot | null;
  error: string | null;
  /** Date.now() − main's clock, so running cards count from main's start times. */
  skew: number;
  retry: () => void;
} {
  const [snap, setSnap] = useState<AgentsBoardSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    const take = (s: AgentsBoardSnapshot) => {
      if (!on) return;
      setSkew(Date.now() - s.now);
      // Events do not always say which window we are; keep the last one we learnt.
      setSnap((prev) =>
        s.self === undefined && prev?.self !== undefined ? { ...s, self: prev.self } : s,
      );
    };
    const off = api().on((ev) => {
      if (ev.type === 'agents') take(ev.snapshot);
    });
    api()
      .agents.subscribe(true)
      .then((s) => {
        setError(null);
        take(s);
      })
      .catch((e: unknown) => on && setError(errText(e)));
    return () => {
      on = false;
      off();
      void api()
        .agents.subscribe(false)
        .catch(() => undefined);
    };
  }, [n]);
  return { snap, error, skew, retry: () => setN((k) => k + 1) };
}

/** The tab id inside a chat card's source id ("<window>:<tab>"). */
function chatTabOf(card: BoardCard): string {
  return card.sourceId.slice(card.sourceId.indexOf(':') + 1);
}

function baseName(p: string): string {
  return (
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || p
  );
}

export function AgentsBoard() {
  const { snap, error, skew, retry } = useBoard();
  const root = useStore((s) => s.workspace?.root ?? null);
  const [project, setProject] = useState<string>('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [diffOf, setDiffOf] = useState<BoardCard | null>(null);
  // 1.3b: the best-of-N group being compared (its card id; the card stays live).
  const [compareOf, setCompareOf] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, tick] = useState(0);
  // 4.4a: external agents over ACP: the launcher and the session being shown.
  const acpSessions = useAcpSessions();
  // false = closed; true or an agent id (4.4b: "Use" in the store) = open.
  const [acpLaunch, setAcpLaunch] = useState<boolean | string>(false);
  const [acpOpen, setAcpOpen] = useState<string | null>(null);
  useAcpLaunchRequest(useCallback((agent?: string) => setAcpLaunch(agent ?? true), []));

  const cards = useMemo(() => snap?.cards ?? [], [snap]);
  const self = snap?.self;
  const filter: BoardFilter = useMemo(
    () => ({
      ...(project ? { folder: project } : {}),
      ...(onlyMine && self !== undefined ? { windowId: self } : {}),
    }),
    [project, onlyMine, self],
  );
  const view = useMemo(() => buildBoard(cards, filter), [cards, filter]);
  // 1.3a: the runs of a best-of-N card are reachable too (their diff, their chat).
  const byId = useMemo(
    () => new Map(cards.flatMap((c) => [c, ...(c.members ?? [])]).map((c) => [c.id, c])),
    [cards],
  );

  // Running cards: their clock moves every second.
  const running = cards.some((c) => c.startedAt && isLive(c.state));
  useEffect(() => {
    if (!running) return;
    const h = setInterval(() => tick((k) => k + 1), 1000);
    return () => clearInterval(h);
  }, [running]);
  const now = Date.now() - skew;

  // Projects to filter by: this window's folder first, then the others the cards work in.
  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    const add = (p?: string) => {
      if (p && !seen.has(p.toLowerCase())) seen.set(p.toLowerCase(), p);
    };
    add(root ?? undefined);
    for (const c of cards) if (c.kind !== 'subagent' && c.kind !== 'task') add(c.folder);
    for (const c of cards) if (c.kind === 'task') add(c.folder);
    return [...seen.values()];
  }, [cards, root]);

  const run = async (card: BoardCard, label: KeyAb | null, fn: () => Promise<unknown>) => {
    setBusy(card.id);
    try {
      await fn();
      if (label) toast(ta(label, { title: card.title }));
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(null);
    }
  };

  /** Shows the chat a card belongs to: its tab here, or its window, or its conversation. */
  const openChat = async (card: BoardCard) => {
    // 4.4a: an external agent's card opens its ACP session (in the window it runs in).
    if (card.acp) {
      if (card.windowId !== undefined && card.windowId !== self)
        return run(card, null, () => api().agents.focus(card.id));
      return setAcpOpen(card.acp);
    }
    const chat = card.kind === 'subagent' && card.parent ? byId.get(card.parent) : card;
    if (chat?.kind === 'chat' && chat.windowId !== undefined) {
      if (chat.windowId !== self) return run(card, null, () => api().agents.focus(chat.id));
      const tabId = chatTabOf(chat);
      if (getState().chats.some((c) => c.id === tabId)) return selectChat(tabId);
    }
    const cid = card.conversationId ?? chat?.conversationId;
    if (!cid) return toast(ta('noChat'));
    const there = getState().chats.find((c) => c.conversationId === cid);
    if (there) return selectChat(there.id);
    const folder = card.folder && card.folder !== root ? card.folder : undefined;
    newChat({ conversationId: cid, ...(folder ? { folder } : {}) }, true);
  };

  const showDiff = (card: BoardCard) => {
    if (card.kind === 'task') return setDiffOf(card);
    // 4.4a: an ACP session lists its changes (with "Deshacer").
    if (card.acp && card.windowId === self) return setAcpOpen(card.acp);
    // A chat's changes are in the working tree of its window: Source Control shows them.
    const chat = card.kind === 'subagent' && card.parent ? byId.get(card.parent) : card;
    if (chat?.windowId !== undefined && chat.windowId !== self)
      return void run(card, null, () => api().agents.focus(chat.id));
    setState({ sidebar: 'git' });
    toast(ta('diffChatHint'));
  };

  const stop = async (card: BoardCard) => {
    if (
      card.kind === 'task' &&
      !(await confirmDialog(ta('stopTaskConfirm', { title: card.title })))
    )
      return;
    await run(card, 'stopped', () => api().agents.stop(card.id));
  };

  const act = (card: BoardCard, a: CardAction) => {
    switch (a) {
      case 'pause':
        return void run(card, 'paused', () => api().agents.pause(card.id));
      case 'resume':
        return void run(card, 'resumed', () => api().agents.resume(card.id));
      case 'stop':
        return void stop(card);
      case 'open':
        return void openChat(card);
      case 'diff':
        return showDiff(card);
      case 'merge':
        return void run(card, null, () => mergeTask(card.sourceId, card.branch));
      case 'approve':
        return; // Each approval has its own buttons (AgentCard).
    }
  };

  /** Fase 1.1d: answers one approval without opening the chat. */
  const decide = (card: BoardCard, a: BoardApproval, choice: ApprovalChoice) => {
    const what = a.detail || a.name;
    const msg =
      choice === 'deny'
        ? ta('denied', { what })
        : choice === 'always'
          ? ta('approvedAlways', { what })
          : ta('approved', { what });
    setBusy(card.id);
    api()
      .agents.approve(card.id, a.id, choice)
      .then(() => toast(msg))
      .catch((e: unknown) => toast(errText(e)))
      .finally(() => setBusy(null));
  };

  if (error && !snap)
    return (
      <div className="agents-board">
        <EmptyState
          icon={<Icon name="warning" size={20} />}
          title={ta('loadFailed', { error })}
          action={<Button onClick={retry}>{ta('retry')}</Button>}
        />
      </div>
    );
  if (!snap)
    return (
      <div className="agents-board ab-loading" aria-busy="true">
        <Spinner />
        <span>{ta('loading')}</span>
      </div>
    );

  const shown = view.columns.reduce((n, c) => n + c.cards.length, 0);
  const filtered = Boolean(filter.folder || filter.windowId !== undefined);

  return (
    <div className="agents-board">
      <header className="ab-head">
        <div className="ab-title">
          <h1>
            <Icon name="bot" size={18} /> {ta('title')}
          </h1>
          <p>{ta('intro')}</p>
        </div>
        <div className="ab-summary" aria-live="polite">
          <Badge tone="info">{ta('live', { n: view.live })}</Badge>
          {view.pendingApprovals > 0 && (
            <Badge tone="warn">{ta('pending', { n: view.pendingApprovals })}</Badge>
          )}
          <Badge tone="neutral">{ta('spent', { usd: fmtUsd(view.usd) })}</Badge>
          <Button
            size="sm"
            variant="ghost"
            start={<Icon name="volume" size={12} />}
            onClick={() => openAudioSummary({ kind: 'day' })}
          >
            {tsum('boardDay')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            start={<Icon name="plug" size={12} />}
            onClick={() => setAcpLaunch(true)}
          >
            {tacp('newAgent')}
          </Button>
        </div>
        <div className="ab-filters">
          <label>
            <span>{ta('filterProject')}</span>
            <Select
              className="ab-select"
              aria-label={ta('filterProject')}
              value={project}
              onChange={(e) => setProject(e.target.value)}
              options={[
                { value: '', label: ta('allProjects') },
                ...projects.map((p) => ({
                  value: p,
                  label: p === root ? ta('thisProject', { name: baseName(p) }) : baseName(p),
                })),
              ]}
            />
          </label>
          <label>
            <span>{ta('filterWindow')}</span>
            <Select
              className="ab-select"
              aria-label={ta('filterWindow')}
              value={onlyMine ? 'mine' : 'all'}
              onChange={(e) => setOnlyMine(e.target.value === 'mine')}
              options={[
                { value: 'all', label: ta('allWindows') },
                { value: 'mine', label: ta('thisWindow') },
              ]}
            />
          </label>
        </div>
      </header>

      {shown === 0 ? (
        <EmptyState
          icon={<Icon name="bot" size={24} />}
          title={filtered && cards.length ? ta('emptyFiltered') : ta('emptyTitle')}
          hint={filtered && cards.length ? undefined : ta('emptyHint')}
          action={
            filtered && cards.length ? (
              <Button
                onClick={() => {
                  setProject('');
                  setOnlyMine(false);
                }}
              >
                {ta('showAll')}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => openNewTask()}>
                {ta('newTask')}
              </Button>
            )
          }
        />
      ) : (
        <div className="ab-columns">
          {view.columns.map((col) => (
            <section
              key={col.state}
              className="ab-col"
              data-state={col.state}
              aria-labelledby={`ab-col-${col.state}`}
            >
              <h2 id={`ab-col-${col.state}`}>
                <span className="ab-dot" data-tone={COLUMN_TONE[col.state]} aria-hidden="true" />
                {ta(`col_${col.state}`)}
                <span className="ab-count">{col.cards.length}</span>
              </h2>
              {col.cards.length ? (
                <ul className="ab-list">
                  {col.cards.map((c) => (
                    <li key={c.id}>
                      <AgentCard
                        card={c}
                        now={now}
                        self={self}
                        parent={c.parent ? byId.get(c.parent) : undefined}
                        busy={busy === c.id}
                        onAction={(a) => act(c, a)}
                        onMemberAction={(m, a) => act(m, a)}
                        onDecide={(a, choice) => decide(c, a, choice)}
                        onDismiss={() => void run(c, null, () => api().agents.dismiss(c.id))}
                        onCompare={() => setCompareOf(c.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ab-col-empty">{ta('colEmpty')}</p>
              )}
            </section>
          ))}
        </div>
      )}

      {compareOf && byId.get(compareOf)?.members && (
        <BestOfN
          group={byId.get(compareOf)!.sourceId}
          title={byId.get(compareOf)!.title}
          members={byId.get(compareOf)!.members!}
          onClose={() => setCompareOf(null)}
        />
      )}

      {acpLaunch && (
        <AcpLauncher
          {...(typeof acpLaunch === 'string' ? { initial: acpLaunch } : {})}
          onClose={() => setAcpLaunch(false)}
          onStarted={(id) => {
            setAcpLaunch(false);
            setAcpOpen(id);
          }}
        />
      )}
      {acpOpen && (
        <AcpSession session={acpSessions.get(acpOpen)} onClose={() => setAcpOpen(null)} />
      )}

      {diffOf && (
        <Modal
          size="lg"
          title={ta('diffTitle', { title: diffOf.title })}
          onClose={() => setDiffOf(null)}
          className="ab-diff"
        >
          <TaskDetail
            task={{ id: diffOf.sourceId, state: byId.get(diffOf.id)?.state ?? diffOf.state }}
            live={isLive(byId.get(diffOf.id)?.state ?? diffOf.state)}
            initialTab="diff"
          />
        </Modal>
      )}
    </div>
  );
}

/** How many approvals a card lists (the rest are counted: "y 2 más"). */
const SHOWN_APPROVALS = 3;

const CHOICE_LABEL: Record<ApprovalChoice, KeyAb> = {
  approve: 'approve',
  always: 'approveAlways',
  deny: 'deny',
};

/** One pending approval of a card, with its answers. */
function ApprovalRow({
  a,
  card,
  busy,
  onDecide,
  onOpen,
}: {
  a: BoardApproval;
  card: BoardCard;
  busy: boolean;
  onDecide: (choice: ApprovalChoice) => void;
  onOpen: () => void;
}) {
  const what = a.detail || a.name;
  const question = a.name === 'ask_user';
  const choices = approvalChoices(a);
  return (
    <li className="ab-wait" data-risk={a.risk}>
      <p>{question ? ta('askUser', { what }) : ta('waitsFor', { what })}</p>
      {a.risk && <Badge tone={a.risk === 'high' ? 'danger' : 'warn'}>{ta(`risk_${a.risk}`)}</Badge>}
      {a.warning && <p className="ab-dim">{a.warning}</p>}
      {question ? (
        card.kind === 'task' ? (
          <p className="ab-dim">{ta('answerInTasks')}</p>
        ) : (
          <div className="ab-approve">
            <Button size="sm" variant="primary" disabled={busy} onClick={onOpen}>
              {ta('answerInChat')}
            </Button>
          </div>
        )
      ) : (
        <div className="ab-approve" role="group" aria-label={ta('approvalsOf', { what })}>
          {choices.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={c === 'approve' ? 'primary' : c === 'deny' ? 'danger' : 'secondary'}
              disabled={busy}
              title={c === 'always' ? ta('approveAlwaysTitle') : undefined}
              onClick={() => onDecide(c)}
            >
              {ta(CHOICE_LABEL[c])}
            </Button>
          ))}
        </div>
      )}
      {a.noAlways && !question && <p className="ab-dim">{ta('oneByOne')}</p>}
    </li>
  );
}

const ACTION_LABEL: Record<Exclude<CardAction, 'approve'>, KeyAb> = {
  pause: 'pause',
  resume: 'resume',
  stop: 'stop',
  open: 'open',
  diff: 'diff',
  merge: 'merge',
};

function AgentCard({
  card,
  now,
  self,
  parent,
  busy,
  onAction,
  onMemberAction,
  onDecide,
  onDismiss,
  onCompare,
}: {
  card: BoardCard;
  now: number;
  self: number | undefined;
  parent: BoardCard | undefined;
  busy: boolean;
  onAction: (a: CardAction) => void;
  onMemberAction: (member: BoardCard, a: CardAction) => void;
  onDecide: (a: BoardApproval, choice: ApprovalChoice) => void;
  onDismiss: () => void;
  onCompare: () => void;
}) {
  const actions = cardActions(card).filter(
    (a): a is Exclude<CardAction, 'approve'> => a !== 'approve',
  );
  const elapsed = cardElapsed(card, now);
  const other = card.windowId !== undefined && self !== undefined && card.windowId !== self;
  const titleId = `ab-card-${card.id.replace(/[^\w-]/g, '_')}`;
  const finished = card.state === 'done' || card.state === 'failed';
  // 3.3: a task, or a chat with a saved conversation, can be listened to as a summary.
  const listen: AudioSummarySource | null =
    card.kind === 'task' && !card.members
      ? { kind: 'task', taskId: card.sourceId }
      : card.conversationId && card.kind !== 'task'
        ? { kind: 'chat', conversationId: card.conversationId }
        : null;
  return (
    <article className="ab-card" data-kind={card.kind} aria-labelledby={titleId} aria-busy={busy}>
      <div className="ab-card-top">
        <Badge tone="neutral">{ta(`kind_${card.kind}`)}</Badge>
        {card.members && <Badge tone="info">{ta('bestOf', { n: card.members.length })}</Badge>}
        {card.note && <Badge tone={COLUMN_TONE[card.state]}>{ta(`note_${card.note}`)}</Badge>}
        {other && <Badge tone="neutral">{ta('otherWindow')}</Badge>}
        {finished && (
          <IconButton
            className="ab-dismiss"
            size="sm"
            icon={<Icon name="x" size={12} />}
            aria-label={ta('dismiss')}
            onClick={onDismiss}
          />
        )}
      </div>
      <h3 id={titleId} className="ab-card-title" title={card.title}>
        {card.title}
      </h3>
      {parent && <p className="ab-parent">↳ {parent.title}</p>}
      <dl className="ab-meta">
        {card.model && !card.members && (
          <div title={ta('model')}>
            <dt>
              <Icon name="cpu" size={12} />
              <span className="ui-sr-only">{ta('model')}</span>
            </dt>
            <dd>{card.model}</dd>
          </div>
        )}
        {card.branch && (
          <div title={ta('branch')}>
            <dt>
              <Icon name="branch" size={12} />
              <span className="ui-sr-only">{ta('branch')}</span>
            </dt>
            <dd>{card.branch}</dd>
          </div>
        )}
        <div title={ta('elapsed')}>
          <dt>
            <Icon name="clock" size={12} />
            <span className="ui-sr-only">{ta('elapsed')}</span>
          </dt>
          <dd>{fmtElapsed(elapsed)}</dd>
        </div>
        <div title={ta('cost')}>
          <dt>
            <Icon name="dollar" size={12} />
            <span className="ui-sr-only">{ta('cost')}</span>
          </dt>
          <dd>{fmtUsd(card.usd)}</dd>
        </div>
        {card.files > 0 && (
          <div>
            <dt>
              <Icon name="files" size={12} />
              <span className="ui-sr-only">{ta('files', { n: card.files })}</span>
            </dt>
            <dd>
              {card.files === 1 ? ta('oneFile') : ta('files', { n: card.files })}
              {card.stats && (
                <>
                  {' '}
                  <span className="ab-add">+{card.stats.added}</span>{' '}
                  <span className="ab-del">−{card.stats.removed}</span>
                </>
              )}
            </dd>
          </div>
        )}
      </dl>
      {card.members && (
        <ul className="ab-runs" aria-label={ta('runsOf', { title: card.title })}>
          {card.members.map((m) => (
            <MemberRow
              key={m.id}
              m={m}
              now={now}
              busy={busy}
              onAction={(a) => onMemberAction(m, a)}
            />
          ))}
        </ul>
      )}
      {card.last && (
        <p className="ab-last" title={ta('lastStep')}>
          <span className="ui-sr-only">{ta('lastStep')}: </span>
          {card.last}
        </p>
      )}
      {card.approvals.length > 0 && (
        <ul className="ab-waits">
          {card.approvals.slice(0, SHOWN_APPROVALS).map((a) => (
            <ApprovalRow
              key={a.id}
              a={a}
              card={card}
              busy={busy}
              onDecide={(c) => onDecide(a, c)}
              onOpen={() => onAction('open')}
            />
          ))}
          {card.approvals.length > SHOWN_APPROVALS && (
            <li className="ab-dim">
              {ta('moreWaiting', { n: card.approvals.length - SHOWN_APPROVALS })}
            </li>
          )}
        </ul>
      )}
      {card.error && card.state === 'failed' && (
        <p className="ab-error" role="note">
          {card.error}
        </p>
      )}
      {(actions.length > 0 || card.members || listen) && (
        <div
          className="ab-actions"
          role="group"
          aria-label={ta('actionsOf', { title: card.title })}
        >
          {card.members && (
            <Button
              size="sm"
              variant={card.state === 'review' ? 'primary' : 'secondary'}
              disabled={busy}
              start={<Icon name="columns" size={12} />}
              onClick={onCompare}
            >
              {ta('compare')}
            </Button>
          )}
          {actions.map((a) => (
            <Button
              key={a}
              size="sm"
              variant={a === 'merge' ? 'primary' : a === 'stop' ? 'danger' : 'secondary'}
              disabled={busy}
              start={<Icon name={ACTION_ICON[a]} size={12} />}
              onClick={() => onAction(a)}
            >
              {ta(ACTION_LABEL[a])}
            </Button>
          ))}
          {listen && (
            <Button
              size="sm"
              variant="ghost"
              start={<Icon name="volume" size={12} />}
              onClick={() => openAudioSummary(listen)}
            >
              {tsum('cardListen')}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

/** 1.3a: one run (one model) of a best-of-N card, with its own chat, diff and merge. */
function MemberRow({
  m,
  now,
  busy,
  onAction,
}: {
  m: BoardCard;
  now: number;
  busy: boolean;
  onAction: (a: CardAction) => void;
}) {
  const actions = cardActions(m).filter(
    (a): a is 'open' | 'diff' | 'merge' => a === 'open' || a === 'diff' || a === 'merge',
  );
  const model = m.model ?? '?';
  const state = m.note ? ta(`note_${m.note}`) : ta(`col_${m.state}`);
  return (
    <li className="ab-run" data-state={m.state}>
      <div className="ab-run-head">
        <span className="ab-dot" data-tone={COLUMN_TONE[m.state]} aria-hidden="true" />
        <span className="ab-run-model" title={m.branch}>
          {model}
        </span>
        <span className="ui-sr-only">{ta('runOf', { model, state })}</span>
        <span className="ab-dim" aria-hidden="true">
          {state}
        </span>
      </div>
      <div className="ab-run-meta ab-dim">
        <span>{fmtElapsed(cardElapsed(m, now))}</span>
        <span>{fmtUsd(m.usd)}</span>
        {m.files > 0 && (
          <span>
            {m.files === 1 ? ta('oneFile') : ta('files', { n: m.files })}
            {m.stats && (
              <>
                {' '}
                <span className="ab-add">+{m.stats.added}</span>{' '}
                <span className="ab-del">−{m.stats.removed}</span>
              </>
            )}
          </span>
        )}
      </div>
      {m.error && m.state === 'failed' && <p className="ab-error">{m.error}</p>}
      {actions.length > 0 && (
        <div className="ab-actions" role="group" aria-label={ta('actionsOf', { title: model })}>
          {actions.map((a) => (
            <Button
              key={a}
              size="sm"
              variant={a === 'merge' ? 'primary' : 'secondary'}
              disabled={busy}
              start={<Icon name={ACTION_ICON[a]} size={12} />}
              onClick={() => onAction(a)}
            >
              {ta(ACTION_LABEL[a])}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}
