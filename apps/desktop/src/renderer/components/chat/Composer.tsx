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
import { contextLabel, imageAlt } from './types';
import {
  REASONING_KEY,
  ruleReason,
  shortcutOf,
  type PendingImage,
  type ReasoningLevel,
  type Suggest,
} from './helpers';
import type { ReactNode } from 'react';
import {
  Badge,
  Button,
  IconButton,
  Input,
  Menu,
  PanelState,
  Select,
  type BadgeTone,
  type MenuItem,
} from '../../ui';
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
  // The four variants are PanelState "empty"; the games and the keys hang below / inside them.
  return (
    <div className="chat-empty m-rise">
      {noProviders ? (
        <>
          <PanelState
            kind="empty"
            icon={<img className="chat-logo" src="./logo.svg" alt="" />}
            title={t('noProviders')}
            action={
              <Button variant="primary" onClick={() => setState({ modal: { kind: 'providers' } })}>
                {t('connectProvider')}
              </Button>
            }
          />
          <OfflineGames offline={!online} />
        </>
      ) : !online ? (
        <>
          <PanelState
            kind="empty"
            icon={<Icon name="wifi" size={22} />}
            title={t('gamesOffline')}
          />
          <OfflineGames offline={false} />
        </>
      ) : bot ? (
        <PanelState
          kind="empty"
          className="chat-hints chat-bot-intro"
          icon={<span className="chat-bot-icon">{bot.icon}</span>}
          title={bot.name}
          hint={
            bot.description || bot.greeting ? (
              <>
                {bot.description && <span className="chat-bot-desc">{bot.description}</span>}
                {bot.greeting && <span className="chat-bot-greeting">{bot.greeting}</span>}
              </>
            ) : undefined
          }
        />
      ) : (
        <PanelState
          kind="empty"
          className="chat-hints"
          title={t('chatEmptyTitle')}
          hint={
            <span className="chat-mode-hint">
              {agentMode ? t('agentHintShort') : t('chatHint')}
            </span>
          }
          action={
            <div className="chat-keys" role="list" aria-label={t('chatTips')}>
              <span role="listitem">
                <kbd>/</kbd> {t('chatKeyCommands')}
              </span>
              <span role="listitem">
                <kbd>@</kbd> {t('chatKeyMention')}
              </span>
              <span role="listitem">
                <kbd>{shortcutOf('ai.askSelection')}</kbd> {t('includeFile')}
              </span>
              <span role="listitem">
                <kbd>{shortcutOf('ai.edit')}</kbd> {t('aiEdit')}
              </span>
            </div>
          }
        />
      )}
    </div>
  );
}

/** Remembers the reasoning level for the next chats. */
export function saveReasoning(v: ReasoningLevel | ''): void {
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
    <Select
      className="reasoning-select"
      aria-label={t('reasoningLabel')}
      value={value}
      options={REASONING_LEVELS.map(([v, key]) => ({ value: v, label: t(key) }))}
      onChange={(e) => {
        const v = e.target.value as ReasoningLevel | '';
        onChange(v);
        saveReasoning(v);
      }}
    />
  );
}

/**
 * A pill of the message bar: something switched on for this chat (reasoning, computer, saver,
 * the current file, background tasks). A Badge with its icon, its content and, when it can be
 * switched off from here, a button that removes it. `hint` goes in that button's tooltip.
 */
export function Pill({
  icon,
  tone = 'neutral',
  className,
  children,
  removeName,
  hint,
  onRemove,
}: {
  icon: ReactNode;
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
  /** What the remove button says it removes ("Quitar: ..."). */
  removeName?: string;
  hint?: string;
  onRemove?: () => void;
}) {
  return (
    <Badge tone={tone} icon={icon} className={`chat-pill${className ? ` ${className}` : ''}`}>
      {children}
      {onRemove && (
        <IconButton
          size="sm"
          className="chat-pill-remove"
          label={t('pillRemove', { name: removeName ?? '' })}
          hint={hint}
          icon={<Icon name="x" size={11} />}
          onClick={onRemove}
        />
      )}
    </Badge>
  );
}

/**
 * Images waiting to be sent with the next message. F6.4.4: each one has an optional
 * "Describe la imagen" field; the description becomes its text alternative in the chat.
 */
export function PendingImages({
  images,
  onRemove,
  onDescribe,
}: {
  images: PendingImage[];
  onRemove: (index: number) => void;
  onDescribe?: (index: number, desc: string) => void;
}) {
  if (images.length === 0) return null;
  return (
    <div className="chat-images">
      {images.map((im, k) => (
        <span key={k} className="chat-image-item">
          <span className="chat-image" title={im.name}>
            <img src={`data:${im.mediaType};base64,${im.data}`} alt={imageAlt(im.name, im.desc)} />
            <IconButton
              size="sm"
              label={t('pillRemove', { name: im.name })}
              icon={<Icon name="x" size={11} />}
              onClick={() => onRemove(k)}
            />
          </span>
          {onDescribe && (
            <Input
              className="chat-image-desc"
              value={im.desc ?? ''}
              maxLength={250}
              placeholder={t('chatImageDescribe')}
              aria-label={t('chatImageDescribeLabel', { name: im.name })}
              onChange={(e) => onDescribe(k, e.target.value)}
              // Enter here must not send the message half described.
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
          )}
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
          <IconButton
            size="sm"
            label={t('pillRemove', { name: contextLabel(c.source) })}
            icon={<Icon name="x" size={11} />}
            onClick={() =>
              setState((st) => ({
                chatAttachments: st.chatAttachments.filter((x) => x.source !== c.source),
              }))
            }
          />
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
  progressOn,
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
  onToggleProgress,
  onToggleIncludeFile,
  onTasks,
  onUntilTests,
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
  /** "Avance de la IA" (the progressNotes pref, for every chat). */
  progressOn: boolean;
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
  onToggleProgress: () => void;
  onToggleIncludeFile: () => void;
  onTasks: () => void;
  /** Fase 1.7b: "Hasta que pasen las pruebas" (null hides it: no folder). */
  onUntilTests?: (() => void) | null;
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
      icon: <Icon name="sparkle" size={14} />,
      label: t('progressMenu'),
      title: t('setProgressHint'),
      checked: progressOn,
      keepOpen: true,
      onCheckedChange: onToggleProgress,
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
  if (onUntilTests) {
    items.push({
      icon: <Icon name="beaker" size={14} />,
      label: t('untilTests'),
      title: t('untilTestsTitle'),
      onSelect: onUntilTests,
    });
  }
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

/** The id of row `index` of the "/" and "@" list, for aria-activedescendant on the text area. */
export function suggestOptionId(listId: string, index: number): string {
  return `${listId}-opt-${index}`;
}

/** The "/" commands and "@" mentions list over the message box. */
export function SuggestList({
  id,
  suggest,
  onPick,
}: {
  /** The text area points at it with aria-controls. */
  id: string;
  suggest: Suggest;
  onPick: (index: number) => void;
}) {
  const title = suggest.kind === 'slash' ? t('slashTitle') : t('mentionTitle');
  return (
    <div className="chat-suggest" role="listbox" id={id} aria-label={title}>
      <div className="term-menu-title" aria-hidden="true">
        {title}
      </div>
      {suggest.items.map((it, i) => (
        <div
          key={it.id}
          id={suggestOptionId(id, i)}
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
          <IconButton
            size="sm"
            label={t('chatQueueRetryCancel')}
            icon={<Icon name="x" size={12} />}
            onClick={onCancelRetry}
          />
        )}
      </div>
      <div className="chat-queue-list">
        {queued.map((q, i) => (
          <div key={i} className="chat-queue-item" title={q}>
            <span className="chat-queue-text">{q}</span>
            {!busy && i === 0 && (
              <IconButton
                size="sm"
                label={t('send')}
                icon={<Icon name="send" size={12} />}
                onClick={onSend}
              />
            )}
            <IconButton
              size="sm"
              label={t('chatQueueEdit')}
              icon={<Icon name="edit" size={12} />}
              onClick={() => onEdit(i)}
            />
            <IconButton
              size="sm"
              label={t('chatQueueRemove')}
              icon={<Icon name="x" size={12} />}
              onClick={() => onRemove(i)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
