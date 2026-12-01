import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  approvalChoices,
  boardApproval,
  BOARD_STATES,
  buildBoard,
  canMove,
  cardActions,
  cardElapsed,
  collectCards,
  describeStep,
  endSubagents,
  filterCards,
  fmtElapsed,
  fmtUsd,
  fromAutomation,
  fromChat,
  fromSubagent,
  fromTask,
  moveCard,
  newCard,
  taskBoardState,
  trackSubagents,
  type BoardCard,
  type BoardEvent,
  type BoardState,
  type ChatLike,
  type SubagentRun,
} from '../src/shared/agentsBoard';
import { canTransition, type TaskState, type TaskView } from '../src/shared/tasks';
import type { AutoRun, AutoTask } from '../src/shared/automations';

const T0 = 1_700_000_000_000;

const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: 't1',
  prompt: 'Arreglar el login',
  title: 'Arreglar el login',
  state: 'working',
  mode: 'agent',
  repo: 'C:\\proj\\app',
  path: 'C:\\Users\\u\\.zinarix\\worktrees\\t1',
  branch: 'zinarix/arreglar-el-login-t1',
  baseRef: 'main',
  baseCommit: 'abc',
  createdAt: T0,
  workedMs: 0,
  usd: 0.02,
  port: 4100,
  pending: [],
  ...over,
});

const chat = (over: Partial<ChatLike> = {}): ChatLike => ({
  id: 'c1',
  title: 'Refactor del store',
  conversationId: 'conv-1',
  model: 'anthropic/claude-x',
  busy: false,
  waiting: false,
  unread: false,
  ...over,
});

const auto = (over: Partial<AutoTask> = {}): AutoTask => ({
  id: 'a1',
  name: 'Resumen diario',
  prompt: 'Resume los issues',
  schedule: { kind: 'daily', time: '09:00', days: [] },
  enabled: true,
  tools: 'none',
  deliver: [],
  createdAt: T0,
  nextRun: T0 + 86_400_000,
  ...over,
});

const run = (over: Partial<AutoRun> = {}): AutoRun => ({
  id: 'r1',
  task: 'a1',
  taskName: 'Resumen diario',
  startedAt: T0 + 1000,
  endedAt: T0 + 6000,
  state: 'ok',
  text: 'Hay 3 issues nuevos',
  usd: 0.01,
  denied: 0,
  ...over,
});

const ALL_TASK_STATES: TaskState[] = [
  'queued',
  'preparing',
  'working',
  'waiting',
  'paused',
  'done',
  'failed',
  'cancelled',
  'interrupted',
];

describe('estados y transiciones', () => {
  it('hay seis columnas en orden', () => {
    expect(BOARD_STATES).toEqual(['queued', 'working', 'waiting', 'review', 'done', 'failed']);
  });

  it('acepta los movimientos normales y rechaza los absurdos', () => {
    expect(canMove('queued', 'working')).toBe(true);
    expect(canMove('working', 'waiting')).toBe(true);
    expect(canMove('waiting', 'working')).toBe(true);
    expect(canMove('working', 'review')).toBe(true);
    expect(canMove('review', 'done')).toBe(true);
    expect(canMove('done', 'working')).toBe(true); // un mensaje de seguimiento
    expect(canMove('failed', 'queued')).toBe(true); // reintentar
    expect(canMove('queued', 'waiting')).toBe(true); // empezó y pidió permiso entre dos fotos
    expect(canMove('queued', 'review')).toBe(true); // una pausada que el usuario da por terminada
    expect(canMove('review', 'waiting')).toBe(true); // volvió a trabajar y pidió permiso entre dos fotos
    expect(canMove('done', 'review')).toBe(false);
    expect(canMove('done', 'failed')).toBe(false);
    for (const s of BOARD_STATES) expect(canMove(s, s)).toBe(true);
  });

  it('moveCard copia la tarjeta y lanza ante un salto no permitido', () => {
    const c = newCard('chat', 'x', 'Hola', T0);
    const w = moveCard(c, 'working');
    expect(w.state).toBe('working');
    expect(c.state).toBe('queued');
    expect(moveCard(w, 'working')).toBe(w);
    expect(() => moveCard({ ...c, state: 'done' }, 'review')).toThrow(/done → review/);
  });

  it('toda transición válida de una tarea es válida en el tablero', () => {
    const variants = (s: TaskState): TaskView[] => [
      task({ state: s }),
      task({ state: s, pending: [{ id: 'p', name: 'run_command', detail: 'ls' }] }),
      task({ state: s, stats: { files: 0, added: 0, removed: 0 } }),
      task({ state: s, closed: 'merged' }),
      task({ state: s, closed: 'discarded' }),
    ];
    for (const a of ALL_TASK_STATES)
      for (const b of ALL_TASK_STATES) {
        if (!canTransition(a, b)) continue;
        for (const ta of variants(a))
          for (const tb of variants(b)) {
            const from = taskBoardState(ta).state;
            const to = taskBoardState(tb).state;
            expect(canMove(from, to), `${a}→${b}: ${from}→${to}`).toBe(true);
          }
      }
  });
});

describe('tarjeta de una tarea (tasks.ts)', () => {
  it('pone cada estado de tasks.ts en su columna', () => {
    const at = (over: Partial<TaskView>) => taskBoardState(task(over));
    expect(at({ state: 'queued' })).toEqual({ state: 'queued' });
    expect(at({ state: 'preparing' })).toEqual({ state: 'working' });
    expect(at({ state: 'working' })).toEqual({ state: 'working' });
    expect(at({ state: 'waiting' })).toEqual({ state: 'waiting' });
    expect(at({ state: 'working', pending: [{ id: 'p', name: 'x', detail: '' }] }).state).toBe(
      'waiting',
    );
    expect(at({ state: 'paused' })).toEqual({ state: 'queued', note: 'paused' });
    expect(at({ state: 'interrupted' })).toEqual({ state: 'queued', note: 'interrupted' });
    expect(at({ state: 'done', stats: { files: 2, added: 10, removed: 1 } })).toEqual({
      state: 'review',
    });
    expect(at({ state: 'done', stats: { files: 0, added: 0, removed: 0 } })).toEqual({
      state: 'done',
    });
    expect(at({ state: 'done', closed: 'merged' })).toEqual({ state: 'done', note: 'merged' });
    expect(at({ state: 'failed' }).state).toBe('failed');
    expect(at({ state: 'cancelled' })).toEqual({ state: 'done', note: 'cancelled' });
  });

  it('lleva modelo, rama, worktree, tiempo, costo y último paso', () => {
    const c = fromTask(
      task({
        model: 'openai/gpt-x',
        startedAt: T0 + 10_000,
        workedMs: 60_000,
        last: '$ pnpm test',
        pending: [{ id: 'p1', name: 'run_command', detail: 'rm -rf dist' }],
      }),
    );
    expect(c).toMatchObject({
      id: 'task:t1',
      kind: 'task',
      state: 'waiting',
      model: 'openai/gpt-x',
      branch: 'zinarix/arreglar-el-login-t1',
      worktree: 'C:\\Users\\u\\.zinarix\\worktrees\\t1',
      folder: 'C:\\proj\\app',
      usd: 0.02,
      last: '$ pnpm test',
      approvals: [{ id: 'p1', name: 'run_command', detail: 'rm -rf dist' }],
    });
    expect(cardElapsed(c, T0 + 40_000)).toBe(90_000);
    expect(fromTask(task({ closed: 'merged', state: 'done' })).worktree).toBeUndefined();
  });

  it('ofrece los botones que corresponden', () => {
    expect(cardActions(fromTask(task({ conversationId: 'k' })))).toEqual(['pause', 'stop', 'open']);
    expect(cardActions(fromTask(task({ state: 'paused' })))).toEqual(['resume', 'stop']);
    expect(
      cardActions(fromTask(task({ state: 'done', stats: { files: 1, added: 1, removed: 0 } }))),
    ).toEqual(['diff', 'merge']);
    expect(
      cardActions(fromTask(task({ pending: [{ id: 'p', name: 'write_file', detail: 'a' }] }))),
    ).toEqual(['approve', 'pause', 'stop']);
    expect(cardActions(fromTask(task({ state: 'done', closed: 'merged' })))).toEqual([]);
  });
});

describe('tarjeta de un chat', () => {
  it('un chat nuevo sin nada no es un agente', () => {
    expect(fromChat(chat({ conversationId: undefined }), T0)).toBeNull();
  });

  it('trabajando, esperando permiso, en cola, para revisar, terminado y falló', () => {
    const st = (over: Partial<ChatLike>) => fromChat(chat(over), T0)!.state;
    expect(st({ busy: true })).toBe('working');
    expect(st({ busy: true, waiting: true })).toBe('waiting');
    expect(st({ conversationId: undefined, queued: ['hola'] })).toBe('queued');
    expect(st({ unread: true })).toBe('review');
    expect(st({})).toBe('done');
    expect(st({ error: 'Sin crédito' })).toBe('failed');
  });

  it('solo cuenta las aprobaciones mientras trabaja', () => {
    const approvals = [{ id: 'x', name: 'run_command', detail: '$ ls' }];
    expect(fromChat(chat({ busy: true, approvals }), T0)!.state).toBe('waiting');
    expect(fromChat(chat({ busy: false, approvals }), T0)!.approvals).toEqual([]);
  });
});

describe('eventos del agente (applyEvent)', () => {
  const steps = (evs: BoardEvent[], start = newCard('chat', 'c', 'Chat', T0)) => {
    let c = start;
    let t = T0;
    for (const ev of evs) c = applyEvent(c, ev, (t += 1000));
    return c;
  };

  it('una vuelta completa con permiso y archivos termina en «listo para revisar»', () => {
    const c0 = newCard('chat', 'c', 'Chat', T0);
    const c1 = applyEvent(c0, { type: 'start', provider: 'openai', model: 'gpt-x' }, T0 + 1000);
    expect(c1).toMatchObject({ state: 'working', model: 'openai/gpt-x', startedAt: T0 + 1000 });
    const c2 = applyEvent(
      c1,
      { type: 'tool_call', id: '1', name: 'run_command', args: { command: 'pnpm   test' } },
      T0 + 2000,
    );
    expect(c2.last).toBe('$ pnpm test');
    const c3 = applyEvent(
      c2,
      { type: 'tool_approval', id: '2', name: 'write_file', args: { path: 'src/a.ts' } },
      T0 + 3000,
    );
    expect(c3.state).toBe('waiting');
    expect(c3.approvals).toEqual([{ id: '2', name: 'write_file', detail: 'write_file src/a.ts' }]);
    // La misma aprobación otra vez no se duplica.
    expect(
      applyEvent(c3, { type: 'tool_approval', id: '2', name: 'write_file', args: {} }, T0)
        .approvals,
    ).toHaveLength(1);
    const c4 = applyEvent(c3, { type: 'tool_result', id: '2', ok: true, summary: 'ok' }, T0 + 4000);
    expect(c4.state).toBe('working');
    expect(c4.approvals).toEqual([]);
    const c5 = applyEvent(c4, { type: 'file_changed', path: 'src/a.ts' }, T0 + 4500);
    const c6 = applyEvent(c5, { type: 'cost', usd: 0.01 }, T0 + 4600);
    const c7 = applyEvent(c6, { type: 'cost', usd: 0.005 }, T0 + 4700);
    expect(c7.usd).toBeCloseTo(0.015);
    const c8 = applyEvent(c7, { type: 'done', stopReason: 'end_turn' }, T0 + 6000);
    expect(c8).toMatchObject({ state: 'review', files: 1, startedAt: undefined, workedMs: 5000 });
    // La tarjeta original no cambió.
    expect(c0.state).toBe('queued');
  });

  it('sin archivos cambiados termina en «terminado»', () => {
    const c = steps([
      { type: 'start', provider: 'p', model: 'm' },
      { type: 'done', stopReason: 'end_turn' },
    ]);
    expect(c.state).toBe('done');
    expect(c.workedMs).toBe(1000);
  });

  it('un error va a «falló» y detenerlo a «terminado» con nota', () => {
    const failed = steps([
      { type: 'start', provider: 'p', model: 'm' },
      { type: 'tool_approval', id: '1', name: 'x', args: {} },
      { type: 'error', code: 'rate_limit', message: 'Demasiadas peticiones' },
    ]);
    expect(failed).toMatchObject({
      state: 'failed',
      error: 'Demasiadas peticiones',
      approvals: [],
    });
    const stopped = steps([
      { type: 'start', provider: 'p', model: 'm' },
      { type: 'done', stopReason: 'aborted' },
    ]);
    expect(stopped).toMatchObject({ state: 'done', note: 'cancelled' });
    const aborted = steps([
      { type: 'start', provider: 'p', model: 'm' },
      { type: 'error', code: 'aborted', message: 'x' },
    ]);
    expect(aborted).toMatchObject({ state: 'done', note: 'cancelled' });
  });

  it('un mensaje de seguimiento vuelve a trabajar y suma el tiempo', () => {
    const c = steps([
      { type: 'start', provider: 'p', model: 'm' },
      { type: 'done', stopReason: 'end_turn' },
      { type: 'start', provider: 'p', model: 'm2' },
      { type: 'error', code: 'x', message: 'falló' },
      { type: 'start', provider: 'p', model: 'm2' },
    ]);
    expect(c.state).toBe('working');
    expect(c.error).toBeUndefined();
    expect(c.workedMs).toBe(2000);
    expect(cardElapsed(c, T0 + 10_000)).toBe(2000 + 5000);
  });

  it('un costo desconocido no borra el que ya había', () => {
    const c = steps([
      { type: 'cost', usd: null },
      { type: 'cost', usd: 0.2 },
      { type: 'cost', usd: null },
    ]);
    expect(c.usd).toBe(0.2);
    expect(steps([{ type: 'cost', usd: null }]).usd).toBeNull();
  });

  it('ignora eventos que no conoce', () => {
    const c = newCard('chat', 'c', 'Chat', T0);
    expect(applyEvent(c, { type: 'reasoning' }, T0)).toBe(c);
  });
});

describe('subagentes', () => {
  const parent = { parent: 'chat:c1', folder: 'C:\\proj\\app', conversationId: 'conv-1' };

  it('sigue un subagente desde los eventos del chat que lo lanzó', () => {
    let runs: SubagentRun[] = [];
    const ev = (e: BoardEvent, t: number) => (runs = trackSubagents(runs, e, parent, T0 + t));
    ev(
      {
        type: 'tool_call',
        id: 'call9',
        name: 'task',
        args: { subagent: 'tester', prompt: 'Escribe pruebas para auth' },
      },
      0,
    );
    expect(runs).toHaveLength(1);
    expect(fromSubagent(runs[0]!, T0).state).toBe('working');
    ev({ type: 'tool_call', id: 'call9>a', name: 'read_file', args: { path: 'auth.ts' } }, 1000);
    expect(runs[0]!.last).toBe('read_file auth.ts');
    ev(
      { type: 'tool_approval', id: 'call9>b', name: 'write_file', args: { path: 'auth.test.ts' } },
      2000,
    );
    const waiting = fromSubagent(runs[0]!, T0 + 2000);
    expect(waiting.state).toBe('waiting');
    expect(waiting.approvals[0]).toMatchObject({
      id: 'call9>b',
      detail: 'write_file auth.test.ts',
    });
    ev({ type: 'tool_result', id: 'call9>b', ok: true, summary: 'escrito' }, 3000);
    ev({ type: 'file_changed', path: 'auth.test.ts' }, 3100);
    expect(fromSubagent(runs[0]!, T0 + 3000).state).toBe('working');
    ev({ type: 'tool_result', id: 'call9', ok: true, summary: 'tester terminó' }, 5000);
    const card = fromSubagent(runs[0]!, T0 + 9000);
    expect(card).toMatchObject({
      id: 'subagent:call9',
      parent: 'chat:c1',
      state: 'review',
      files: 1,
      workedMs: 5000,
      conversationId: 'conv-1',
    });
    expect(card.title).toContain('tester');
  });

  it('otros eventos y llamadas que no son task no crean subagentes', () => {
    const r = trackSubagents(
      [],
      { type: 'tool_call', id: 'x', name: 'read_file', args: {} },
      parent,
      T0,
    );
    expect(r).toEqual([]);
    expect(trackSubagents([], { type: 'file_changed', path: 'a' }, parent, T0)).toEqual([]);
  });

  it('falla, cancelado, y el padre que se detiene detiene a los suyos', () => {
    const base: SubagentRun = {
      ...parent,
      callId: 'k',
      name: 'n',
      prompt: 'p',
      startedAt: T0,
      approvals: [],
      files: 0,
    };
    const failed = trackSubagents(
      [base],
      { type: 'tool_result', id: 'k', ok: false, summary: 'boom' },
      parent,
      T0 + 1,
    );
    expect(fromSubagent(failed[0]!, T0)).toMatchObject({ state: 'failed', error: 'boom' });
    const cancelled = trackSubagents(
      [base],
      { type: 'tool_result', id: 'k', ok: false, summary: 'Cancelled by the user.' },
      parent,
      T0 + 1,
    );
    expect(fromSubagent(cancelled[0]!, T0)).toMatchObject({ state: 'done', note: 'cancelled' });
    const ended = endSubagents([base, failed[0]!], T0 + 50);
    expect(fromSubagent(ended[0]!, T0 + 99)).toMatchObject({
      state: 'done',
      note: 'cancelled',
      workedMs: 50,
    });
    expect(ended[1]).toBe(failed[0]);
  });
});

describe('automatizaciones', () => {
  it('programada sin correr, corriendo, bien, con error y desactivada', () => {
    expect(fromAutomation(auto(), [], [], T0)).toMatchObject({
      state: 'queued',
      note: 'scheduled',
    });
    expect(
      fromAutomation(auto(), [run({ state: 'running', endedAt: undefined })], [], T0 + 2000),
    ).toMatchObject({
      state: 'working',
      startedAt: T0 + 1000,
    });
    expect(fromAutomation(auto(), [], ['a1'], T0 + 5)).toMatchObject({
      state: 'working',
      startedAt: T0 + 5,
    });
    const ok = fromAutomation(auto(), [run()], [], T0)!;
    expect(ok).toMatchObject({
      state: 'done',
      note: 'scheduled',
      last: 'Hay 3 issues nuevos',
      usd: 0.01,
      workedMs: 5000,
    });
    expect(
      fromAutomation(
        auto(),
        [
          run(),
          run({
            id: 'r2',
            startedAt: T0 + 9000,
            endedAt: T0 + 9500,
            state: 'failed',
            error: 'sin red',
            usd: 0.02,
          }),
        ],
        [],
        T0,
      )!,
    ).toMatchObject({ state: 'failed', error: 'sin red', usd: 0.03, workedMs: 5500 });
    expect(fromAutomation(auto({ enabled: false }), [], [], T0)).toBeNull();
    expect(fromAutomation(auto({ enabled: false }), [run()], [], T0)).toMatchObject({
      state: 'done',
      note: undefined,
    });
    // Corridas de otra automatización no cuentan.
    expect(fromAutomation(auto(), [run({ task: 'otra' })], [], T0)!.state).toBe('queued');
  });
});

describe('el tablero', () => {
  const cards = (): BoardCard[] =>
    collectCards({
      now: T0 + 100_000,
      tasks: [
        task({ id: 'ta', state: 'working', startedAt: T0 + 5000 }),
        task({ id: 'tb', state: 'queued', repo: 'D:\\otro' }),
        task({
          id: 'tc',
          state: 'waiting',
          conversationId: 'conv-task',
          pending: [
            { id: 'p1', name: 'run_command', detail: 'npm i' },
            { id: 'p2', name: 'write_file', detail: 'a.ts' },
          ],
        }),
      ],
      chats: [
        chat({
          id: 'c1',
          busy: true,
          waiting: true,
          folder: 'c:/PROJ/app/sub',
          windowId: 1,
          updatedAt: T0 + 50,
          approvals: [{ id: 'x', name: 'n', detail: '' }],
        }),
        chat({ id: 'c2', conversationId: 'conv-task', folder: 'C:\\proj\\app' }),
        chat({ id: 'c3', conversationId: undefined }),
        chat({ id: 'c4', unread: true, folder: 'C:\\proj\\app', windowId: 2, usd: 0.5 }),
      ],
      subagents: [
        {
          parent: 'chat:c4',
          callId: 's1',
          name: 'tester',
          prompt: 'x',
          folder: 'C:\\proj\\app',
          windowId: 2,
          startedAt: T0,
          approvals: [],
          files: 0,
        },
      ],
      automations: { tasks: [auto()], runs: [], running: [] },
    });

  it('junta todas las fuentes sin repetir el chat de una tarea', () => {
    const ids = cards()
      .map((c) => c.id)
      .sort();
    expect(ids).toEqual(
      [
        'automation:a1',
        'chat:c1',
        'chat:c4',
        'subagent:s1',
        'task:ta',
        'task:tb',
        'task:tc',
      ].sort(),
    );
  });

  it('agrupa por columna, cuenta aprobaciones, vivos y costo', () => {
    const b = buildBoard(cards());
    const col = (s: BoardState) => b.columns.find((c) => c.state === s)!.cards.map((c) => c.id);
    expect(b.columns.map((c) => c.state)).toEqual(BOARD_STATES);
    expect(col('queued').sort()).toEqual(['automation:a1', 'task:tb']);
    expect(col('working').sort()).toEqual(['subagent:s1', 'task:ta']);
    // El que espera desde antes va primero.
    expect(col('waiting')).toEqual(['task:tc', 'chat:c1']);
    expect(col('review')).toEqual(['chat:c4']);
    expect(b.pendingApprovals).toBe(3);
    expect(b.live).toBe(6);
    expect(b.usd).toBeCloseTo(0.02 * 3 + 0.5);
  });

  it('filtra por proyecto (sin importar mayúsculas ni barras en Windows) y por ventana', () => {
    const inApp = filterCards(cards(), { folder: 'C:/proj/app/' })
      .map((c) => c.id)
      .sort();
    expect(inApp).toEqual(['chat:c1', 'chat:c4', 'subagent:s1', 'task:ta', 'task:tc']);
    // Una carpeta que solo empieza igual no cuenta.
    expect(
      filterCards([fromTask(task({ repo: 'C:\\proj\\app2' }))], { folder: 'C:\\proj\\app' }),
    ).toEqual([]);
    const w1 = buildBoard(cards(), { windowId: 1 });
    const ids = w1.columns.flatMap((c) => c.cards.map((x) => x.id));
    // La ventana 2 se va con su subagente; tareas y automatizaciones no tienen ventana.
    expect(ids).not.toContain('chat:c4');
    expect(ids).not.toContain('subagent:s1');
    expect(ids).toContain('chat:c1');
    expect(ids).toContain('task:ta');
    expect(ids).toContain('automation:a1');
    expect(buildBoard(cards(), { kinds: ['task'] }).live).toBe(3);
  });

  it('un subagente cuyo padre quedó fuera del filtro también se va', () => {
    const b = buildBoard(cards(), { kinds: ['subagent'] });
    expect(b.columns.flatMap((c) => c.cards)).toEqual([]);
  });

  it('el tablero vacío', () => {
    const b = buildBoard([]);
    expect(b).toMatchObject({ pendingApprovals: 0, live: 0, usd: null });
    expect(b.columns.every((c) => c.cards.length === 0)).toBe(true);
  });
});

describe('formato', () => {
  it('describe pasos', () => {
    expect(describeStep('run_command', { command: 'git   status' })).toBe('$ git status');
    expect(describeStep('edit_file', { path: 'src/a.ts' })).toBe('edit_file src/a.ts');
    expect(describeStep('browser_open', { url: 'https://x.dev' })).toBe(
      'browser_open https://x.dev',
    );
    expect(describeStep('think')).toBe('think');
    expect(describeStep('task', { subagent: 'tester', prompt: 'pruebas' })).toBe(
      'task tester: pruebas',
    );
    expect(describeStep('run_command', { command: 'x'.repeat(500) })).toHaveLength(120);
  });

  it('tiempo y dinero', () => {
    expect(fmtElapsed(4_400)).toBe('4 s');
    expect(fmtElapsed(185_000)).toBe('3 min');
    expect(fmtElapsed(3_900_000)).toBe('1 h 05 min');
    expect(fmtUsd(null)).toBe('—');
    expect(fmtUsd(0)).toBe('$0.00');
    expect(fmtUsd(0.004)).toBe('$0.004');
    expect(fmtUsd(3.4)).toBe('$3.40');
  });
});

describe('Fase 1.1d: approving from the board with the rule of approvalPolicy', () => {
  it('offers "Siempre" only where the chat would (alwaysAsks, noAlways, ask_user)', () => {
    const ok = boardApproval('a', 'run_command', { command: 'pnpm test' }, {});
    expect(ok).toEqual({ id: 'a', name: 'run_command', detail: '$ pnpm test' });
    expect(approvalChoices(ok)).toEqual(['approve', 'always', 'deny']);
    // git push asks every time even when the preview forgot to say so.
    const push = boardApproval('b', 'run_command', { command: 'cd app && git push origin' });
    expect(push.noAlways).toBe(true);
    expect(approvalChoices(push)).toEqual(['approve', 'deny']);
    expect(boardApproval('c', 'mail_send', { to: 'x@y.z' }).noAlways).toBe(true);
    expect(boardApproval('d', 'vercel_redeploy', {}).noAlways).toBe(true);
    const risky = boardApproval(
      'e',
      'write_file',
      { path: '.env' },
      {
        noAlways: true,
        risk: 'high',
        warning: 'Guarda secretos',
      },
    );
    expect(risky).toMatchObject({ noAlways: true, risk: 'high', warning: 'Guarda secretos' });
    expect(approvalChoices(boardApproval('q', 'ask_user', { question: '¿Cuál?' }))).toEqual([]);
  });

  it('applyEvent and fromTask keep the rule on the card', () => {
    const c = applyEvent(
      newCard('chat', '1:t', 'Chat', 0),
      {
        type: 'tool_approval',
        id: 'p',
        name: 'run_command',
        args: { command: 'git push' },
        preview: { risk: 'medium' },
      },
      1,
    );
    expect(c.approvals).toEqual([
      { id: 'p', name: 'run_command', detail: '$ git push', noAlways: true, risk: 'medium' },
    ]);
    const t = fromTask(
      task({
        state: 'waiting',
        pending: [
          { id: 'x', name: 'run_command', detail: 'git push', noAlways: true },
          { id: 'y', name: 'edit_file', detail: 'a.ts' },
        ],
      }),
    );
    expect(t.approvals.map((a) => approvalChoices(a))).toEqual([
      ['approve', 'deny'],
      ['approve', 'always', 'deny'],
    ]);
  });
});
