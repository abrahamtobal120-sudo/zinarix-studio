import type { ActiveRulesView, AgentKitView, ChatContext } from '../../../shared/api';
import { QUEUE_RETRY_DELAYS } from '../../../shared/chatQueue';
import { t, type Key } from '../../i18n';
import { setState } from '../../store';
import { Icon } from '../Icon';
import { fileIcon } from '../icons';
import { OfflineGames } from '../OfflineGames';
import { ps } from '../PhasesPanel';
import { tv } from '../video/strings';
import type { TerminalSession } from '../Terminal';
import { contextLabel } from './types';
import {
  REASONING_KEY,
  ruleReason,
  shortcutOf,
  type PendingImage,
  type ReasoningLevel,
  type Suggest,
} from './helpers';
import { IconButton, Menu, type MenuItem } from '../../ui';
import './composer.css';

/**
 * The pieces of the chat that only draw: the empty state, the menus of the message box,
 * the "/" and "@" list, the queue and the pending attachments. The state lives in
 * ChatSession (Chat.tsx); these get it through props.
 */

/** What an empty chat shows: connect a provider, offline games, the bot intro or the hints. */
export function ChatEmpty({
  noProviders,
  online,
  bot,
  agentMode,
}: {
  noProviders: boolean;
  online: boolean;
  bot: { icon: string; name: string; description?: string; greeting?: string } | undefined;
  agentMode: boolean;
}) {
  return (
    <div className="chat-empty">
      {noProviders ? (
        <>
          <img className="chat-logo" src="./logo.svg" alt="" />
          <p>{t('noProviders')}</p>
          <button className="primary" onClick={() => setState({ modal: { kind: 'providers' } })}>
            {t('connectProvider')}
          </button>
          <OfflineGames offline={!online} />
        </>
      ) : !online ? (
        <OfflineGames offline />
      ) : bot ? (
        <div className="chat-hints chat-bot-intro">
          <p className="chat-bot-name">
            <span aria-hidden="true">{bot.icon}</span> <strong>{bot.name}</strong>
          </p>
          {bot.description && <p className="dim">{bot.description}</p>}
          {bot.greeting && <p className="chat-bot-greeting">{bot.greeting}</p>}
        </div>
      ) : (
        <div className="dim chat-hints">
          <p className="chat-mode-hint" title={agentMode ? t('agentHint') : undefined}>
            {agentMode ? t('agentHintShort') : t('chatHint')}
          </p>
          <div className="chat-keys" title={t('chatTips')}>
            <span>
              <kbd>/</kbd> {t('chatKeyCommands')}
            </span>
            <span>
              <kbd>@</kbd> {t('chatKeyMention')}
            </span>
            <span>
              <kbd>{shortcutOf('ai.askSelection')}</kbd> {t('includeFile')}
            </span>
            <span>
              <kbd>{shortcutOf('ai.edit')}</kbd> {t('aiEdit')}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Remembers the reasoning level for the next chats. */
function saveReasoning(v: ReasoningLevel | ''): void {
  if (v) localStorage.setItem(REASONING_KEY, v);
  else localStorage.removeItem(REASONING_KEY);
}

/** The reasoning select of the pill, once a level is set (the "+" menu has a submenu for it). */
export function ReasoningSelect({
  value,
  onChange,
}: {
  value: ReasoningLevel | '';
  onChange: (v: ReasoningLevel | '') => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => {
        const v = e.target.value as ReasoningLevel | '';
        onChange(v);
        saveReasoning(v);
      }}
    >
      <option value="">{t('reasoningAuto')}</option>
      <option value="low">{t('reasoningLow')}</option>
      <option value="medium">{t('reasoningMedium')}</option>
      <option value="high">{t('reasoningHigh')}</option>
    </select>
  );
}

/** Images waiting to be sent with the next message. */
export function PendingImages({
  images,
  onRemove,
}: {
  images: PendingImage[];
  onRemove: (index: number) => void;
}) {
  if (images.length === 0) return null;
  return (
    <div className="chat-images">
      {images.map((im, k) => (
        <span key={k} className="chat-image" title={im.name}>
          <img src={`data:${im.mediaType};base64,${im.data}`} alt={im.name} />
          <button
            aria-label={t('removeAttachment')}
            title={t('removeAttachment')}
            onClick={() => onRemove(k)}
          >
            <Icon name="x" size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** Files and terminal output attached to the next message (shared by every chat). */
export function PendingAttachments({ attachments }: { attachments: ChatContext[] }) {
  if (attachments.length === 0) return null;
  return (
    <div className="chat-attachments">
      {attachments.map((c) => (
        <span key={c.source} className="chat-attachment" title={c.content.slice(-600)}>
          <Icon name={c.source.startsWith('terminal:') ? 'terminal' : 'paperclip'} size={12} />{' '}
          {contextLabel(c.source)}
          <button
            aria-label={t('removeAttachment')}
            title={t('removeAttachment')}
            onClick={() =>
              setState((st) => ({
                chatAttachments: st.chatAttachments.filter((x) => x.source !== c.source),
              }))
            }
          >
            <Icon name="x" size={11} />
          </button>
        </span>
      ))}
    </div>
  );
}

/** The rules in use for this chat and the ones that can be added with "@name" (a submenu of "+"). */
export function rulesMenuItems({
  view,
  readOnly,
  onOpen,
  onMention,
  onEdit,
  onInit,
}: {
  view: ActiveRulesView;
  /** The chat works in its own folder: the rule files are not opened in the editor. */
  readOnly: boolean;
  onOpen: (path: string) => void;
  onMention: (name: string) => void;
  onEdit: () => void;
  onInit: () => void;
}): MenuItem[] {
  const tokens = (n: number) => t('rulesTokens', { tokens: n.toLocaleString() });
  const items: MenuItem[] = [
    { type: 'label', label: `${t('rulesPanel')} · ${tokens(view.tokens)}` },
  ];
  if (view.active.length === 0) items.push({ type: 'label', label: t('rulesNone') });
  for (const r of view.active) {
    const cut = view.truncated.includes(r.path) ? ` · ${t('rulesCut')}` : '';
    items.push({
      icon: <Icon name="scroll" size={13} />,
      label: r.path,
      hint: `${ruleReason(r.reason)}${cut} · ${tokens(r.tokens)}`,
      title: r.description || r.path,
      disabled: readOnly,
      onSelect: () => onOpen(r.path),
    });
  }
  if (view.available.length > 0) {
    items.push({ type: 'separator' }, { type: 'label', label: t('rulesAvailable') });
    for (const r of view.available) {
      items.push({
        icon: <Icon name="plus" size={13} />,
        label: `@${r.name}`,
        hint: r.applies === 'glob' ? r.globs.join(', ') : r.description || r.path,
        title: r.description || r.path,
        onSelect: () => onMention(r.name),
      });
    }
  }
  items.push(
    { type: 'separator' },
    { icon: <Icon name="edit" size={13} />, label: t('rulesEdit'), onSelect: onEdit },
    { icon: <Icon name="filePlus" size={13} />, label: '/init', onSelect: onInit },
  );
  return items;
}

const REASONING_LEVELS: [ReasoningLevel | '', Key][] = [
  ['', 'reasoningAuto'],
  ['low', 'reasoningLow'],
  ['medium', 'reasoningMedium'],
  ['high', 'reasoningHigh'],
];

/**
 * The "+" menu of the message box with its button: attach, options, panels and the terminals.
 * The agent kit and the rules are submenus; the reasoning level is a submenu of radio rows.
 */
export function AddMenu({
  open,
  onOpenChange,
  terminals,
  reasoning,
  agentMode,
  computerOn,
  saverOn,
  includeFile,
  tasks,
  showTasks,
  kit,
  kitItems,
  rules,
  rulesItems,
  onAttachFile,
  onPhases,
  onAttachImage,
  onStudio,
  onReasoning,
  onToggleComputer,
  onToggleSaver,
  onToggleIncludeFile,
  onTasks,
  onOpenTerminal,
  onTerminal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  terminals: TerminalSession[];
  reasoning: ReasoningLevel | '';
  agentMode: boolean;
  computerOn: boolean;
  saverOn: boolean;
  includeFile: boolean;
  tasks: { active: number; waiting: number };
  showTasks: boolean;
  kit: AgentKitView | null;
  /** The rows of the agent kit submenu; null hides it. */
  kitItems: MenuItem[] | null;
  rules: ActiveRulesView | null;
  /** The rows of the rules submenu; null hides it. */
  rulesItems: MenuItem[] | null;
  onAttachFile: () => void;
  onPhases: () => void;
  onAttachImage: () => void;
  onStudio: () => void;
  onReasoning: (v: ReasoningLevel | '') => void;
  onToggleComputer: () => void;
  onToggleSaver: () => void;
  onToggleIncludeFile: () => void;
  onTasks: () => void;
  onOpenTerminal: () => void;
  onTerminal: (id: number, what: 'session' | 'selection') => void;
}) {
  const items: MenuItem[] = (
    [
      ['paperclip', t('chatAttach'), onAttachFile],
      ['layers', ps().menu, onPhases],
      ['image', t('chatAttachImage'), onAttachImage],
      ['film', tv('openStudioHint'), onStudio],
    ] as const
  ).map(([icon, text, run]): MenuItem => {
    // "Label (hint)" / "Label · hint": the hint goes right, dimmed.
    const [label, hint] = text.split(/ \(| · /);
    return {
      icon: <Icon name={icon} size={14} />,
      label: label!,
      hint: hint?.replace(/\)$/, ''),
      onSelect: run,
    };
  });
  const reasoningKey = REASONING_LEVELS.find(([v]) => v === reasoning)?.[1] ?? 'reasoningAuto';
  items.push(
    { type: 'separator' },
    { type: 'label', label: t('chatOptions') },
    {
      type: 'submenu',
      icon: <Icon name="thinking" size={14} />,
      label: t(reasoningKey),
      title: t('reasoningTitle'),
      items: REASONING_LEVELS.map(([v, key]): MenuItem => ({
        type: 'radio',
        label: t(key),
        checked: v === reasoning,
        onSelect: () => {
          saveReasoning(v);
          onReasoning(v);
        },
      })),
    },
  );
  if (agentMode) {
    items.push({
      type: 'checkbox',
      icon: <Icon name="monitor" size={14} />,
      label: t('computerMenu'),
      title: t('computerPillTitle'),
      checked: computerOn,
      onCheckedChange: onToggleComputer,
    });
  }
  items.push(
    {
      type: 'checkbox',
      icon: <Icon name="leaf" size={14} />,
      label: t('saverMenu'),
      title: t('saverTitle'),
      checked: saverOn,
      keepOpen: true,
      onCheckedChange: onToggleSaver,
    },
    {
      type: 'checkbox',
      icon: <Icon name="file" size={14} />,
      label: t('includeFile'),
      checked: includeFile,
      keepOpen: true,
      onCheckedChange: onToggleIncludeFile,
    },
  );
  if (showTasks) {
    items.push({
      icon: <Icon name="layers" size={14} />,
      label: t('tasksPanel'),
      title: t('tasksChip', tasks),
      hint: tasks.active > 0 ? String(tasks.active) : undefined,
      onSelect: onTasks,
    });
  }
  if (kit && kitItems) {
    const n = kit.agents.length + kit.skills.length;
    items.push({
      type: 'submenu',
      icon: <Icon name="package" size={14} />,
      label: t('kitPanel'),
      title: t('kitChip', {
        agents: kit.agents.length,
        skills: kit.skills.length,
        commands: kit.commands.length,
        hooks: kit.hooks.length,
      }),
      hint: n > 0 ? String(n) : undefined,
      items: kitItems,
    });
  }
  if (rules && rulesItems) {
    items.push({
      type: 'submenu',
      icon: <Icon name="scroll" size={14} />,
      label: t('rulesPanel'),
      title: t('rulesActive', { n: rules.active.length, tokens: rules.tokens.toLocaleString() }),
      hint: rules.active.length > 0 ? String(rules.active.length) : undefined,
      items: rulesItems,
    });
  }
  items.push({ type: 'separator' }, { type: 'label', label: t('terminal') });
  if (terminals.length === 0) {
    items.push({
      icon: <Icon name="plus" size={13} />,
      label: t('termOpenNew'),
      onSelect: onOpenTerminal,
    });
  }
  for (const term of terminals) {
    items.push({
      icon: <Icon name="terminal" size={13} />,
      label: t('termSession', { n: term.n }),
      onSelect: () => onTerminal(term.id, 'session'),
    });
    if (term.hasSelection) {
      items.push({
        icon: <Icon name="scissors" size={13} />,
        label: t('termSelection', { n: term.n }),
        onSelect: () => onTerminal(term.id, 'selection'),
      });
    }
  }
  return (
    <Menu
      open={open}
      onOpenChange={onOpenChange}
      side="top"
      label={t('chatAddMenu')}
      className="add-menu"
      items={items}
      trigger={
        <IconButton
          className="term-pick add-menu-btn"
          label={t('chatAddMenu')}
          icon={<Icon name="plus" size={15} />}
        />
      }
    />
  );
}

/** The "/" commands and "@" mentions list over the message box. */
export function SuggestList({
  suggest,
  onPick,
}: {
  suggest: Suggest;
  onPick: (index: number) => void;
}) {
  return (
    <div className="chat-suggest" role="listbox">
      <div className="term-menu-title">
        {suggest.kind === 'slash' ? t('slashTitle') : t('mentionTitle')}
      </div>
      {suggest.items.map((it, i) => (
        <div
          key={it.id}
          role="option"
          aria-selected={i === suggest.index}
          className={`chat-suggest-item ${i === suggest.index ? 'active' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(i);
          }}
        >
          <span className="chat-suggest-label">
            {suggest.kind === 'file' && !it.special ? fileIcon(it.id) : null}
            {it.label}
          </span>
          {it.hint && <span className="chat-suggest-hint">{it.hint}</span>}
        </div>
      ))}
    </div>
  );
}

/** Messages waiting for the current answer to end, and the countdown of an automatic retry. */
export function QueuePanel({
  queued,
  retry,
  busy,
  onCancelRetry,
  onSend,
  onEdit,
  onRemove,
}: {
  queued: string[];
  retry: { at: number; n: number } | null;
  busy: boolean;
  onCancelRetry: () => void;
  onSend: () => void;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
}) {
  if (queued.length === 0 && !retry) return null;
  return (
    <div className="chat-queue" aria-label={t('chatQueued')}>
      <div className="chat-queue-title">
        <Icon name="clock" size={12} />{' '}
        <span className="chat-queue-status">
          {retry
            ? t('chatQueueRetry', {
                s: Math.max(1, Math.round((retry.at - Date.now()) / 1000)),
                n: retry.n,
                max: QUEUE_RETRY_DELAYS.length,
              })
            : busy
              ? t('chatQueuedNext', { n: queued.length })
              : t('chatQueuedPaused')}
        </span>
        {retry && (
          <button
            title={t('chatQueueRetryCancel')}
            aria-label={t('chatQueueRetryCancel')}
            onClick={onCancelRetry}
          >
            <Icon name="x" size={12} />
          </button>
        )}
      </div>
      <div className="chat-queue-list">
        {queued.map((q, i) => (
          <div key={i} className="chat-queue-item" title={q}>
            <span className="chat-queue-text">{q}</span>
            {!busy && i === 0 && (
              <button title={t('send')} aria-label={t('send')} onClick={onSend}>
                <Icon name="send" size={12} />
              </button>
            )}
            <button
              title={t('chatQueueEdit')}
              aria-label={t('chatQueueEdit')}
              onClick={() => onEdit(i)}
            >
              <Icon name="edit" size={12} />
            </button>
            <button
              title={t('chatQueueRemove')}
              aria-label={t('chatQueueRemove')}
              onClick={() => onRemove(i)}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
