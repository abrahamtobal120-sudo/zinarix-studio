import { useEffect, useState } from 'react';
import type { McpProjectView, McpServerView } from '../../shared/api';
import { confirmDialog } from '../confirm';
import { t } from '../i18n';
import { api, toast } from '../store';
import { Icon } from './Icon';
import { Button, IconButton, PanelState, Switch, Textarea } from '../ui';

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
    }
  }
}
`;

/** Settings → MCP: servers whose tools Zinarix's agent can use (Cursor / Claude format). */
export function McpSection() {
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [project, setProject] = useState<McpProjectView | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  /** The first answer decides between the skeleton, the list and the error (never an empty list). */
  const [load, setLoad] = useState<'loading' | 'ok' | 'error'>('loading');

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

  const state = (s: McpServerView) =>
    s.state === 'connected'
      ? t('mcpConnected', { n: s.tools.length })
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
                {s.scope === 'project' ? t('mcpScopeProject') : t('mcpScopeGlobal')} · {s.kind}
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
            {s.error && <div className="small mcp-err">{s.error}</div>}
            {open === s.id && (
              <ul className="mcp-tools small">
                {s.tools.map((x) => (
                  <li key={x.name}>
                    <code>{x.name}</code>{' '}
                    {x.description && <span className="dim">— {x.description}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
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
    </>
  );
}
