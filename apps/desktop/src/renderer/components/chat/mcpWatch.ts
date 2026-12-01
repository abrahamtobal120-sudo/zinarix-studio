import type { ChatContext } from '../../../shared/api';
import { resourceSource } from '../../../shared/mcpContext';

/**
 * Fase 4.1b: the MCP resources a chat mentioned ("@mcp:<server>:<uri>") and is subscribed to.
 * When the server says one changed (notifications/resources/updated), the chat's next message
 * carries the new version without mentioning it again.
 */
export class ResourceWatch {
  private readonly items = new Map<string, { server: string; uri: string; stale: boolean }>();

  has(server: string, uri: string): boolean {
    return this.items.has(resourceSource(server, uri));
  }

  /** Subscribed now (main confirmed it). */
  add(server: string, uri: string): void {
    this.items.set(resourceSource(server, uri), { server, uri, stale: false });
  }

  /** Just read again: what the chat has is current. */
  fresh(server: string, uri: string): void {
    const it = this.items.get(resourceSource(server, uri));
    if (it) it.stale = false;
  }

  /** A change notice; true when this chat watches that resource. */
  markUpdated(server: string, uri: string): boolean {
    const it = this.items.get(resourceSource(server, uri));
    if (!it) return false;
    it.stale = true;
    return true;
  }

  /** The changed resources not already in `context` (they are current again afterwards). */
  takeStale(context: readonly ChatContext[]): { server: string; uri: string }[] {
    const out: { server: string; uri: string }[] = [];
    for (const [key, it] of this.items) {
      if (!it.stale) continue;
      it.stale = false;
      if (!context.some((c) => c.source === key)) out.push({ server: it.server, uri: it.uri });
    }
    return out;
  }

  /** Everything watched (to unsubscribe when the chat closes); the watch is empty after. */
  dispose(): { server: string; uri: string }[] {
    const all = [...this.items.values()].map(({ server, uri }) => ({ server, uri }));
    this.items.clear();
    return all;
  }
}

/**
 * The new version of the changed resources, as context of the next message (a resource that
 * cannot be read now is left out: the model still has the last version in the history).
 */
export async function staleResourceContext(
  watch: ResourceWatch,
  context: readonly ChatContext[],
  read: (server: string, uri: string) => Promise<{ text: string }>,
): Promise<ChatContext[]> {
  const out: ChatContext[] = [];
  for (const { server, uri } of watch.takeStale(context)) {
    try {
      const got = await read(server, uri);
      out.push({ source: resourceSource(server, uri), content: got.text });
    } catch {
      // the server is gone or failed: nothing new to add
    }
  }
  return out;
}
