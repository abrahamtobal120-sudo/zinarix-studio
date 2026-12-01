/**
 * Fase 1.1a: the data model of the "Agentes" board. Every agent the user has running (chats
 * in tabs, background tasks of tasks.ts, the subagents a chat launched, scheduled
 * automations and, in Fase 9, cloud agents) becomes a card in one of six columns. Pure: no
 * Electron, no I/O. The adapters take plain shapes (structural types), so main and the
 * renderer can feed them what they have without importing each other.
 */

import { taskTitle, type TaskState, type TaskView } from './tasks.js';
import type { AutoRun, AutoTask } from './automations.js';
import { alwaysAsks } from './approvalPolicy.js';

// ---------------- States and transitions ----------------

/** The columns of the board, in the order they are shown. */
export type BoardState = 'queued' | 'working' | 'waiting' | 'review' | 'done' | 'failed';

export const BOARD_STATES: readonly BoardState[] = [
  'queued', // En cola
  'working', // Trabajando
  'waiting', // Esperando permiso
  'review', // Listo para revisar
  'done', // Terminado
  'failed', // Falló
];

/** Where a card may go from each column. Every column can be left (follow-ups, re-runs). */
const NEXT: Record<BoardState, readonly BoardState[]> = {
  // Starts (and may ask for approval before the next snapshot), is cancelled / fails before
  // starting, or (a paused task, which waits here) is finished by the user: ready to review.
  queued: ['working', 'waiting', 'review', 'done', 'failed'],
  // queued: paused (limit reached) or interrupted, waiting to be resumed.
  working: ['waiting', 'review', 'done', 'failed', 'queued'],
  waiting: ['working', 'review', 'done', 'failed', 'queued'],
  // Reviewed (merged, kept, discarded), or a follow-up message makes it work again.
  review: ['done', 'working', 'queued', 'failed'],
  done: ['working', 'queued'],
  failed: ['working', 'queued', 'done'],
};

/**
 * Main sends snapshots, so "works again and asks for approval" may arrive as one jump: a
 * card that may go to "working" may also go straight to "waiting".
 */
export function canMove(from: BoardState, to: BoardState): boolean {
  if (from === to || NEXT[from].includes(to)) return true;
  return to === 'waiting' && NEXT[from].includes('working');
}

/** Changes a card's column, refusing jumps that make no sense (a bug, not the user). */
export function moveCard<C extends { state: BoardState }>(card: C, to: BoardState): C {
  if (!canMove(card.state, to)) throw new Error(`tablero: ${card.state} → ${to} no permitido`);
  return card.state === to ? card : { ...card, state: to };
}

/** Columns whose agent is alive (it holds a model, a slot or the user's attention). */
export const LIVE_STATES: readonly BoardState[] = ['queued', 'working', 'waiting'];
export function isLive(state: BoardState): boolean {
  return LIVE_STATES.includes(state);
}

// ---------------- The card ----------------

export type CardKind = 'chat' | 'task' | 'subagent' | 'automation' | 'cloud';

/** Why a card sits where it does, when the column alone does not say it. */
export type CardNote =
  | 'paused' // reached its cost / time limit, or the user paused it
  | 'interrupted' // the app closed while it worked
  | 'cancelled' // the user stopped it
  | 'scheduled' // an automation waiting for its next run
  | 'merged'
  | 'kept'
  | 'discarded';

export interface BoardApproval {
  /** Id of the tool call (what the approval answers). */
  id: string;
  /** Tool name. */
  name: string;
  /** What it is about: the command, the file… */
  detail: string;
  /** 1.1d: approved one at a time, no "Siempre" (approvalPolicy.alwaysAsks, high risk…). */
  noAlways?: boolean;
  /** Actions beyond the project: how risky, and what to know before approving. */
  risk?: 'medium' | 'high';
  warning?: string;
  /** 1.3a: on a "best of N" card, the card of the run that waits (main answers it there). */
  owner?: string;
}

/** What the agent sends with an approval (the fields of ToolPreview the board uses). */
export interface ApprovalPreview {
  noAlways?: boolean;
  risk?: 'medium' | 'high';
  warning?: string;
}

/**
 * 1.1d: one pending approval as the board shows it. The same rule as the chat's card:
 * "Siempre" is not offered when the agent said so (noAlways) or when approvalPolicy says the
 * action asks every time (mail, git push, Vercel changes, SQL that writes…), even if the
 * preview did not carry the flag.
 */
export function boardApproval(
  id: string,
  name: string,
  args: Record<string, unknown> = {},
  preview?: ApprovalPreview,
  detail = describeStep(name, args),
): BoardApproval {
  const noAlways = Boolean(preview?.noAlways) || alwaysAsks(name, args) || name === 'ask_user';
  return {
    id,
    name,
    detail,
    ...(noAlways ? { noAlways: true } : {}),
    ...(preview?.risk ? { risk: preview.risk } : {}),
    ...(preview?.warning ? { warning: short(preview.warning, 300) } : {}),
  };
}

export type ApprovalChoice = 'approve' | 'always' | 'deny';

/**
 * The answers the board offers for one approval. ask_user questions need a written answer:
 * none here (they are answered in their chat or in Tareas).
 */
export function approvalChoices(a: Pick<BoardApproval, 'name' | 'noAlways'>): ApprovalChoice[] {
  if (a.name === 'ask_user') return [];
  return a.noAlways ? ['approve', 'deny'] : ['approve', 'always', 'deny'];
}

export interface BoardCard {
  /** `${kind}:${sourceId}`: unique on the board. */
  id: string;
  kind: CardKind;
  /** Id in its own source (chat tab id, task id, tool call id, automation id). */
  sourceId: string;
  title: string;
  state: BoardState;
  note?: CardNote;
  /** provider/model. */
  model?: string;
  /** Git branch (tasks) and the worktree folder it works in. */
  branch?: string;
  worktree?: string;
  /** Project folder (absolute): the board filters by it. */
  folder?: string;
  /** Window the agent lives in (chats and their subagents). */
  windowId?: number;
  /** Conversation to open with "Abrir chat". */
  conversationId?: string;
  /** 4.4a: an external agent's ACP session ("Abrir" shows it). */
  acp?: string;
  /** Card that launched this one (a subagent's chat). */
  parent?: string;
  createdAt: number;
  /** When the current run started (undefined while it is not running). */
  startedAt?: number;
  /** Time worked before the current run (ms). */
  workedMs: number;
  /** Last activity: the board sorts by it. */
  updatedAt: number;
  /** Money spent so far; null = unknown (a model without prices). */
  usd: number | null;
  /** Last step it took ("$ pnpm test", "edit_file src/a.ts"…). */
  last?: string;
  error?: string;
  /** Actions waiting for the user's approval. */
  approvals: BoardApproval[];
  /** Files it changed (for "Ver diff" and to tell "review" from "done"). */
  files: number;
  /** +/− lines when known (tasks). */
  stats?: { files: number; added: number; removed: number };
  /** 1.3a: "Resolver con varios modelos": the runs of the group (one task card per model). */
  members?: BoardCard[];
}

export function cardId(kind: CardKind, sourceId: string): string {
  return `${kind}:${sourceId}`;
}

/** Time worked: what was before plus the current run. */
export function cardElapsed(card: Pick<BoardCard, 'workedMs' | 'startedAt'>, now: number): number {
  return card.workedMs + (card.startedAt ? Math.max(0, now - card.startedAt) : 0);
}

/** The buttons a card shows (1.1c draws them, 1.1d wires "approve"). */
export type CardAction = 'approve' | 'pause' | 'resume' | 'stop' | 'open' | 'diff' | 'merge';

export function cardActions(card: BoardCard): CardAction[] {
  const out: CardAction[] = [];
  const live = isLive(card.state);
  if (card.approvals.length) out.push('approve');
  // A best-of-N card: pause, resume and stop reach every run; each run has its own
  // chat, diff and merge (the card lists them).
  if (card.members) {
    if (card.members.some((m) => m.state === 'working' || m.state === 'waiting')) out.push('pause');
    if (card.members.some((m) => m.note === 'paused' || m.note === 'interrupted'))
      out.push('resume');
    if (card.members.some((m) => isLive(m.state))) out.push('stop');
    return out;
  }
  switch (card.kind) {
    case 'task':
      if (card.state === 'working' || card.state === 'waiting') out.push('pause');
      if (card.note === 'paused' || card.note === 'interrupted') out.push('resume');
      if (live) out.push('stop');
      break;
    case 'chat':
    case 'subagent':
    case 'cloud':
      if (card.state === 'working' || card.state === 'waiting') out.push('stop');
      break;
    case 'automation':
      if (card.state === 'working') out.push('stop');
      break;
  }
  if (card.conversationId || card.acp) out.push('open');
  const closed = card.note === 'merged' || card.note === 'discarded';
  if (card.files > 0 && !closed && card.kind !== 'automation') out.push('diff');
  if (card.kind === 'task' && card.state === 'review') out.push('merge');
  return out;
}

// ---------------- Steps ----------------

const STEP_MAX = 120;

function short(s: string, max = STEP_MAX): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** A tool call as one line for the card: the command, the file, the page… */
export function describeStep(name: string, args: Record<string, unknown> = {}): string {
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  if (name === 'run_command') return short(`$ ${str('command')}`);
  if (name === 'task' || name === 'delegate_to_ai')
    return short(
      `${name} ${str('subagent') || str('model')}: ${str('description') || str('task') || str('prompt')}`,
    );
  const target =
    str('path') || str('file') || str('url') || str('query') || str('pattern') || str('target');
  return short(target ? `${name} ${target}` : name);
}

// ---------------- Live updates from agent events ----------------

/**
 * The events of a run that move a card (structural: the same shapes as `AgentEvent` in
 * api.ts, without importing it).
 */
export type BoardEvent =
  | { type: 'start'; provider: string; model: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | {
      type: 'tool_approval';
      id: string;
      name: string;
      args: Record<string, unknown>;
      preview?: ApprovalPreview;
    }
  | { type: 'tool_result'; id: string; ok: boolean; summary: string }
  | { type: 'cost'; usd: number | null }
  | { type: 'file_changed'; path: string }
  | { type: 'done'; stopReason: string }
  | { type: 'error'; message: string; code: string }
  | { type: string };

function addUsd(a: number | null, b: number | null | undefined): number | null {
  if (b == null) return a;
  return (a ?? 0) + b;
}

/** Ends the current run: its time goes to workedMs. */
function stopClock(card: BoardCard, now: number): BoardCard {
  return { ...card, workedMs: cardElapsed(card, now), startedAt: undefined, approvals: [] };
}

/**
 * Applies one event of the agent to its card and returns the new card (the old one is not
 * changed). Unknown events only touch nothing.
 */
export function applyEvent(card: BoardCard, ev: BoardEvent, now: number): BoardCard {
  switch (ev.type) {
    case 'start': {
      const e = ev as Extract<BoardEvent, { type: 'start' }>;
      const running = card.state === 'working' || card.state === 'waiting';
      return {
        ...moveCard(card, running ? card.state : 'working'),
        model: `${e.provider}/${e.model}`,
        startedAt: card.startedAt ?? now,
        note: undefined,
        error: undefined,
        updatedAt: now,
      };
    }
    case 'tool_call': {
      const e = ev as Extract<BoardEvent, { type: 'tool_call' }>;
      return { ...card, last: describeStep(e.name, e.args), updatedAt: now };
    }
    case 'tool_approval': {
      const e = ev as Extract<BoardEvent, { type: 'tool_approval' }>;
      if (card.approvals.some((a) => a.id === e.id)) return card;
      const approvals = [...card.approvals, boardApproval(e.id, e.name, e.args, e.preview)];
      return { ...moveCard(card, 'waiting'), approvals, updatedAt: now };
    }
    case 'tool_result': {
      const e = ev as Extract<BoardEvent, { type: 'tool_result' }>;
      const approvals = card.approvals.filter((a) => a.id !== e.id);
      const next = card.state === 'waiting' && !approvals.length ? moveCard(card, 'working') : card;
      return { ...next, approvals, updatedAt: now };
    }
    case 'cost': {
      const e = ev as Extract<BoardEvent, { type: 'cost' }>;
      return { ...card, usd: addUsd(card.usd, e.usd), updatedAt: now };
    }
    case 'file_changed':
      return { ...card, files: card.files + 1, updatedAt: now };
    case 'done': {
      const e = ev as Extract<BoardEvent, { type: 'done' }>;
      const stopped = e.stopReason === 'aborted';
      const to: BoardState = stopped ? 'done' : card.files > 0 ? 'review' : 'done';
      return {
        ...moveCard(stopClock(card, now), to),
        note: stopped ? 'cancelled' : undefined,
        updatedAt: now,
      };
    }
    case 'error': {
      const e = ev as Extract<BoardEvent, { type: 'error' }>;
      if (e.code === 'aborted')
        return { ...moveCard(stopClock(card, now), 'done'), note: 'cancelled', updatedAt: now };
      return {
        ...moveCard(stopClock(card, now), 'failed'),
        error: short(e.message, 300),
        updatedAt: now,
      };
    }
    default:
      return card;
  }
}

/** A new card with nothing done yet. */
export function newCard(
  kind: CardKind,
  sourceId: string,
  title: string,
  now: number,
  over: Partial<BoardCard> = {},
): BoardCard {
  return {
    id: cardId(kind, sourceId),
    kind,
    sourceId,
    title: short(title, 80) || '—',
    state: 'queued',
    createdAt: now,
    updatedAt: now,
    workedMs: 0,
    usd: null,
    approvals: [],
    files: 0,
    ...over,
  };
}

// ---------------- Adapters ----------------

/** Where each state of a background task (tasks.ts) sits on the board. */
export function taskBoardState(t: Pick<TaskView, 'state' | 'closed' | 'stats' | 'pending'>): {
  state: BoardState;
  note?: CardNote;
} {
  const s: TaskState = t.state;
  switch (s) {
    case 'queued':
      return { state: 'queued' };
    case 'preparing':
    case 'working':
      return { state: t.pending.length ? 'waiting' : 'working' };
    case 'waiting':
      return { state: 'waiting' };
    case 'paused':
      return { state: 'queued', note: 'paused' };
    case 'interrupted':
      return { state: 'queued', note: 'interrupted' };
    case 'done':
      if (t.closed) return { state: 'done', note: t.closed };
      // Nothing changed: nothing to review.
      if (t.stats && t.stats.files === 0) return { state: 'done' };
      return { state: 'review' };
    case 'failed':
      return { state: 'failed', note: t.closed };
    case 'cancelled':
      return { state: 'done', note: t.closed === 'merged' ? 'merged' : 'cancelled' };
  }
}

export function fromTask(t: TaskView): BoardCard {
  const { state, note } = taskBoardState(t);
  return {
    id: cardId('task', t.id),
    kind: 'task',
    sourceId: t.id,
    title: t.title,
    state,
    note,
    model: t.model,
    branch: t.branch,
    worktree: t.closed ? undefined : t.path,
    folder: t.repo,
    conversationId: t.conversationId,
    createdAt: t.createdAt,
    startedAt: t.startedAt,
    // tasks.ts already sums the finished runs in workedMs.
    workedMs: t.workedMs,
    updatedAt: Math.max(t.createdAt, t.endedAt ?? 0, t.startedAt ?? 0),
    usd: t.usd,
    last: t.last,
    error: t.error,
    approvals: t.pending.map((p) => ({
      id: p.id,
      name: p.name,
      detail: p.detail,
      ...(p.noAlways || p.name === 'ask_user' ? { noAlways: true } : {}),
      ...(p.risk ? { risk: p.risk } : {}),
      ...(p.warning ? { warning: p.warning } : {}),
    })),
    files: t.stats?.files ?? 0,
    stats: t.stats,
  };
}

/** 1.3a: where a best-of-N card sits: the most urgent of its runs. */
export function groupState(members: readonly Pick<BoardCard, 'state' | 'note'>[]): {
  state: BoardState;
  note?: CardNote;
} {
  const has = (s: BoardState) => members.some((m) => m.state === s);
  if (has('waiting')) return { state: 'waiting' };
  if (has('working')) return { state: 'working' };
  if (has('queued')) {
    // Only paused / interrupted runs left (nothing plainly queued): "Reanudar" shows.
    const plain = members.some((m) => m.state === 'queued' && !m.note);
    const held = members.find((m) => m.state === 'queued' && m.note)?.note;
    return plain || !held ? { state: 'queued' } : { state: 'queued', note: held };
  }
  if (has('review')) return { state: 'review' };
  if (members.every((m) => m.state === 'failed')) return { state: 'failed' };
  return { state: 'done' };
}

/**
 * 1.3a: the runs of one "Resolver con varios modelos" as ONE card. Its clock is the run that
 * has worked longest (they run side by side), its cost the sum, its approvals those of every
 * run (each says which run it belongs to). `members` keeps the run cards in order.
 */
export function fromTaskGroup(tasks: readonly TaskView[], now: number): BoardCard | null {
  const runs = tasks
    .filter((t) => t.bestOf)
    .slice()
    .sort((a, b) => a.bestOf!.index - b.bestOf!.index);
  const first = runs[0];
  if (!first) return null;
  const members = runs.map(fromTask);
  const { state, note } = groupState(members);
  const longest = members.reduce((a, b) => (cardElapsed(b, now) > cardElapsed(a, now) ? b : a));
  const models = members.map((m) => m.model ?? '?');
  const title = taskTitle(first.prompt);
  return {
    id: cardId('task', `bon:${first.bestOf!.group}`),
    kind: 'task',
    sourceId: first.bestOf!.group,
    title,
    state,
    note,
    model: models.join(' · '),
    folder: first.repo,
    createdAt: Math.min(...members.map((m) => m.createdAt)),
    startedAt: longest.startedAt,
    workedMs: longest.workedMs,
    updatedAt: Math.max(...members.map((m) => m.updatedAt)),
    usd: members.reduce<number | null>((sum, m) => addUsd(sum, m.usd), null),
    last: [...members].sort((a, b) => b.updatedAt - a.updatedAt).find((m) => m.last)?.last,
    // Each run shows its own error in its row.
    approvals: members.flatMap((m) =>
      m.approvals.map((a) => ({ ...a, owner: m.id, detail: `${m.model ?? ''} · ${a.detail}` })),
    ),
    files: Math.max(0, ...members.map((m) => m.files)),
    members,
  };
}

/** What the board needs of a chat tab (renderer store's ChatTab plus what main tracks). */
export interface ChatLike {
  id: string;
  title: string;
  conversationId?: string;
  model: string | null;
  /** 'ask' chats only answer: they are on the board too, but never change files. */
  mode?: string;
  folder?: string;
  windowId?: number;
  busy: boolean;
  waiting: boolean;
  /** Finished while the user looked elsewhere: its answer is new. */
  unread: boolean;
  queued?: readonly string[];
  /** Filled by main from the chat's events (1.1b); optional here. */
  startedAt?: number;
  workedMs?: number;
  updatedAt?: number;
  usd?: number | null;
  last?: string;
  error?: string;
  files?: number;
  approvals?: readonly BoardApproval[];
}

/**
 * A chat tab as a card, or null for one that never did anything (an empty new chat is not
 * an agent).
 */
export function fromChat(c: ChatLike, now: number): BoardCard | null {
  const started = c.busy || !!c.conversationId || (c.queued?.length ?? 0) > 0;
  if (!started) return null;
  const files = c.files ?? 0;
  let state: BoardState;
  if (c.busy) state = c.waiting || c.approvals?.length ? 'waiting' : 'working';
  else if (c.queued?.length) state = 'queued';
  else if (c.error) state = 'failed';
  // A finished answer the user has not seen yet is ready to review; once seen, done.
  else state = c.unread ? 'review' : 'done';
  return {
    id: cardId('chat', c.id),
    kind: 'chat',
    sourceId: c.id,
    title: short(c.title, 80) || 'Chat',
    state,
    model: c.model ?? undefined,
    folder: c.folder,
    windowId: c.windowId,
    conversationId: c.conversationId,
    createdAt: c.updatedAt ?? now,
    startedAt: c.busy ? (c.startedAt ?? now) : undefined,
    workedMs: c.workedMs ?? 0,
    updatedAt: c.updatedAt ?? now,
    usd: c.usd ?? null,
    last: c.last,
    error: c.error,
    approvals: c.busy ? [...(c.approvals ?? [])] : [],
    files,
  };
}

/**
 * A subagent run launched by a chat's `task` tool. The parent's events carry it: the call
 * `task` itself, and its inner calls with ids `${callId}>${innerId}` (see Agent.runSubagent).
 */
export interface SubagentRun {
  /** Id of the parent's `task` tool call. */
  callId: string;
  /** Card id of the chat (or task) that launched it. */
  parent: string;
  name: string;
  prompt: string;
  model?: string;
  folder?: string;
  windowId?: number;
  conversationId?: string;
  startedAt: number;
  endedAt?: number;
  /** undefined while it runs. */
  ok?: boolean;
  cancelled?: boolean;
  summary?: string;
  last?: string;
  approvals: BoardApproval[];
  files: number;
}

export function fromSubagent(r: SubagentRun, now: number): BoardCard {
  const running = r.ok === undefined && !r.cancelled;
  const state: BoardState = running
    ? r.approvals.length
      ? 'waiting'
      : 'working'
    : r.cancelled
      ? 'done'
      : r.ok
        ? r.files > 0
          ? 'review'
          : 'done'
        : 'failed';
  return {
    id: cardId('subagent', r.callId),
    kind: 'subagent',
    sourceId: r.callId,
    title: short(`🧩 ${r.name}: ${r.prompt}`, 80),
    state,
    note: r.cancelled ? 'cancelled' : undefined,
    model: r.model,
    folder: r.folder,
    windowId: r.windowId,
    conversationId: r.conversationId,
    parent: r.parent,
    createdAt: r.startedAt,
    startedAt: running ? r.startedAt : undefined,
    workedMs: running ? 0 : Math.max(0, (r.endedAt ?? now) - r.startedAt),
    updatedAt: r.endedAt ?? now,
    // Its cost is counted in the parent chat's.
    usd: null,
    last: r.last,
    error: !running && !r.ok && !r.cancelled ? r.summary : undefined,
    approvals: running ? r.approvals : [],
    files: r.files,
  };
}

/**
 * Keeps the subagent runs of one parent up to date from the parent's events. Returns the new
 * list (the old one is not changed); events that are not about subagents leave it as is.
 */
export function trackSubagents(
  runs: readonly SubagentRun[],
  ev: BoardEvent,
  parent: Pick<SubagentRun, 'parent' | 'folder' | 'windowId' | 'conversationId' | 'model'>,
  now: number,
): SubagentRun[] {
  const id = 'id' in ev && typeof ev.id === 'string' ? ev.id : '';
  if (ev.type === 'tool_call' && (ev as { name: string }).name === 'task' && !id.includes('>')) {
    const args = (ev as { args: Record<string, unknown> }).args ?? {};
    const name = String(args.subagent ?? args.subagent_type ?? 'subagente');
    const prompt = String(args.description ?? args.prompt ?? '');
    if (runs.some((r) => r.callId === id)) return [...runs];
    return [
      ...runs,
      { ...parent, callId: id, name, prompt, startedAt: now, approvals: [], files: 0 },
    ];
  }
  // Inner calls: "<callId>><innerId>" (one level: subagents cannot launch subagents).
  const sep = id.indexOf('>');
  const owner = sep > 0 ? id.slice(0, sep) : id;
  const i = runs.findIndex((r) => r.callId === owner);
  if (i < 0) {
    // file_changed has no id: it belongs to the subagent that is running, if any.
    if (ev.type !== 'file_changed') return [...runs];
    const j = runs.findIndex((r) => r.ok === undefined && !r.cancelled);
    if (j < 0) return [...runs];
    const out = [...runs];
    out[j] = { ...runs[j]!, files: runs[j]!.files + 1 };
    return out;
  }
  const r = runs[i]!;
  let next: SubagentRun = r;
  if (sep > 0) {
    if (ev.type === 'tool_call') {
      const e = ev as Extract<BoardEvent, { type: 'tool_call' }>;
      next = { ...r, last: describeStep(e.name, e.args) };
    } else if (ev.type === 'tool_approval') {
      const e = ev as Extract<BoardEvent, { type: 'tool_approval' }>;
      if (!r.approvals.some((a) => a.id === id))
        next = {
          ...r,
          approvals: [...r.approvals, boardApproval(id, e.name, e.args, e.preview)],
        };
    } else if (ev.type === 'tool_result') {
      next = { ...r, approvals: r.approvals.filter((a) => a.id !== id) };
    }
  } else if (ev.type === 'tool_result') {
    const e = ev as Extract<BoardEvent, { type: 'tool_result' }>;
    const cancelled = !e.ok && /cancel/i.test(e.summary);
    next = {
      ...r,
      ok: cancelled ? undefined : e.ok,
      cancelled: cancelled || undefined,
      summary: e.summary,
      endedAt: now,
      approvals: [],
    };
  }
  const out = [...runs];
  out[i] = next;
  return out;
}

/** The parent stopped (done, error, cancelled): its subagents that still ran stop too. */
export function endSubagents(runs: readonly SubagentRun[], now: number): SubagentRun[] {
  return runs.map((r) =>
    r.ok === undefined && !r.cancelled ? { ...r, cancelled: true, endedAt: now, approvals: [] } : r,
  );
}

/**
 * A scheduled automation (one card per automation, showing its latest run). Disabled
 * automations that never ran are left out.
 */
export function fromAutomation(
  t: AutoTask,
  runs: readonly AutoRun[],
  running: readonly string[],
  now: number,
): BoardCard | null {
  const mine = runs.filter((r) => r.task === t.id).sort((a, b) => b.startedAt - a.startedAt);
  const lastRun = mine[0];
  const isRunning = running.includes(t.id) || lastRun?.state === 'running';
  if (!lastRun && !isRunning && !t.enabled) return null;
  let state: BoardState;
  let note: CardNote | undefined;
  if (isRunning) state = 'working';
  else if (!lastRun) {
    state = 'queued';
    note = 'scheduled';
  } else if (lastRun.state === 'failed') state = 'failed';
  else state = 'done';
  // An enabled automation that already ran waits for its next run.
  if (!isRunning && lastRun && t.enabled && t.nextRun && lastRun.state === 'ok') note = 'scheduled';
  const usd = mine.reduce<number | null>((sum, r) => addUsd(sum, r.usd), null);
  const worked = mine
    .filter((r) => r.endedAt)
    .reduce((sum, r) => sum + Math.max(0, r.endedAt! - r.startedAt), 0);
  return {
    id: cardId('automation', t.id),
    kind: 'automation',
    sourceId: t.id,
    title: short(t.name, 80) || 'Automatización',
    state,
    note,
    model: lastRun?.model ?? t.model,
    folder: t.folder,
    conversationId: lastRun?.conversationId,
    createdAt: t.createdAt,
    startedAt: isRunning ? (lastRun?.state === 'running' ? lastRun.startedAt : now) : undefined,
    workedMs: worked,
    updatedAt: Math.max(t.createdAt, lastRun?.endedAt ?? lastRun?.startedAt ?? 0),
    usd,
    last: lastRun?.state === 'ok' ? short(lastRun.text) || undefined : undefined,
    error: lastRun?.state === 'failed' ? lastRun.error : undefined,
    approvals: [],
    files: 0,
  };
}

// ---------------- The board ----------------

export interface BoardFilter {
  /** Only agents of this project folder (absolute). */
  folder?: string;
  /** Only agents of this window. Cards without a window (tasks, automations) stay. */
  windowId?: number;
  /** Only these kinds. */
  kinds?: readonly CardKind[];
}

function normFolder(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '');
  // Windows paths are not case sensitive.
  return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
}

/** True when the card belongs to the filter's project (the folder itself or inside it). */
export function inFolder(card: Pick<BoardCard, 'folder'>, folder: string): boolean {
  if (!card.folder) return false;
  const f = normFolder(folder);
  const c = normFolder(card.folder);
  return c === f || c.startsWith(`${f}/`);
}

export function filterCards(cards: readonly BoardCard[], f: BoardFilter = {}): BoardCard[] {
  return cards.filter(
    (c) =>
      (!f.folder || inFolder(c, f.folder)) &&
      (f.windowId === undefined || c.windowId === undefined || c.windowId === f.windowId) &&
      (!f.kinds || f.kinds.includes(c.kind)),
  );
}

export interface BoardView {
  columns: { state: BoardState; cards: BoardCard[] }[];
  /** Actions waiting for approval on the board (the status bar counter, 1.1d). */
  pendingApprovals: number;
  /** Agents alive (queued, working, waiting). */
  live: number;
  /** Money spent by the cards shown; null when none has a known cost. */
  usd: number | null;
}

/**
 * The board: cards by column. Inside a column the newest activity goes first, except in
 * "Esperando permiso", where the one waiting longest comes first (it is the most urgent).
 * Subagents follow their parent's filter: a subagent whose parent is filtered out goes too.
 */
export function buildBoard(cards: readonly BoardCard[], f: BoardFilter = {}): BoardView {
  const shown = filterCards(cards, f);
  const ids = new Set(shown.map((c) => c.id));
  const all = new Set(cards.map((c) => c.id));
  const kept = shown.filter((c) => !c.parent || !all.has(c.parent) || ids.has(c.parent));
  const columns = BOARD_STATES.map((state) => ({
    state,
    cards: kept
      .filter((c) => c.state === state)
      .sort((a, b) =>
        state === 'waiting' ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt,
      ),
  }));
  return {
    columns,
    pendingApprovals: kept.reduce((n, c) => n + c.approvals.length, 0),
    live: kept.filter((c) => isLive(c.state)).length,
    usd: kept.reduce<number | null>((sum, c) => addUsd(sum, c.usd), null),
  };
}

/** Puts every source together: the cards of the board, without duplicates. */
export function collectCards(src: {
  tasks?: readonly TaskView[];
  chats?: readonly ChatLike[];
  subagents?: readonly SubagentRun[];
  automations?: {
    tasks: readonly AutoTask[];
    runs: readonly AutoRun[];
    running: readonly string[];
  };
  cloud?: readonly BoardCard[];
  now: number;
}): BoardCard[] {
  const out = new Map<string, BoardCard>();
  const add = (c: BoardCard | null) => {
    if (c) out.set(c.id, c);
  };
  // 1.3a: the runs of one "best of N" go together in one card.
  const groups = new Map<string, TaskView[]>();
  for (const t of src.tasks ?? []) {
    if (!t.bestOf) {
      add(fromTask(t));
      continue;
    }
    const g = groups.get(t.bestOf.group);
    if (g) g.push(t);
    else groups.set(t.bestOf.group, [t]);
  }
  for (const g of groups.values()) add(fromTaskGroup(g, src.now));
  for (const c of src.chats ?? []) add(fromChat(c, src.now));
  for (const r of src.subagents ?? []) add(fromSubagent(r, src.now));
  const a = src.automations;
  if (a) for (const t of a.tasks) add(fromAutomation(t, a.runs, a.running, src.now));
  for (const c of src.cloud ?? []) add(c.kind === 'cloud' ? c : null);
  // A task's conversation is shown by the task card, not again as a chat.
  const taskConvs = new Set(
    [...out.values()]
      .flatMap((c) => [c, ...(c.members ?? [])])
      .filter((c) => c.kind === 'task' && c.conversationId)
      .map((c) => c.conversationId),
  );
  for (const c of [...out.values()])
    if (c.kind === 'chat' && c.conversationId && taskConvs.has(c.conversationId)) out.delete(c.id);
  return [...out.values()];
}

// ---------------- Formatting ----------------

/** 45 s, 3 min, 1 h 05 min. */
export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** $0.004, $0.12, $3.40; "—" when unknown. */
export function fmtUsd(usd: number | null): string {
  if (usd == null) return '—';
  if (usd > 0 && usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
