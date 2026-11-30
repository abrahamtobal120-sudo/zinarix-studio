import { useState } from 'react';
import { t } from '../i18n';
import { fold } from '../settingsSearch';
import { Icon } from '../components/Icon';
import { tk } from '../components/docker/dockerStrings';
import { tx } from '../components/extensions/extStrings';
import { th } from '../components/hardware/hardwareStrings';
import { tm } from '../components/mobile/mobileStrings';
import { tgm } from '../components/games/gamesStrings';
import { tc as tcad } from '../components/cad/cadStrings';
import { tsu } from '../components/sketchup/sketchupStrings';
import { tg } from '../components/graphics/graphicsStrings';
import { ta } from '../components/automations/automationsStrings';
import { tp } from '../i18nPlayground';
import { tdev } from '../components/dev/devStrings';
import { useBarItems, type BarItem } from './useBarItems';

/** "Más": the integrations and tools that do not have their own button in the bar. */
// Badges here follow the bar: red only for alerts (unread messages), grey otherwise.
export function AppsPanel() {
  const { items } = useBarItems();
  const row = (it: BarItem, desc: string, name = it.title) => (
    <button
      key={it.key}
      className={`apps-item${it.on ? ' on' : ''}`}
      aria-pressed={it.kind === 'action' ? undefined : it.on}
      onClick={it.run}
    >
      <span className="apps-icon">
        <Icon name={it.icon} size={18} />
      </span>
      <span className="apps-text">
        <span className="apps-name">{name}</span>
        <span className="apps-desc">{desc}</span>
      </span>
      {it.badge ? (
        <span className={`apps-badge${it.alert ? ' alert' : ''}`}>
          {it.badge > 99 ? '99+' : it.badge}
        </span>
      ) : null}
    </button>
  );
  const [query, setQuery] = useState('');
  type Entry = [item: BarItem, desc: string, name?: string];
  const groups: Array<[string, Entry[]]> = [
    [
      t('appsIntegrations'),
      [
        [items.vercel, t('appsVercel')],
        [items.supabase, t('appsSupabase')],
        [items.gcloud, t('appsGcloud')],
        [items.mail, t('appsMail')],
        [items.automations, ta('desc'), ta('title')],
        [items.whatsapp, t('appsWhatsapp')],
        [items.browser, t('appsBrowser')],
      ],
    ],
    [
      t('appsCreate'),
      [
        [items.design, t('appsDesign')],
        [items.video, t('appsVideo'), 'Video Studio'],
        [items.studio3d, t('apps3d')],
        [items.graphics, tg('desc')],
        [items.cad, tcad('desc')],
        [items.sketchup, tsu('desc')],
        [items.games, tgm('desc')],
      ],
    ],
    [
      t('appsTools'),
      [
        [items.testing, t('appsTesting'), t('appsTestingName')],
        [items.watch, t('appsWatch'), t('appsWatchName')],
        [items.docker, tk('desc')],
        [items.extensions, tx('desc')],
        [items.hardware, th('desc')],
        [items.mobile, tm('desc')],
        [items.playground, tp('pgAppDesc'), tp('pgAppName')],
        [items.usage, t('appsUsage')],
        [items.palette, t('appsPalette')],
        [items.providers, t('connectProvider')],
        [items.security, t('securityIntro')],
        ...(items.dev ? [[items.dev, tdev('appsDesc')] as Entry] : []),
      ],
    ],
  ];
  // Every word typed must be in the name or the description; accents and case do not count.
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = groups
    .map(
      ([title, list]) =>
        [
          title,
          list.filter(([it, desc, name]) => {
            const text = fold(`${name ?? it.title} ${desc}`);
            return words.every((w) => text.includes(w));
          }),
        ] as [string, Entry[]],
    )
    .filter(([, list]) => list.length > 0);
  const first = shown[0]?.[1][0];
  return (
    <div className="explorer apps-panel">
      <div className="sidebar-title">
        <span className="panel-title">{t('appsTitle')}</span>
      </div>
      <input
        className="apps-search"
        type="search"
        aria-label={t('appsSearch')}
        placeholder={t('appsSearch')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && words.length > 0 && first) {
            e.preventDefault();
            first[0].run();
          } else if (e.key === 'Escape' && query) {
            e.preventDefault();
            e.stopPropagation();
            setQuery('');
          }
        }}
      />
      <div className="apps-body">
        {shown.map(([title, list]) => (
          <div key={title} className="apps-group" role="group" aria-label={title}>
            <div className="apps-section">{title}</div>
            <div className="apps-grid">{list.map(([it, desc, name]) => row(it, desc, name))}</div>
          </div>
        ))}
        {shown.length === 0 && (
          <p className="dim apps-none">{t('appsNone', { q: query.trim() })}</p>
        )}
      </div>
    </div>
  );
}
