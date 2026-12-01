#!/usr/bin/env node
// 4.4a: a fake ACP agent (Agent Client Protocol v1, JSON-RPC over stdio, one message per
// line) for apps/desktop/test/acp.test.ts and the smoke. It does what real agents do, decided
// by the words of the prompt:
//   "hola"            → streams a message and a plan
//   "edita <archivo>" → reads the file (fs/read_text_file), asks permission with the diff,
//                       writes it (fs/write_text_file) when allowed
//   "corre"           → asks permission, runs a command (terminal/create … wait_for_exit)
//                       and reports usage with a cost
//   "fuera"           → tries to read a file outside the project
//   "espera"          → asks permission and waits (the client cancels the turn)
//   "lee"             → reads lines 2–3 of README.md (line / limit)
// FAKE_ACP_AUTH=1: session/new answers "auth required" until authenticate.
// FAKE_ACP_SESSION_ERROR=1: session/new fails with a plain "Internal error" (like goose
// without a provider), while initialize still lists its auth methods.
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
let seq = 0;
const waiting = new Map();
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = `a${++seq}`;
    waiting.set(id, { resolve, reject });
    send({ id, method, params });
  });
const update = (sessionId, u) =>
  send({ method: 'session/update', params: { sessionId, update: u } });

let authed = process.env.FAKE_ACP_AUTH !== '1';
let cwd = '';
const SID = 'fake-session-1';
let cancelled = false;

// Not protocol: real agents sometimes log to stdout. The client must ignore it.
process.stdout.write('fake agent starting (not json)\n');

async function prompt(params) {
  cancelled = false;
  const text = params.prompt.map((b) => (b.type === 'text' ? b.text : '')).join(' ');
  const sid = params.sessionId;
  if (/hola/i.test(text)) {
    update(sid, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Saludo.' },
    });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Hola, ' },
    });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'soy el agente falso.' },
    });
    update(sid, {
      sessionUpdate: 'plan',
      entries: [
        { content: 'Saludar', priority: 'high', status: 'completed' },
        { content: 'Esperar', priority: 'low', status: 'pending' },
      ],
    });
    update(sid, { sessionUpdate: 'session_info_update', title: 'Saludo de prueba' });
    return { stopReason: 'end_turn' };
  }
  const edit = /edita\s+(\S+)/i.exec(text);
  if (edit) {
    const path = join(cwd, edit[1]);
    let old = null;
    try {
      old = (await request('fs/read_text_file', { sessionId: sid, path })).content;
    } catch {
      old = null;
    }
    const next = (old ?? '') + 'línea nueva del agente\n';
    const toolCall = {
      toolCallId: 'edit-1',
      title: `Editar ${edit[1]}`,
      kind: 'edit',
      status: 'pending',
      locations: [{ path }],
      content: [{ type: 'diff', path, oldText: old, newText: next }],
    };
    update(sid, { sessionUpdate: 'tool_call', ...toolCall });
    const r = await request('session/request_permission', {
      sessionId: sid,
      toolCall,
      options: [
        { optionId: 'yes', name: 'Permitir', kind: 'allow_once' },
        { optionId: 'yes-all', name: 'Permitir siempre', kind: 'allow_always' },
        { optionId: 'no', name: 'Rechazar', kind: 'reject_once' },
      ],
    });
    if (r.outcome.outcome === 'cancelled') return { stopReason: 'cancelled' };
    if (r.outcome.optionId === 'no') {
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'edit-1', status: 'failed' });
      update(sid, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'No lo cambié.' },
      });
      return { stopReason: 'end_turn' };
    }
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'edit-1', status: 'in_progress' });
    await request('fs/write_text_file', { sessionId: sid, path, content: next });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'edit-1', status: 'completed' });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `Listo (${r.outcome.optionId}).` },
    });
    return { stopReason: 'end_turn' };
  }
  if (/corre/i.test(text)) {
    const toolCall = {
      toolCallId: 'run-1',
      title: 'node -e "console.log(…)"',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'node -e "console.log(\'hola desde la terminal\')"' },
    };
    update(sid, { sessionUpdate: 'tool_call', ...toolCall });
    const r = await request('session/request_permission', {
      sessionId: sid,
      toolCall,
      options: [
        { optionId: 'ok', name: 'Correr', kind: 'allow_once' },
        { optionId: 'nope', name: 'No', kind: 'reject_once' },
      ],
    });
    if (r.outcome.outcome !== 'selected' || r.outcome.optionId !== 'ok') {
      update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'run-1', status: 'failed' });
      return { stopReason: r.outcome.outcome === 'cancelled' ? 'cancelled' : 'end_turn' };
    }
    const { terminalId } = await request('terminal/create', {
      sessionId: sid,
      command: 'node',
      args: ['-e', "console.log('hola desde la terminal'); process.exit(3)"],
      outputByteLimit: 4096,
    });
    update(sid, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'run-1',
      status: 'in_progress',
      content: [{ type: 'terminal', terminalId }],
    });
    const exit = await request('terminal/wait_for_exit', { sessionId: sid, terminalId });
    const out = await request('terminal/output', { sessionId: sid, terminalId });
    await request('terminal/release', { sessionId: sid, terminalId });
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'run-1', status: 'completed' });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `Salida: ${out.output.trim()} (código ${exit.exitCode})` },
    });
    update(sid, {
      sessionUpdate: 'usage_update',
      used: 1200,
      size: 200000,
      cost: { amount: 0.02, currency: 'USD' },
    });
    return { stopReason: 'end_turn' };
  }
  if (/fuera/i.test(text)) {
    let msg;
    try {
      await request('fs/read_text_file', {
        sessionId: sid,
        path: join(tmpdir(), 'zs-acp-outside.txt'),
      });
      msg = 'pude leer fuera';
    } catch (e) {
      msg = `rechazado: ${e.message}`;
    }
    try {
      await request('fs/write_text_file', {
        sessionId: sid,
        path: join(cwd, '.git', 'config'),
        content: 'x',
      });
      msg += ' | pude escribir en .git';
    } catch (e) {
      msg += ` | rechazado: ${e.message}`;
    }
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: msg } });
    return { stopReason: 'end_turn' };
  }
  if (/espera/i.test(text)) {
    const toolCall = {
      toolCallId: 'wait-1',
      title: 'rm -rf build',
      kind: 'delete',
      status: 'pending',
    };
    update(sid, { sessionUpdate: 'tool_call', ...toolCall });
    const r = await request('session/request_permission', {
      sessionId: sid,
      toolCall,
      options: [
        { optionId: 'ok', name: 'Sí', kind: 'allow_once' },
        { optionId: 'no', name: 'No', kind: 'reject_once' },
      ],
    });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `permiso: ${r.outcome.outcome}` },
    });
    return {
      stopReason: cancelled || r.outcome.outcome === 'cancelled' ? 'cancelled' : 'end_turn',
    };
  }
  if (/lee/i.test(text)) {
    const r = await request('fs/read_text_file', {
      sessionId: sid,
      path: join(cwd, 'README.md'),
      line: 2,
      limit: 2,
    });
    update(sid, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `[${r.content}]` },
    });
    return { stopReason: 'end_turn' };
  }
  update(sid, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: `Eco: ${text}` },
  });
  return { stopReason: 'end_turn' };
}

async function handle(m) {
  switch (m.method) {
    case 'initialize':
      return {
        protocolVersion: 1,
        agentCapabilities: { loadSession: false, promptCapabilities: { image: true } },
        authMethods: [
          { id: 'fake-login', name: 'Iniciar sesión de prueba', description: 'Siempre funciona' },
        ],
        agentInfo: { name: 'fake-acp', title: 'Agente ACP falso', version: '1.0.0' },
      };
    case 'authenticate':
      if (m.params?.methodId !== 'fake-login')
        throw { code: -32602, message: 'método desconocido' };
      authed = true;
      return {};
    case 'session/new':
      if (!authed) throw { code: -32000, message: 'Authentication required' };
      if (process.env.FAKE_ACP_SESSION_ERROR === '1')
        throw { code: -32603, message: 'Internal error' };
      cwd = m.params.cwd;
      setTimeout(
        () =>
          update(SID, {
            sessionUpdate: 'available_commands_update',
            availableCommands: [{ name: 'revisar', description: 'Revisa el código' }],
          }),
        5,
      );
      return {
        sessionId: SID,
        modes: {
          currentModeId: 'ask',
          availableModes: [
            { id: 'ask', name: 'Preguntar' },
            { id: 'code', name: 'Código', description: 'Edita sin preguntar' },
          ],
        },
      };
    case 'session/set_mode':
      update(SID, { sessionUpdate: 'current_mode_update', currentModeId: m.params.modeId });
      return {};
    case 'session/prompt':
      return prompt(m.params);
    default:
      throw { code: -32601, message: `no implementado: ${m.method}` };
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.method && m.id !== undefined) {
    handle(m).then(
      (result) => send({ id: m.id, result }),
      (e) => send({ id: m.id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } }),
    );
  } else if (m.method === 'session/cancel') {
    cancelled = true;
  } else if (m.id !== undefined) {
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message));
    else w.resolve(m.result);
  }
});
rl.on('close', () => process.exit(0));
