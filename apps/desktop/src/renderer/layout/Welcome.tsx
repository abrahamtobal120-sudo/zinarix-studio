import { useEffect, useId, useState } from 'react';
import type { DragEvent } from 'react';
import { commands, runCommand } from '../commands';
import { t } from '../i18n';
import { Icon, type IconName } from '../components/Icon';
import { openNewTask } from '../components/TasksPanel';
import { goToSetting } from '../components/settings/settingsNav';
import { api, openDropped, setState, useStore } from '../store';
import { Button, Kbd, List, ListRow } from '../ui';

/** At most this many recent folders. */
const MAX_RECENT = 8;

/**
 * A recent folder's path as shown on its row: the user's home folder becomes "~" and the
 * separators are "/" (C:\Users\ana\Downloads\app → ~/Downloads/app). Display only; the row
 * opens the real path and shows it whole in its tooltip.
 */
export function shortPath(path: string): string {
  const unified = path.replace(/\\/g, '/');
  const home = /^(?:[A-Za-z]:)?\/(?:Users|home)\/[^/]+(?=\/|$)/i.exec(unified);
  return home ? `~${unified.slice(home[0].length)}` : unified;
}

/** The five shortcuts worth learning first: [label, command id, icon]. */
const SHORTCUTS: [label: () => string, id: string, icon: IconName][] = [
  [() => t('welcomeQuickOpen'), 'quickOpen', 'search'],
  [() => t('cmdPalette'), 'palette', 'command'],
  [() => t('aiEdit'), 'ai.edit', 'edit'],
  [() => t('welcomeAsk'), 'ai.askSelection', 'message'],
  [() => t('terminal'), 'view.terminal', 'terminal'],
];

/**
 * The start screen (no file open), one quiet centred column with no boxes: "Start" (open a
 * folder, clone, new chat, remote access in one row; it is also where a folder can be dropped),
 * "Recent" folders and "Useful shortcuts", plus a line to connect an AI while none is connected.
 * Everything is in reading order for Tab.
 */
export function Welcome() {
  const workspace = useStore((s) => s.workspace);
  const hasAi = useStore((s) => s.models.length > 0 || Boolean(s.settings.defaultModel));
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  const [over, setOver] = useState(0);
  const ids = { start: useId(), recent: useId(), keys: useId(), ai: useId(), diff: useId() };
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

      <div className="start-body">
        <section
          className={`start-block start-begin${over ? ' is-over' : ''}`}
          aria-labelledby={ids.start}
          onDragEnter={(e) => hasFiles(e) && setOver((n) => n + 1)}
          onDragLeave={(e) => hasFiles(e) && setOver((n) => Math.max(0, n - 1))}
        >
          <h2 id={ids.start}>{t('stStart')}</h2>
          {/* Four equal cards in a 2×2 grid; "Open folder" is the highlighted one. */}
          <div className="start-actions">
            <Button
              variant="ghost"
              className="start-action is-main"
              start={<Icon name="folder" size={16} />}
              onClick={openFolder}
            >
              {t('openFolder')}
            </Button>
            <Button
              variant="ghost"
              className="start-action"
              start={<Icon name="github" size={16} />}
              onClick={() => void runCommand('git.clone')}
            >
              {t('gitClone')}
            </Button>
            <Button
              variant="ghost"
              className="start-action"
              start={<Icon name="aiChat" size={16} />}
              onClick={() => void runCommand('chat.new')}
            >
              {t('stNewChat')}
            </Button>
            <Button
              variant="ghost"
              className="start-action"
              start={<Icon name="globe" size={16} />}
              onClick={() => goToSetting('phone')}
            >
              {t('stRemoteAccess')}
            </Button>
          </div>
          <p className="start-drop" aria-hidden="true">
            <Icon name="folder" size={13} />
            {over ? t('dropRelease') : t('dropHere')}
          </p>
        </section>

        <section className="start-block start-first-diff" aria-labelledby={ids.diff}>
          <h2 id={ids.diff}>{t('stFirstDiff')}</h2>
          <p className="start-empty">{t('stFirstDiffBody')}</p>
          {workspace && hasAi && (
            <Button
              variant="primary"
              onClick={() => openNewTask({ prompt: t('stFirstDiffPrompt'), showDiff: true })}
            >
              {t('stFirstDiffAction')}
            </Button>
          )}
        </section>

        <section className="start-block start-recent" aria-labelledby={ids.recent}>
          <h2 id={ids.recent}>{t('recentFolders')}</h2>
          {shown.length > 0 ? (
            <List role="list" aria-labelledby={ids.recent}>
              {shown.map((r) => (
                <ListRow
                  key={r.path}
                  icon={<Icon name="folder" size={14} />}
                  title={r.name}
                  meta={
                    <span className="start-recent-path" title={r.path}>
                      {shortPath(r.path)}
                    </span>
                  }
                  onPress={() => void openDropped(r.path)}
                />
              ))}
            </List>
          ) : (
            <p className="start-empty">{t('stNoRecent')}</p>
          )}
        </section>

        <section className="start-block start-keys" aria-labelledby={ids.keys}>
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
        {!hasAi && (
          <section className="start-block start-ai" aria-labelledby={ids.ai}>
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
    </div>
  );
}
