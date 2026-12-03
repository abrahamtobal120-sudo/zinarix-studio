import { useEffect, useState } from 'react';
import type { McpProjectView, McpServerView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { t } from '../i18n';
import { api, toast, updatePrefs, useStore } from '../store';
import { Icon } from './Icon';
import { tmcp } from './mcpAsk/mcpAskStrings';
import { tma } from './mcpApps/mcpAppStrings';
import { McpServeSection } from './mcpServe/McpServeSection';
import { tpl } from './plugins/pluginStrings';
import './mcpApps/mcpApps.css';
import { SettingRow } from './settings/Toggle';
import { Button, IconButton, PanelState, Select, Switch, Textarea } from '../ui';
import {
  ALL_TOOLS,
  isPermission,
  type McpToolPermission,
  type McpToolSearchMode,
} from '../../shared/mcpApps';

/** 4.1d: allow / ask / block, for one tool or for all of a server's. */
function PermissionSelect({
  value,
  label,
  onChange,
}: {
  value: McpToolPermission;
  label: string;
  onChange: (p: McpToolPermission) => void;
}) {
  return (
    <Select
      className="mcp-perm"
      aria-label={label}
      value={value}
      data-perm={value}
      onChange={(e) => {
        if (isPermission(e.target.value)) onChange(e.target.value);
      }}
      options={[
        { value: 'allow', label: tma('permAllow') },
        { value: 'ask', label: tma('permAsk') },
        { value: 'block', label: tma('permBlock') },
      ]}
    />
  );
}

/** "name: command args" / "name: url" lines of the servers an MCP file would start. */
async function projectServers(file: string): Promise<string[] | null> {
  try {
    const f = await api().workspace.readFile(file);
    if (f.binary || f.tooLarge) return null;
    const json = JSON.parse(f.content) as Record<string, unknown> | null;
    const list = (json?.mcpServers ?? json?.servers) as Record<string, unknown> | undefined;
    if (!list || typeof list !== 'object') return [];
    return Object.entries(list).map(([name, raw]) => {
      const c = (raw ?? {}) as { command?: unknown; args?: unknown; url?: unknown };
      const target =
        typeof c.url === 'string'
          ? c.url
          : [c.command ?? '', ...(Array.isArray(c.args) ? c.args : [])].map(String).join(' ');
      return `• ${name}: ${target.slice(0, 300)}`;
    });
  } catch {
    return null;
  }
}

const EXAMPLE = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/ruta/a/carpeta"]
    },
    "remoto": {
      "url": "https://ejemplo.com/mcp",
      "headers": { "Authorization": "Bearer TU_TOKEN" }
    },
    "remoto-con-oauth": {
      "url": "https://otro-ejemplo.com/mcp"
    }
  }
}
`;

/** Host of the authorization server, for "Signed in · host". */
function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : '';
  } catch {
    return url ?? '';
  }
}

/** Settings → MCP: servers whose tools Zinarix's agent can use (Cursor / Claude format). */
export function McpSection() {
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [project, setProject] = useState<McpProjectView | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  /** Servers whose sign-in is waiting for the browser. */
  const [signing, setSigning] = useState<Set<string>>(new Set());
  /** The first answer decides between the skeleton, the list and the error (never an empty list). */
  const [load, setLoad] = useState<'loading' | 'ok' | 'error'>('loading');
  const toolSearch = useStore((st) => st.prefs.mcpToolSearch);

  const refresh = async () => {
    try {
      const r = await api().mcp.status();
      setServers(r.servers);
      setProject(r.project);
      setLoad('ok');
    } catch {
      // Window closing, or the first status failed: a later poll that works shows the list.
      setLoad((l) => (l === 'ok' ? l : 'error'));
    }
  };

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2500);
    return () => clearInterval(timer);
  }, []);

  const edit = async () => setText(await api().mcp.config());
  const save = async () => {
    if (text === null) return;
    let r: Awaited<ReturnType<ReturnType<typeof api>['mcp']['saveConfig']>>;
    try {
      r = await api().mcp.saveConfig(text);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
      return;
    }
    setErrors(r.errors);
    if (!r.errors.length) {
      setText(null);
      toast(t('mcpSaved'));
    }
    void refresh();
  };

  /** Trusting runs the project's commands on this computer: shown and confirmed first. */
  const toggleTrust = async (p: McpProjectView) => {
    if (!p.trusted && p.file) {
      const lines = await projectServers(p.file);
      const what =
        lines === null
          ? t('mcpTrustUnreadable')
          : lines.length
            ? lines.join('\n')
            : t('mcpTrustNone');
      if (
        !(await confirmDialog(t('mcpTrustConfirm', { file: p.file, list: what }), {
          danger: true,
          okLabel: t('mcpTrust'),
        }))
      )
        return;
    }
    try {
      await api().mcp.trustProject(!p.trusted);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    await refresh();
  };

  const login = async (s: McpServerView) => {
    setSigning((x) => new Set(x).add(s.id));
    try {
      await api().mcp.login(s.id);
      toast(t('mcpLoginDone', { name: s.name }));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/cancelado|cancelled/i.test(msg)) toast(msg);
    } finally {
      setSigning((x) => {
        const n = new Set(x);
        n.delete(s.id);
        return n;
      });
      void refresh();
    }
  };

  const logout = async (s: McpServerView) => {
    if (
      !(await confirmDialog(t('mcpLogoutConfirm', { name: s.name }), { okLabel: t('mcpLogout') }))
    )
      return;
    try {
      await api().mcp.logout(s.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    void refresh();
  };

  /** 4.1d: allow / ask / block a tool (or ALL_TOOLS) of a server. */
  const setPermission = async (s: McpServerView, tool: string, p: McpToolPermission) => {
    try {
      await api().mcp.setToolPermission(s.id, tool, p);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    void refresh();
  };

  const state = (s: McpServerView) =>
    s.state === 'auth'
      ? t('mcpNeedsAuth')
      : s.state === 'connected'
        ? t('mcpConnected', { n: s.tools.length }) +
          // 4.1b: what it offers besides tools ("@mcp:" resources and "/" prompts)
          (s.resources ? t('mcpResourcesN', { n: s.resources }) : '') +
          (s.prompts ? t('mcpPromptsN', { n: s.prompts }) : '')
        : s.state === 'error'
          ? t('mcpError')
          : s.state === 'off'
            ? t('mcpOff')
            : t('mcpConnecting');

  return (
    <>
      <h3>MCP</h3>
      <p className="dim small">{t('mcpHint')}</p>
      {project?.file && (
        <div className={`mcp-project ${project.trusted ? 'ok' : 'warn'}`}>
          <div>
            <b>{t('mcpProjectFile')}</b> <code>{project.file}</code>
          </div>
          {!project.trusted && <div className="small">{t('mcpProjectWarn')}</div>}
          {project.errors.length > 0 && (
            <div role="alert">
              {project.errors.map((e) => (
                <div key={e} className="small mcp-err">
                  {e}
                </div>
              ))}
            </div>
          )}
          <Button onClick={() => void toggleTrust(project)}>
            {project.trusted ? t('mcpUntrust') : t('mcpTrust')}
          </Button>
        </div>
      )}
      <div className="mcp-list">
        {load === 'loading' && <PanelState kind="loading" />}
        {load === 'error' && (
          <PanelState
            kind="error"
            message={t('mcpLoadError')}
            onRetry={() => {
              setLoad('loading');
              void refresh();
            }}
          />
        )}
        {load === 'ok' && servers.length === 0 && (
          <PanelState kind="empty" icon={<Icon name="plug" size={20} />} title={t('mcpNone')} />
        )}
        {servers.map((s) => (
          <div key={s.id} className="mcp-server">
            <div className="mcp-row">
              <span className={`mcp-dot ${s.state}`} />
              <b>{s.name}</b>
              <span className="dim small">
                {s.scope === 'project'
                  ? t('mcpScopeProject')
                  : s.scope === 'plugin'
                    ? tpl('scope', { name: s.plugin ?? '' })
                    : t('mcpScopeGlobal')}{' '}
                · {s.kind}
              </span>
              <span className="mcp-state small">{state(s)}</span>
              <span className="mcp-actions">
                {s.tools.length > 0 && (
                  <Button
                    size="sm"
                    aria-expanded={open === s.id}
                    onClick={() => setOpen(open === s.id ? null : s.id)}
                  >
                    {t('mcpTools')}
                  </Button>
                )}
                <IconButton
                  size="sm"
                  aria-label={`${t('mcpRestart')}: ${s.name}`}
                  tooltip={t('mcpRestart')}
                  icon={<Icon name="undo" size={13} />}
                  onClick={() => void api().mcp.restart(s.id).then(refresh)}
                />
                {s.scope === 'global' && (
                  <Switch
                    label={t('mcpEnabled')}
                    checked={!s.disabled}
                    onCheckedChange={(on) => void api().mcp.setEnabled(s.name, on).then(refresh)}
                  />
                )}
              </span>
            </div>
            <div className="dim small mcp-target">{s.target}</div>
            {s.error && s.state !== 'auth' && <div className="small mcp-err">{s.error}</div>}
            {s.auth && !s.disabled && (
              <div className="mcp-auth small">
                {signing.has(s.id) ? (
                  <>
                    <span role="status">{t('mcpLoggingIn')}</span>
                    <Button size="sm" onClick={() => void api().mcp.cancelLogin(s.id)}>
                      {t('cancel')}
                    </Button>
                  </>
                ) : s.auth.signedIn && s.state !== 'auth' ? (
                  <>
                    <span className="dim">
                      {t('mcpSignedIn', { issuer: hostOf(s.auth.issuer) })}
                    </span>
                    <Button size="sm" onClick={() => void logout(s)}>
                      {t('mcpLogout')}
                    </Button>
                  </>
                ) : s.state === 'auth' ? (
                  <>
                    <span className="dim">{t('mcpAuthHint')}</span>
                    <Button size="sm" variant="primary" onClick={() => void login(s)}>
                      {t('mcpLogin')}
                    </Button>
                  </>
                ) : null}
              </div>
            )}
            {s.sampling && !s.disabled && (s.sampling.always || s.sampling.spent > 0) && (
              // 4.1c: sampling allowed without asking, and what it spent today
              <div className="mcp-auth small" data-testid="mcp-sampling">
                <span className="dim">
                  {s.sampling.always ? `${tmcp('settingsAlways')} · ` : ''}
                  {tmcp('settingsSpent', {
                    spent: s.sampling.spent.toFixed(
                      s.sampling.spent > 0 && s.sampling.spent < 0.01 ? 4 : 2,
                    ),
                    budget: s.sampling.budget.toFixed(2),
                  })}
                </span>
                {s.sampling.always && (
                  <Button size="sm" onClick={() => void api().mcp.revokeSampling(s.id)}>
                    {tmcp('settingsRevoke')}
                  </Button>
                )}
              </div>
            )}
            {open === s.id && (
              // 4.1d: each tool's permission (allow: no card; ask: the card; block: never)
              <ul className="mcp-tools small" data-testid="mcp-tools">
                <li className="mcp-tool-row mcp-tool-all">
                  <span className="mcp-tool-text">
                    <b>{tma('permAll')}</b>
                  </span>
                  <PermissionSelect
                    value={s.permission}
                    label={tma('permAllLabel', { s: s.name })}
                    onChange={(p) => void setPermission(s, ALL_TOOLS, p)}
                  />
                </li>
                {s.tools.map((x) => (
                  <li key={x.name} className="mcp-tool-row" data-tool={x.name}>
                    <span className="mcp-tool-text">
                      <code>{x.name}</code>
                      {x.app && <span className="mcp-tool-tag">{tma('appBadge')}</span>}
                      {x.appOnly && (
                        <span className="mcp-tool-tag" title={tma('appOnlyTitle')}>
                          {tma('appOnly')}
                        </span>
                      )}{' '}
                      {x.description && <span className="dim">— {x.description}</span>}
                    </span>
                    <PermissionSelect
                      value={x.permission}
                      label={tma('permLabel', { tool: x.name })}
                      onChange={(p) => void setPermission(s, x.name, p)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {/* 4.1d: deferred loading (find_mcp_tools instead of every definition). */}
      <div className="mcp-search">
        <SettingRow label={tma('searchLabel')} hint={tma('searchHint')}>
          {(p) => (
            <Select
              {...p}
              value={toolSearch}
              onChange={(e) =>
                void updatePrefs({ mcpToolSearch: e.target.value as McpToolSearchMode })
              }
              options={[
                { value: 'auto', label: tma('searchAuto') },
                { value: 'on', label: tma('searchOn') },
                { value: 'off', label: tma('searchOff') },
              ]}
            />
          )}
        </SettingRow>
      </div>
      {text === null ? (
        <div className="settings-sub">
          <Button start={<Icon name="edit" size={13} />} onClick={() => void edit()}>
            {t('mcpEdit')}
          </Button>
        </div>
      ) : (
        <div className="mcp-editor">
          <Textarea
            spellCheck={false}
            aria-label={t('mcpEdit')}
            value={text}
            rows={16}
            onChange={(e) => setText(e.target.value)}
          />
          {errors.length > 0 && (
            <div role="alert">
              {errors.map((e) => (
                <div key={e} className="small mcp-err">
                  {e}
                </div>
              ))}
            </div>
          )}
          <div className="mcp-editor-bar">
            <Button variant="primary" onClick={() => void save()}>
              {t('cmdSave')}
            </Button>
            <Button onClick={() => setText(null)}>{t('cancel')}</Button>
            <Button onClick={() => setText(EXAMPLE)}>{t('mcpExample')}</Button>
          </div>
          <p className="dim small">{t('mcpSecretsNote')}</p>
        </div>
      )}
      {/* 4.2a: other agents use Zinarix's tools (omni mcp). */}
      <McpServeSection />
    </>
  );
}
