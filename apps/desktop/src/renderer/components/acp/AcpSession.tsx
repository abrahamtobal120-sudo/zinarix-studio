/**
 * 4.4a: external agents over ACP (Claude Code, Codex, Gemini CLI, Junie, OpenCode…), run by
 * main/acp.ts. Two dialogs opened from the Agents board:
 * - AcpLauncher: pick the agent (with whether it is installed) and the first message.
 * - AcpSession: the conversation as the agent reports it (text, reasoning, plan, each tool
 *   call with its diff or its terminal output), its permissions with the agent's own options,
 *   log in, the files it changed with "Abrir" and "Deshacer", and the box to write to it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AcpAgentView,
  AcpDiff,
  AcpItem,
  AcpPermissionKind,
  AcpSessionView,
} from '../../../shared/acp';
import { diffLines } from '../../../shared/checkpoints';
import { confirmDialog } from '../../confirm';
import { errText } from '../../errText';
import { api, openFile, toast, useStore } from '../../store';
import { Badge, Button, Field, Modal, Select, Spinner, Textarea } from '../../ui';
import type { BadgeTone } from '../../ui';
import { Icon } from '../Icon';
import { Markdown } from '../Markdown';
import { tacp as t } from './acpStrings';
import './acp.css';

const LAUNCH_EVENT = 'zinarix:acp-launch';
/**
 * A request made while the board was not mounted yet: it takes it when it mounts. A string is
 * the agent to preselect (4.4b: "Use" in the store).
 */
let launchPending: boolean | string = false;

/** Opens the Agents board's "Agente externo (ACP)" dialog (the palette command). */
export function openAcpLauncher(agentId?: string): void {
  launchPending = agentId ?? true;
  window.dispatchEvent(new CustomEvent(LAUNCH_EVENT));
}

/** The board listens for openAcpLauncher(). */
export function useAcpLaunchRequest(open: (agentId?: string) => void): void {
  useEffect(() => {
    const take = () => {
      if (!launchPending) return;
      const agent = typeof launchPending === 'string' ? launchPending : undefined;
      launchPending = false;
      open(agent);
    };
    take();
    window.addEventListener(LAUNCH_EVENT, take);
    return () => window.removeEventListener(LAUNCH_EVENT, take);
  }, [open]);
}

/** This window's ACP sessions, live. */
export function useAcpSessions(): Map<string, AcpSessionView> {
  const [map, setMap] = useState<Map<string, AcpSessionView>>(new Map());
  useEffect(() => {
    let on = true;
    const off = api().on((ev) => {
      if (ev.type !== 'acp:session') return;
      setMap((m) => new Map(m).set(ev.session.id, ev.session));
    });
    api()
      .acp.list()
      .then((list) => {
        if (!on) return;
        setMap((m) => {
          const next = new Map(m);
          for (const s of list) if (!next.has(s.id)) next.set(s.id, s);
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      on = false;
      off();
    };
  }, []);
  return map;
}

const STATE_TONE: Record<AcpSessionView['state'], BadgeTone> = {
  starting: 'info',
  auth: 'warn',
  idle: 'ok',
  working: 'info',
  waiting: 'warn',
  closed: 'neutral',
  failed: 'danger',
};

function baseName(p: string): string {
  return (
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || p
  );
}

/** The path shown relative to the session's folder when it is inside it. */
function shortPath(path: string, cwd: string): string {
  const norm = (s: string) => s.replace(/\\/g, '/');
  const p = norm(path);
  const c = norm(cwd).replace(/\/+$/, '');
  return p.toLowerCase().startsWith(c.toLowerCase() + '/') ? p.slice(c.length + 1) : p;
}

// ---------------------------------------------------------------------------------------
// Launcher
// ---------------------------------------------------------------------------------------

export function AcpLauncher({
  onClose,
  onStarted,
  initial,
}: {
  onClose: () => void;
  onStarted: (id: string) => void;
  /** The agent to preselect. */
  initial?: string;
}) {
  const root = useStore((s) => s.workspace?.root ?? null);
  const [agents, setAgents] = useState<AcpAgentView[] | null>(null);
  const [agentId, setAgentId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api()
      .acp.agents()
      .then((list) => {
        setAgents(list);
        setAgentId(
          (cur) =>
            cur ||
            (initial && list.some((a) => a.id === initial) ? initial : '') ||
            (list.find((a) => a.found) ?? list[0])?.id ||
            '',
        );
      })
      .catch((e: unknown) => toast(errText(e)));
  }, [initial]);

  const agent = agents?.find((a) => a.id === agentId);
  const start = async () => {
    if (!agent) return;
    setBusy(true);
    try {
      const id = await api().acp.start(agent.id, prompt.trim() || undefined);
      onStarted(id);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('launchTitle')}
      description={t('launchIntro')}
      onClose={onClose}
      className="acp-launch"
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={!agent || !root || busy}
            onClick={() => void start()}
            start={busy ? <Spinner size="sm" /> : <Icon name="play" size={12} />}
          >
            {busy ? t('starting') : t('start')}
          </Button>
        </>
      }
    >
      {!root && <p className="acp-warn">{t('noFolder')}</p>}
      {!agents ? (
        <Spinner />
      ) : (
        <form
          className="acp-launch-form"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <Field label={t('agent')}>
            <Select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
              options={agents.map((a) => ({
                value: a.id,
                label: `${a.name}${a.custom ? ` (${t('custom')})` : a.store ? ` (${t('fromStore', { v: a.store })})` : ''}${a.found ? '' : ` ${t('notFound')}`}`,
              }))}
            />
          </Field>
          {agent && (
            <p className="acp-cmd">
              <code>{[agent.command, ...agent.args].join(' ')}</code>
            </p>
          )}
          {agent && !agent.found && (
            <p className="acp-warn" role="status">
              {t('notFoundHint', { command: agent.command, install: agent.install ?? '' })}
            </p>
          )}
          <Field label={t('firstPrompt')}>
            <Textarea
              rows={4}
              value={prompt}
              placeholder={t('firstPromptPh')}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void start();
                }
              }}
            />
          </Field>
          <p className="acp-hint">{t('customHint')}</p>
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------------------

/** Unchanged lines kept around each change. */
const CONTEXT = 3;

function DiffBlock({ diff, cwd }: { diff: AcpDiff; cwd: string }) {
  const rows = useMemo(() => {
    const lines = diffLines(diff.oldText ?? '', diff.newText);
    const keep = lines.map((l) => l.kind !== 'same');
    const near = lines.map((_, i) => {
      for (let j = Math.max(0, i - CONTEXT); j <= Math.min(lines.length - 1, i + CONTEXT); j++)
        if (keep[j]) return true;
      return false;
    });
    const out: ({ kind: 'same' | 'add' | 'del'; text: string } | { kind: 'gap' })[] = [];
    lines.forEach((l, i) => {
      if (near[i]) out.push(l);
      else if (out[out.length - 1]?.kind !== 'gap') out.push({ kind: 'gap' });
    });
    return out.slice(0, 400);
  }, [diff]);
  return (
    <div className="acp-diff">
      <div className="acp-diff-head">
        <Icon name="file" size={12} /> <span>{shortPath(diff.path, cwd)}</span>
        {diff.oldText === null && <Badge tone="ok">{t('newFile')}</Badge>}
      </div>
      <pre aria-label={shortPath(diff.path, cwd)}>
        {rows.map((r, i) =>
          r.kind === 'gap' ? (
            <span key={i} className="acp-gap">
              ⋯{'\n'}
            </span>
          ) : (
            <span key={i} className={`acp-${r.kind}`}>
              {r.kind === 'add' ? '+ ' : r.kind === 'del' ? '- ' : '  '}
              {r.text.endsWith('\n') ? r.text : `${r.text}\n`}
            </span>
          ),
        )}
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------------------

const PERM_KEY: Record<
  AcpPermissionKind,
  'perm_allow_once' | 'perm_allow_always' | 'perm_reject_once' | 'perm_reject_always'
> = {
  allow_once: 'perm_allow_once',
  allow_always: 'perm_allow_always',
  reject_once: 'perm_reject_once',
  reject_always: 'perm_reject_always',
};

function Item({ item, s }: { item: AcpItem; s: AcpSessionView }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="acp-msg acp-user">
          <span className="acp-who">{t('you')}</span>
          <p>{item.text}</p>
        </div>
      );
    case 'agent':
      return (
        <div className="acp-msg acp-agent">
          <span className="acp-who">{s.agentName}</span>
          <Markdown text={item.text} streaming={s.state === 'working'} />
        </div>
      );
    case 'thought':
      return (
        <details className="acp-thought">
          <summary>{t('thinking')}</summary>
          <p>{item.text}</p>
        </details>
      );
    case 'plan':
      return (
        <div className="acp-plan">
          <span className="acp-who">{t('plan')}</span>
          <ol>
            {item.entries.map((e, i) => (
              <li key={i} data-status={e.status}>
                <Icon
                  name={
                    e.status === 'completed'
                      ? 'check'
                      : e.status === 'in_progress'
                        ? 'play'
                        : 'clock'
                  }
                  size={12}
                />{' '}
                {e.content}
              </li>
            ))}
          </ol>
        </div>
      );
    case 'notice':
      return <p className={`acp-notice acp-notice-${item.tone}`}>{item.text}</p>;
    case 'tool': {
      const tone: BadgeTone =
        item.status === 'completed' ? 'ok' : item.status === 'failed' ? 'danger' : 'info';
      return (
        <div className="acp-tool" data-status={item.status}>
          <div className="acp-tool-head">
            <Icon
              name={
                item.toolKind === 'execute'
                  ? 'terminal'
                  : item.toolKind === 'edit'
                    ? 'edit'
                    : 'wrench'
              }
              size={12}
            />
            <span className="acp-tool-title">{item.title}</span>
            <Badge tone={tone}>{t(`tool_${item.status}`)}</Badge>
          </div>
          {item.command && item.toolKind === 'execute' && item.command !== item.title && (
            <code className="acp-tool-cmd">$ {item.command}</code>
          )}
          {/* While a permission asks about it, its diff is shown there (once). */}
          {!s.permissions.some((p) => p.toolCallId === item.id) &&
            item.diffs.map((d, i) => <DiffBlock key={i} diff={d} cwd={s.cwd} />)}
          {item.terminals.map((id) => {
            const term = s.terminals[id];
            if (!term) return null;
            return (
              <div key={id} className="acp-term">
                <div className="acp-term-head">
                  <Icon name="terminal" size={12} /> {t('terminal')} · <code>{term.command}</code>{' '}
                  {term.running
                    ? t('running')
                    : t('exitCode', { code: String(term.exitCode ?? term.signal ?? '?') })}
                </div>
                <pre>{term.output}</pre>
              </div>
            );
          })}
          {item.text && <pre className="acp-tool-text">{item.text.slice(-4000)}</pre>}
        </div>
      );
    }
  }
}

export function AcpSession({
  session: s,
  onClose,
}: {
  session: AcpSessionView | undefined;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  // Follow the conversation while it grows.
  const count = s ? s.items.length + s.permissions.length : 0;
  const lastLen = s?.items[s.items.length - 1];
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count, lastLen]);

  if (!s)
    return (
      <Modal title={t('sessions')} onClose={onClose}>
        <p>{t('gone')}</p>
      </Modal>
    );

  const live = s.state === 'working' || s.state === 'waiting';
  const ended = s.state === 'closed' || s.state === 'failed';
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const send = () => {
    const msg = text.trim();
    if (!msg) return;
    if (live) return toast(t('busy'));
    setText('');
    // The turn runs until the agent ends it: not awaited here.
    api()
      .acp.prompt(s.id, msg)
      .catch((e: unknown) => toast(errText(e)));
  };
  const revert = async (path: string) => {
    const rel = shortPath(path, s.cwd);
    if (!(await confirmDialog(t('revertConfirm', { path: rel })))) return;
    await act(() => api().acp.revert(s.id, path), t('revertedToast', { path: rel }));
  };
  const endSession = async () => {
    if (!(await confirmDialog(t('closeConfirm', { agent: s.agentName })))) return;
    await act(() => api().acp.close(s.id));
  };
  const cost = s.usage?.cost;

  return (
    <Modal
      size="full"
      title={t('sessionTitle', { agent: s.agentName, title: s.title })}
      onClose={onClose}
      className="acp-session"
    >
      <div className="acp-body">
        <header className="acp-bar">
          <Badge tone={STATE_TONE[s.state]}>{t(`state_${s.state}`)}</Badge>
          {s.agentInfo && (
            <span className="acp-meta">
              {s.agentInfo.name}
              {s.agentInfo.version ? ` ${s.agentInfo.version}` : ''}
            </span>
          )}
          <span className="acp-meta" title={s.cwd}>
            <Icon name="folder" size={12} /> {baseName(s.cwd)}
          </span>
          {s.usage && (
            <span className="acp-meta">
              {t('usage', {
                used: s.usage.used.toLocaleString(),
                size: s.usage.size.toLocaleString(),
              })}
            </span>
          )}
          {cost && (
            <span className="acp-meta">
              {t('cost', {
                cost: `${cost.amount.toFixed(cost.amount < 1 ? 3 : 2)} ${cost.currency}`,
              })}
            </span>
          )}
          <span className="acp-grow" />
          {s.modes && (
            <label className="acp-mode">
              <span>{t('mode')}</span>
              <Select
                aria-label={t('mode')}
                value={s.modes.current}
                disabled={ended || busy}
                onChange={(e) => void act(() => api().acp.setMode(s.id, e.target.value))}
                options={s.modes.available.map((m) => ({ value: m.id, label: m.name }))}
              />
            </label>
          )}
          {live && (
            <Button
              size="sm"
              start={<Icon name="stop" size={12} />}
              onClick={() => void act(() => api().acp.cancel(s.id))}
            >
              {t('stop')}
            </Button>
          )}
          {!ended && (
            <Button size="sm" variant="ghost" onClick={() => void endSession()}>
              {t('closeSession')}
            </Button>
          )}
        </header>

        <div className="acp-main">
          <section className="acp-log" aria-live="polite" aria-busy={live}>
            {!s.items.length && s.state === 'idle' && <p className="acp-empty">{t('empty')}</p>}
            {s.items.map((it, i) => (
              <Item key={it.kind === 'tool' ? `t-${it.id}` : i} item={it} s={s} />
            ))}
            {(s.state === 'starting' || s.state === 'working') && (
              <div className="acp-working">
                <Spinner size="sm" /> {t(`state_${s.state}`)}
              </div>
            )}
            {s.error && s.state !== 'auth' && (
              <p className="acp-notice acp-notice-error">{s.error}</p>
            )}

            {s.state === 'auth' && (
              <div
                className="acp-ask"
                role="group"
                aria-label={t('authTitle', { agent: s.agentName })}
              >
                <h3>{t('authTitle', { agent: s.agentName })}</h3>
                <p>{t('authHint')}</p>
                <div className="acp-ask-buttons">
                  {s.authMethods.map((m) => (
                    <Button
                      key={m.id}
                      variant="primary"
                      disabled={busy}
                      title={m.description}
                      onClick={() => void act(() => api().acp.authenticate(s.id, m.id))}
                    >
                      {m.name}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {s.permissions.map((p) => (
              <div
                key={p.toolCallId}
                className="acp-ask"
                role="group"
                aria-label={t('permissionTitle', { agent: s.agentName })}
              >
                <h3>
                  <Icon name="shield" size={14} /> {t('permissionTitle', { agent: s.agentName })}
                </h3>
                <p className="acp-ask-what">{p.title}</p>
                {p.command && <code className="acp-tool-cmd">$ {p.command}</code>}
                {p.diffs.map((d, i) => (
                  <DiffBlock key={i} diff={d} cwd={s.cwd} />
                ))}
                <div className="acp-ask-buttons">
                  {p.options.map((o) => (
                    <Button
                      key={o.optionId}
                      variant={
                        o.kind === 'allow_once'
                          ? 'primary'
                          : o.kind.startsWith('reject')
                            ? 'danger'
                            : 'secondary'
                      }
                      disabled={busy}
                      title={t(PERM_KEY[o.kind])}
                      onClick={() =>
                        void act(() => api().acp.answer(s.id, p.toolCallId, o.optionId))
                      }
                    >
                      {o.name}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
            <div ref={end} />
          </section>

          <aside className="acp-side" aria-label={t('changes', { n: s.changes.length })}>
            <h3>{t('changes', { n: s.changes.length })}</h3>
            {!s.changes.length ? (
              <p className="acp-empty">{t('noChanges')}</p>
            ) : (
              <ul className="acp-changes">
                {s.changes.map((c) => (
                  <li key={c.path} data-reverted={c.reverted || undefined}>
                    <span className="acp-change-path" title={c.path}>
                      {shortPath(c.path, s.cwd)}
                    </span>
                    <span className="acp-change-stats">
                      {c.reverted ? (
                        t('reverted')
                      ) : (
                        <>
                          <span className="acp-add">+{c.added}</span>{' '}
                          <span className="acp-del">−{c.removed}</span>
                          {c.created ? ` · ${t('newFile')}` : ''}
                        </>
                      )}
                    </span>
                    <span className="acp-change-actions">
                      {!c.reverted && (
                        <Button size="sm" variant="ghost" onClick={() => void openFile(c.path)}>
                          {t('open')}
                        </Button>
                      )}
                      {!c.reverted && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void revert(c.path)}
                        >
                          {t('revert')}
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {s.commands.length > 0 && (
              <p className="acp-hint">
                {t('commands', {
                  agent: s.agentName,
                  list: s.commands.map((c) => `/${c.name}`).join(', '),
                })}
              </p>
            )}
          </aside>
        </div>

        <form
          className="acp-compose"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Textarea
            aria-label={t('message', { agent: s.agentName })}
            rows={2}
            value={text}
            disabled={ended}
            placeholder={t('messagePh')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button
            type="submit"
            variant="primary"
            disabled={ended || live || !text.trim()}
            start={<Icon name="send" size={12} />}
          >
            {t('send')}
          </Button>
        </form>
      </div>
    </Modal>
  );
}
