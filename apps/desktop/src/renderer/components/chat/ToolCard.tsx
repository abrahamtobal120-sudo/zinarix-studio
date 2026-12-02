import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ToolDecision } from '../../../shared/api';
import { t, type Key } from '../../i18n';
import { languageFor, monaco } from '../../monaco';
import { monacoTheme } from '../../themes';
import { useStore } from '../../store';
import { Badge, Button, Kbd } from '../../ui';
import type { BadgeTone } from '../../ui';
import { Icon, type IconName } from '../Icon';
import { ProviderLogo } from '../ProviderLogo';
import { Markdown } from '../Markdown';
import { QuestionCard } from '../AgentPlan';
import type { ToolStep } from './types';
import { ApprovalRow } from './ApprovalRow';
import { GeneratedImages } from './GeneratedImages';
import { SHOWN_OUTPUT, ToolDetails } from './ToolDetails';
import { McpAppFrame } from '../mcpApps/McpAppFrame';
import { announceApproval, announceQuestion, announceToolEnd, approvalText } from './agentA11y';
import { nameDiffSides } from '../../readerTexts';

export const TOOL_ICON: Record<string, IconName> = {
  list_dir: 'folder',
  read_file: 'file',
  search: 'search',
  edit_file: 'edit',
  write_file: 'filePlus',
  apply_patch: 'edit',
  run_command: 'terminal',
  tree: 'tree',
  glob: 'filter',
  read_many_files: 'books',
  web_fetch: 'globe',
  browser_open: 'globe',
  browser_read: 'eye',
  browser_click: 'pointer',
  browser_type: 'keyboard',
  browser_scroll: 'arrowsV',
  browser_back: 'back',
  network_status: 'wifi',
  http_request: 'plug',
  sql_query: 'database',
  read_system_file: 'file',
  write_system_file: 'wrench',
  set_env_var: 'settings',
  security_scan_project: 'shield',
  audit_dependencies: 'package',
  security_check_system: 'monitor',
  port_scan: 'wifi',
  check_site_security: 'lock',
  file_hash: 'hash',
  list_ai_models: 'cpu',
  delegate_to_ai: 'users',
  agent_message: 'send',
  critic_review: 'eye',
  risk_check: 'shield',
  goal_check: 'check',
  mail_accounts: 'users',
  mail_folders: 'folder',
  mail_list: 'mail',
  mail_read: 'mail',
  mail_mark: 'star',
  mail_move: 'archive',
  mail_save_draft: 'mail',
  mail_send: 'send',
  supabase_accounts: 'users',
  supabase_projects: 'supabase',
  supabase_project_info: 'supabase',
  supabase_tables: 'database',
  supabase_columns: 'columns',
  supabase_query: 'database',
  supabase_pause: 'pause',
  supabase_restore: 'play',
  vercel_accounts: 'users',
  vercel_projects: 'vercel',
  vercel_project: 'vercel',
  vercel_deployments: 'cloud',
  vercel_logs: 'scroll',
  vercel_redeploy: 'refresh',
  vercel_promote: 'arrowDown',
  vercel_cancel: 'stop',
  vercel_set_env: 'key',
};

export const STATUS_ICON: Record<ToolStep['status'], IconName> = {
  running: 'clock',
  approval: 'pause',
  ok: 'check',
  error: 'x',
};

/** Tone and text of each state: the icon and the word tell them apart without colour. */
const STATUS_BADGE: Record<ToolStep['status'], { tone: BadgeTone; key: Key }> = {
  running: { tone: 'info', key: 'toolStateRunning' },
  approval: { tone: 'warn', key: 'toolStateApproval' },
  ok: { tone: 'ok', key: 'toolStateOk' },
  error: { tone: 'danger', key: 'toolStateError' },
};

/** Account a mail / Supabase / Vercel tool works on, when the AI picked one ("" for the one open in the panel). */
export function mailFrom(a: Record<string, unknown>): string {
  return typeof a.account === 'string' && a.account ? `${a.account} · ` : '';
}

export function toolTitle(step: ToolStep): string {
  const a = step.args;
  switch (step.name) {
    case 'run_command':
      return String(a.command ?? '');
    case 'search':
      return `"${String(a.query ?? '')}"`;
    case 'glob':
      return String(a.pattern ?? '');
    case 'read_many_files':
      return Array.isArray(a.paths) ? a.paths.join(', ') : String(a.pattern ?? '');
    case 'browser_open':
    case 'web_fetch':
      return String(a.url ?? '');
    case 'browser_click':
      return `[${String(a.ref ?? '')}]`;
    case 'browser_type':
      return `[${String(a.ref ?? '')}] "${String(a.text ?? '')}"`;
    case 'browser_scroll':
      return String(a.direction ?? '');
    case 'browser_read':
    case 'browser_back':
      return '';
    case 'network_status':
    case 'port_scan':
      return String(a.target ?? '');
    case 'check_site_security':
      return String(a.url ?? '');
    case 'http_request':
      return `${String(a.method ?? 'GET')} ${String(a.url ?? '')}`;
    case 'sql_query':
      return String(a.query ?? '');
    case 'set_env_var':
      return `${String(a.name ?? '')} (${a.scope === 'user' ? t('envPermanent') : t('envSession')})`;
    case 'list_ai_models':
      return '';
    case 'delegate_to_ai':
      return `${String(a.model ?? '')} · ${String(a.task ?? '').slice(0, 120)}`;
    case 'agent_message':
      return `→ ${String(a.to ?? '')} · ${String(a.text ?? '').slice(0, 120)}`;
    case 'critic_review':
      return Array.isArray(a.files) ? a.files.map(String).join(', ') : '';
    case 'goal_check':
      return `${Number(a.round) ? `${Number(a.round)}/${String(a.of ?? '')} · ` : ''}${Array.isArray(a.commands) ? a.commands.map(String).join(' · ') : ''}`;
    case 'risk_check':
      return `${String(a.model ?? '')} · ${String(a.command ?? '').slice(0, 120)}`;
    case 'mail_accounts':
    case 'supabase_accounts':
    case 'vercel_accounts':
      return '';
    case 'supabase_projects':
    case 'vercel_projects':
      return [a.account, a.team].filter(Boolean).map(String).join(' · ');
    case 'supabase_project_info':
    case 'supabase_tables':
    case 'supabase_pause':
    case 'supabase_restore':
      return `${mailFrom(a)}${String(a.ref ?? '')}`;
    case 'supabase_columns':
      return `${mailFrom(a)}${String(a.ref ?? '')} · ${String(a.schema ?? 'public')}.${String(a.table ?? '')}`;
    case 'supabase_query':
      return `${mailFrom(a)}${String(a.ref ?? '')} · ${String(a.sql ?? '').slice(0, 160)}`;
    case 'vercel_project':
    case 'vercel_deployments':
      return `${mailFrom(a)}${String(a.project ?? '')}`;
    case 'vercel_logs':
    case 'vercel_cancel':
      return `${mailFrom(a)}${String(a.deployment ?? '')}`;
    case 'vercel_redeploy':
      return `${mailFrom(a)}${String(a.deployment ?? '')}${a.production === true ? ' → production' : ''}`;
    case 'vercel_promote':
      return `${mailFrom(a)}${String(a.project ?? '')} → ${String(a.deployment ?? '')}`;
    case 'vercel_set_env':
      return `${mailFrom(a)}${String(a.project ?? '')} · ${String(a.key ?? '')}`;
    case 'mail_folders':
      return mailFrom(a).replace(/ · $/, '');
    case 'mail_list':
      return `${mailFrom(a)}${String(a.folder ?? 'INBOX')}${a.query ? ` · "${String(a.query)}"` : ''}`;
    case 'mail_read':
    case 'mail_mark':
      return `${mailFrom(a)}${String(a.folder ?? 'INBOX')} #${String(a.uid ?? '')}`;
    case 'mail_move':
      return `${mailFrom(a)}${String(a.folder ?? 'INBOX')} #${String(a.uid ?? '')} → ${String(a.to ?? '')}`;
    case 'mail_save_draft':
    case 'mail_send':
      return `${mailFrom(a)}${String(a.to ?? '')} · ${String(a.subject ?? '')}`;
    case 'apply_patch':
      return patchFiles(String(a.patch ?? '')).join(', ');
    default:
      return String(a.path ?? '.');
  }
}

/** The files an apply_patch text names (Codex sections or unified diff headers). */
export function patchFiles(patch: string): string[] {
  const out = new Set<string>();
  for (const line of patch.split(/\r?\n/)) {
    const m =
      /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/.exec(line) ??
      /^\*\*\* Move to:\s*(.+)$/.exec(line) ??
      /^\+\+\+ (?:b\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (m && m[1]!.trim() !== '/dev/null') out.add(m[1]!.trim());
    const gone = /^--- (?:a\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (gone && gone[1]!.trim() !== '/dev/null') out.add(gone[1]!.trim());
  }
  return [...out];
}

export function DiffView({ before, after, path }: { before: string; after: string; path: string }) {
  const host = useRef<HTMLDivElement>(null);
  const theme = useStore((s) => s.settings.theme);
  useEffect(() => {
    if (!host.current) return;
    const lang = languageFor(path);
    const a = monaco.editor.createModel(before, lang);
    const b = monaco.editor.createModel(after, lang);
    const diff = monaco.editor.createDiffEditor(host.current, {
      readOnly: true,
      renderSideBySide: false,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      theme: monacoTheme(theme),
      hideUnchangedRegions: { enabled: true },
      fontSize: 12,
    });
    diff.setModel({ original: a, modified: b });
    nameDiffSides(diff, path);
    return () => {
      diff.dispose();
      a.dispose();
      b.dispose();
    };
  }, [before, after, path, theme]);
  return <div className="tool-diff" ref={host} />;
}

type ToolStatus = ToolStep['status'];

/**
 * The state the card shows and, for one cross-fade, the one it just left. `moved` turns on at
 * the first change: a card drawn from the history (already done) shows its state still.
 */
export function useStatusChange(status: ToolStatus): {
  from: ToolStatus | null;
  moved: boolean;
  settled: () => void;
} {
  const [shown, setShown] = useState(status);
  const [from, setFrom] = useState<ToolStatus | null>(null);
  const [moved, setMoved] = useState(false);
  if (shown !== status) {
    // Adjusting state while rendering (React's "previous props" pattern): no extra frame.
    setFrom(shown);
    setShown(status);
    setMoved(true);
  }
  return { from, moved, settled: useCallback(() => setFrom(null), []) };
}

/** The state icon: the old one fades out under the new one, which fades in (pops on success). */
function StatusIcon({ status }: { status: ToolStatus }) {
  const { from, moved, settled } = useStatusChange(status);
  const icon = (s: ToolStatus) => (
    <Icon name={STATUS_ICON[s]} size={12} className={s === 'running' ? 'spin-slow' : undefined} />
  );
  return (
    <span className="tool-status-ico">
      {from && from !== status && (
        <span key={`out-${from}`} className="tool-status-out" onAnimationEnd={settled}>
          {icon(from)}
        </span>
      )}
      <span key={status} className={moved ? `tool-status-in ${status}` : undefined}>
        {icon(status)}
      </span>
    </span>
  );
}

export const ToolCard = memo(function ToolCard({
  step,
  rid,
  onDecide: decideFor,
  onAnswer,
  live = false,
}: {
  step: ToolStep;
  rid?: string;
  /**
   * F6.2.3: the answer is being written now. A quick tool may first be drawn already done;
   * in a live answer its end is still said (once). From the history it is not.
   */
  live?: boolean;
  onDecide: (toolCallId: string, d: ToolDecision, rid?: string) => void;
  onAnswer: (toolCallId: string, answer: string[] | null, rid?: string) => void;
}) {
  const onDecide = (d: ToolDecision) => decideFor(step.id, d, rid);
  // Stable while the step is the same: the question card does not get a new function per token.
  const answerQuestion = useCallback(
    (a: string[] | null) => onAnswer(step.id, a, rid),
    [onAnswer, step.id, rid],
  );
  const [open, setOpen] = useState(step.status === 'approval');
  useEffect(() => {
    if (step.status === 'approval') setOpen(true);
  }, [step.status]);
  const icon = TOOL_ICON[step.name] ?? 'wrench';
  const asking = step.status === 'approval' && step.name !== 'ask_user';
  // Enter only on the card itself (a focused button keeps its own Enter); Esc anywhere in it but
  // a text field. Both stop here so the chat does not also act on them.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (e.key === 'Enter' && el === e.currentTarget) {
      e.preventDefault();
      e.stopPropagation();
      onDecide('approve');
    } else if (e.key === 'Escape' && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      e.preventDefault();
      e.stopPropagation();
      onDecide('deny');
    }
  };
  const p = step.preview;
  // Only a card that appears while the agent works rises in; one from the history is just there.
  const fresh = useRef(step.status === 'running' || step.status === 'approval').current;
  // It shakes once when it fails in front of the user, not when it was drawn already failed.
  const failed = useStatusChange(step.status).moved && step.status === 'error';
  // F6.2.3: an approval or a question is said once, when it appears (the focus does not move;
  // Alt+A goes to it); the end of a tool, as detail. A card from the history says nothing.
  const asked = step.status === 'approval' && step.name === 'ask_user' ? p?.question?.question : '';
  useEffect(() => {
    if (asking) announceApproval(step);
    else if (asked) announceQuestion(asked);
    // Only when the card starts to wait: `step` changes with every token of other tools.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, asked]);
  const was = useRef(step.status);
  useEffect(() => {
    const before = was.current;
    was.current = step.status;
    const changed = before !== step.status && (before === 'running' || before === 'approval');
    // First drawn already done (`before` is its own state) inside an answer being written.
    if (changed || (live && before === step.status)) announceToolEnd(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.status]);
  const warningId = useId();
  const warned = Boolean(open && p?.warning && step.status === 'approval');
  return (
    <div
      className={`tool-card ${step.status} ${p?.risk ? `risk-${p.risk}` : ''}${fresh ? ' tool-card-in' : ''}${failed ? ' tool-card-failed' : ''}`}
      // While it waits, the card itself takes the focus: Enter approves, Esc denies.
      tabIndex={asking ? 0 : undefined}
      role={asking ? 'group' : undefined}
      // F6.2.3 (A-06): named by what is asked and its risk, not by a fixed text.
      aria-label={asking ? approvalText(step) : undefined}
      aria-describedby={asking && warned ? warningId : undefined}
      onKeyDown={asking ? onKey : undefined}
    >
      <Button
        variant="ghost"
        className="tool-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="tool-icon" aria-hidden="true">
          <Icon name={icon} size={14} />
        </span>
        {step.agent && (
          <span className="tool-helper" title={t('helperTitle', { model: step.agent })}>
            <ProviderLogo id={step.agent.split('/')[0]!} size={12} />
            {step.agent.split('/').slice(1).join('/')}
          </span>
        )}
        <span className="tool-name">{step.name}</span>
        <span className="tool-arg" title={toolTitle(step)}>
          {toolTitle(step)}
        </span>
        {step.summary && <span className="tool-summary">{step.summary}</span>}
        <Badge
          tone={STATUS_BADGE[step.status].tone}
          className="tool-status"
          icon={<StatusIcon status={step.status} />}
        >
          {t(STATUS_BADGE[step.status].key)}
        </Badge>
        <span className={`tool-chevron ${open ? 'open' : ''}`} aria-hidden="true">
          <Icon name="chevron" size={12} />
        </span>
      </Button>
      {open && (
        <div className="tool-body">
          {p?.warning && step.status === 'approval' && (
            <div id={warningId} className={`tool-warning ${p.risk ?? 'medium'}`}>
              <Icon name={p.risk === 'high' ? 'shield' : 'warning'} size={14} />
              <span>{p.warning}</span>
            </div>
          )}
          {p?.delegate && (
            <div className="tool-delegate">
              <ProviderLogo id={p.delegate.model.split('/')[0]!} size={18} />
              <div>
                <b>{p.delegate.model}</b>
                <span>{p.delegate.mode === 'agent' ? t('delegateAgent') : t('delegateChat')}</span>
              </div>
            </div>
          )}
          {p?.action && p.url === undefined && !p.delegate && (
            <div className="tool-web">
              <b>{p.action}</b>
              {p.path && p.before === undefined ? (
                <>
                  {' '}
                  · <span className="tool-url">{p.path}</span>
                </>
              ) : null}
            </div>
          )}
          {p?.command !== undefined && (
            <pre className={`tool-cmd ${p.delegate ? 'tool-task' : ''}`}>
              {step.name === 'run_command' ? `$ ${p.command}` : p.command}
            </pre>
          )}
          {p?.url !== undefined && (
            <div className="tool-web">
              <Icon name="globe" size={13} /> <b>{p.action}</b> ·{' '}
              <span className="tool-url">{p.url}</span>
            </div>
          )}
          {p?.path !== undefined && p.before !== undefined && p.after !== undefined && (
            <DiffView before={p.before} after={p.after} path={p.path} />
          )}
          {step.output &&
            (step.name === 'delegate_to_ai' ||
            step.name === 'critic_review' ||
            step.name === 'goal_check' ? (
              <div className="tool-output tool-helper-answer">
                <Markdown
                  text={step.output.slice(-SHOWN_OUTPUT)}
                  streaming={step.status === 'running'}
                />
              </div>
            ) : (
              <pre className="tool-output">{step.output.slice(-SHOWN_OUTPUT)}</pre>
            ))}
          {/* Dig deeper: exact arguments, time, the whole result, to copy. */}
          <ToolDetails step={step} />
        </div>
      )}
      {/* F6.4.4: the pictures generate_image made, named by what was asked for. */}
      <GeneratedImages step={step} />
      {/* 4.1d: the MCP App of the tool, in a sandboxed frame (open or not, like the pictures). */}
      {step.app && <McpAppFrame app={step.app} rid={rid} />}
      {step.status === 'approval' && step.name === 'ask_user' && p?.question && (
        <QuestionCard q={p.question} onAnswer={answerQuestion} />
      )}
      {asking && (
        <ApprovalRow
          label={t('approvalCardLabel', { name: step.name })}
          onDecide={onDecide}
          risk={p?.risk}
          always={
            p?.noAlways
              ? undefined
              : // "Always" for run_command only covers this exact command (approvalKey in main/agent.ts).
                {
                  label: step.name === 'run_command' ? t('approveAlwaysCmd') : t('approveAlways'),
                  tooltip:
                    step.name === 'run_command'
                      ? t('approveAlwaysCmdTitle')
                      : step.name === 'delegate_to_ai'
                        ? t('approveAlwaysDelegateTitle')
                        : t('approveAlwaysTitle'),
                }
          }
          hint={
            <>
              <Kbd keys="Enter" /> {t('approvalEnter')} · <Kbd keys="Esc" /> {t('approvalEsc')}
            </>
          }
        />
      )}
    </div>
  );
});
