import { useEffect, useState } from 'react';
import type { McpServeStatus } from '../../../shared/api';
import { api, toast, updatePrefs, useStore } from '../../store';
import { Badge, Button, Checkbox, Input, Switch } from '../../ui';
import { Icon } from '../Icon';
import { tms, type TmsKey } from './mcpServeStrings';
import './mcpServe.css';

const CLAUDE_CODE = 'claude mcp add zinarix -- omni mcp';
const JSON_CONFIG = JSON.stringify(
  { mcpServers: { zinarix: { command: 'omni', args: ['mcp'] } } },
  null,
  2,
);

/** The config for an HTTP client, with the real token or a hidden one (what is shown). */
function httpConfigs(url: string, token: string) {
  const auth = `Authorization: Bearer ${token}`;
  return {
    claude: `claude mcp add --transport http zinarix ${url} --header "${auth}"`,
    json: JSON.stringify(
      {
        mcpServers: {
          zinarix: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
        },
      },
      null,
      2,
    ),
  };
}

const hidden = (t: string) => (t ? `${'•'.repeat(12)}${t.slice(-4)}` : '…');

function Snippet({ label, text, copyText }: { label: string; text: string; copyText?: string }) {
  const copy = () =>
    void navigator.clipboard.writeText(copyText ?? text).then(() => toast(tms('copied')));
  return (
    <div className="mcp-serve-snippet">
      <div className="mcp-serve-snippet-head">
        <span className="small">{label}</span>
        <Button size="sm" start={<Icon name="copy" size={12} />} onClick={copy}>
          {tms('copy')}
        </Button>
      </div>
      <pre aria-label={label}>{text}</pre>
    </div>
  );
}

type Status = McpServeStatus;

/** 4.2b: the editable white list, by group. */
function ToolPicker({ status }: { status: Status }) {
  const edit = useStore((st) => st.prefs.mcpServeTools);
  const total = status.catalog.reduce((n, g) => n + g.tools.length, 0);
  const on = status.catalog.reduce((n, g) => n + g.tools.filter((t) => t.on).length, 0);
  const set = (name: string, byDefault: boolean, checked: boolean) => {
    const next = {
      on: edit.on.filter((n) => n !== name),
      off: edit.off.filter((n) => n !== name),
    };
    if (byDefault && !checked) next.off.push(name);
    if (!byDefault && checked) next.on.push(name);
    void updatePrefs({ mcpServeTools: next });
  };
  const changed = edit.on.length + edit.off.length > 0;
  return (
    <details className="mcp-serve-tools">
      <summary className="small">{tms('pick', { n: on, total })}</summary>
      <p className="dim small">{tms('pickHint')}</p>
      {status.catalog.map((g) => (
        <fieldset key={g.group} className="mcp-serve-group">
          <legend className="small">
            {tms(`g.${g.group}` as TmsKey) || g.group}
            {!g.tools[0]?.byDefault && <span className="dim"> · {tms('optional')}</span>}
          </legend>
          <div className="mcp-serve-grid">
            {g.tools.map((t) => (
              <Checkbox
                key={t.name}
                checked={t.on}
                onCheckedChange={(c) => set(t.name, t.byDefault, c)}
                label={
                  <span className="mcp-serve-tool">
                    <code>{t.name}</code>
                    {!t.available && <span className="dim"> · {tms('unavailable')}</span>}
                  </span>
                }
              />
            ))}
          </div>
        </fieldset>
      ))}
      {changed && (
        <Button size="sm" onClick={() => void updatePrefs({ mcpServeTools: { on: [], off: [] } })}>
          {tms('reset')}
        </Button>
      )}
    </details>
  );
}

/** 4.2b: the local HTTP server: switch, URL, port, token and the configs to paste. */
function HttpPart({ status }: { status: Status }) {
  const enabled = useStore((st) => st.prefs.mcpServerHttp);
  const port = useStore((st) => st.prefs.mcpHttpPort);
  const [portText, setPortText] = useState(String(port));
  const [token, setToken] = useState('');
  const [show, setShow] = useState(false);
  useEffect(() => setPortText(String(port)), [port]);
  useEffect(() => {
    if (!enabled || typeof api().mcp?.serverHttpToken !== 'function') return;
    void api()
      .mcp.serverHttpToken()
      .then(setToken)
      .catch(() => {});
  }, [enabled]);
  const portOk = /^[0-9]+$/.test(portText) && +portText >= 1024 && +portText <= 65535;
  const commitPort = () => {
    if (portOk && +portText !== port) void updatePrefs({ mcpHttpPort: +portText });
    else if (!portOk) setPortText(String(port));
  };
  const renew = () =>
    void api()
      .mcp.serverHttpToken(true)
      .then((t) => {
        setToken(t);
        toast(tms('renewed'));
      });
  const real = httpConfigs(status.http.url, token);
  const shown = httpConfigs(status.http.url, show ? token : hidden(token));
  return (
    <>
      <h4 className="small mcp-serve-h">{tms('httpTitle')}</h4>
      <Switch
        label={tms('httpSwitch')}
        checked={enabled}
        onCheckedChange={(on) => void updatePrefs({ mcpServerHttp: on })}
      />
      <p className="dim small">{tms('httpHint')}</p>
      {enabled && (
        <>
          <div className="small mcp-serve-state" role="status">
            {status.http.error ? (
              <span className="mcp-err">{tms('httpFailed', { e: status.http.error })}</span>
            ) : status.http.listening ? (
              <>
                <span className="mcp-serve-dot" aria-hidden="true" />
                {tms('httpListening', { url: status.http.url })}
              </>
            ) : (
              tms('starting')
            )}
          </div>
          <div className="mcp-serve-row">
            <label className="small" htmlFor="mcp-serve-port">
              {tms('port')}
            </label>
            <Input
              id="mcp-serve-port"
              className="mcp-serve-port"
              inputMode="numeric"
              value={portText}
              invalid={!portOk}
              onChange={(e) => setPortText(e.target.value)}
              onBlur={commitPort}
              onKeyDown={(e) => e.key === 'Enter' && commitPort()}
            />
          </div>
          <div className="mcp-serve-row">
            <span className="small">{tms('token')}</span>
            <code className="small mcp-serve-token" aria-label={tms('token')}>
              {show ? token : hidden(token)}
            </code>
            <Button size="sm" onClick={() => setShow((v) => !v)}>
              {show ? tms('hide') : tms('show')}
            </Button>
            <Button
              size="sm"
              start={<Icon name="copy" size={12} />}
              onClick={() =>
                void navigator.clipboard.writeText(token).then(() => toast(tms('copied')))
              }
            >
              {tms('copyToken')}
            </Button>
            <Button size="sm" onClick={renew}>
              {tms('renew')}
            </Button>
          </div>
          <Snippet label={tms('httpClaude')} text={shown.claude} copyText={real.claude} />
          <Snippet label={tms('httpJson')} text={shown.json} copyText={real.json} />
        </>
      )}
    </>
  );
}

/** 4.2a: "Exponer Zinarix por MCP", how to add it to another agent, and who is connected. */
export function McpServeSection() {
  const enabled = useStore((st) => st.prefs.mcpServer);
  const [status, setStatus] = useState<McpServeStatus | null>(null);

  useEffect(() => {
    const a = api();
    if (typeof a.mcp?.serverStatus !== 'function') return;
    void a.mcp
      .serverStatus()
      .then(setStatus)
      .catch(() => {});
    if (typeof a.on !== 'function') return;
    return a.on((ev) => {
      if (ev.type === 'mcp:serverStatus') setStatus(ev.status);
    });
  }, []);

  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <section className="mcp-serve" aria-labelledby="mcp-serve-title">
      <h3 id="mcp-serve-title">{tms('title')}</h3>
      <Switch
        label={tms('switch')}
        checked={enabled}
        onCheckedChange={(on) => void updatePrefs({ mcpServer: on })}
      />
      <p className="dim small">{tms('hint')}</p>
      {enabled && (
        <>
          <div className="small mcp-serve-state" role="status">
            {status?.error ? (
              <span className="mcp-err">{tms('failed', { e: status.error })}</span>
            ) : status?.listening ? (
              <>
                <span className="mcp-serve-dot" aria-hidden="true" />
                {tms('listening', { n: status.tools.length })}
              </>
            ) : (
              tms('starting')
            )}
          </div>
          <p className="small">{tms('what')}</p>
          {status && status.catalog?.length > 0 && <ToolPicker status={status} />}
          <h4 className="small mcp-serve-h">{tms('howTo')}</h4>
          <p className="small dim">{tms('stdio')}</p>
          <Snippet label={tms('claudeCode')} text={CLAUDE_CODE} />
          <Snippet label={tms('others')} text={JSON_CONFIG} />
          <p className="dim small">{tms('needsCli')}</p>
          {status?.http && <HttpPart status={status} />}
          <p className="dim small">{tms('approvals')}</p>
          <h4 className="small mcp-serve-h">{tms('connected')}</h4>
          {status?.connections.length ? (
            <ul className="mcp-serve-conns">
              {status.connections.map((c) => (
                <li key={c.id}>
                  <div className="small">
                    <Badge tone={c.via === 'http' ? 'info' : 'neutral'}>
                      {c.via === 'http' ? tms('viaHttp') : tms('viaStdio')}
                    </Badge>{' '}
                    {tms('conn', {
                      client: c.version ? `${c.client} ${c.version}` : c.client,
                      calls: c.calls,
                      since: time(c.since),
                    })}
                  </div>
                  {c.cwd && <div className="dim small mcp-target">{c.cwd}</div>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="dim small">{tms('none')}</p>
          )}
        </>
      )}
    </section>
  );
}
