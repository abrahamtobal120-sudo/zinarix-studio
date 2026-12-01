/**
 * Redesign F6.2.3: what the agent does, said to screen readers through the central announcer.
 *
 * - An approval appears: "El agente pide permiso para <acción>. Riesgo <nivel>." (urgent). The
 *   focus is NOT moved; Alt+A (`agent.focusApproval`, changeable in Settings) takes it to the
 *   pending approval of the chat, from anywhere in the chat.
 * - A tool ends: "Terminó: leer archivo" / "Falló: ejecutar comando" (level 'full': detail).
 * - A plan proposed, a question of the agent, the end of a background task: level 'brief'.
 * - The computer-control bar cannot take the focus (it would take the keyboard from the program
 *   being controlled), so main tells the window each step and the window says it.
 *
 * Every message is said once: a card that is drawn again (switching chats, scrolling) is quiet.
 */
import type { TaskApprovalView, TasksStatusView, TaskState } from '../../../shared/tasks';
import { announce } from '../../announce';
import { lang } from '../../i18n';
import { localKeysById, setLocalHandlers } from '../../localShortcuts';
import { api, focusedChat } from '../../store';
import type { ToolStep } from './types';

const es = {
  approval: 'El agente pide permiso para {action}. Riesgo {risk}.',
  approvalKeys: '{keys} para ir a la aprobación.',
  taskApproval: 'La tarea «{task}» pide permiso para {action}. Riesgo {risk}.',
  riskHigh: 'alto',
  riskMedium: 'medio',
  riskLow: 'bajo',
  toolOk: 'Terminó: {tool}',
  toolError: 'Falló: {tool}',
  plan: 'El agente propone un plan. Puedes aprobarlo, editarlo o rechazarlo.',
  question: 'El agente pregunta: {question}',
  taskQuestion: 'La tarea «{task}» pregunta: {question}',
  taskDone: 'Tarea terminada: {task}',
  taskFailed: 'La tarea falló: {task}',
  taskInterrupted: 'Tarea interrumpida: {task}',
  noApproval: 'No hay nada pendiente de aprobar en este chat',
  delegate: 'pasarle una tarea a {model}',
};

const en: typeof es = {
  approval: 'The agent asks for permission to {action}. Risk {risk}.',
  approvalKeys: '{keys} to go to the approval.',
  taskApproval: 'The task “{task}” asks for permission to {action}. Risk {risk}.',
  riskHigh: 'high',
  riskMedium: 'medium',
  riskLow: 'low',
  toolOk: 'Done: {tool}',
  toolError: 'Failed: {tool}',
  plan: 'The agent proposes a plan. You can approve, edit or reject it.',
  question: 'The agent asks: {question}',
  taskQuestion: 'The task “{task}” asks: {question}',
  taskDone: 'Task done: {task}',
  taskFailed: 'The task failed: {task}',
  taskInterrupted: 'Task interrupted: {task}',
  noApproval: 'Nothing waits for approval in this chat',
  delegate: 'hand a task to {model}',
};

export type AgentA11yKey = keyof typeof es;

export function taa(key: AgentA11yKey, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** What each tool does, as it is said ("leer archivo"); others are said by their name. */
const TOOL_WORDS: Record<string, [es: string, en: string]> = {
  read_file: ['leer archivo', 'read file'],
  read_many_files: ['leer archivos', 'read files'],
  write_file: ['escribir archivo', 'write file'],
  edit_file: ['editar archivo', 'edit file'],
  apply_patch: ['aplicar cambios', 'apply changes'],
  run_command: ['ejecutar comando', 'run command'],
  list_dir: ['ver carpeta', 'list folder'],
  tree: ['ver árbol de carpetas', 'show folder tree'],
  search: ['buscar en el proyecto', 'search the project'],
  glob: ['buscar archivos', 'find files'],
  web_fetch: ['leer una página web', 'read a web page'],
  browser_open: ['abrir página', 'open page'],
  browser_read: ['leer página', 'read page'],
  browser_click: ['hacer clic en la página', 'click on the page'],
  browser_type: ['escribir en la página', 'type on the page'],
  browser_scroll: ['desplazar la página', 'scroll the page'],
  browser_back: ['volver a la página anterior', 'go back a page'],
  http_request: ['hacer una petición web', 'make a web request'],
  sql_query: ['consultar la base de datos', 'query the database'],
  write_system_file: ['cambiar un archivo del sistema', 'change a system file'],
  read_system_file: ['leer un archivo del sistema', 'read a system file'],
  set_env_var: ['cambiar una variable de entorno', 'change an environment variable'],
  delegate_to_ai: ['pedir ayuda a otra IA', 'ask another AI'],
  mail_send: ['enviar un correo', 'send an email'],
  mail_save_draft: ['guardar un borrador de correo', 'save an email draft'],
  computer_screenshot: ['ver la pantalla', 'see the screen'],
  computer_click: ['hacer clic en la pantalla', 'click on the screen'],
  computer_type: ['escribir con el teclado', 'type with the keyboard'],
  computer_key: ['pulsar teclas', 'press keys'],
  computer_open: ['abrir un programa', 'open a program'],
  todo_write: ['actualizar la lista de tareas', 'update the task list'],
};

/** "read_file" → "leer archivo"; an unknown tool → its name with spaces ("docker ps"). */
export function toolWords(name: string): string {
  const w = TOOL_WORDS[name];
  if (w) return lang === 'en' ? w[1] : w[0];
  return name.replace(/_/g, ' ');
}

/** Longest part of an argument (a command, a path) read inside an approval. */
const ARG_MAX = 80;
const clip = (s: string, max = ARG_MAX) => (s.length <= max ? s : `${s.slice(0, max).trimEnd()}…`);

/** What is asked, in a few words: "ejecutar comando: npm install". */
export function approvalAction(step: Pick<ToolStep, 'name' | 'args' | 'preview'>): string {
  const p = step.preview;
  if (p?.delegate) return taa('delegate', { model: p.delegate.model.split('/').pop() ?? '' });
  const what = toolWords(step.name);
  const a = step.args ?? {};
  const detail =
    p?.command ??
    p?.url ??
    p?.path ??
    (typeof a.command === 'string' ? a.command : undefined) ??
    (typeof a.url === 'string' ? a.url : undefined) ??
    (typeof a.path === 'string' ? a.path : undefined) ??
    '';
  const d = String(detail).replace(/\s+/g, ' ').trim();
  return d ? `${what}: ${clip(d)}` : what;
}

export function riskWords(risk: 'medium' | 'high' | undefined): string {
  return taa(risk === 'high' ? 'riskHigh' : risk === 'medium' ? 'riskMedium' : 'riskLow');
}

/** The full sentence of an approval of the chat (also the name of its card). */
export function approvalText(step: Pick<ToolStep, 'name' | 'args' | 'preview'>): string {
  return taa('approval', { action: approvalAction(step), risk: riskWords(step.preview?.risk) });
}

// ---------------------------------------------------------------------------------------------
// Said once.
// ---------------------------------------------------------------------------------------------

const said = new Set<string>();
/** True the first time `key` is seen (bounded: old keys are forgotten after a while). */
function firstTime(key: string): boolean {
  if (said.has(key)) return false;
  if (said.size > 1000) said.clear();
  said.add(key);
  return true;
}

/** For tests: forget what was said and the tasks seen. */
export function resetAgentA11y(): void {
  said.clear();
  taskSeen.clear();
  taskSeeded = false;
}

/** The keys of Alt+A right now ("Alt+A", or the user's own). */
function focusKeys(): string {
  return localKeysById(FOCUS_APPROVAL)[0] ?? '';
}

/** An approval of the chat appeared: urgent, once per step. The focus stays where it is. */
export function announceApproval(step: ToolStep): void {
  if (!firstTime(`approval:${step.id}`)) return;
  const keys = focusKeys();
  const text = approvalText(step);
  announce(keys ? `${text} ${taa('approvalKeys', { keys })}` : text, { urgent: true });
}

/** A tool of the chat ended (detail: only with announcements on 'full'). */
export function announceToolEnd(step: ToolStep): void {
  if (step.status !== 'ok' && step.status !== 'error') return;
  if (!firstTime(`end:${step.id}`)) return;
  announce(taa(step.status === 'ok' ? 'toolOk' : 'toolError', { tool: toolWords(step.name) }), {
    level: 'full',
  });
}

/** The agent proposed a plan (`key`: the message it is in). */
export function announcePlan(key: string): void {
  if (!firstTime(`plan:${key}`)) return;
  announce(taa('plan'));
}

/** The agent asks something (ask_user). `task`: the background task that asks. */
export function announceQuestion(question: string, task?: string): void {
  if (!firstTime(`question:${task ?? ''}:${question}`)) return;
  announce(task ? taa('taskQuestion', { task, question }) : taa('question', { question }));
}

// ---------------------------------------------------------------------------------------------
// Background tasks: what changed since the last status.
// ---------------------------------------------------------------------------------------------

const taskSeen = new Map<string, { state: TaskState; pending: Set<string> }>();
let taskSeeded = false;

const END_KEY: Partial<Record<TaskState, AgentA11yKey>> = {
  done: 'taskDone',
  failed: 'taskFailed',
  interrupted: 'taskInterrupted',
};

/** An approval of a task (`risk` comes with the tasks that say how risky an action is). */
type TaskAsk = TaskApprovalView & { risk?: 'medium' | 'high' };

function taskApprovalText(task: string, p: TaskAsk): string {
  const action = approvalAction({
    name: p.name,
    args: {},
    preview: { command: p.detail || undefined, risk: p.risk },
  });
  return taa('taskApproval', { task, action, risk: riskWords(p.risk) });
}

/**
 * Says what changed in the background tasks: a new approval (urgent), a new question, a task
 * that ended (cancelled by the user: nothing). The first status only sets what was there
 * (`quiet`), so opening a window does not read old news. Several chats may pass the same
 * status: only the first one says it.
 */
export function watchTasks(status: TasksStatusView | null, quiet = false): void {
  if (!status) return;
  const first = !taskSeeded;
  taskSeeded = true;
  for (const x of status.tasks) {
    const before = taskSeen.get(x.id);
    const pending = new Set(x.pending.map((p) => p.id));
    taskSeen.set(x.id, { state: x.state, pending });
    if (quiet || (first && !before)) continue;
    for (const p of x.pending as TaskAsk[]) {
      if (before?.pending.has(p.id)) continue;
      if (p.question) announceQuestion(p.question.question, x.title);
      else if (firstTime(`task-approval:${x.id}:${p.id}`))
        announce(taskApprovalText(x.title, p), { urgent: true });
    }
    const end = END_KEY[x.state];
    if (end && before && before.state !== x.state && firstTime(`task-end:${x.id}:${x.state}`))
      announce(taa(end, { task: x.title }));
  }
}

// ---------------------------------------------------------------------------------------------
// Alt+A: to the pending approval.
// ---------------------------------------------------------------------------------------------

export const FOCUS_APPROVAL = 'agent.focusApproval';

/** What waits for the user in a chat, in the order it appears. */
const PENDING = '.tool-card.approval[tabindex], .ask-card, .plan-bar:not(.done), .tasks-approval';

/** The chat the key acts on: the one holding the focus, else the focused pane of the chat. */
function chatRoot(from: Element | null): HTMLElement | null {
  return (
    from?.closest<HTMLElement>('.chat-session') ??
    document.getElementById(`chat-pane-${focusedChat()}`)
  );
}

/**
 * Moves the focus to the first thing waiting for the user in the chat: an approval card (Enter
 * approves, Esc denies), the first option of a question, the plan's first button, or an
 * approval of a background task. Says so when there is nothing.
 */
export function focusApproval(from: Element | null = document.activeElement): boolean {
  const root = chatRoot(from);
  const target = root?.querySelector<HTMLElement>(PENDING);
  if (!target) {
    announce(taa('noApproval'));
    return false;
  }
  const inner = target.matches('.tool-card')
    ? target
    : target.querySelector<HTMLElement>(
        'button.ask-option, .ask-option input, .approval-approve, button',
      );
  (inner ?? target).focus();
  target.scrollIntoView?.({ block: 'nearest' });
  return true;
}

/** Runs Alt+A if `id` is it; false when it is not. */
export function runAgentCommand(id: string | null, from?: Element | null): boolean {
  if (id !== FOCUS_APPROVAL) return false;
  focusApproval(from ?? document.activeElement);
  return true;
}

setLocalHandlers({ [FOCUS_APPROVAL]: () => void focusApproval() });

// ---------------------------------------------------------------------------------------------
// Messages from main (the computer-control bar).
// ---------------------------------------------------------------------------------------------

let listening = false;
/** Listens once for the window's whole life to what main asks to say. */
export function listenMainAnnouncements(): void {
  if (listening) return;
  listening = true;
  api().on((ev) => {
    if (ev.type === 'announce') announce(ev.text, { urgent: ev.urgent, level: ev.level });
  });
}
