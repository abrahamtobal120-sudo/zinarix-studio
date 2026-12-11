import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { net } from 'electron';

const endpoint = 'https://uxmloqevehssyhdcnkwm.supabase.co/functions/v1/gmaj-esp32-chat';

interface ChatResponse {
  online?: boolean;
  reply?: string | null;
  error?: string;
}

async function exchange(
  token: string,
  action: 'status' | 'send' | 'reply',
  id?: string,
  text?: string,
): Promise<ChatResponse> {
  const response = await net.fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action, id, text }),
  });
  if (response.status === 401 || response.status === 403) {
    throw new Error('Código de enlace del ESP32 inválido.');
  }
  if (!response.ok) throw new Error('El servicio del chat no respondió correctamente.');
  return (await response.json()) as ChatResponse;
}

export async function checkEspChat(token: string): Promise<void> {
  const result = await exchange(token, 'status');
  if (!result.online) throw new Error('ESP32 sin conexión. Revisa su Wi-Fi y el chat en Extras.');
}

export async function sendEspChat(token: string, command: string): Promise<string> {
  if (!['ping', 'estado', 'ayuda'].includes(command)) {
    throw new Error('Comandos disponibles: ping, estado, ayuda.');
  }

  const id = randomUUID();
  let response = await exchange(token, 'send', id, command);
  // A recent reply remains available briefly while another window may still be reading it.
  if (response.error === 'busy') {
    await delay(2200);
    response = await exchange(token, 'send', id, command);
  }
  if (response.error === 'busy') throw new Error('Hay otro mensaje en espera.');
  if (response.error) throw new Error('El ESP32 perdió la conexión con el chat.');

  const deadline = Date.now() + 28_000;
  while (Date.now() < deadline) {
    const result = await exchange(token, 'reply', id);
    if (typeof result.reply === 'string') return result.reply;
    if (result.error === 'expired') break;
    await delay(1000);
  }
  throw new Error('El ESP32 tardó demasiado en responder.');
}
