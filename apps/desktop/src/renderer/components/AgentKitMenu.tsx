import type { AgentKitView } from '../../shared/api';
import { t } from '../i18n';
import type { MenuItem } from '../ui';
import { Icon, type IconName } from './Icon';

export type KitKind = 'agent' | 'skill' | 'command';

/**
 * Fase 4: what the project (and ~/.zinarix) adds to the agent, as the rows of a submenu of the
 * "+" menu. Choosing a row opens its file; a command or skill can also be typed into the chat.
 */
export function agentKitItems({
  kit,
  canEdit,
  onOpen,
  onInsert,
  onCreate,
}: {
  kit: AgentKitView;
  /** false = the chat works on another folder: files cannot be opened or created here. */
  canEdit: boolean;
  onOpen: (path: string) => void;
  /** Puts "/name " in the text box. */
  onInsert: (name: string) => void;
  onCreate: (kind: KitKind) => void;
}): MenuItem[] {
  const row = (
    icon: IconName,
    label: string,
    why: string,
    title: string,
    onSelect: (() => void) | undefined,
  ): MenuItem => ({
    icon: <Icon name={icon} size={13} />,
    label,
    hint: why || undefined,
    title,
    disabled: !onSelect,
    onSelect: onSelect ?? (() => {}),
  });
  const open = (path: string) => (canEdit ? () => onOpen(path) : undefined);
  const items: MenuItem[] = [{ type: 'label', label: t('kitPanel') }];
  if (!kit.agents.length && !kit.skills.length && !kit.commands.length && !kit.hooks.length) {
    items.push({ type: 'label', label: t('kitEmpty') });
  }
  if (kit.agents.length > 0)
    items.push({ type: 'separator' }, { type: 'label', label: t('kitAgents') });
  for (const a of kit.agents) {
    items.push(
      row(
        'users',
        a.name,
        [a.model, a.tools?.join(', ') ?? t('kitAllTools')].filter(Boolean).join(' · '),
        a.description || a.path,
        open(a.path),
      ),
    );
  }
  if (kit.skills.length > 0)
    items.push({ type: 'separator' }, { type: 'label', label: t('kitSkills') });
  for (const k of kit.skills) {
    items.push(
      row('books', `/${k.name}`, k.description, `${k.description}\n${k.dir}`, () =>
        onInsert(k.name),
      ),
    );
  }
  if (kit.commands.length > 0) {
    items.push({ type: 'separator' }, { type: 'label', label: t('kitCommands') });
  }
  for (const c of kit.commands) {
    items.push(
      row(
        'prompt',
        `/${c.name}`,
        c.argumentHint ? `${c.argumentHint} · ${c.description}` : c.description,
        `${c.description}\n${c.path}`,
        () => onInsert(c.name),
      ),
    );
  }
  if (kit.hooks.length > 0) {
    items.push(
      { type: 'separator' },
      {
        type: 'label',
        label: `${t('kitHooks')} · ${kit.hooksTrusted ? t('kitHooksTrusted') : t('kitHooksAsk')}`,
      },
    );
  }
  kit.hooks.forEach((h) =>
    items.push(
      row(
        'bolt',
        `${h.event}${h.matcher ? ` [${h.matcher}]` : ''}`,
        h.command,
        `${h.command}\n${h.source}`,
        open(h.source),
      ),
    ),
  );
  if (canEdit) {
    const plus = <Icon name="plus" size={13} />;
    items.push(
      { type: 'separator' },
      { icon: plus, label: t('kitNewAgent'), onSelect: () => onCreate('agent') },
      { icon: plus, label: t('kitNewSkill'), onSelect: () => onCreate('skill') },
      { icon: plus, label: t('kitNewCommand'), onSelect: () => onCreate('command') },
    );
  }
  return items;
}
