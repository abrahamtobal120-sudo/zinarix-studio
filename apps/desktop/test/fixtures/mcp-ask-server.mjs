// Stdio MCP test server for Fase 4.1c: elicitation and sampling. Its tools ask the client
// in the middle of tools/call, the way real servers do:
// - ask_user: elicitation/create with every kind of field; returns the client's answer.
// - ask_bad: elicitation/create with a nested object (not allowed): returns the error.
// - ask_cancel: elicitation/create, then cancels it itself (notifications/cancelled).
// - ask_ai: sampling/createMessage (system, two messages, hints, stop sequence).
// - caps: the capabilities the client declared in initialize.
// Args: "slow" = ask_user waits 1.5 s before asking (to see that the call does not time out).
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
let caps = null;
let nextId = 1;
const asked = new Map();

const ask = (method, params) =>
  new Promise((resolve) => {
    const id = `srv-${nextId++}`;
    asked.set(id, resolve);
    out({ jsonrpc: '2.0', id, method, params });
    return id;
  });

const askWithId = (method, params) => {
  const id = `srv-${nextId++}`;
  const p = new Promise((resolve) => asked.set(id, resolve));
  out({ jsonrpc: '2.0', id, method, params });
  return { id, p };
};

const FORM = {
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Nombre', minLength: 2, maxLength: 40 },
    email: { type: 'string', title: 'Correo', format: 'email' },
    age: { type: 'integer', title: 'Edad', minimum: 18, maximum: 120 },
    color: {
      type: 'string',
      title: 'Color',
      oneOf: [
        { const: 'r', title: 'Rojo' },
        { const: 'g', title: 'Verde' },
      ],
      default: 'g',
    },
    size: {
      type: 'string',
      title: 'Tamaño',
      enum: ['s', 'm', 'l'],
      enumNames: ['Chico', 'Mediano', 'Grande'],
    },
    toppings: {
      type: 'array',
      title: 'Ingredientes',
      items: { type: 'string', enum: ['queso', 'jamón', 'piña'] },
      minItems: 1,
      maxItems: 2,
    },
    news: { type: 'boolean', title: 'Recibir noticias', default: true },
    apiKey: { type: 'string', title: 'API key' },
  },
  required: ['name', 'email', 'age'],
};

const tools = [
  { name: 'ask_user', description: 'Asks the user for data', inputSchema: { type: 'object' } },
  { name: 'ask_bad', description: 'Asks with a bad schema', inputSchema: { type: 'object' } },
  { name: 'ask_cancel', description: 'Asks and cancels', inputSchema: { type: 'object' } },
  { name: 'ask_ai', description: 'Asks for an AI answer', inputSchema: { type: 'object' } },
  { name: 'caps', description: 'Client capabilities', inputSchema: { type: 'object' } },
];

const text = (v) => ({ content: [{ type: 'text', text: JSON.stringify(v) }] });

async function call(name) {
  if (name === 'caps') return text(caps);
  if (name === 'ask_user') {
    if (process.argv.includes('slow')) await new Promise((r) => setTimeout(r, 1500));
    return text(
      await ask('elicitation/create', { message: 'Datos para el pedido', requestedSchema: FORM }),
    );
  }
  if (name === 'ask_bad')
    return text(
      await ask('elicitation/create', {
        message: 'x',
        requestedSchema: { type: 'object', properties: { a: { type: 'object' } } },
      }),
    );
  if (name === 'ask_cancel') {
    const { id, p } = askWithId('elicitation/create', {
      message: 'Me arrepiento',
      requestedSchema: { type: 'object', properties: { x: { type: 'string' } } },
    });
    setTimeout(
      () =>
        out({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId: id, reason: 'no' },
        }),
      300,
    );
    const r = await Promise.race([p, new Promise((res) => setTimeout(() => res('gave up'), 800))]);
    return text(r);
  }
  if (name === 'ask_ai')
    return text(
      await ask('sampling/createMessage', {
        systemPrompt: 'Eres breve.',
        messages: [
          { role: 'user', content: { type: 'text', text: 'Hola' } },
          { role: 'assistant', content: { type: 'text', text: '¿Qué necesitas?' } },
          { role: 'user', content: { type: 'text', text: 'Resume: el cielo es azul.' } },
        ],
        modelPreferences: { hints: [{ name: 'tiny' }], costPriority: 0.9 },
        stopSequences: ['FIN'],
        maxTokens: 50000,
      }),
    );
  throw new Error(`unknown tool ${name}`);
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.method === undefined && m.id !== undefined && asked.has(m.id)) {
    const done = asked.get(m.id);
    asked.delete(m.id);
    done(m.error ? { error: m.error } : m.result);
    return;
  }
  if (m.id === undefined) return;
  if (m.method === 'initialize') {
    caps = m.params?.capabilities ?? null;
    out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        protocolVersion: '2025-06-18',
        serverInfo: { name: 'ask-test' },
        capabilities: { tools: {} },
      },
    });
  } else if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools } });
  else if (m.method === 'tools/call')
    call(m.params?.name).then(
      (result) => out({ jsonrpc: '2.0', id: m.id, result }),
      (e) => out({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(e.message) } }),
    );
  else out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } });
});
