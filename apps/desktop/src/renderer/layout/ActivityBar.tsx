import { useState } from 'react';
import { commands } from '../commands';
import { t } from '../i18n';
import { Icon } from '../components/Icon';
import { usePinned } from '../profile';
import { useBarItems, type BarItem } from './useBarItems';

/**
 * Left bar, kept short: code (files, git, run, debug) · chat and terminal · "Más" (plus whatever
 * from it is open right now, so it can be closed from the bar) · and settings at the bottom.
 * Tests, the watcher, automations, design, video, 3D, Vercel, Supabase,
 * Google Cloud, mail, WhatsApp, the browser, security, usage, providers, the playground and
 * the palette live in "Más". Only the side panel being shown gets the accent (icon + marker,
 * no background); toggles (chat, terminal...) only get a brighter icon.
 */
export function ActivityBar() {
  const { items, sidebar, browserActive, whatsappActive } = useBarItems();
  // Panels the first-run questionnaire picked for this person: always in the bar.
  const pinnedKeys = usePinned();
  const pinned = pinnedKeys.flatMap((k) => {
    const it = (items as Record<string, BarItem | undefined>)[k];
    return it ? [it] : [];
  });
  const [tip, setTip] = useState<{ text: string; keys?: string; y: number } | null>(null);
  // The browser and WhatsApp are native views drawn above the page: over them the custom
  // tooltip would be hidden, so the system one is used instead.
  const nativeOver = (browserActive || whatsappActive) && !sidebar;
  // Shortcut of each button (with the user's own ones from Settings), shown in its tooltip.
  const keysById = new Map(commands().flatMap((c) => (c.keys ? [[c.id, c.keys] as const] : [])));
  const keysOf = (key: string) =>
    keysById.get(`view.${key}`) ?? keysById.get(`app.${key}`) ?? keysById.get(key);
  const showTip = (el: HTMLElement, text: string, keys?: string) => {
    const r = el.getBoundingClientRect();
    setTip({ text, keys, y: r.top + r.height / 2 });
  };
  const button = (it: BarItem) => {
    const n = it.badge ?? 0;
    const label = n ? t('badgeCount', { title: it.title, n: n > 99 ? '99+' : n }) : it.title;
    const keys = keysOf(it.key);
    return (
      <button
        key={it.key}
        className={`activity${it.on ? ' active' : ''}${it.kind === 'view' ? ' is-view' : ''}`}
        title={nativeOver ? (keys ? `${it.title} (${keys})` : it.title) : undefined}
        aria-label={label}
        aria-keyshortcuts={keys?.replace(/Ctrl/g, 'Control').replace(/⌘/g, 'Meta')}
        aria-pressed={it.kind === 'action' ? undefined : it.on}
        onClick={() => {
          setTip(null);
          it.run();
        }}
        onMouseEnter={(e) => showTip(e.currentTarget, it.title, keys)}
        onFocus={(e) => showTip(e.currentTarget, it.title, keys)}
        onMouseLeave={() => setTip(null)}
        onBlur={() => setTip(null)}
      >
        <Icon name={it.icon} size={20} />
        {n ? (
          <span className={`activity-badge${it.alert ? ' alert' : ''}`} aria-hidden="true">
            {n > 99 ? '99+' : n}
          </span>
        ) : null}
      </button>
    );
  };
  const sep = (key: string) => <div key={key} className="activity-sep" aria-hidden="true" />;
  // Integrations open right now get a button next to "Más" while they are open.
  const openNow = [
    items.testing,
    items.design,
    items.video,
    items.studio3d,
    items.vercel,
    items.supabase,
    items.gcloud,
    items.mail,
    items.docker,
    items.extensions,
    items.hardware,
    items.mobile,
    items.games,
    items.cad,
    items.sketchup,
    items.graphics,
    items.whatsapp,
    items.browser,
    items.security,
    items.playground,
  ].filter((it) => it.on && !pinnedKeys.includes(it.key));
  // The watcher and automations sit in "Más" too, but come back to the bar while they are
  // open or have something to show (new reports, tasks running).
  const withNews = [items.watch, items.automations].filter(
    (it) => (it.on || it.badge) && !pinnedKeys.includes(it.key),
  );
  return (
    <nav className="activity-bar" aria-label={t('appsBar')}>
      {button(items.explorer)}
      {button(items.git)}
      {button(items.run)}
      {button(items.debug)}
      {sep('s1')}
      {button(items.chat)}
      {button(items.terminal)}
      {pinned.length > 0 && sep('s15')}
      {pinned.map(button)}
      {sep('s2')}
      {button(items.more)}
      {withNews.map(button)}
      {openNow.map(button)}
      <div className="spacer" />
      {sidebar && sidebar !== 'design' && button(items.maximize)}
      {button(items.settings)}
      {tip && !nativeOver && (
        <div className="activity-tip" role="tooltip" style={{ top: tip.y }}>
          {tip.text}
          {tip.keys && <kbd className="activity-tip-keys">{tip.keys}</kbd>}
        </div>
      )}
    </nav>
  );
}
