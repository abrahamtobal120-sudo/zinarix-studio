import { languageName, readLanguagePack, translationSource, type Key } from './i18n';
import { api, chatTab, focusedChat, newRequestId } from './store';

const batchSize = 80;

function placeholders(text: string): string {
  return (text.match(/\{\w+\}/g) ?? []).sort().join(' ');
}

export async function translateInterface(
  code: string,
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<Record<Key, string>> {
  const pack = { ...readLanguagePack(code) } as Record<Key, string>;
  const entries = (Object.entries(translationSource) as [Key, string][]).filter(([key, source]) => {
    if (!source.trim()) {
      pack[key] = source;
      return false;
    }
    const saved = pack[key];
    return (
      typeof saved !== 'string' || !saved.trim() || placeholders(saved) !== placeholders(source)
    );
  });
  const model = chatTab(focusedChat())?.model ?? undefined;
  const target = `${code} (${languageName(code)})`;
  onProgress(0, entries.length);
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    signal.throwIfAborted();
    const batch = entries.slice(offset, offset + batchSize);
    const input = Object.fromEntries(batch.map(([, original], index) => [index, original]));
    const requestId = newRequestId();
    const abort = () =>
      void api()
        .ai.abort(requestId)
        .catch(() => {});
    signal.addEventListener('abort', abort, { once: true });
    let response: string;
    try {
      response = await api().ai.translateInterface(requestId, target, input, model);
    } finally {
      signal.removeEventListener('abort', abort);
    }
    signal.throwIfAborted();
    const reply: unknown = JSON.parse(response.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    if (!reply || typeof reply !== 'object' || Array.isArray(reply)) {
      throw new Error('Expected a JSON object from the model.');
    }
    for (const [index, [key, original]] of batch.entries()) {
      const translated = (reply as Record<string, unknown>)[index];
      if (
        typeof translated !== 'string' ||
        !translated.trim() ||
        placeholders(translated) !== placeholders(original)
      ) {
        throw new Error(`Invalid translation for ${key}.`);
      }
      pack[key] = translated;
    }
    onProgress(offset + batch.length, entries.length);
  }
  return pack;
}
