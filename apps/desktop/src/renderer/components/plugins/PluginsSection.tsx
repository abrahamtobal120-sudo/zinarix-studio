import { useEffect, useState } from 'react';
import type { PluginView } from '../../../shared/api';
import type { PluginReview } from '../../../shared/pluginScan';
import { confirmDialog } from '../../confirm';
import { api, toast } from '../../store';
import { Badge, Button, IconButton, PanelState, Switch } from '../../ui';
import { Icon } from '../Icon';
import { InstallReview, PluginReviewView, RiskBadge } from './PluginReview';
import { tpl, type TplKey } from './pluginStrings';
import { trv } from './reviewStrings';
import './plugins.css';

/** What one plugin adds: "Skills: a, b" per kind, only the kinds it has. */
function Contents({ p }: { p: PluginView }) {
  const rows: [TplKey, string[]][] = [
    ['skills', p.skills],
    ['commands', p.commands.map((c) => `/${c}`)],
    ['agents', p.agents],
    ['mcp', p.mcpServers],
  ];
  const shown = rows.filter(([, v]) => v.length);
  if (!shown.length && !p.hooks) return <p className="dim small">{tpl('nothing')}</p>;
  return (
    <dl className="plugin-contents small">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{tpl(k)}</dt>
          <dd>{v.join(', ')}</dd>
        </div>
      ))}
      {p.hooks > 0 && (
        <div>
          <dt>{tpl('hooks')}</dt>
          <dd>
            {p.hooks} · <span className="dim">{tpl('hooksNote')}</span>
          </dd>
        </div>
      )}
    </dl>
  );
}

/** The message of an IPC error, without Electron's "Error invoking remote method" prefix. */
const errText = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
    '',
  );

/** 4.3c: the review of an installed plugin, loaded when its card asks for it. */
function InstalledReview({ name, dir }: { name: string; dir: string }) {
  const [review, setReview] = useState<PluginReview | null | undefined>(undefined);
  useEffect(() => {
    void api()
      .plugins.review(name)
      .then(setReview)
      .catch(() => setReview(null));
  }, [name]);
  if (review === undefined) return <p className="dim small">{trv('reviewing')}</p>;
  if (!review) return null;
  return <PluginReviewView review={review} dir={dir} />;
}

/** 4.3a: Settings → Plugins: the installed plugins, install from a folder or a .zip. */
export function PluginsSection() {
  const [list, setList] = useState<PluginView[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** 4.3c: what was picked, reviewed and waiting for "Install". */
  const [pending, setPending] = useState<{
    kind: 'folder' | 'zip';
    path: string;
    reviews: PluginReview[];
  } | null>(null);
  /** The installed plugins whose review is open. */
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    const a = api();
    if (typeof a.plugins?.list !== 'function') return;
    void a.plugins
      .list()
      .then(setList)
      .catch(() => setList([]));
    if (typeof a.on !== 'function') return;
    return a.on((ev) => {
      if (ev.type === 'plugins:changed') setList(ev.plugins);
    });
  }, []);

  // 4.3c: pick → review (nothing is copied yet) → the user says "Install".
  const pick = async (kind: 'folder' | 'zip') => {
    setBusy(true);
    try {
      const got = await api().plugins.inspect(kind);
      if (got) setPending({ kind, ...got });
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const install = async (acceptRisk: boolean) => {
    if (!pending) return;
    setBusy(true);
    try {
      const got = await api().plugins.install(pending.kind, pending.path, { acceptRisk });
      setPending(null);
      if (got?.length) toast(tpl('installed', { names: got.map((p) => p.name).join(', ') }));
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (name: string) => {
    if (
      !(await confirmDialog(tpl('removeConfirm', { name }), {
        danger: true,
        okLabel: tpl('remove'),
      }))
    )
      return;
    try {
      await api().plugins.remove(name);
      toast(tpl('removed', { name }));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="plugins" aria-labelledby="plugins-title">
      <h3 id="plugins-title">{tpl('title')}</h3>
      <p className="dim small">{tpl('hint')}</p>
      <div className="plugins-actions">
        <Button
          disabled={busy || !!pending}
          start={<Icon name="folder" size={13} />}
          onClick={() => void pick('folder')}
        >
          {busy && !pending ? trv('reviewing') : tpl('installFolder')}
        </Button>
        <Button
          disabled={busy || !!pending}
          start={<Icon name="package" size={13} />}
          onClick={() => void pick('zip')}
        >
          {tpl('installZip')}
        </Button>
      </div>
      {pending && (
        <InstallReview
          reviews={pending.reviews}
          dir={pending.kind === 'folder' ? pending.path : undefined}
          busy={busy}
          onInstall={(accept) => void install(accept)}
          onCancel={() => setPending(null)}
        />
      )}
      {list && list.length === 0 && (
        <PanelState
          kind="empty"
          icon={<Icon name="package" size={20} />}
          title={tpl('none')}
          hint={tpl('noneHint')}
        />
      )}
      {list?.map((p) => (
        <article key={p.dir} className="plugin" aria-label={p.name}>
          <div className="plugin-head">
            <Icon name="package" size={16} />
            <b className="plugin-name">{p.name}</b>
            {p.version && <span className="dim small">v{p.version}</span>}
            <Badge tone="neutral">{tpl(`f.${p.format}` as TplKey)}</Badge>
            {p.risk && <RiskBadge risk={p.risk} />}
            <span className="plugin-buttons">
              {!p.error && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={open.has(p.name)}
                  aria-label={`${open.has(p.name) ? trv('hide') : trv('review')}: ${p.name}`}
                  start={<Icon name="shield" size={12} />}
                  onClick={() =>
                    setOpen((s) => {
                      const n = new Set(s);
                      if (n.has(p.name)) n.delete(p.name);
                      else n.add(p.name);
                      return n;
                    })
                  }
                >
                  {open.has(p.name) ? trv('hide') : trv('review')}
                </Button>
              )}
              <IconButton
                size="sm"
                aria-label={`${tpl('reveal')}: ${p.name}`}
                tooltip={tpl('reveal')}
                icon={<Icon name="external" size={13} />}
                onClick={() => void api().plugins.reveal(p.name)}
              />
              <IconButton
                size="sm"
                aria-label={`${tpl('remove')}: ${p.name}`}
                tooltip={tpl('remove')}
                icon={<Icon name="trash" size={13} />}
                onClick={() => void remove(p.name)}
              />
              {!p.error && (
                <Switch
                  label={tpl('enabled')}
                  checked={p.enabled}
                  onCheckedChange={(on) => {
                    // Right away; the list main sends back confirms it.
                    setList(
                      (l) => l?.map((x) => (x.name === p.name ? { ...x, enabled: on } : x)) ?? l,
                    );
                    void api().plugins.setEnabled(p.name, on);
                  }}
                />
              )}
            </span>
          </div>
          {(p.description || p.author) && (
            <p className="small plugin-desc">
              {p.description}
              {p.author && <span className="dim"> {tpl('by', { author: p.author })}</span>}
            </p>
          )}
          {p.error ? (
            <p className="small plugin-err">{tpl('broken', { e: p.error })}</p>
          ) : (
            <Contents p={p} />
          )}
          {!p.error && p.cost !== undefined && (
            <p className="dim small plugin-cost">
              <Icon name="chart" size={12} /> {trv('cost')}:{' '}
              {!p.cost && p.costPending
                ? trv('costOnlyMcp', { servers: p.mcpServers.join(', ') })
                : p.cost
                  ? trv('costAlways', { n: p.cost.toLocaleString() })
                  : trv('costNone')}
              {p.cost > 0 &&
                p.costPending &&
                ` · ${trv('costPending', { servers: p.mcpServers.join(', ') })}`}
            </p>
          )}
          {open.has(p.name) && <InstalledReview name={p.name} dir={p.dir} />}
          {p.warnings.map((w) => (
            <p key={w} className="small plugin-warn">
              <Icon name="warning" size={12} /> {w}
            </p>
          ))}
        </article>
      ))}
    </section>
  );
}
