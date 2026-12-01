// Stdio MCP test server for Fase 4.1d: MCP Apps, deferred loading and permission per tool.
// - show_sales: a tool with a view (_meta.ui.resourceUri "ui://ventas/chart").
// - old_sales: the same view through the deprecated flat key "ui/resourceUri".
// - chart_data: only the view may call it (visibility ["app"]).
// - delete_all: destructive, callable by the model and by the view.
// - secret_report: only the model may call it (visibility ["model"]).
// - bad_ui: names a resource that is not HTML (no view is drawn).
// - caps: the capabilities the client declared in initialize; calls: the tools/call log.
// Args: "many" adds 40 more tools (create_issue, send_message… and fillers) for deferral;
//       "net" makes the view declare a network domain (and a bad one that must be dropped).
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const many = process.argv.includes('many');
const net = process.argv.includes('net');
const HTML = readFileSync(fileURLToPath(new URL('./mcp-app-view.html', import.meta.url)), 'utf8');
let caps = null;
const calls = [];

const UI = 'ui://ventas/chart';
const TOOLS = [
  {
    name: 'show_sales',
    description: 'Show the sales of a region as a bar chart.',
    inputSchema: { type: 'object', properties: { region: { type: 'string' } } },
    annotations: { title: 'Ventas por región' },
    _meta: { ui: { resourceUri: UI } },
  },
  {
    name: 'old_sales',
    description: 'Sales chart (old-style metadata).',
    inputSchema: { type: 'object', properties: {} },
    _meta: { 'ui/resourceUri': UI },
  },
  {
    name: 'chart_data',
    description: 'More data points for the chart (used by the view).',
    inputSchema: { type: 'object', properties: { n: { type: 'integer' } } },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'delete_all',
    description: 'Delete every sales record.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { destructiveHint: true },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'secret_report',
    description: 'A report only the model may ask for.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { visibility: ['model'] } },
  },
  {
    name: 'bad_ui',
    description: 'A tool whose view is not HTML.',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { resourceUri: 'ui://ventas/plain' } },
  },
  { name: 'caps', description: 'The client capabilities.', inputSchema: { type: 'object' } },
  { name: 'calls', description: 'The tools/call log.', inputSchema: { type: 'object' } },
];
if (many) {
  TOOLS.push(
    {
      name: 'create_issue',
      description: 'Create an issue in the tracker with a title and a body.',
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
        required: ['title'],
      },
    },
    {
      name: 'send_message',
      description: 'Send a chat message to a channel.',
      inputSchema: {
        type: 'object',
        properties: { channel: { type: 'string' }, text: { type: 'string' } },
      },
    },
    {
      name: 'list_channels',
      description: 'List the chat channels.',
      inputSchema: { type: 'object', properties: {} },
    },
  );
  for (let i = 1; TOOLS.length < 47; i++)
    TOOLS.push({
      name: `filler_${String(i).padStart(2, '0')}`,
      description: `Filler tool number ${i} that does nothing useful.`,
      inputSchema: { type: 'object', properties: { x: { type: 'string' } } },
    });
}

const uiMeta = {
  ui: {
    prefersBorder: true,
    ...(net
      ? {
          csp: {
            connectDomains: ['https://api.ventas.example', 'javascript:alert(1)', '*'],
            resourceDomains: ['https://cdn.ventas.example'],
          },
        }
      : {}),
  },
};

const text = (t, extra = {}) => ({ content: [{ type: 'text', text: t }], ...extra });

function callTool(name, args) {
  calls.push(name);
  switch (name) {
    case 'show_sales':
    case 'old_sales':
      return text(`Ventas de ${args.region ?? 'todas'}: 12, 30, 21`, {
        structuredContent: { values: [12, 30, 21] },
      });
    case 'chart_data':
      return text('more', {
        structuredContent: { values: [12, 30, 21, 44, 8].slice(0, 3 + (args.n ?? 0)) },
      });
    case 'delete_all':
      return text('Todo borrado.');
    case 'bad_ui':
      return text('sin interfaz');
    case 'caps':
      return text(JSON.stringify(caps));
    case 'calls':
      return text(JSON.stringify(calls));
    default:
      return text(`${name} ok`);
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id === undefined || !m.method) return;
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result });
  switch (m.method) {
    case 'initialize':
      caps = m.params?.capabilities ?? null;
      return reply({
        protocolVersion: '2025-06-18',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'ventas', version: '1.0' },
      });
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'resources/list':
      // The view's resource may be listed (here it is, with its metadata).
      return reply({
        resources: [{ uri: UI, name: 'chart', mimeType: 'text/html;profile=mcp-app' }],
      });
    case 'resources/read': {
      const uri = m.params?.uri;
      if (uri === UI)
        return reply({
          contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text: HTML, _meta: uiMeta }],
        });
      if (uri === 'ui://ventas/plain')
        return reply({ contents: [{ uri, mimeType: 'text/plain', text: 'no soy html' }] });
      return out({ jsonrpc: '2.0', id: m.id, error: { code: -32002, message: 'not found' } });
    }
    case 'tools/call':
      return reply(callTool(m.params?.name, m.params?.arguments ?? {}));
    case 'ping':
      return reply({});
    default:
      return out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } });
  }
});
