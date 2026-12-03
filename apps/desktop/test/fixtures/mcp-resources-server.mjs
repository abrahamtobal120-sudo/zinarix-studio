// Stdio MCP test server for Fase 4.1b: resources (two pages, text / JSON / image, subscribe
// with "updated" notices, list_changed), prompts with arguments, and roots (it asks the client
// for roots/list after "initialized" and again on roots/list_changed). No tools at all.
// Test-only resources report its state: test://roots, test://subs, test://log.
import { createInterface } from 'node:readline';

const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const log = [];
let roots = null;
let rootsAsked = 0;
let nextId = 1;
const asked = new Map();
const subs = new Set();
let counter = 0;
let extra = false;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
const resources = () => [
  { uri: 'docs://readme', name: 'readme', title: 'Léeme del proyecto', mimeType: 'text/markdown' },
  { uri: 'docs://config.json', name: 'config', mimeType: 'application/json' },
  { uri: 'img://logo', name: 'logo', mimeType: 'image/png', size: 8 },
  { uri: 'note://counter', name: 'counter', description: 'Changes after you subscribe' },
  { uri: 'test://roots', name: 'roots' },
  { uri: 'test://subs', name: 'subs' },
  { uri: 'test://log', name: 'log' },
  { uri: 'test://add', name: 'add', description: 'Reading it adds docs://extra' },
  ...(extra ? [{ uri: 'docs://extra', name: 'extra' }] : []),
];

const content = (uri) => {
  switch (uri) {
    case 'docs://readme':
      return { uri, mimeType: 'text/markdown', text: '# Proyecto\nUsa pnpm.' };
    case 'docs://config.json':
      return {
        uri,
        mimeType: 'application/json',
        blob: Buffer.from('{"puerto":8080,"nombre":"ñandú"}').toString('base64'),
      };
    case 'img://logo':
      return { uri, mimeType: 'image/png', blob: PNG };
    case 'note://counter':
      return { uri, text: `counter=${counter}` };
    case 'test://roots':
      return { uri, text: JSON.stringify({ roots, asked: rootsAsked }) };
    case 'test://subs':
      return { uri, text: JSON.stringify([...subs].sort()) };
    case 'test://log':
      return { uri, text: JSON.stringify(log) };
    case 'test://add':
      extra = true;
      setTimeout(() => out({ jsonrpc: '2.0', method: 'notifications/resources/list_changed' }), 20);
      return { uri, text: 'added' };
    case 'docs://extra':
      return { uri, text: 'extra' };
    default:
      return null;
  }
};

const PROMPTS = [
  {
    name: 'resumir',
    title: 'Resumir un tema',
    description: 'Resume un tema del proyecto',
    arguments: [
      { name: 'tema', description: 'Qué resumir', required: true },
      { name: 'tono', description: 'formal o casual' },
    ],
  },
  { name: 'saludo', description: 'Saluda' },
  {
    name: 'code review',
    description: 'Revisión con contexto',
    arguments: [{ name: 'archivo', required: true }],
  },
];

const askRoots = () => {
  const id = `s${nextId++}`;
  asked.set(id, 'roots');
  out({ jsonrpc: '2.0', id, method: 'roots/list' });
};

const reply = (id, result) => out({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => out({ jsonrpc: '2.0', id, error: { code, message } });

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  // answers to our own requests (roots/list)
  if (m.method === undefined && asked.has(m.id)) {
    asked.delete(m.id);
    rootsAsked++;
    roots = m.result?.roots ?? m.error ?? null;
    return;
  }
  if (m.method) log.push(m.method);
  if (m.method === 'notifications/initialized') return askRoots();
  if (m.method === 'notifications/roots/list_changed') return askRoots();
  if (m.id === undefined) return;
  const p = m.params ?? {};
  switch (m.method) {
    case 'initialize':
      // what the client offered, to check that roots is declared
      log.push(`caps:${JSON.stringify(p.capabilities)}`);
      return reply(m.id, {
        protocolVersion: p.protocolVersion,
        capabilities: {
          resources: { subscribe: true, listChanged: true },
          prompts: { listChanged: true },
        },
        serverInfo: { name: 'notas' },
      });
    case 'tools/list':
      return fail(m.id, -32601, 'Method not found');
    case 'resources/list': {
      // two pages: the cursor must be followed
      const all = resources();
      if (p.cursor === 'p2') return reply(m.id, { resources: all.slice(4) });
      return reply(m.id, { resources: all.slice(0, 4), nextCursor: 'p2' });
    }
    case 'resources/read': {
      const c = content(p.uri);
      if (!c) return fail(m.id, -32002, `Resource not found: ${p.uri}`);
      return reply(m.id, { contents: [c] });
    }
    case 'resources/subscribe':
      subs.add(p.uri);
      reply(m.id, {});
      if (p.uri === 'note://counter')
        setTimeout(() => {
          counter++;
          out({
            jsonrpc: '2.0',
            method: 'notifications/resources/updated',
            params: { uri: 'note://counter' },
          });
          // a notice for something nobody watches is ignored by the client
          out({
            jsonrpc: '2.0',
            method: 'notifications/resources/updated',
            params: { uri: 'docs://readme' },
          });
        }, 50);
      return;
    case 'resources/unsubscribe':
      subs.delete(p.uri);
      return reply(m.id, {});
    case 'prompts/list':
      return reply(m.id, { prompts: PROMPTS });
    case 'prompts/get': {
      const a = p.arguments ?? {};
      if (p.name === 'resumir') {
        if (!a.tema) return fail(m.id, -32602, 'Missing required argument: tema');
        return reply(m.id, {
          description: 'Resumen',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Resume «${a.tema}» en tono ${a.tono ?? 'neutral'}.`,
              },
            },
          ],
        });
      }
      if (p.name === 'saludo')
        return reply(m.id, {
          messages: [{ role: 'user', content: { type: 'text', text: 'Hola, ¿qué tal?' } }],
        });
      if (p.name === 'code review')
        return reply(m.id, {
          messages: [
            { role: 'user', content: { type: 'text', text: `Revisa ${a.archivo}.` } },
            {
              role: 'user',
              content: {
                type: 'resource',
                resource: { uri: 'docs://readme', mimeType: 'text/markdown', text: '# Reglas' },
              },
            },
            { role: 'assistant', content: { type: 'text', text: 'Claro, ¿qué te preocupa?' } },
            { role: 'user', content: { type: 'image', data: PNG, mimeType: 'image/png' } },
          ],
        });
      return fail(m.id, -32602, `Unknown prompt: ${p.name}`);
    }
    case 'ping':
      return reply(m.id, {});
    default:
      return fail(m.id, -32601, 'Method not found');
  }
});
