import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { DocSourceView } from '../../../shared/api';
import {
  describeSchedule,
  type AutoRun,
  type AutoTask,
  type AutoTaskInput,
  type BotDef,
  type BotInput,
  type Delivery,
  type Schedule,
} from '../../../shared/automations';
import { confirmDialog } from '../../confirm';
import { errText, needsRestart } from '../../errText';
import { lang } from '../../i18n';
import { openLink } from '../../links';
import { api, newChat, setState, toast, useStore } from '../../store';
import { Icon } from '../Icon';
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  PanelState,
  Select,
  Switch,
  Tabs,
  Textarea,
} from '../../ui';
import { ta } from './automationsStrings';
import './automations.css';

type Tab = 'tasks' | 'bots' | 'widget';
const DATE_FMT = new Intl.DateTimeFormat(lang, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const when = (ts: number) => DATE_FMT.format(ts);
const DAY_LETTERS =
  lang === 'en' ? ['S', 'M', 'T', 'W', 'T', 'F', 'S'] : ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
// Whole names for screen readers ("L" alone says nothing): 2023-01-01 was a Sunday.
const DAY_NAMES = Array.from({ length: 7 }, (_, i) =>
  new Intl.DateTimeFormat(lang, { weekday: 'long' }).format(new Date(2023, 0, 1 + i)),
);
const DELIVERY_NAMES: Record<Delivery, string> = {
  telegram: 'Telegram',
  discord: 'Discord',
  whatsapp: 'WhatsApp',
};
const ICONS = ['🤖', '💬', '🛍️', '🧑‍💻', '📚', '🧠', '📈', '🛠️', '🎨', '🩺', '⚖️', '🏠'];

/** Runs an API call; errors become a toast. */
async function act<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    toast(errText(e));
    return undefined;
  }
}

function useModels(): string[] {
  const models = useStore((s) => s.models);
  return useMemo(() => models.map((m) => `${m.provider}/${m.id}`), [models]);
}

/** Opens a chat that talks as the bot. */
export function openBotChat(bot: BotDef): void {
  newChat({
    bot: bot.id,
    title: `${bot.icon} ${bot.name}`.slice(0, 60),
    mode: bot.mode === 'agent' ? 'agent' : 'ask',
    ...(bot.model ? { model: bot.model } : {}),
    ...(bot.mode === 'chat' ? { noFolder: true } : {}),
  });
  setState({ chatOpen: true });
}

export function AutomationsPanel() {
  const status = useStore((s) => s.automations);
  const [tab, setTab] = useState<Tab>('tasks');
  // Why the panel has nothing to show: 'restart' when the running app is older than this window.
  const [problem, setProblem] = useState<{ kind: 'restart' | 'error'; text: string } | null>(null);
  const load = useCallback(async () => {
    try {
      const automations = await api().automations.status();
      setProblem(null);
      setState({ automations });
    } catch (e) {
      setProblem({ kind: needsRestart(e) ? 'restart' : 'error', text: errText(e) });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const restart = async () => {
    try {
      await api().app.relaunch();
    } catch {
      // An app that old cannot restart itself either: the user closes and opens it.
      toast(ta('restartManual'));
    }
  };
  return (
    <div className="run-panel auto-panel">
      <div className="sidebar-title">
        <span>{ta('title')}</span>
      </div>
      <Tabs
        className="auto-tabs"
        label={ta('title')}
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        panelId="auto-body"
        items={(['tasks', 'bots', 'widget'] as const).map((k) => ({
          value: k,
          id: `auto-tab-${k}`,
          icon: <Icon name={k === 'tasks' ? 'clock' : k === 'bots' ? 'bot' : 'globe'} size={14} />,
          label: k === 'tasks' ? ta('tabTasks') : k === 'bots' ? ta('tabBots') : ta('tabWidget'),
        }))}
      />
      <div
        className="run-body auto-body"
        id="auto-body"
        role="tabpanel"
        aria-labelledby={`auto-tab-${tab}`}
      >
        {problem?.kind === 'restart' ? (
          <div className="auto-notice" role="alert">
            <strong>{ta('restartTitle')}</strong>
            <p className="small">{ta('restartBody')}</p>
            <div className="auto-actions">
              <Button variant="primary" onClick={() => void restart()}>
                {ta('restartNow')}
              </Button>
              <Button onClick={() => void load()}>{ta('retry')}</Button>
            </div>
          </div>
        ) : !status ? (
          problem ? (
            <PanelState
              kind="error"
              message={ta('loadFailedTitle')}
              detail={problem.text}
              onRetry={() => void load()}
            />
          ) : (
            <PanelState kind="loading" label={ta('loading')} />
          )
        ) : tab === 'tasks' ? (
          <TasksTab
            tasks={status.tasks}
            runs={status.runs}
            bots={status.bots}
            running={status.running}
          />
        ) : tab === 'bots' ? (
          <BotsTab bots={status.bots} />
        ) : (
          <WidgetTab bots={status.bots} onGoBots={() => setTab('bots')} />
        )}
      </div>
    </div>
  );
}

// ---------------- Tasks ----------------

const blankTask = (): AutoTaskInput => ({
  name: '',
  prompt: '',
  schedule: { kind: 'daily', time: '09:00', days: [] },
  enabled: true,
  tools: 'read',
  deliver: [],
});

function TasksTab({
  tasks,
  runs,
  bots,
  running,
}: {
  tasks: AutoTask[];
  runs: AutoRun[];
  bots: BotDef[];
  running: string[];
}) {
  const [editing, setEditing] = useState<{ id?: string; input: AutoTaskInput } | null>(null);
  const templates: { name: string; prompt: string; schedule: Schedule }[] = [
    {
      name: ta('tplMail'),
      prompt: ta('tplMailPrompt'),
      schedule: { kind: 'daily', time: '09:00', days: [] },
    },
    {
      name: ta('tplDeps'),
      prompt: ta('tplDepsPrompt'),
      schedule: { kind: 'daily', time: '10:00', days: [1] },
    },
    {
      name: ta('tplVercel'),
      prompt: ta('tplVercelPrompt'),
      schedule: { kind: 'every', minutes: 60 },
    },
    {
      name: ta('tplNews'),
      prompt: ta('tplNewsPrompt'),
      schedule: { kind: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] },
    },
  ];
  const root = useStore((s) => s.workspace?.root);
  if (editing)
    return (
      <TaskForm
        initial={editing.input}
        id={editing.id}
        bots={bots}
        onDone={() => setEditing(null)}
      />
    );
  return (
    <>
      <p className="dim small">{ta('tasksIntro')}</p>
      <Button
        variant="primary"
        className="auto-wide"
        start={<Icon name="plus" size={14} />}
        onClick={() => setEditing({ input: blankTask() })}
      >
        {ta('newTask')}
      </Button>
      {tasks.length === 0 && (
        <div className="auto-templates">
          <p className="dim small">{ta('noTasks')}</p>
          {templates.map((tp) => (
            <Button
              key={tp.name}
              size="sm"

              onClick={() =>
                setEditing({
                  input: {
                    ...blankTask(),
                    name: tp.name,
                    prompt: tp.prompt,
                    schedule: tp.schedule,
                    ...(tp.name === ta('tplDeps') && root ? { folder: root } : {}),
                  },
                })
              }
            >
              {tp.name}
            </Button>
          ))}
        </div>
      )}
      {tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          running={running.includes(task.id)}
          bot={bots.find((b) => b.id === task.bot)}
          onEdit={() =>
            setEditing({
              id: task.id,
              input: {
                name: task.name,
                prompt: task.prompt,
                schedule: task.schedule,
                enabled: task.enabled,
                model: task.model,
                bot: task.bot,
                tools: task.tools,
                folder: task.folder,
                deliver: task.deliver,
              },
            })
          }
        />
      ))}
      <p className="dim small auto-note">
        <Icon name="info" size={12} /> {ta('tasksOpenOnly')}
      </p>
      <Runs runs={runs} />
    </>
  );
}

function TaskRow({
  task,
  running,
  bot,
  onEdit,
}: {
  task: AutoTask;
  running: boolean;
  bot?: BotDef;
  onEdit: () => void;
}) {
  const set = (p: Promise<unknown>) => void act(() => p);
  return (
    <div className={`auto-card${task.enabled ? '' : ' off'}`}>
      <div className="auto-card-head">
        <Switch
          aria-label={ta('enabledFor', { name: task.name })}
          checked={task.enabled}
          onCheckedChange={(on) =>
            void act(() => api().automations.setEnabled(task.id, on)).then(
              (s) => s && setState({ automations: s }),
            )
          }
        />
        <strong className="auto-card-title">
          {bot ? `${bot.icon} ` : ''}
          {task.name}
        </strong>
      </div>
      <div className="dim small">
        {describeSchedule(task.schedule, lang === 'en' ? 'en' : 'es')} ·{' '}
        {running
          ? ta('running')
          : !task.enabled
            ? ta('paused')
            : task.nextRun
              ? ta('next', { at: when(task.nextRun) })
              : ta('noNext')}
      </div>
      <div className="auto-actions">
        {running ? (
          <Button
            variant="ghost"
            size="sm"
            start={<Icon name="stop" size={12} />}
            onClick={() => set(api().automations.cancel(task.id))}
          >
            {ta('stop')}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            start={<Icon name="play" size={12} />}
            onClick={() =>
              void act(() => api().automations.runNow(task.id)).then((s) => {
                if (s) {
                  setState({ automations: s });
                  toast(ta('started'));
                }
              })
            }
          >
            {ta('runNow')}
          </Button>
        )}
        <Button variant="ghost" size="sm" start={<Icon name="edit" size={12} />} onClick={onEdit}>
          {ta('edit')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          start={<Icon name="trash" size={12} />}
          onClick={async () => {
            if (!(await confirmDialog(ta('removeTaskAsk', { name: task.name }), { danger: true })))
              return;
            const s = await act(() => api().automations.deleteTask(task.id));
            if (s) setState({ automations: s });
          }}
        >
          {ta('remove')}
        </Button>
      </div>
    </div>
  );
}

function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

function TaskForm({
  initial,
  id,
  bots,
  onDone,
}: {
  initial: AutoTaskInput;
  id?: string;
  bots: BotDef[];
  onDone: () => void;
}) {
  const [f, setF] = useState<AutoTaskInput>(initial);
  const [can, setCan] = useState<Record<Delivery, boolean>>({
    telegram: false,
    discord: false,
    whatsapp: false,
  });
  const models = useModels();
  const root = useStore((s) => s.workspace?.root);
  useEffect(() => {
    void api()
      .automations.deliveries()
      .then(setCan)
      .catch(() => undefined);
  }, []);
  const patch = (p: Partial<AutoTaskInput>) => setF((x) => ({ ...x, ...p }));
  const s = f.schedule;
  const setKind = (kind: Schedule['kind']) =>
    patch({
      schedule:
        kind === 'daily'
          ? { kind, time: '09:00', days: [] }
          : kind === 'every'
            ? { kind, minutes: 60 }
            : { kind, at: Date.now() + 60 * 60_000 },
    });
  const save = async () => {
    const input: AutoTaskInput = {
      ...f,
      model: f.model || undefined,
      bot: f.bot || undefined,
      folder: f.tools === 'read' ? f.folder || undefined : undefined,
    };
    const r = await act(() =>
      id ? api().automations.updateTask(id, input) : api().automations.createTask(input),
    );
    if (r) {
      setState({ automations: r });
      onDone();
    }
  };
  const everyHours = s.kind === 'every' && s.minutes % 60 === 0;
  const ids = useId();
  return (
    <div className="auto-form">
      <Field label={ta('name')}>
        <Input
          value={f.name}
          maxLength={80}
          onChange={(e) => patch({ name: e.target.value })}
          autoFocus
        />
      </Field>
      <Field label={ta('prompt')}>
        <Textarea
          rows={4}
          value={f.prompt}
          placeholder={ta('promptPh')}
          onChange={(e) => patch({ prompt: e.target.value })}
        />
      </Field>
      <div className="auto-field">
        <Field label={ta('when')}>
          <Select
            value={s.kind}
            onChange={(e) => setKind(e.target.value as Schedule['kind'])}
            options={[
              { value: 'daily', label: ta('daily') },
              { value: 'every', label: ta('every') },
              { value: 'once', label: ta('once') },
            ]}
          />
        </Field>
        {s.kind === 'daily' && (
          <>
            <Field label={ta('at')} className="auto-inline-field">
              <Input
                type="time"
                className="auto-time"
                value={s.time}
                onChange={(e) => patch({ schedule: { ...s, time: e.target.value } })}
              />
            </Field>
            <div className="small dim" id={`${ids}-days`}>
              {ta('days')}
            </div>
            <div className="auto-days" role="group" aria-labelledby={`${ids}-days`}>
              {DAY_LETTERS.map((d, i) => {
                const on = s.days.includes(i);
                return (
                  <Button
                    key={i}
                    size="sm"
                    pressed={on}
                    aria-label={DAY_NAMES[i]}
                    className="auto-day"
                    onClick={() =>
                      patch({
                        schedule: {
                          ...s,
                          days: on ? s.days.filter((x) => x !== i) : [...s.days, i].sort(),
                        },
                      })
                    }
                  >
                    {d}
                  </Button>
                );
              })}
            </div>
          </>
        )}
        {s.kind === 'every' && (
          <div className="auto-inline">
            <Field label={ta('everyN')} className="auto-inline-field">
              <Input
                type="number"
                className="auto-num"
                min={everyHours ? 1 : 5}
                value={everyHours ? s.minutes / 60 : s.minutes}
                onChange={(e) => {
                  const n = Math.max(1, Number(e.target.value) || 1);
                  patch({ schedule: { kind: 'every', minutes: everyHours ? n * 60 : n } });
                }}
              />
            </Field>
            <Select
              aria-label={ta('everyUnit')}
              value={everyHours ? 'h' : 'm'}
              onChange={(e) =>
                patch({
                  schedule: {
                    kind: 'every',
                    minutes:
                      e.target.value === 'h'
                        ? Math.max(1, Math.round(s.minutes / 60)) * 60
                        : Math.max(5, s.minutes),
                  },
                })
              }
              options={[
                { value: 'm', label: ta('minutes') },
                { value: 'h', label: ta('hours') },
              ]}
            />
          </div>
        )}
        {s.kind === 'once' && (
          <Field label={ta('onceAt')}>
            <Input
              type="datetime-local"
              value={toLocalInput(s.at)}
              onChange={(e) => {
                const at = new Date(e.target.value).getTime();
                if (Number.isFinite(at)) patch({ schedule: { kind: 'once', at } });
              }}
            />
          </Field>
        )}
      </div>
      <Field label={ta('bot')}>
        <Select value={f.bot ?? ''} onChange={(e) => patch({ bot: e.target.value || undefined })}>
          <option value="">{ta('botNone')}</option>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.icon} {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <ModelField value={f.model} models={models} onChange={(model) => patch({ model })} />
      <Field label={ta('tools')} hint={f.tools === 'read' ? ta('toolsReadHint') : undefined}>
        <Select
          value={f.tools}
          onChange={(e) => patch({ tools: e.target.value as AutoTaskInput['tools'] })}
          options={[
            { value: 'none', label: ta('toolsNone') },
            { value: 'read', label: ta('toolsRead') },
          ]}
        />
      </Field>
      {f.tools === 'read' && (
        <div className="auto-field" role="group" aria-labelledby={`${ids}-folder`}>
          <span className="auto-label" id={`${ids}-folder`}>
            {ta('folder')}
          </span>
          <div className="auto-inline">
            <span className="small auto-path" title={f.folder}>
              {f.folder ? f.folder.split(/[\\/]/).pop() : ta('folderNone')}
            </span>
            {root && f.folder !== root && (
              <Button variant="ghost" size="sm" onClick={() => patch({ folder: root })}>
                {ta('folderCurrent')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void api()
                  .workspace.pickChatFolder()
                  .then((r) => r && patch({ folder: r.path }))
              }
            >
              {ta('folderPick')}
            </Button>
            {f.folder && (
              <IconButton
                size="sm"
                label={ta('folderNone')}
                icon={<Icon name="x" size={11} />}
                onClick={() => patch({ folder: undefined })}
              />
            )}
          </div>
        </div>
      )}
      <div className="auto-field" role="group" aria-labelledby={`${ids}-deliver`}>
        <span className="auto-label" id={`${ids}-deliver`}>
          {ta('deliver')}
        </span>
        {(['telegram', 'discord', 'whatsapp'] as const).map((k) => (
          <Checkbox
            key={k}
            checked={f.deliver.includes(k)}
            onCheckedChange={(on) =>
              patch({ deliver: on ? [...f.deliver, k] : f.deliver.filter((x) => x !== k) })
            }
            label={
              <>
                {DELIVERY_NAMES[k]}{' '}
                {!can[k] && <span className="dim small">{ta('deliverOff')}</span>}
              </>
            }
          />
        ))}
        <div className="small dim">{ta('deliverHint')}</div>
      </div>
      <Checkbox
        label={ta('enabled')}
        checked={f.enabled}
        onCheckedChange={(on) => patch({ enabled: on })}
      />
      <div className="auto-actions">
        <Button
          variant="primary"
          disabled={!f.name.trim() || !f.prompt.trim()}
          onClick={() => void save()}
        >
          {id ? ta('save') : ta('create')}
        </Button>
        <Button onClick={onDone}>{ta('cancel')}</Button>
      </div>
    </div>
  );
}

function Runs({ runs }: { runs: AutoRun[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="auto-runs">
      <div className="auto-section">
        <span>{ta('history')}</span>
        {runs.some((r) => r.state !== 'running') && (
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (!(await confirmDialog(ta('clearAsk'), { danger: true }))) return;
              const s = await act(() => api().automations.clearRuns());
              if (s) setState({ automations: s });
            }}
          >
            {ta('clear')}
          </Button>
        )}
      </div>
      {runs.length === 0 && <p className="dim small">{ta('noRuns')}</p>}
      {runs.slice(0, 30).map((r) => {
        const isOpen = open === r.id;
        return (
          <div key={r.id} className={`auto-run auto-run-${r.state}`}>
            <Button
              variant="ghost"
              size="sm"
              className="auto-run-head"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : r.id)}
            >
              <RunState state={r.state} />
              <span className="auto-run-name">{r.taskName}</span>
              <span className="dim small">
                {when(r.startedAt)}
                {r.manual ? ` · ${ta('manual')}` : ''}
              </span>
            </Button>
            {!isOpen && r.state !== 'running' && (
              <div className="small dim auto-run-peek">{r.error ?? r.text.slice(0, 140)}</div>
            )}
            {isOpen && (
              <div className="auto-run-body">
                {r.state === 'running' && <div className="small dim">{ta('running')}</div>}
                {r.error && <div className="small auto-error">{r.error}</div>}
                {r.text && <div className="small auto-run-text">{r.text}</div>}
                {r.denied > 0 && (
                  <div className="small dim">
                    <Icon name="warning" size={14} /> {ta('denied', { n: r.denied })}
                  </div>
                )}
                {r.delivery?.map((d) => (
                  <div key={d} className="small auto-error">
                    {d}
                  </div>
                ))}
                <div className="dim small">
                  {r.model ?? ''}
                  {r.usd ? ` · $${r.usd.toFixed(4)}` : ''}
                </div>
                <div className="auto-actions">
                  {r.conversationId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      start={<Icon name="message" size={12} />}
                      onClick={() => {
                        newChat({
                          conversationId: r.conversationId,
                          title: r.taskName.slice(0, 60),
                        });
                        setState({ chatOpen: true });
                      }}
                    >
                      {ta('openChat')}
                    </Button>
                  )}
                  {r.text && (
                    <Button
                      variant="ghost"
                      size="sm"
                      start={<Icon name="copy" size={12} />}
                      onClick={() =>
                        void navigator.clipboard.writeText(r.text).then(() => toast(ta('copied')))
                      }
                    >
                      {ta('copy')}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------- Bots ----------------

const blankBot = (): BotInput => ({
  name: '',
  icon: '🤖',
  description: '',
  instructions: '',
  knowledge: '',
  mode: 'chat',
  docs: [],
  greeting: '',
});

function BotsTab({ bots }: { bots: BotDef[] }) {
  const [editing, setEditing] = useState<{ id?: string; input: BotInput } | null>(null);
  const templates: BotInput[] = [
    {
      ...blankBot(),
      name: ta('tplSupport'),
      icon: '🛍️',
      description: ta('tplSupportDesc'),
      instructions: ta('tplSupportInstr'),
      knowledge: ta('tplSupportKnow'),
      greeting: ta('greetingPh'),
    },
    {
      ...blankBot(),
      name: ta('tplReviewer'),
      icon: '🧑‍💻',
      description: ta('tplReviewerDesc'),
      instructions: ta('tplReviewerInstr'),
      mode: 'agent',
    },
    {
      ...blankBot(),
      name: ta('tplTutor'),
      icon: '📚',
      description: ta('tplTutorDesc'),
      instructions: ta('tplTutorInstr'),
    },
  ];
  if (editing)
    return <BotForm initial={editing.input} id={editing.id} onDone={() => setEditing(null)} />;
  return (
    <>
      <p className="dim small">{ta('botsIntro')}</p>
      <div className="auto-actions">
        <Button
          variant="primary"
          start={<Icon name="plus" size={14} />}
          onClick={() => setEditing({ input: blankBot() })}
        >
          {ta('newBot')}
        </Button>
        <Button
          start={<Icon name="download" size={14} />}
          onClick={() =>
            void act(() => api().automations.importBot()).then((r) => {
              if (!r) return;
              setState({ automations: r.status });
              toast(ta('imported'));
            })
          }
        >
          {ta('importBot')}
        </Button>
      </div>
      {bots.length === 0 && (
        <div className="auto-templates">
          <p className="dim small">{ta('noBots')}</p>
          {templates.map((tp) => (
            <Button
              key={tp.name}
              size="sm"

              onClick={() => setEditing({ input: tp })}
            >
              {tp.icon} {tp.name}
            </Button>
          ))}
        </div>
      )}
      {bots.map((b) => (
        <div key={b.id} className="auto-card">
          <div className="auto-card-head">
            <span className="auto-bot-icon" aria-hidden="true">
              {b.icon}
            </span>
            <div className="auto-card-text">
              <strong className="auto-card-title">{b.name}</strong>
              {b.description && <div className="dim small">{b.description}</div>}
              <div className="dim small">
                {b.mode === 'agent'
                  ? ta('modeAgent').split(' (')[0]
                  : ta('modeChat').split(' (')[0]}
                {b.model ? ` · ${b.model}` : ''}
              </div>
            </div>
          </div>
          <div className="auto-actions">
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="message" size={12} />}
              onClick={() => openBotChat(b)}
            >
              {ta('useInChat')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="edit" size={12} />}
              onClick={() =>
                setEditing({
                  id: b.id,
                  input: {
                    name: b.name,
                    icon: b.icon,
                    description: b.description,
                    instructions: b.instructions,
                    knowledge: b.knowledge,
                    model: b.model,
                    mode: b.mode,
                    docs: b.docs,
                    greeting: b.greeting,
                  },
                })
              }
            >
              {ta('edit')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="external" size={12} />}
              onClick={() =>
                void act(() => api().automations.exportBot(b.id)).then(
                  (ok) => ok && toast(ta('exported')),
                )
              }
            >
              {ta('exportBot')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="users" size={12} />}
              onClick={() =>
                void act(() => api().automations.saveAsAgent(b.id)).then(
                  (path) => path && toast(ta('asAgentDone', { path })),
                )
              }
            >
              {ta('asAgent')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="trash" size={12} />}
              onClick={async () => {
                if (!(await confirmDialog(ta('removeBotAsk', { name: b.name }), { danger: true })))
                  return;
                const s = await act(() => api().automations.deleteBot(b.id));
                if (s) setState({ automations: s });
              }}
            >
              {ta('remove')}
            </Button>
          </div>
        </div>
      ))}
    </>
  );
}

function BotForm({ initial, id, onDone }: { initial: BotInput; id?: string; onDone: () => void }) {
  const [f, setF] = useState<BotInput>(initial);
  const [docs, setDocs] = useState<DocSourceView[]>([]);
  const models = useModels();
  useEffect(() => {
    void api()
      .knowledge.docs()
      .then(setDocs)
      .catch(() => undefined);
  }, []);
  const patch = (p: Partial<BotInput>) => setF((x) => ({ ...x, ...p }));
  const ids = useId();
  const save = async () => {
    const input = { ...f, model: f.model || undefined };
    if (id) {
      const s = await act(() => api().automations.updateBot(id, input));
      if (!s) return;
      setState({ automations: s });
    } else {
      const r = await act(() => api().automations.createBot(input));
      if (!r) return;
      setState({ automations: r.status });
    }
    toast(ta('botSaved'));
    onDone();
  };
  return (
    <div className="auto-form">
      <div className="auto-field" role="group" aria-labelledby={`${ids}-icon`}>
        <span className="auto-label" id={`${ids}-icon`}>
          {ta('icon')}
        </span>
        <div className="auto-icons">
          {[...new Set([f.icon, ...ICONS])].map((i) => (
            <Button
              key={i}
              size="sm"
              pressed={f.icon === i}
              className="auto-icon"
              onClick={() => patch({ icon: i })}
            >
              {i}
            </Button>
          ))}
        </div>
      </div>
      <Field label={ta('name')}>
        <Input
          value={f.name}
          maxLength={60}
          onChange={(e) => patch({ name: e.target.value })}
          autoFocus
        />
      </Field>
      <Field label={ta('description')}>
        <Input
          value={f.description}
          maxLength={300}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </Field>
      <Field label={ta('instructions')}>
        <Textarea
          rows={6}
          value={f.instructions}
          placeholder={ta('instructionsPh')}
          onChange={(e) => patch({ instructions: e.target.value })}
        />
      </Field>
      <Field label={ta('knowledge')}>
        <Textarea
          rows={5}
          value={f.knowledge}
          placeholder={ta('knowledgePh')}
          onChange={(e) => patch({ knowledge: e.target.value })}
        />
      </Field>
      <ModelField value={f.model} models={models} onChange={(model) => patch({ model })} />
      <Field label={ta('mode')}>
        <Select
          value={f.mode}
          onChange={(e) => patch({ mode: e.target.value as BotInput['mode'] })}
          options={[
            { value: 'chat', label: ta('modeChat') },
            { value: 'agent', label: ta('modeAgent') },
          ]}
        />
      </Field>
      <div className="auto-field" role="group" aria-labelledby={`${ids}-docs`}>
        <span className="auto-label" id={`${ids}-docs`}>
          {ta('docs')}
        </span>
        {docs.length === 0 && <div className="small dim">{ta('docsNone')}</div>}
        {docs.map((d) => (
          <Checkbox
            key={d.id}
            checked={f.docs.includes(d.name)}
            onCheckedChange={(on) =>
              patch({ docs: on ? [...f.docs, d.name] : f.docs.filter((x) => x !== d.name) })
            }
            label={
              <>
                {d.name} <span className="dim small">{d.url}</span>
              </>
            }
          />
        ))}
      </div>
      <Field label={ta('greeting')}>
        <Input
          value={f.greeting}
          maxLength={500}
          placeholder={ta('greetingPh')}
          onChange={(e) => patch({ greeting: e.target.value })}
        />
      </Field>
      <div className="auto-actions">
        <Button variant="primary" disabled={!f.name.trim()} onClick={() => void save()}>
          {id ? ta('save') : ta('create')}
        </Button>
        <Button onClick={onDone}>{ta('cancel')}</Button>
      </div>
    </div>
  );
}

// ---------------- Widget ----------------

function WidgetTab({ bots, onGoBots }: { bots: BotDef[]; onGoBots: () => void }) {
  const [botId, setBotId] = useState<string>(bots[0]?.id ?? '');
  const bot = bots.find((b) => b.id === botId) ?? bots[0];
  const [w, setW] = useState(bot?.widget);
  const [origins, setOrigins] = useState((bot?.widget.origins ?? []).join('\n'));
  const [sendKey, setSendKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [vercel, setVercel] = useState<boolean | null>(null);
  const [keyMissing, setKeyMissing] = useState(false);
  useEffect(() => {
    setW(bot?.widget);
    setOrigins((bot?.widget.origins ?? []).join('\n'));
    setKeyMissing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when another bot is picked
  }, [bot?.id]);
  useEffect(() => {
    void api()
      .vercel.status()
      .then((s) => setVercel(s.connected))
      .catch(() => setVercel(false));
  }, []);
  if (!bot || !w)
    return (
      <PanelState
        kind="empty"
        icon={<Icon name="bot" size={20} />}
        title={ta('widgetNoBots')}
        action={<Button onClick={onGoBots}>{ta('widgetGoBots')}</Button>}
      />
    );
  const input = (): BotInput => ({
    name: bot.name,
    icon: bot.icon,
    description: bot.description,
    instructions: bot.instructions,
    knowledge: bot.knowledge,
    model: bot.model,
    mode: bot.mode,
    docs: bot.docs,
    greeting: bot.greeting,
    widget: {
      title: w.title,
      color: w.color,
      position: w.position,
      perMinute: w.perMinute,
      origins: origins
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    },
  });
  const saveSettings = async (quiet = false) => {
    const s = await act(() => api().automations.updateBot(bot.id, input()));
    if (s) {
      setState({ automations: s });
      if (!quiet) toast(ta('wSaved'));
    }
    return Boolean(s);
  };
  const snippet = bot.widget.vercelUrl
    ? `<script src="${bot.widget.vercelUrl}/widget.js" defer></script>`
    : '';
  return (
    <>
      <p className="dim small">{ta('widgetIntro')}</p>
      <Field label={ta('widgetBot')}>
        <Select value={bot.id} onChange={(e) => setBotId(e.target.value)}>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.icon} {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={ta('wTitle')}>
        <Input
          value={w.title}
          maxLength={60}
          onChange={(e) => setW({ ...w, title: e.target.value })}
        />
      </Field>
      <div className="auto-inline">
        <Field label={ta('wColor')} className="auto-inline-field">
          <Input
            type="color"
            className="auto-color"
            value={w.color}
            onChange={(e) => setW({ ...w, color: e.target.value })}
          />
        </Field>
        <Field label={ta('wPosition')} className="auto-inline-field">
          <Select
            value={w.position}
            onChange={(e) => setW({ ...w, position: e.target.value as 'left' | 'right' })}
            options={[
              { value: 'right', label: ta('wRight') },
              { value: 'left', label: ta('wLeft') },
            ]}
          />
        </Field>
      </div>
      <Field label={ta('wOrigins')}>
        <Textarea
          rows={2}
          value={origins}
          placeholder={ta('wOriginsPh')}
          onChange={(e) => setOrigins(e.target.value)}
        />
      </Field>
      <Field label={ta('wPerMinute')}>
        <Input
          type="number"
          className="auto-num"
          min={1}
          max={60}
          value={w.perMinute}
          onChange={(e) =>
            setW({ ...w, perMinute: Math.min(60, Math.max(1, Number(e.target.value) || 1)) })
          }
        />
      </Field>
      <div className="auto-actions">
        <Button onClick={() => void saveSettings()}>{ta('wSave')}</Button>
        <Button
          start={<Icon name="folder" size={12} />}
          onClick={async () => {
            if (!(await saveSettings(true))) return;
            const r = await act(() => api().automations.exportWidget(bot.id));
            if (r) toast(ta('wExported', { dir: r.dir }));
          }}
        >
          {ta('wExport')}
        </Button>
      </div>
      <div className="auto-publish">
        <Checkbox label={ta('wSendKey')} checked={sendKey} onCheckedChange={setSendKey} />
        <div className="small dim">{ta('wSendKeyHint')}</div>
        <Button
          variant="primary"
          className="auto-wide"
          disabled={vercel === false}
          loading={busy}
          start={<Icon name="vercel" size={14} />}
          onClick={async () => {
            if (!(await saveSettings(true))) return;
            setBusy(true);
            const r = await act(() => api().automations.publishWidget(bot.id, sendKey));
            setBusy(false);
            if (!r) return;
            setState({ automations: r.status });
            setKeyMissing(!r.keySet);
            toast(ta('wPublished', { url: r.url }));
          }}
        >
          {busy ? ta('wPublishing') : ta('wPublish')}
        </Button>
        {vercel === false && <div className="small dim">{ta('wNoVercel')}</div>}
      </div>
      {snippet && (
        <div className="auto-snippet">
          <div className="small">{ta('wSnippet')}</div>
          <code>{snippet}</code>
          <div className="auto-actions">
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="copy" size={12} />}
              onClick={() =>
                void navigator.clipboard.writeText(snippet).then(() => toast(ta('copied')))
              }
            >
              {ta('copy')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              start={<Icon name="external" size={12} />}
              onClick={(e) => openLink(bot.widget.vercelUrl!, e)}
            >
              {ta('wTest')}
            </Button>
          </div>
          {keyMissing && (
            <div className="small auto-error" role="alert">
              <Icon name="warning" size={12} /> {ta('wKeyMissing')}
            </div>
          )}
        </div>
      )}
      <p className="dim small auto-note">
        {ta('wModelNote', { model: bot.model ?? ta('modelAppDefault') })}
      </p>
      {bot.docs.length > 0 && <p className="dim small auto-note">{ta('wDocsNote')}</p>}
      <p className="dim small auto-note">
        <Icon name="warning" size={14} /> <span>{ta('wCost')}</span>
      </p>
    </>
  );
}

/** The model list shared by the task and bot forms; an unknown saved model stays selectable. */
function ModelField({
  value,
  models,
  onChange,
}: {
  value?: string;
  models: string[];
  onChange: (model: string | undefined) => void;
}) {
  return (
    <Field label={ta('model')}>
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">{ta('modelDefault')}</option>
        {[...new Set([...(value ? [value] : []), ...models])].map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** How a run ended, as an icon with a name: the coloured edge of the row is not enough. */
function RunState({ state }: { state: AutoRun['state'] }) {
  const icon = state === 'ok' ? 'check' : state === 'failed' ? 'warning' : 'clock';
  const label = state === 'ok' ? ta('runOk') : state === 'failed' ? ta('runFailed') : ta('running');
  return (
    <span className={`auto-run-state auto-run-state-${state}`} role="img" aria-label={label}>
      <Icon name={icon} size={12} />
    </span>
  );
}
