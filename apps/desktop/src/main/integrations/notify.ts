import { HttpError, fail, httpJson, needKeys, ok, str, type IntegrationCtx } from './types.js';
import { registerNotifier, type OptionalModule } from './optional.js';

/**
 * Notices to the user's Slack and Discord channels through incoming webhooks: the agent's
 * notify_slack / notify_discord (approved every time), and Zinarix's own notice when the
 * agent finishes or a build fails (the "avisar cuando el agente termine" option).
 */

const MAX_SLACK = 3_000;
const MAX_DISCORD = 2_000;

/** Slack mrkdwn: &, < and > are escaped so the text cannot ping @channel or fake links. */
export function slackText(text: string): string {
  const t = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return t.length > MAX_SLACK ? `${t.slice(0, MAX_SLACK)}…` : t;
}

/** Discord: no mentions at all (allowed_mentions empty), cut to its 2000 characters. */
export function discordBody(text: string): { content: string; allowed_mentions: { parse: [] } } {
  return {
    content: text.length > MAX_DISCORD ? `${text.slice(0, MAX_DISCORD - 1)}…` : text,
    allowed_mentions: { parse: [] },
  };
}

function hook(ctx: IntegrationCtx, id: 'slack' | 'discord'): string {
  const w = ctx.creds(id)?.webhook;
  if (!w) throw new Error(needKeys(id === 'slack' ? 'Slack (webhook)' : 'Discord (webhook)'));
  return w;
}

export async function sendSlack(
  webhook: string,
  text: string,
  signal?: AbortSignal,
): Promise<void> {
  // Slack answers "ok" (plain text) on success.
  await httpJson(webhook, { json: { text: slackText(text) }, signal, timeout: 15_000 });
}

export async function sendDiscord(
  webhook: string,
  text: string,
  signal?: AbortSignal,
): Promise<void> {
  await httpJson(webhook, { json: discordBody(text), signal, timeout: 15_000 });
}

registerNotifier('slack', (c, text) => sendSlack(c.webhook ?? '', text));
registerNotifier('discord', (c, text) => sendDiscord(c.webhook ?? '', text));

const TOOLS = ['notify_slack', 'notify_discord'] as const;

export const notify: OptionalModule = {
  group: {
    id: 'notify',
    summary: "send a message to the user's Slack or Discord channel (incoming webhooks)",
    prompt:
      '- notify_slack, notify_discord: post a short message to the channel the user connected (Settings → Integraciones). Every message is approved by the user. Use them when the user asks to be told about something (a deploy finished, a summary for the team). Plain text; no secrets, no personal data.',
    hint: /\b(slack|discord)\b/i,
  },
  tools: [
    {
      name: 'notify_slack',
      description:
        "Post a message to the user's Slack channel (incoming webhook). The user approves it.",
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'The message (plain text, max 3000)' } },
        required: ['text'],
      },
    },
    {
      name: 'notify_discord',
      description:
        "Post a message to the user's Discord channel (webhook). Mentions are disabled. The user approves it.",
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: 'The message (plain text, max 2000)' } },
        required: ['text'],
      },
    },
  ],
  readOnly: [],
  preview(name, a) {
    if (!(TOOLS as readonly string[]).includes(name)) return null;
    const text = str(a, 'text');
    if (!text) return { error: 'Falta text (el mensaje).' };
    const where = name === 'notify_slack' ? 'Slack' : 'Discord';
    return {
      risk: 'medium',
      warning: `La IA mandará este mensaje a tu canal de ${where}:`,
      action: `${where} · ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`,
      command: text,
    };
  },
  async run(name, a, ctx) {
    try {
      const text = str(a, 'text');
      if (!text) return fail('Falta text (el mensaje).');
      if (name === 'notify_slack') {
        await sendSlack(hook(ctx, 'slack'), text, ctx.signal);
        return ok('Mensaje enviado a Slack.', 'enviado a Slack');
      }
      if (name === 'notify_discord') {
        await sendDiscord(hook(ctx, 'discord'), text, ctx.signal);
        return ok('Mensaje enviado a Discord.', 'enviado a Discord');
      }
      return fail(`Herramienta desconocida: ${name}`);
    } catch (e) {
      return fail((e as Error).message);
    }
  },
  tests: {
    // Slack has no read call for webhooks: an empty payload is refused with 400 (no_text…)
    // by a webhook that exists, and with 403 / 404 / 410 by one that was removed. Nothing is posted.
    async slack(ctx) {
      try {
        await httpJson(hook(ctx, 'slack'), { json: {}, signal: ctx.signal, timeout: 15_000 });
        return 'El webhook responde.';
      } catch (e) {
        if (e instanceof HttpError && e.status === 400)
          return 'El webhook existe y responde (no se mandó ningún mensaje).';
        throw new Error(
          e instanceof HttpError && [403, 404, 410].includes(e.status)
            ? 'Slack dice que ese webhook ya no existe o fue revocado.'
            : (e as Error).message,
        );
      }
    },
    // Discord: GET on the webhook is a read and names it (its token is not shown).
    async discord(ctx) {
      const j = await httpJson<{ name?: string; channel_id?: string }>(hook(ctx, 'discord'), {
        signal: ctx.signal,
        timeout: 15_000,
      });
      return `Webhook «${j?.name ?? '?'}» del canal ${j?.channel_id ?? '?'}.`;
    },
  },
};
