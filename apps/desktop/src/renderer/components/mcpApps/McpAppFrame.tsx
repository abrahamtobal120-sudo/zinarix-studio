import { memo, useEffect, useRef, useState } from 'react';
import {
  AppRpcError,
  handleAppMessage,
  type AppHostDeps,
  type McpAppData,
  type McpAppView,
  type RpcIn,
} from '../../../shared/mcpApps';
import { confirmDialog } from '../../confirm';
import { errText } from '../../errText';
import { lang } from '../../i18n';
import { isDark } from '../../themes';
import { api, toast, useStore } from '../../store';
import { Icon } from '../Icon';
import { tma } from './mcpAppStrings';
import './mcpApps.css';

/** Event the chat listens to: a view's ui/message goes to its message box (the user sends it). */
export const MCP_APP_MESSAGE = 'zinarix:mcp-app-message';
export interface McpAppMessageDetail {
  rid?: string;
  text: string;
}

const MIN_H = 48;
const MAX_H = 1200;

/**
 * 4.1d: the view of an MCP App, under the card of the tool that made it. The HTML comes from
 * zmcp://app/<token> (main serves it with the CSP its server declared); the frame only runs
 * scripts, with an opaque origin, so it can reach Zinarix through postMessage alone, and every
 * message goes through handleAppMessage (tools/call and resources/read go to its own server,
 * with the tool's permission; links and messages ask the user).
 */
export const McpAppFrame = memo(function McpAppFrame({
  app,
  rid,
}: {
  app: McpAppView;
  rid?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(180);
  const [gone, setGone] = useState(false);
  const theme = useStore((s) => s.settings.theme);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const initialized = useRef(false);

  useEffect(() => {
    let alive = true;
    let data: McpAppData | null = null;
    let sent = false;
    initialized.current = false;
    const post = (msg: unknown) => frame.current?.contentWindow?.postMessage(msg, '*');
    // The call is sent once the view said it is initialized and main gave the call.
    const sendCall = () => {
      if (sent || !data || !initialized.current) return;
      sent = true;
      post({
        jsonrpc: '2.0',
        method: 'ui/notifications/tool-input',
        params: { arguments: data.input },
      });
      post({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: data.result });
    };
    void api()
      .mcp.appData(app.token)
      .then((d) => {
        if (!alive) return;
        if (!d) setGone(true);
        data = d;
        sendCall();
      })
      .catch(() => alive && setGone(true));
    const deps: AppHostDeps = {
      callTool: async (name, args) => {
        let r = await api().mcp.appCall(app.token, name, args, false);
        if ('needsConfirm' in r) {
          const ok = await confirmDialog(
            tma('confirmCall', {
              s: app.server,
              tool: name,
              args: JSON.stringify(args, null, 2).slice(0, 1500),
            }),
            { title: tma('confirmTitle'), okLabel: tma('allow') },
          );
          if (!ok) throw new AppRpcError(-1, 'The user did not allow this call.');
          r = await api().mcp.appCall(app.token, name, args, true);
        }
        if ('needsConfirm' in r) throw new AppRpcError(-1, 'The user did not allow this call.');
        return r.result;
      },
      readResource: (uri) => api().mcp.appRead(app.token, uri),
      openLink: async (url) => {
        const ok = await confirmDialog(tma('linkConfirm', { s: app.server, url }), {
          title: tma('linkTitle'),
          okLabel: tma('open'),
        });
        if (ok) await api().app.openLink(url);
        return ok;
      },
      message: (text) => {
        window.dispatchEvent(
          new CustomEvent<McpAppMessageDetail>(MCP_APP_MESSAGE, { detail: { rid, text } }),
        );
        toast(tma('messageInBox', { s: app.server }));
      },
      size: (h) => alive && setHeight(Math.min(MAX_H, Math.max(MIN_H, Math.ceil(h)))),
      ready: () => {
        initialized.current = true;
        sendCall();
      },
      hostContext: () => ({
        theme: isDark(themeRef.current) ? 'dark' : 'light',
        displayMode: 'inline',
        availableDisplayModes: ['inline'],
        containerDimensions: { maxHeight: MAX_H },
        locale: lang === 'en' ? 'en-US' : 'es-MX',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        platform: 'desktop',
        userAgent: 'zinarix-studio',
        toolInfo: { tool: { name: app.tool } },
      }),
    };
    const onMessage = (e: MessageEvent) => {
      // Only this frame, and only requests and notifications (the view's answers are ignored).
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as RpcIn | null;
      if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
        return;
      const id = m.id;
      const answers = id !== undefined && id !== null;
      handleAppMessage(m, deps).then(
        (result) => {
          if (answers) post({ jsonrpc: '2.0', id, result: result ?? {} });
        },
        (err: unknown) => {
          if (!answers) return;
          post({
            jsonrpc: '2.0',
            id,
            error: {
              code: err instanceof AppRpcError ? err.code : -32603,
              // Without Electron's "Error invoking remote method…" prefix.
              message: errText(err).slice(0, 500),
            },
          });
        },
      );
    };
    window.addEventListener('message', onMessage);
    return () => {
      alive = false;
      window.removeEventListener('message', onMessage);
    };
  }, [app.token, app.server, app.tool, rid]);

  // The window's theme changed: the view is told (once it is initialized).
  useEffect(() => {
    if (!initialized.current) return;
    frame.current?.contentWindow?.postMessage(
      {
        jsonrpc: '2.0',
        method: 'ui/notifications/host-context-changed',
        params: { theme: isDark(theme) ? 'dark' : 'light' },
      },
      '*',
    );
  }, [theme]);

  return (
    <div
      className={`mcp-app${app.prefersBorder === false ? ' mcp-app-borderless' : ''}`}
      data-testid="mcp-app"
    >
      <div className="mcp-app-head">
        <Icon name="plug" size={12} />
        <span>{tma('head', { s: app.server, tool: app.title })}</span>
        <span className="mcp-app-net" title={app.connect.join('\n') || undefined}>
          ·{' '}
          {app.connect.length
            ? app.connect.length === 1
              ? tma('network', { d: app.connect[0]! })
              : tma('networkN', { n: app.connect.length })
            : tma('noNetwork')}
        </span>
      </div>
      {gone ? (
        <p className="mcp-app-gone" role="status">
          {tma('gone')}
        </p>
      ) : (
        <iframe
          ref={frame}
          className="mcp-app-frame"
          src={`zmcp://app/${app.token}`}
          title={tma('frameTitle', { s: app.server, tool: app.tool })}
          // Scripts only: opaque origin, no popups, no forms, no top navigation.
          sandbox="allow-scripts"
          style={{ height }}
        />
      )}
    </div>
  );
});
