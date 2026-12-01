// MCP server of the demo plugin (stdio): one "shout" tool that also says where it runs from.
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === 'initialize')
    return out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        protocolVersion: m.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'demo-echo' },
      },
    });
  if (m.method === 'tools/list')
    return out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        tools: [
          {
            name: 'shout',
            description: 'Repeats the text in capitals',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
            annotations: { readOnlyHint: true },
          },
        ],
      },
    });
  if (m.method === 'tools/call') {
    const text = String(m.params.arguments?.text ?? '').toUpperCase();
    return out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        content: [{ type: 'text', text: `${text} (root=${process.env.DEMO_ROOT ?? ''})` }],
      },
    });
  }
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown method' } });
});
