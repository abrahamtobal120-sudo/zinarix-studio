export {
  LIMITS,
  MASK,
  SECRET_KEY,
  cutMark,
  isSecretKey,
  sanitize,
} from '../../../shared/devSanitize';

/**
 * Rediseño F7.4.2: what the state inspector shows. `sanitize` and its rules live in
 * shared/devSanitize.ts (F7.4.9: the diagnostic bundle of the main process uses them too).
 */

/** A chat tab as the inspector receives it: its fields plus its turns (from its handle). */
export type ChatLike = Record<string, unknown>;

/** Chat fields that carry what the user wrote: shown as a count unless asked for. */
const CHAT_TEXT = ['turns', 'queued'] as const;

/**
 * Rule of F7.4.2 step 4: what the user and the AIs wrote stays out of the inspector unless
 * "Mostrar contenido de chats" is on. Lists (`turns`, `queued`) become a count, the text of a
 * message still being answered (`resume`) and of one about to be sent (`initial`) its length.
 */
export function hideChatText(
  chats: readonly ChatLike[],
  label: {
    turns: (n: number) => string;
    queued: (n: number) => string;
    hidden: (n: number) => string;
  },
): ChatLike[] {
  return chats.map((c) => {
    const out: ChatLike = { ...c };
    for (const k of CHAT_TEXT) {
      const list = c[k];
      if (Array.isArray(list)) out[k] = label[k](list.length);
    }
    if (typeof c.resume === 'string') out.resume = label.hidden(c.resume.length);
    const initial = c.initial as { prompt?: unknown } | undefined;
    if (initial && typeof initial === 'object') {
      out.initial = {
        ...initial,
        prompt: typeof initial.prompt === 'string' ? label.hidden(initial.prompt.length) : null,
        context: undefined,
      };
    }
    return out;
  });
}
