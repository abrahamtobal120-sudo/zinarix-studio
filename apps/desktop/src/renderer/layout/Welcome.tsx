import { useEffect, useId, useState } from 'react';
import type { DragEvent } from 'react';
import { commands, runCommand } from '../commands';
import { t } from '../i18n';
import { Icon, type IconName } from '../components/Icon';
import { goToSetting } from '../components/settings/settingsNav';
import { api, openDropped, setState, useStore } from '../store';
import { Button, Kbd, List, ListRow, PanelState } from '../ui';

/** At most this many recent folders. */
const MAX_RECENT = 8;

/** The five shortcuts worth learning first: [label, command id, icon]. */
const SHORTCUTS: [label: () => string, id: string, icon: IconName][] = [
  [() => t('welcomeQuickOpen'), 'quickOpen', 'search'],
  [() => t('cmdPalette'), 'palette', 'command'],
  [() => t('aiEdit'), 'ai.edit', 'edit'],
  [() => t('welcomeAsk'), 'ai.askSelection', 'message'],
  [() => t('terminal'), 'view.terminal', 'terminal'],
];

/**
 * The start screen (no file open): "Start" (open a folder, clone, new chat; it is also where a
 * folder can be dropped), "Recent" folders and "Useful shortcuts", plus a card to connect an AI
 * while none is connected. Everything is in reading order for Tab.
 */
export function Welcome() {
  const workspace = useStore((s) => s.workspace);
  const hasAi = useStore((s) => s.models.length > 0 || Boolean(s.settings.defaultModel));
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  const [over, setOver] = useState(0);
  const ids = { start: useId(), recent: useId(), keys: useId(), ai: useId() };
  useEffect(() => {
    let live = true;
    void api()
      .workspace.recent()
      .then(
        (r) => live && setRecent(r),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [workspace]);
  // The drop itself is handled for the whole window (App.tsx); this block only shows that it
  // is the place to drop. Dropping anywhere ends the highlight.
  useEffect(() => {
    if (!over) return;
    const end = () => setOver(0);
    window.addEventListener('drop', end, true);
    window.addEventListener('dragend', end, true);
    return () => {
      window.removeEventListener('drop', end, true);
      window.removeEventListener('dragend', end, true);
    };
  }, [over]);
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  // Shortcut text from the command table, so it shows ⌘ on macOS and the user's own bindings.
  const keyOf = new Map(commands().map((c) => [c.id, c.keys ?? ''] as const));
  const openFolder = () => void api().workspace.openDialog();
  const shown = recent.slice(0, MAX_RECENT);

  return (
    <div className="welcome start-screen">
      <header className="start-head">
        <img className="welcome-logo" src="./logo.svg" alt="" />
        <h1>{t('welcomeTitle')}</h1>
        <p className="start-sub">{t('welcomeSub')}</p>
      </header>

      <div className="start-grid">
        <section
          className={`start-card start-begin${over ? ' is-over' : ''}`}
          aria-labelledby={ids.start}
          onDragEnter={(e) => hasFiles(e) && setOver((n) => n + 1)}
          onDragLeave={(e) => hasFiles(e) && setOver((n) => Math.max(0, n - 1))}
        >
          <h2 id={ids.start}>{t('stStart')}</h2>
          <div className="start-drop" aria-hidden="true">
            <Icon name="folder" size={28} />
            <span>{over ? t('dropRelease') : t('dropHere')}</span>
          </div>
          <div className="start-actions">
            <Button variant="primary" start={<Icon name="folder" size={14} />} onClick={openFolder}>
              {t('openFolder')}
            </Button>
            <Button
              start={<Icon name="github" size={14} />}
              onClick={() => void runCommand('git.clone')}
            >
              {t('gitClone')}
            </Button>
            <Button
              start={<Icon name="aiChat" size={14} />}
              onClick={() => void runCommand('chat.new')}
            >
              {t('stNewChat')}
            </Button>
            <Button start={<Icon name="globe" size={14} />} onClick={() => goToSetting('phone')}>
              {t('stRemoteAccess')}
            </Button>
          </div>
        </section>

        <section className="start-card start-recent" aria-labelledby={ids.recent}>
          <h2 id={ids.recent}>{t('recentFolders')}</h2>
          {shown.length > 0 ? (
            <List role="list" aria-labelledby={ids.recent}>
              {shown.map((r) => (
                <ListRow
                  key={r.path}
                  icon={<Icon name="folder" size={14} />}
                  title={r.name}
                  subtitle={r.path}
                  onPress={() => void openDropped(r.path)}
                />
              ))}
            </List>
          ) : (
            <PanelState
              kind="empty"
              icon={<Icon name="history" size={20} />}
              title={t('stNoRecent')}
              hint={t('stNoRecentHint')}
            />
          )}
        </section>

        <section className="start-card start-keys" aria-labelledby={ids.keys}>
          <h2 id={ids.keys}>{t('stShortcuts')}</h2>
          <List role="list" aria-labelledby={ids.keys}>
            {SHORTCUTS.map(([label, id, icon]) => {
              const keys = keyOf.get(id);
              return (
                <ListRow
                  key={id}
                  icon={<Icon name={icon} size={14} />}
                  title={label()}
                  meta={keys ? <Kbd keys={keys} /> : undefined}
                  onPress={() => void runCommand(id)}
                />
              );
            })}
          </List>
        </section>
      </div>

      {!hasAi && (
        <section className="start-card start-ai" aria-labelledby={ids.ai}>
          <Icon name="key" size={18} />
          <div className="start-ai-text">
            <h2 id={ids.ai}>{t('stConnectTitle')}</h2>
            <p>{t('stConnectBody')}</p>
          </div>
          <Button variant="primary" onClick={() => setState({ modal: { kind: 'providers' } })}>
            {t('connectProvider')}
          </Button>
        </section>
      )}
    </div>
  );
}
