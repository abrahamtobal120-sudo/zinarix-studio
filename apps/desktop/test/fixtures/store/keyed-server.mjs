// MCP server (stdio) of the store tests: needs DEMO_API_KEY, like a real server that asks
// for an API key. Its "whoami" tool says which key it got and its --region argument.
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const key = process.env.DEMO_API_KEY ?? '';
const region = process.argv.find((a) => a.startsWith('--region='))?.slice(9) ?? '';
if (!key) {
  process.stderr.write('DEMO_API_KEY is missing\n');
  process.exit(1);
}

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
        serverInfo: { name: 'keyed-demo' },
      },
    });
  if (m.method === 'tools/list')
    return out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        tools: [
          {
            name: 'whoami',
            description: 'Says which API key and region the server got',
            inputSchema: { type: 'object', properties: {} },
            annotations: { readOnlyHint: true },
          },
        ],
      },
    });
  if (m.method === 'tools/call')
    return out({
      jsonrpc: '2.0',
      id: m.id,
      result: { content: [{ type: 'text', text: `key=${key} region=${region}` }] },
    });
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown method' } });
});
