import type { ActiveRulesView, AgentKitView, ChatContext } from '../../../shared/api';
import { QUEUE_RETRY_DELAYS } from '../../../shared/chatQueue';
import { t, type Key } from '../../i18n';
import { askText, setState } from '../../store';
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
  WEB_TASK_BUDGETS,
  WEB_TASK_COMPARE,
  WEB_TASK_CURRENCIES,
  WEB_TASK_FINISHES,
  WEB_TASK_FORMATS,
  WEB_TASK_PREFERS,
  WEB_TASK_SKILL_IDS,
  webTaskName,
  WEB_TASK_MINUTES,
  webTaskOptions,
  type WebTaskFinish,
  type WebTaskFormat,
  type WebTaskPrefer,
  type WebTaskOptions,
} from '../../../shared/webTask';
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
import {
  WEB_TASK_AVATARS,
  WebTaskAvatar,
  pickAvatarPhoto,
  type WebTaskAvatarId,
} from './WebTaskAvatar';

/**
 * The pieces of the chat that only draw: the empty state, the menus of the message box,
 * the "/" and "@" list, the queue and the pending attachments. The state lives in
 * ChatSession (Chat.tsx); these get it through props.
 */

/** What an empty chat shows: connect a provider, offline games, the bot intro or the hints. */
/** Example goals shown in an empty chat with "Tarea web" on. */
const WEB_TASK_EXAMPLES = ['webTaskEx1', 'webTaskEx2', 'webTaskEx3', 'webTaskEx4'] as const;

export function ChatEmpty({
  noProviders,
  online,
  bot,
  agentMode,
  onWebTaskExample,
  webTaskName: assistantName = '',
  webTaskAvatar = 'none',
}: {
  noProviders: boolean;
  online: boolean;
  bot: { icon: string; name: string; description?: string; greeting?: string } | undefined;
  agentMode: boolean;
  /** "Tarea web" is on: example goals that fill the message box (null = off). */
  onWebTaskExample?: ((text: string) => void) | null;
  /** The name the user gave the web task assistant ("" = none). */
  webTaskName?: string;
  /** Its animated face ("none" = the turning globe). */
  webTaskAvatar?: WebTaskAvatarId;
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
      ) : onWebTaskExample ? (
        <PanelState
          kind="empty"
          className="chat-hints webtask-intro"
          icon={
            (webTaskAvatar !== 'none' && (
              <WebTaskAvatar
                id={webTaskAvatar}
                size={96}
                working={false}
                label={assistantName || undefined}
              />
            )) || (
              <span className="webtask-globe" aria-hidden="true">
                <Icon name="globe" size={22} />
              </span>
            )
          }
          title={
            assistantName
              ? t('webTaskEmptyTitleNamed', { name: assistantName })
              : t('webTaskEmptyTitle')
          }
          hint={t('webTaskEmptyHint')}
          action={
            <div className="webtask-examples" role="list" aria-label={t('webTaskExamples')}>
              {WEB_TASK_EXAMPLES.map((key) => (
                <span role="listitem" key={key}>
                  <Button variant="secondary" size="sm" onClick={() => onWebTaskExample(t(key))}>
                    {t(key)}
                  </Button>
                </span>
              ))}
            </div>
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

const WEB_TASK_KEY = 'zs.webTaskOpts';

const FORMAT_KEYS: Record<WebTaskFormat, Key> = {
  auto: 'webTaskFormatAuto',
  short: 'webTaskFormatShort',
  table: 'webTaskFormatTable',
  report: 'webTaskFormatReport',
};
const PREFER_KEYS: Record<WebTaskPrefer, Key> = {
  auto: 'webTaskPreferAuto',
  price: 'webTaskPreferPrice',
  rating: 'webTaskPreferRating',
  fast: 'webTaskPreferFast',
};
const FINISH_KEYS: Record<WebTaskFinish, Key> = {
  none: 'webTaskFinishNone',
  email: 'webTaskFinishEmail',
};
const CURRENCY_KEYS: Record<string, Key> = {
  site: 'webTaskCurrencySite',
  MXN: 'webTaskCurrencyMXN',
  USD: 'webTaskCurrencyUSD',
  EUR: 'webTaskCurrencyEUR',
};
const AVATAR_KEYS: Record<WebTaskAvatarId, Key> = {
  none: 'webTaskAvatarNone',
  ana: 'webTaskAvatarAna',
  leo: 'webTaskAvatarLeo',
  mia: 'webTaskAvatarMia',
  max: 'webTaskAvatarMax',
  photo: 'webTaskAvatarPhoto',
};
const SKILL_KEYS: Record<string, Key> = {
  general: 'webTaskSkillGeneral',
  shopping: 'webTaskSkillShopping',
  travel: 'webTaskSkillTravel',
  forms: 'webTaskSkillForms',
  research: 'webTaskSkillResearch',
  jobs: 'webTaskSkillJobs',
};
/** The chosen skill as the menu shows it (nothing for the general one). */
export function skillLabel(skill: string): string | undefined {
  if (skill.startsWith('kit:')) return skill.slice(4);
  return skill === 'general' || !SKILL_KEYS[skill] ? undefined : t(SKILL_KEYS[skill]!);
}
/** "$1,000 MXN" / "$1,000" (the site's currency). */
function budgetLabel(b: number, currency: string): string {
  return currency === 'site' ? `$${b.toLocaleString()}` : `$${b.toLocaleString()} ${currency}`;
}

/** "Tarea web" options (the same for every chat; defaults when nothing is saved). */
export function loadWebTaskOpts(): WebTaskOptions {
  try {
    return webTaskOptions(JSON.parse(localStorage.getItem(WEB_TASK_KEY) ?? 'null'));
  } catch {
    return webTaskOptions(null);
  }
}

export function saveWebTaskOpts(o: WebTaskOptions): void {
  try {
    localStorage.setItem(WEB_TASK_KEY, JSON.stringify(o));
  } catch {
    // storage unavailable: the options last until the window closes
  }
}

/** "30 min" / "1 h" for a time limit. */
export function minutesLabel(m: number): string {
  return m >= 60 ? `${m / 60} h` : `${m} min`;
}

/** The rows of the "Opciones de tarea web" submenu. */
function webTaskItems(
  o: WebTaskOptions,
  set: (o: WebTaskOptions) => void,
  openResults: () => void,
  kitSkills: { name: string; description: string }[],
  avatar: WebTaskAvatarId,
  setAvatar: (id: WebTaskAvatarId) => void,
): MenuItem[] {
  const change = (patch: Partial<WebTaskOptions>) => {
    const next = { ...o, ...patch };
    saveWebTaskOpts(next);
    set(next);
  };
  return [
    {
      type: 'submenu',
      icon: <Icon name="smile" size={14} />,
      label: t('webTaskAvatar'),
      hint: avatar !== 'none' ? t(AVATAR_KEYS[avatar]) : undefined,
      items: WEB_TASK_AVATARS.map((id): MenuItem => ({
        type: 'radio',
        icon:
          id === 'none' ? (
            <Icon name="globe" size={14} />
          ) : id === 'photo' ? (
            <Icon name="image" size={14} />
          ) : (
            <WebTaskAvatar id={id} size={18} working={false} decorative />
          ),
        label: t(AVATAR_KEYS[id]),
        title: id === 'photo' ? t('webTaskAvatarPhotoTitle') : undefined,
        checked: avatar === id,
        onSelect: () => {
          if (id !== 'photo') return setAvatar(id);
          // A new picture every time this row is chosen.
          void pickAvatarPhoto().then((ok) => ok && setAvatar('photo'));
        },
      })),
    },
    {
      icon: <Icon name="edit" size={14} />,
      label: t('webTaskRename'),
      hint: o.name || undefined,
      onSelect: () => {
        void askText(t('webTaskRenamePrompt'), o.name).then((v) => {
          // Cancel keeps the name; an empty answer goes back to "Tarea web".
          if (v !== null && v !== undefined) change({ name: webTaskName(v) });
        });
      },
    },
    {
      type: 'submenu',
      icon: <Icon name="sparkle" size={14} />,
      label: t('webTaskSkill'),
      hint: skillLabel(o.skill),
      items: [
        ...WEB_TASK_SKILL_IDS.map((id): MenuItem => ({
          type: 'radio',
          label: t(SKILL_KEYS[id]!),
          title: t(`${SKILL_KEYS[id]!}Title` as Key),
          checked: o.skill === id,
          onSelect: () => change({ skill: id }),
        })),
        ...(kitSkills.length
          ? [
              { type: 'separator' } as MenuItem,
              { type: 'label', label: t('webTaskSkillKit') } as MenuItem,
              ...kitSkills.map((k): MenuItem => ({
                type: 'radio',
                label: k.name,
                title: k.description,
                checked: o.skill === `kit:${k.name}`,
                onSelect: () => change({ skill: `kit:${k.name}` }),
              })),
            ]
          : []),
      ],
    },
    { type: 'separator' },
    { type: 'label', label: t('webTaskAskLabel') },
    {
      type: 'radio',
      label: t('webTaskAskDecisive'),
      title: t('webTaskAskDecisiveTitle'),
      checked: o.ask === 'decisive',
      onSelect: () => change({ ask: 'decisive' }),
    },
    {
      type: 'radio',
      label: t('webTaskAskMoney'),
      title: t('webTaskAskMoneyTitle'),
      checked: o.ask === 'money',
      onSelect: () => change({ ask: 'money' }),
    },
    { type: 'separator' },
    { type: 'label', label: t('webTaskTimeLabel') },
    ...WEB_TASK_MINUTES.map((m): MenuItem => ({
      type: 'radio',
      label: m === 0 ? t('webTaskNoLimit') : minutesLabel(m),
      checked: o.minutes === m,
      onSelect: () => change({ minutes: m }),
    })),
    { type: 'separator' },
    {
      type: 'submenu',
      icon: <Icon name="dollar" size={14} />,
      label: t('webTaskBudget'),
      hint: o.budget > 0 ? budgetLabel(o.budget, o.currency) : undefined,
      items: WEB_TASK_BUDGETS.map((b): MenuItem => ({
        type: 'radio',
        label: b === 0 ? t('webTaskNoLimit') : `$${b.toLocaleString()}`,
        checked: o.budget === b,
        onSelect: () => change({ budget: b }),
      })),
    },
    {
      type: 'submenu',
      icon: <Icon name="dollar" size={14} />,
      label: t('webTaskCurrency'),
      hint: o.currency !== 'site' ? o.currency : undefined,
      items: WEB_TASK_CURRENCIES.map((c): MenuItem => ({
        type: 'radio',
        label: t(CURRENCY_KEYS[c]!),
        checked: o.currency === c,
        onSelect: () => change({ currency: c }),
      })),
    },
    {
      type: 'submenu',
      icon: <Icon name="columns" size={14} />,
      label: t('webTaskCompare'),
      hint: o.compare > 0 ? String(o.compare) : undefined,
      items: WEB_TASK_COMPARE.map((n): MenuItem => ({
        type: 'radio',
        label: n === 0 ? t('webTaskCompareAuto') : t('webTaskCompareN', { n }),
        checked: o.compare === n,
        onSelect: () => change({ compare: n }),
      })),
    },
    {
      type: 'submenu',
      icon: <Icon name="file" size={14} />,
      label: t('webTaskFormat'),
      hint: o.format !== 'auto' ? t(FORMAT_KEYS[o.format]) : undefined,
      items: WEB_TASK_FORMATS.map((f): MenuItem => ({
        type: 'radio',
        label: t(FORMAT_KEYS[f]),
        checked: o.format === f,
        onSelect: () => change({ format: f }),
      })),
    },
    {
      type: 'submenu',
      icon: <Icon name="star" size={14} />,
      label: t('webTaskPrefer'),
      hint: o.prefer !== 'auto' ? t(PREFER_KEYS[o.prefer]) : undefined,
      items: WEB_TASK_PREFERS.map((p): MenuItem => ({
        type: 'radio',
        label: t(PREFER_KEYS[p]),
        checked: o.prefer === p,
        onSelect: () => change({ prefer: p }),
      })),
    },
    {
      type: 'submenu',
      icon: <Icon name="mail" size={14} />,
      label: t('webTaskFinish'),
      hint: o.finish !== 'none' ? t(FINISH_KEYS[o.finish]) : undefined,
      items: WEB_TASK_FINISHES.map((f): MenuItem => ({
        type: 'radio',
        label: t(FINISH_KEYS[f]),
        title: f === 'email' ? t('webTaskFinishEmailTitle') : undefined,
        checked: o.finish === f,
        onSelect: () => change({ finish: f }),
      })),
    },
    { type: 'separator' },
    {
      type: 'checkbox',
      icon: <Icon name="image" size={14} />,
      label: t('webTaskShots'),
      checked: o.shots,
      keepOpen: true,
      onCheckedChange: () => change({ shots: !o.shots }),
    },
    {
      type: 'checkbox',
      icon: <Icon name="info" size={14} />,
      label: t('webTaskNotify'),
      checked: o.notify,
      keepOpen: true,
      onCheckedChange: () => change({ notify: !o.notify }),
    },
    { type: 'separator' },
    {
      icon: <Icon name="folder" size={14} />,
      label: t('webTaskOpenResults'),
      onSelect: openResults,
    },
  ];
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
  webTaskOn,
  webTaskOpts,
  onWebTaskOpts,
  onOpenWebTaskResults,
  webTaskAvatar,
  onWebTaskAvatar,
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
  onToggleWebTask,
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
  /** "Tarea web" (only with the agent). */
  webTaskOn: boolean;
  webTaskOpts: WebTaskOptions;
  onWebTaskOpts: (o: WebTaskOptions) => void;
  onOpenWebTaskResults: () => void;
  webTaskAvatar: WebTaskAvatarId;
  onWebTaskAvatar: (id: WebTaskAvatarId) => void;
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
  onToggleWebTask: () => void;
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
    items.push({
      type: 'checkbox',
      icon: <Icon name="globe" size={14} />,
      label: t('webTaskMenu'),
      title: t('webTaskTitle'),
      checked: webTaskOn,
      onCheckedChange: onToggleWebTask,
    });
    items.push({
      type: 'submenu',
      icon: <Icon name="settings" size={14} />,
      label: t('webTaskOptions'),
      hint:
        webTaskOpts.minutes > 0
          ? minutesLabel(webTaskOpts.minutes)
          : webTaskOpts.ask === 'money'
            ? t('webTaskAskMoneyShort')
            : undefined,
      items: webTaskItems(
        webTaskOpts,
        onWebTaskOpts,
        onOpenWebTaskResults,
        kit?.skills ?? [],
        webTaskAvatar,
        onWebTaskAvatar,
      ),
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
