import { useEffect, useState, type CSSProperties } from 'react';
import { commands, runCommand } from '../commands';
import { pressable } from '../a11y';
import { t } from '../i18n';
import { Icon, TONE, type IconName } from '../components/Icon';
import { api, openDropped, setState, useStore } from '../store';

export function Welcome() {
  const workspace = useStore((s) => s.workspace);
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  useEffect(() => {
    if (!workspace) void api().workspace.recent().then(setRecent);
  }, [workspace]);
  // Shortcut text from the command table, so it shows ⌘ on macOS and the user's own bindings.
  const keyOf = new Map(commands().map((c) => [c.id, c.keys ?? ''] as const));
  const openFolder = () => void api().workspace.openDialog();
  const row = (label: string, id: string, icon: IconName) => (
    <div className="welcome-row" {...pressable(() => void runCommand(id))}>
      <span className="welcome-row-label">
        <span
          className="tone-badge"
          style={{ '--tone': TONE[icon] ?? 'var(--brand)' } as CSSProperties}
        >
          <Icon name={icon} size={14} />
        </span>
        {label}
      </span>
      {keyOf.get(id) ? <kbd>{keyOf.get(id)}</kbd> : null}
    </div>
  );
  return (
    <div className="welcome">
      <img className="welcome-logo" src="./logo.svg" alt="Zinarix Studio" />
      <h1>{t('welcomeTitle')}</h1>
      <p className="dim">{t('welcomeSub')}</p>
      {!workspace ? (
        <>
          {/* The whole zone is a mouse target; the button inside is the keyboard control (a
              role="button" around a <button> would nest two buttons). */}
          <div className="drop-zone" onClick={openFolder}>
            <div className="drop-icon">
              <Icon name="folder" size={30} />
            </div>
            <div className="drop-title">{t('dropHere')}</div>
            <div className="dim">{t('dropOr')}</div>
            <button
              className="primary big"
              onClick={(e) => {
                e.stopPropagation();
                openFolder();
              }}
            >
              {t('openFolder')}
            </button>
          </div>
          {recent.length > 0 && (
            <div className="recent">
              <div className="recent-title">{t('recentFolders')}</div>
              {recent.map((r) => (
                <div
                  key={r.path}
                  className="recent-row"
                  {...pressable(() => void openDropped(r.path))}
                  title={r.path}
                >
                  <span>
                    <Icon name="folder" size={13} /> {r.name}
                  </span>
                  <span className="dim">{r.path}</span>
                </div>
              ))}
            </div>
          )}
          <button className="link" onClick={() => setState({ modal: { kind: 'providers' } })}>
            <Icon name="key" size={13} /> {t('connectProvider')}
          </button>
        </>
      ) : (
        <>
          <div className="welcome-actions">
            <button
              className="primary big"
              onClick={() => setState({ modal: { kind: 'providers' } })}
            >
              <Icon name="key" size={16} /> {t('connectProvider')}
            </button>
            <button className="big" onClick={() => setState({ chatOpen: true })}>
              <Icon name="agent" size={16} /> {t('chat')}
            </button>
          </div>
          <div className="welcome-keys">
            {row(t('welcomeQuickOpen'), 'quickOpen', 'search')}
            {row(t('cmdPalette'), 'palette', 'command')}
            {row(t('aiEdit'), 'ai.edit', 'edit')}
            {row(t('welcomeAsk'), 'ai.askSelection', 'message')}
            {row(t('pickModel'), 'ai.pickModel', 'thinking')}
            {row(t('terminal'), 'view.terminal', 'terminal')}
          </div>
        </>
      )}
    </div>
  );
}
