/**
 * Fase 1.1b: the single source of the "Agentes" board, in main. It puts together what
 * tasks.ts (background tasks), automations.ts (scheduled runs) and the chats of every window
 * (each `ai:chat` request and the subagents it launches) are doing, as the cards of
 * shared/agentsBoard.ts, and sends the actions of the board (pause, resume, stop, approve)
 * to the source that owns each card. No Electron here: main.ts feeds it and wires the IPC,
 * tests feed it simulated events.
 */

import {
  applyEvent,
  approvalChoices,
  buildBoard,
  cardElapsed,
  cardId,
  collectCards,
  endSubagents,
  isLive,
  moveCard,
  newCard,
  trackSubagents,
  type BoardCard,
  type BoardEvent,
  type BoardFilter,
  type BoardView,
  type SubagentRun,
} from '../shared/agentsBoard.js';
import type { AutomationsStatus } from '../shared/automations.js';
import type { TasksStatusView } from '../shared/tasks.js';

export type BoardDecision = 'approve' | 'deny' | 'always';

/** What the board can do on each source (main passes the real services; tests fake them). */
export interface BoardControls {
  tasks?: {
    pause(id: string): void;
    resume(id: string): void;
    cancel(id: string): void;
    decide(id: string, toolCallId: string, decision: BoardDecision): void;
  };
  automations?: { cancel(id: string): void };
  chats?: {
    /** requestId: the tagged id main uses with AiService ("<window>:<id>"). */
    abort(requestId: string): void;
    decide(requestId: string, toolCallId: string, decision: BoardDecision): void;
  };
}

/** A chat request that starts (main's `ai:chat` handler). */
export interface ChatRunStart {
  windowId: number;
  /** Tagged request id (what AiService knows it by). */
  requestId: string;
  /** Chat tab of the window: every turn of one tab is the same card. */
  tab?: string;
  title?: string;
  /** The prompt (the title when the tab has none yet). */
  prompt?: string;
  folder?: string;
  conversationId?: string;
  model?: string;
  /** 'agent' | 'plan' | 'auto' | 'full'; undefined = plain chat. */
  mode?: string;
  /** 4.4a: the ACP session of an external agent (its card opens that session). */
  acp?: string;
}

export interface BoardSnapshot {
  cards: BoardCard[];
  view: BoardView;
  now: number;
}

export interface AgentsBoardOptions {
  controls: BoardControls;
  /** The cards changed (throttled): main sends them to the windows that watch the board. */
  onChange?: (cards: BoardCard[]) => void;
  /** 0 = call onChange right away (tests). Default 150 ms. */
  throttleMs?: number;
  now?: () => number;
}

interface ChatEntry {
  card: BoardCard;
  /** Request in progress (undefined between turns). */
  requestId?: string;
  /** Distinct files changed by the chat (file_changed may repeat a path). */
  paths: Set<string>;
  /** Files changed by the current turn (a turn that changed nothing is not to review). */
  turnFiles: number;
  /**
   * The board stopped this turn. A turn stopped while it waits for approval ends without an
   * "aborted" error (the pending call is denied and the turn closes), so the hub marks it.
   */
  stopped?: boolean;
  subagents: SubagentRun[];
}

/** Finished subagents kept per chat (the board shows the recent ones). */
const MAX_SUBAGENTS = 20;
/** Chat cards kept at most (the oldest finished ones go first). */
const MAX_CHATS = 200;

export class AgentsBoardHub {
  private tasks: TasksStatusView | undefined;
  private automations: AutomationsStatus | undefined;
  private readonly chats = new Map<string, ChatEntry>();
  /** Tagged request id → chat card id. */
  private readonly requests = new Map<string, string>();
  /** Cards the user removed from the board ("Quitar" on a finished card). */
  private readonly dismissed = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly now: () => number;

  constructor(private readonly o: AgentsBoardOptions) {
    this.now = o.now ?? Date.now;
  }

  // ---------------- Feeding ----------------

  setTasks(status: TasksStatusView): void {
    this.tasks = status;
    this.changed();
  }

  setAutomations(status: AutomationsStatus): void {
    this.automations = status;
    this.changed();
  }

  /** A chat request starts. Returns the id of its card. */
  chatStarted(r: ChatRunStart): string {
    const now = this.now();
    const id = cardId('chat', `${r.windowId}:${r.tab ?? r.requestId}`);
    const prev = this.chats.get(id);
    // A new turn of a tab whose last one is still marked as running (its end was lost):
    // that one is over.
    if (prev?.requestId) this.requests.delete(prev.requestId);
    const title = (r.title || r.prompt || '').split('\n')[0]!.trim() || 'Chat';
    const base =
      prev?.card ??
      newCard('chat', `${r.windowId}:${r.tab ?? r.requestId}`, title, now, {
        windowId: r.windowId,
      });
    const card: BoardCard = {
      ...moveCard({ ...base, workedMs: prev ? cardElapsed(base, now) : 0 }, 'working'),
      title: r.title ? newCard('chat', '', r.title, now).title : base.title,
      folder: r.folder ?? base.folder,
      conversationId: r.conversationId ?? base.conversationId,
      model: r.model ?? base.model,
      ...(r.acp ? { acp: r.acp } : {}),
      startedAt: now,
      updatedAt: now,
      approvals: [],
      note: undefined,
      error: undefined,
    };
    this.chats.set(id, {
      card,
      requestId: r.requestId,
      paths: prev?.paths ?? new Set(),
      turnFiles: 0,
      subagents: prev?.subagents ?? [],
    });
    this.requests.set(r.requestId, id);
    this.dismissed.delete(id);
    this.trimChats();
    this.changed();
    return id;
  }

  /**
   * One event of a chat request (the same ones its window gets). Text, reasoning and tool
   * output do not move the board: they are ignored here.
   */
  chatEvent(requestId: string, ev: BoardEvent & { id?: string; path?: string }): void {
    const id = this.requests.get(requestId);
    const e = id ? this.chats.get(id) : undefined;
    if (!id || !e) return;
    const now = this.now();
    const parent = {
      parent: id,
      folder: e.card.folder,
      windowId: e.card.windowId,
      conversationId: e.card.conversationId,
      model: e.card.model,
    };
    const subId = typeof ev.id === 'string' && ev.id.includes('>');
    let card = e.card;
    let subagents = e.subagents;
    switch (ev.type) {
      case 'conversation': {
        const cid = (ev as { id?: unknown }).id;
        if (typeof cid === 'string') card = { ...card, conversationId: cid };
        break;
      }
      case 'start': {
        const cid = (ev as { conversationId?: unknown }).conversationId;
        card = applyEvent(card, ev, now);
        if (typeof cid === 'string') card = { ...card, conversationId: cid };
        break;
      }
      case 'file_changed': {
        const p = typeof ev.path === 'string' ? ev.path : '';
        subagents = trackSubagents(subagents, ev, parent, now);
        e.turnFiles++;
        if (p && e.paths.has(p)) break;
        if (p) e.paths.add(p);
        card = applyEvent(card, ev, now);
        break;
      }
      case 'tool_call':
        // The last step of a subagent is also the chat's (it is what the chat waits on).
        card = applyEvent(card, ev, now);
        subagents = trackSubagents(subagents, ev, parent, now);
        break;
      case 'tool_approval':
      case 'tool_result':
        // A subagent's approval is shown (and counted) on the subagent's card only.
        if (!subId) card = applyEvent(card, ev, now);
        subagents = trackSubagents(subagents, ev, parent, now);
        break;
      case 'cost':
        card = applyEvent(card, ev, now);
        break;
      case 'done':
      case 'error':
        card = applyEvent(card, ev, now);
        if (card.state === 'review' && !e.turnFiles) card = moveCard(card, 'done');
        if (e.stopped) card = { ...moveCard(card, 'done'), note: 'cancelled', error: undefined };
        subagents = endSubagents(subagents, now);
        this.requests.delete(requestId);
        e.requestId = undefined;
        break;
      default:
        return;
    }
    e.card = card;
    e.subagents = subagents.slice(-MAX_SUBAGENTS);
    this.changed();
  }

  /**
   * The request ended (main's `finally`): when no done / error came (a crash, the window
   * went away), the card stops as done instead of working forever.
   */
  chatFinished(requestId: string): void {
    const id = this.requests.get(requestId);
    if (!id) return;
    this.chatEvent(requestId, { type: 'done', stopReason: 'end' });
  }

  /** A window closed: its chats leave the board (their requests were aborted). */
  closeWindow(windowId: number): void {
    let n = 0;
    for (const [id, e] of this.chats)
      if (e.card.windowId === windowId) {
        if (e.requestId) this.requests.delete(e.requestId);
        this.chats.delete(id);
        n++;
      }
    if (n) this.changed();
  }

  /** A chat tab was closed: its card (and its subagents) leave the board. */
  forgetChat(windowId: number, tab: string): void {
    const id = cardId('chat', `${windowId}:${tab}`);
    const e = this.chats.get(id);
    if (!e) return;
    if (e.requestId) this.requests.delete(e.requestId);
    this.chats.delete(id);
    this.changed();
  }

  // ---------------- Reading ----------------

  /** Every card of the board, without filter (the windows filter their own). */
  cards(): BoardCard[] {
    const now = this.now();
    const a = this.automations;
    const subagents = [...this.chats.values()].flatMap((e) => e.subagents);
    const cards = collectCards({
      tasks: this.tasks?.tasks,
      subagents,
      automations: a ? { tasks: a.tasks, runs: a.runs, running: a.running } : undefined,
      now,
    });
    // A task's conversation is shown by the task card, not again as a chat ("Abrir chat").
    const taskConvs = new Set(
      cards
        .flatMap((c) => [c, ...(c.members ?? [])])
        .filter((c) => c.kind === 'task' && c.conversationId)
        .map((c) => c.conversationId),
    );
    for (const e of this.chats.values())
      if (!e.card.conversationId || !taskConvs.has(e.card.conversationId)) cards.push(e.card);
    return cards.filter((c) => {
      const at = this.dismissed.get(c.id);
      // Dismissed until it moves again.
      return at === undefined || c.updatedAt > at;
    });
  }

  /** A card of the board, or one run of a best-of-N card (1.3a: each has its own buttons). */
  card(id: string): BoardCard | undefined {
    for (const c of this.cards()) {
      if (c.id === id) return c;
      const m = c.members?.find((x) => x.id === id);
      if (m) return m;
    }
    return undefined;
  }

  /** 1.1d: approvals waiting on the whole board (the status bar counter of every window). */
  pending(): number {
    return buildBoard(this.cards()).pendingApprovals;
  }

  snapshot(filter: BoardFilter = {}): BoardSnapshot {
    const all = this.cards();
    const view = buildBoard(all, filter);
    return { cards: view.columns.flatMap((c) => c.cards), view, now: this.now() };
  }

  // ---------------- Actions ----------------

  pause(id: string): void {
    const c = this.need(id);
    const k = this.o.controls.tasks;
    if (c.kind !== 'task' || !k)
      throw new Error('Solo las tareas en segundo plano se pueden pausar.');
    // 1.3a: a best-of-N card pauses every run that is working.
    if (c.members) {
      for (const m of c.members)
        if (m.state === 'working' || m.state === 'waiting') k.pause(m.sourceId);
      return;
    }
    k.pause(c.sourceId);
  }

  resume(id: string): void {
    const c = this.need(id);
    const k = this.o.controls.tasks;
    if (c.kind !== 'task' || !k)
      throw new Error('Solo las tareas en segundo plano se pueden reanudar.');
    if (c.members) {
      for (const m of c.members)
        if (m.note === 'paused' || m.note === 'interrupted') k.resume(m.sourceId);
      return;
    }
    k.resume(c.sourceId);
  }

  stop(id: string): void {
    const c = this.need(id);
    const k = this.o.controls;
    if (c.members && k.tasks) {
      for (const m of c.members) if (isLive(m.state)) k.tasks.cancel(m.sourceId);
      return;
    }
    switch (c.kind) {
      case 'task':
        if (!k.tasks) break;
        k.tasks.cancel(c.sourceId);
        return;
      case 'automation':
        if (!k.automations) break;
        k.automations.cancel(c.sourceId);
        return;
      case 'chat': {
        const e = this.chats.get(c.id);
        const rid = e?.requestId;
        if (!e || !rid || !k.chats) throw new Error('Este chat no está trabajando.');
        e.stopped = true;
        k.chats.abort(rid);
        return;
      }
      case 'subagent': {
        // A subagent runs inside its chat's request: stopping it stops that chat's turn.
        const e = c.parent ? this.chats.get(c.parent) : undefined;
        const rid = e?.requestId;
        if (!e || !rid || !k.chats || !isLive(c.state))
          throw new Error('Este subagente ya no está trabajando.');
        e.stopped = true;
        k.chats.abort(rid);
        return;
      }
      case 'cloud':
        break;
    }
    throw new Error('Este agente no se puede detener desde el tablero.');
  }

  /**
   * Answers one pending approval of a card, with the chat's rule (approvalPolicy): "always"
   * only where the card offers it. ask_user questions are answered in their chat (they need
   * the text of an answer, not yes / no).
   */
  approve(id: string, approvalId: string, decision: BoardDecision): void {
    const c = this.need(id);
    const a = c.approvals.find((x) => x.id === approvalId);
    if (!a) throw new Error('Esa aprobación ya no está pendiente.');
    if (a.name === 'ask_user') throw new Error('Responde esa pregunta en su chat.');
    if (!approvalChoices(a).includes(decision))
      throw new Error('Esta acción se aprueba una por una: «Siempre» no está permitido.');
    // 1.3a: on a best-of-N card the approval belongs to one of its runs.
    if (c.members) {
      if (!a.owner) throw new Error('Esa aprobación ya no está pendiente.');
      return this.approve(a.owner, approvalId, decision);
    }
    const k = this.o.controls;
    if (c.kind === 'task' && k.tasks) {
      k.tasks.decide(c.sourceId, approvalId, decision);
      return;
    }
    const owner = c.kind === 'chat' ? c.id : c.kind === 'subagent' ? c.parent : undefined;
    const entry = owner ? this.chats.get(owner) : undefined;
    if (!entry?.requestId || !k.chats)
      throw new Error('Este agente no se puede aprobar desde el tablero.');
    k.chats.decide(entry.requestId, approvalId, decision);
    // The card leaves "Esperando permiso" now; the tool_result that follows confirms it.
    if (c.kind === 'chat')
      this.chatEvent(entry.requestId, {
        type: 'tool_result',
        id: approvalId,
        ok: true,
        summary: '',
      });
    else {
      entry.subagents = entry.subagents.map((r) =>
        r.callId === c.sourceId
          ? { ...r, approvals: r.approvals.filter((x) => x.id !== approvalId) }
          : r,
      );
      this.changed();
    }
  }

  /** Removes a finished card from the board (it comes back if it works again). */
  dismiss(id: string): void {
    const c = this.need(id);
    if (isLive(c.state)) throw new Error('Detén el agente antes de quitarlo del tablero.');
    this.dismissed.set(id, c.updatedAt);
    this.changed();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  // ---------------- Internals ----------------

  private need(id: string): BoardCard {
    const c = this.card(id);
    if (!c) throw new Error('Ese agente ya no está en el tablero.');
    return c;
  }

  private trimChats(): void {
    if (this.chats.size <= MAX_CHATS) return;
    const old = [...this.chats.entries()]
      .filter(([, e]) => !e.requestId)
      .sort((a, b) => a[1].card.updatedAt - b[1].card.updatedAt);
    for (const [id] of old.slice(0, this.chats.size - MAX_CHATS)) this.chats.delete(id);
  }

  private changed(): void {
    const cb = this.o.onChange;
    if (!cb) return;
    const ms = this.o.throttleMs ?? 150;
    if (ms <= 0) {
      cb(this.cards());
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      cb(this.cards());
    }, ms);
    this.timer.unref?.();
  }
}
