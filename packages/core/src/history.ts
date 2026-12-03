import { randomUUID } from 'node:crypto';
import type { ChatMessage } from '@omni/shared';
import { redactDeep } from '@omni/security';
import type { Db } from './db.js';

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string | null;
  /** Workspace folder the conversation was started in, if any. */
  project: string | null;
  messageCount?: number;
}

export interface StoredMessage {
  role: ChatMessage['role'];
  message: ChatMessage;
  model: string | null;
  ts: number;
  /** UI-only rendering data stored with the message (never sent to a provider). */
  display: unknown;
}

/** Filters of the search in every past chat (2.6). Times are ms since the epoch. */
export interface HistoryFilter {
  /** Only conversations of this folder. */
  project?: string;
  /** Only conversations where this provider/model answered. */
  model?: string;
  /** Messages from / until these times. */
  from?: number;
  to?: number;
}

/** One message found by the search in the history. */
export interface MessageHit {
  conversation: Conversation;
  messageId: number;
  role: 'user' | 'assistant';
  ts: number;
  model: string | null;
  /**
   * Part of the text around the match; matched words between \u0002 and \u0003 (text search).
   */
  snippet: string;
  /** Position among the user / assistant messages of the conversation (0-based). */
  position: number;
  /** bm25 of the text search (lower is better); 0 for hits that come from elsewhere. */
  rank: number;
}

/** Start and end markers of a matched word inside `MessageHit.snippet`. */
export const HIT_OPEN = '\u0002';
export const HIT_CLOSE = '\u0003';

/**
 * FTS5 query for what the user typed: every word must appear (as a prefix: "migra" finds
 * "migración"), accents and case ignored. Operators and quotes are taken as plain words.
 * `any` joins them with OR instead. '' when there is no word.
 */
export function ftsQuery(text: string, any = false): string {
  const words = text
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 24);
  return words.map((w) => `"${w}"*`).join(any ? ' OR ' : ' ');
}

const CONV_COLUMNS = `c.id, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt, c.model, c.project,
  (SELECT COUNT(*) FROM messages m2 WHERE m2.conversation_id = c.id) AS messageCount`;

interface HitRow extends Conversation {
  messageId: number;
  role: 'user' | 'assistant';
  ts: number;
  msgModel: string | null;
  snippet: string;
  rank: number;
  position: number;
}

function toHit(r: HitRow): MessageHit {
  return {
    conversation: {
      id: r.id,
      title: r.title,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      model: r.model,
      project: r.project,
      messageCount: r.messageCount,
    },
    messageId: r.messageId,
    role: r.role,
    ts: r.ts,
    model: r.msgModel,
    snippet: r.snippet ?? '',
    position: r.position,
    rank: r.rank,
  };
}

/** Conversation history. Messages are stored redacted: history never holds a credential. */
export class History {
  constructor(private readonly db: Db) {}

  create(title: string, model?: string, project?: string): Conversation {
    const now = Date.now();
    const c: Conversation = {
      id: randomUUID(),
      title: title.slice(0, 120) || 'Sin título',
      createdAt: now,
      updatedAt: now,
      model: model ?? null,
      project: project ?? null,
    };
    this.db
      .prepare(
        'INSERT INTO conversations (id, title, created_at, updated_at, model, project) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(c.id, c.title, c.createdAt, c.updatedAt, c.model, c.project);
    return c;
  }

  append(conversationId: string, message: ChatMessage, model?: string, display?: unknown): void {
    const now = Date.now();
    this.db
      .prepare(
        'INSERT INTO messages (conversation_id, ts, role, content_json, model, display_json) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        conversationId,
        now,
        message.role,
        JSON.stringify(redactDeep(message)),
        model ?? null,
        display === undefined ? null : JSON.stringify(redactDeep(display)),
      );
    this.db
      .prepare('UPDATE conversations SET updated_at = ?, model = COALESCE(?, model) WHERE id = ?')
      .run(now, model ?? null, conversationId);
  }

  /** Most recent first; `project` restricts to conversations started in that folder. */
  list(limit = 50, project?: string): Conversation[] {
    return this.db
      .prepare(
        `SELECT ${CONV_COLUMNS} FROM conversations c ${project ? 'WHERE c.project = ?' : ''}
         ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(...(project ? [project, limit] : [limit])) as unknown as Conversation[];
  }

  search(query: string, limit = 50, project?: string): Conversation[] {
    const like = `%${query.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return this.db
      .prepare(
        `SELECT DISTINCT ${CONV_COLUMNS}
         FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
         WHERE (c.title LIKE ? ESCAPE '\\' OR m.content_json LIKE ? ESCAPE '\\')
         ${project ? 'AND c.project = ?' : ''}
         ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(
        ...(project ? [like, like, project, limit] : [like, like, limit]),
      ) as unknown as Conversation[];
  }

  /** WHERE parts (and their values) for a filter; `m` is the message, `c` its conversation. */
  private filterSql(f: HistoryFilter, messages = true): { sql: string; args: (string | number)[] } {
    const parts: string[] = [];
    const args: (string | number)[] = [];
    if (f.project) {
      parts.push('c.project = ?');
      args.push(f.project);
    }
    if (f.model) {
      parts.push(
        '(c.model = ? OR EXISTS (SELECT 1 FROM messages mm WHERE mm.conversation_id = c.id AND mm.model = ?))',
      );
      args.push(f.model, f.model);
    }
    const ts = messages ? 'm.ts' : 'c.updated_at';
    if (f.from !== undefined) {
      parts.push(`${ts} >= ?`);
      args.push(f.from);
    }
    if (f.to !== undefined) {
      parts.push(messages ? 'm.ts <= ?' : 'c.created_at <= ?');
      args.push(f.to);
    }
    return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', args };
  }

  /**
   * 2.6: messages whose text has every word of `query` (any of them with `any`), best first,
   * with the part of the text around the match. Accents and case do not matter.
   */
  searchMessages(query: string, filter: HistoryFilter = {}, limit = 60, any = false): MessageHit[] {
    const match = ftsQuery(query, any);
    if (!match) return [];
    const f = this.filterSql(filter);
    const rows = this.db
      .prepare(
        `SELECT ${CONV_COLUMNS}, m.id AS messageId, m.role, m.ts, m.model AS msgModel,
           snippet(messages_fts, 0, '${HIT_OPEN}', '${HIT_CLOSE}', '…', 28) AS snippet,
           bm25(messages_fts) AS rank,
           (SELECT COUNT(*) FROM messages m3 WHERE m3.conversation_id = m.conversation_id
              AND m3.id < m.id AND m3.role IN ('user', 'assistant')) AS position
         FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid
           JOIN conversations c ON c.id = m.conversation_id
         WHERE messages_fts MATCH ?${f.sql}
         ORDER BY rank LIMIT ?`,
      )
      .all(match, ...f.args, Math.max(1, Math.min(500, limit))) as unknown as HitRow[];
    return rows.map(toHit);
  }

  /**
   * The messages with these ids that pass the filter (for hits found another way, like by
   * meaning), in the order given. Their snippet is the start of the text.
   */
  messageHits(ids: number[], filter: HistoryFilter = {}, chars = 220): MessageHit[] {
    if (!ids.length) return [];
    const f = this.filterSql(filter);
    const list = ids.slice(0, 500);
    const rows = this.db
      .prepare(
        `SELECT ${CONV_COLUMNS}, m.id AS messageId, m.role, m.ts, m.model AS msgModel,
           substr(messages_fts.text, 1, ${Math.max(40, Math.min(2000, chars))}) AS snippet, 0 AS rank,
           (SELECT COUNT(*) FROM messages m3 WHERE m3.conversation_id = m.conversation_id
              AND m3.id < m.id AND m3.role IN ('user', 'assistant')) AS position
         FROM messages m JOIN messages_fts ON messages_fts.rowid = m.id
           JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id IN (${list.map(() => '?').join(',')})${f.sql}`,
      )
      .all(...list, ...f.args) as unknown as HitRow[];
    const byId = new Map(rows.map((r) => [r.messageId, toHit(r)]));
    return list.flatMap((id) => byId.get(id) ?? []);
  }

  /** Conversations that pass the filter (no words to look for), most recent first. */
  listFiltered(filter: HistoryFilter, limit = 200): Conversation[] {
    const f = this.filterSql(filter, false);
    return this.db
      .prepare(
        `SELECT ${CONV_COLUMNS} FROM conversations c WHERE 1 = 1${f.sql}
         ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(...f.args, limit) as unknown as Conversation[];
  }

  /** Conversations whose title has the words (titles are not in the message index). */
  searchTitles(query: string, filter: HistoryFilter = {}, limit = 20): Conversation[] {
    const words = query
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8)
      .map((w) => `%${w.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    if (!words.length) return [];
    const f = this.filterSql(filter, false);
    return this.db
      .prepare(
        `SELECT ${CONV_COLUMNS} FROM conversations c
         WHERE ${words.map(() => "c.title LIKE ? ESCAPE '\\'").join(' AND ')}${f.sql}
         ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(...words, ...f.args, limit) as unknown as Conversation[];
  }

  /** What the filters can offer: the models and folders of the saved chats, with counts. */
  facets(): {
    models: { model: string; count: number }[];
    projects: { project: string; count: number }[];
  } {
    const models = this.db
      .prepare(
        `SELECT model, COUNT(DISTINCT conversation_id) AS count FROM (
           SELECT m.model, m.conversation_id FROM messages m WHERE m.model IS NOT NULL
           UNION SELECT c.model, c.id FROM conversations c WHERE c.model IS NOT NULL)
         GROUP BY model ORDER BY count DESC, model LIMIT 200`,
      )
      .all() as { model: string; count: number }[];
    const projects = this.db
      .prepare(
        `SELECT project, COUNT(*) AS count FROM conversations WHERE project IS NOT NULL
         GROUP BY project ORDER BY MAX(updated_at) DESC LIMIT 200`,
      )
      .all() as { project: string; count: number }[];
    return { models, projects };
  }

  /** Messages with text and no embedding of `model` yet, newest first. */
  unembedded(model: string, limit = 32): { id: number; text: string }[] {
    return this.db
      .prepare(
        `SELECT m.id, f.text FROM messages m JOIN messages_fts f ON f.rowid = m.id
         WHERE length(trim(f.text)) > 0 AND NOT EXISTS
           (SELECT 1 FROM message_vectors v WHERE v.message_id = m.id AND v.model = ?)
         ORDER BY m.id DESC LIMIT ?`,
      )
      .all(model, limit) as { id: number; text: string }[];
  }

  /** How many messages have text, and how many of them have an embedding of `model`. */
  embeddingProgress(model: string): { total: number; embedded: number } {
    const total = (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM messages_fts WHERE length(trim(text)) > 0')
        .get() as { n: number }
    ).n;
    const embedded = (
      this.db
        .prepare('SELECT COUNT(DISTINCT message_id) AS n FROM message_vectors WHERE model = ?')
        .get(model) as { n: number }
    ).n;
    return { total, embedded };
  }

  /** Saves embeddings (messages deleted meanwhile are skipped). */
  saveVectors(model: string, rows: { messageId: number; part: number; vec: Float32Array }[]): void {
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO message_vectors (message_id, part, model, vec)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?)`,
    );
    this.db.exec('BEGIN');
    try {
      for (const r of rows)
        ins.run(
          r.messageId,
          r.part,
          model,
          new Uint8Array(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength),
          r.messageId,
        );
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Embeddings of `model` saved after row `after` (to keep a copy in memory up to date). */
  vectors(
    model: string,
    after = 0,
    limit = 5000,
  ): { row: number; messageId: number; part: number; vec: Float32Array }[] {
    const rows = this.db
      .prepare(
        `SELECT rowid AS row, message_id AS messageId, part, vec FROM message_vectors
         WHERE model = ? AND rowid > ? ORDER BY rowid LIMIT ?`,
      )
      .all(model, after, limit) as {
      row: number;
      messageId: number;
      part: number;
      vec: Uint8Array;
    }[];
    return rows.map((r) => ({
      row: r.row,
      messageId: r.messageId,
      part: r.part,
      vec: new Float32Array(
        r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.vec.byteLength),
      ),
    }));
  }

  get(id: string): { conversation: Conversation; messages: StoredMessage[] } | undefined {
    // Exact id, or an unambiguous prefix (the CLI shows short ids). Prefixes must look like
    // the start of a UUID: `%`/`_` would otherwise match an arbitrary conversation.
    let conversation = this.db
      .prepare(`SELECT ${CONV_COLUMNS} FROM conversations c WHERE c.id = ?`)
      .get(id) as unknown as Conversation | undefined;
    if (!conversation && /^[0-9a-f-]{4,}$/i.test(id)) {
      const matches = this.db
        .prepare(`SELECT ${CONV_COLUMNS} FROM conversations c WHERE c.id LIKE ? LIMIT 2`)
        .all(`${id.toLowerCase()}%`) as unknown as Conversation[];
      if (matches.length === 1) conversation = matches[0];
    }
    if (!conversation) return undefined;
    const rows = this.db
      .prepare(
        'SELECT role, content_json, model, ts, display_json FROM messages WHERE conversation_id = ? ORDER BY id',
      )
      .all(conversation.id) as {
      role: ChatMessage['role'];
      content_json: string;
      model: string | null;
      ts: number;
      display_json: string | null;
    }[];
    return {
      conversation,
      messages: rows.map((r) => ({
        role: r.role,
        message: JSON.parse(r.content_json) as ChatMessage,
        model: r.model,
        ts: r.ts,
        display: r.display_json ? (JSON.parse(r.display_json) as unknown) : null,
      })),
    };
  }

  /**
   * Every conversation with what changes when it is edited (title, folder, model, last
   * message, message count): the cloud sync compares it to tell what to upload.
   */
  fingerprints(): { id: string; updatedAt: number; fp: string }[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.title, c.updated_at AS updatedAt, c.model, c.project,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS n
         FROM conversations c`,
      )
      .all() as {
      id: string;
      title: string;
      updatedAt: number;
      model: string | null;
      project: string | null;
      n: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      updatedAt: r.updatedAt,
      fp: JSON.stringify([r.title, r.updatedAt, r.model, r.project, r.n]),
    }));
  }

  /**
   * Writes a conversation exactly as given (same id, timestamps and messages), replacing any
   * local copy. Used by the cloud sync to bring in a conversation from another device.
   */
  importConversation(
    c: Omit<Conversation, 'messageCount'>,
    messages: Omit<StoredMessage, 'role'>[],
  ): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(c.id);
      this.db
        .prepare(
          `INSERT INTO conversations (id, title, created_at, updated_at, model, project)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, created_at = excluded.created_at,
             updated_at = excluded.updated_at, model = excluded.model, project = excluded.project`,
        )
        .run(c.id, c.title.slice(0, 120), c.createdAt, c.updatedAt, c.model, c.project);
      const ins = this.db.prepare(
        'INSERT INTO messages (conversation_id, ts, role, content_json, model, display_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const m of messages)
        ins.run(
          c.id,
          m.ts,
          m.message.role,
          JSON.stringify(redactDeep(m.message)),
          m.model ?? null,
          m.display == null ? null : JSON.stringify(redactDeep(m.display)),
        );
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /**
   * Drops the conversation from its `userIndex`-th user message (0-based) on: that question,
   * its answer and everything after ("rewind here"). Returns how many messages were removed.
   */
  truncateAtUser(id: string, userIndex: number): number {
    if (!Number.isInteger(userIndex) || userIndex < 0) return 0;
    const row = this.db
      .prepare(
        "SELECT id FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id LIMIT 1 OFFSET ?",
      )
      .get(id, userIndex) as { id: number } | undefined;
    if (!row) return 0;
    const r = this.db
      .prepare('DELETE FROM messages WHERE conversation_id = ? AND id >= ?')
      .run(id, row.id) as { changes: number | bigint };
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), id);
    return Number(r.changes);
  }

  rename(id: string, title: string): void {
    this.db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id);
  }

  /** Moves a conversation to another project (folder). */
  move(id: string, project: string): void {
    this.db.prepare('UPDATE conversations SET project = ? WHERE id = ?').run(project, id);
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  clear(): void {
    this.db.exec('DELETE FROM messages; DELETE FROM conversations;');
  }

  exportMarkdown(id: string): string | undefined {
    const data = this.get(id);
    if (!data) return undefined;
    const lines = [
      `# ${data.conversation.title}`,
      '',
      `_${new Date(data.conversation.createdAt).toISOString()}_`,
      '',
    ];
    for (const m of data.messages) {
      if (m.message.role === 'system') continue;
      const who =
        m.message.role === 'user'
          ? '🧑 Usuario'
          : m.message.role === 'assistant'
            ? `🤖 ${m.model ?? 'Asistente'}`
            : '🔧 Herramienta';
      const content = m.message.content;
      const text =
        typeof content === 'string'
          ? content
          : content.map((p) => (p.type === 'text' ? p.text : '[imagen]')).join('\n');
      lines.push(`## ${who}`, '', text, '');
    }
    return lines.join('\n');
  }
}
