import { DatabaseSync } from 'node:sqlite';

/**
 * Versioned migrations. Append only: never edit an applied migration, add a new one.
 * node:sqlite (built into Node >= 22.13) avoids a native build step on every platform.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE model_cache (
     provider TEXT PRIMARY KEY,
     fetched_at INTEGER NOT NULL,
     models_json TEXT NOT NULL
   );
   CREATE TABLE usage (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ts INTEGER NOT NULL,
     provider TEXT NOT NULL,
     model TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'chat',
     project TEXT,
     input_tokens INTEGER NOT NULL DEFAULT 0,
     output_tokens INTEGER NOT NULL DEFAULT 0,
     cached_tokens INTEGER NOT NULL DEFAULT 0,
     cost_usd REAL,
     latency_ms INTEGER,
     ok INTEGER NOT NULL DEFAULT 1
   );
   CREATE INDEX usage_ts ON usage (ts);
   CREATE INDEX usage_provider_ts ON usage (provider, ts);
   CREATE TABLE conversations (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     model TEXT
   );
   CREATE TABLE messages (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
     ts INTEGER NOT NULL,
     role TEXT NOT NULL,
     content_json TEXT NOT NULL,
     model TEXT
   );
   CREATE INDEX messages_conv ON messages (conversation_id, id);
   CREATE TABLE audit (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ts INTEGER NOT NULL,
     event TEXT NOT NULL,
     provider TEXT,
     model TEXT,
     detail_json TEXT
   );`,
  // 2: conversations belong to a project folder; messages can carry UI-only display data
  // (agent tool cards, cost line, errors) that is never sent to a provider.
  `ALTER TABLE conversations ADD COLUMN project TEXT;
   ALTER TABLE messages ADD COLUMN display_json TEXT;
   CREATE INDEX conversations_project ON conversations (project, updated_at);`,
  // 3: cloud sync (the user's own Supabase). Usage rows from other devices carry their device
  // id (NULL: this one); sync_state remembers what was last exchanged, by a cheap fingerprint.
  `ALTER TABLE usage ADD COLUMN device TEXT;
   CREATE INDEX usage_device_ts ON usage (device, ts);
   CREATE TABLE sync_state (
     kind TEXT NOT NULL,
     id TEXT NOT NULL,
     fp TEXT NOT NULL,
     PRIMARY KEY (kind, id)
   );`,
  // 4: search in every past chat (2.6). messages_fts holds the readable text of each user /
  // assistant message (accents folded), kept in step by triggers, so appends, cloud imports,
  // rewinds and deletes (also the cascade from a deleted conversation) never leave it stale.
  // message_vectors keeps the embeddings of those texts (one row per part of a long message).
  `CREATE VIRTUAL TABLE messages_fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
   CREATE TRIGGER messages_fts_insert AFTER INSERT ON messages
   WHEN new.role IN ('user', 'assistant') BEGIN
     INSERT INTO messages_fts (rowid, text) VALUES (new.id, ${messageText('new.content_json')});
   END;
   CREATE TRIGGER messages_fts_delete AFTER DELETE ON messages BEGIN
     DELETE FROM messages_fts WHERE rowid = old.id;
   END;
   INSERT INTO messages_fts (rowid, text)
     SELECT id, ${messageText('content_json')} FROM messages WHERE role IN ('user', 'assistant');
   CREATE TABLE message_vectors (
     message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
     part INTEGER NOT NULL,
     model TEXT NOT NULL,
     vec BLOB NOT NULL,
     PRIMARY KEY (message_id, part)
   );
   CREATE INDEX message_vectors_model ON message_vectors (model, message_id);`,
];

/** SQL for the readable text of a stored ChatMessage: its string, or its text parts joined. */
function messageText(json: string): string {
  return `COALESCE(CASE WHEN json_type(${json}, '$.content') = 'text'
       THEN json_extract(${json}, '$.content')
       ELSE (SELECT group_concat(json_extract(p.value, '$.text'), char(10))
             FROM json_each(${json}, '$.content') p
             WHERE json_extract(p.value, '$.type') = 'text') END, '')`;
}

export type Db = DatabaseSync;

export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  migrate(db);
  return db;
}

export function migrate(db: Db): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as
    { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  while (version < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]!);
      version++;
      db.prepare('UPDATE schema_version SET version = ?').run(version);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return version;
}

export const SCHEMA_VERSION = MIGRATIONS.length;
