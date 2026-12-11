import { t } from '../i18n';
import { Button, Menu, type MenuItem } from '../ui';
import { Icon } from './Icon';
import './chat-a11y.css';

/**
 * The send button of the chat box. One primary button (Enter: send, or "send now" alongside
 * the running answer while busy) plus a small menu with the other ways to send:
 * now, queue (only while busy) and in parallel (a new chat, Ctrl+Enter). ↓ on the small button
 * opens the menu with the focus on its first row.
 */
export function SendButton({
  busy,
  hasInput,
  onSend,
  onQueue,
  onParallel,
}: {
  busy: boolean;
  hasInput: boolean;
  onSend: () => void;
  onQueue: () => void;
  onParallel: () => void;
}) {
  const mainLabel = busy ? t('chatAlongside') : t('send');
  const mainIcon = busy ? 'sendNow' : 'send';
  const items: MenuItem[] = [
    {
      icon: <Icon name={mainIcon} size={13} />,
      label: mainLabel,
      title: busy ? t('chatAlongsideHint') : undefined,
      shortcut: 'Enter',
      onSelect: onSend,
    },
  ];
  if (busy) {
    items.push({
      icon: <Icon name="clock" size={13} />,
      label: t('chatQueue'),
      title: t('chatQueueHint'),
      onSelect: onQueue,
    });
  }
  items.push({
    icon: <Icon name="parallel" size={13} />,
    label: t('chatParallel'),
    title: t('chatParallelHint'),
    shortcut: 'Ctrl+Enter',
    onSelect: onParallel,
  });

  return (
    <span className="send-split">
      <Button
        variant="primary"
        className="primary send-btn"
        disabled={!hasInput}
        title={busy ? t('chatAlongsideHint') : `${t('send')} (Enter)`}
        aria-label={mainLabel}
        onClick={onSend}
        start={<Icon name={mainIcon} size={busy ? 16 : 14} />}
      >
        {/* A visible word when idle (a clear primary action); while busy the stop button sits
         beside it, so it stays an icon. Hidden in a narrow chat (composer.css). */}
        {!busy && (
          <span className="send-label" aria-hidden="true">
            {t('send')}
          </span>
        )}
      </Button>
      {/* Nothing to send: the menu has no use, and it goes away with its button. */}
      {hasInput && (
        <Menu
          side="top"
          align="end"
          label={t('chatSendOptions')}
          items={items}
          trigger={
            <Button
              variant="primary"
              className="primary send-btn send-more"
              title={t('chatSendOptions')}
              aria-label={t('chatSendOptions')}
              start={<Icon name="chevronDown" size={12} />}
            />
          }
        />
      )}
    </span>
  );
}
