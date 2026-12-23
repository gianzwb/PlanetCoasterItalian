import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadMigrations } from './migrate.ts';
import type { SessionInfo, Store, StoredSave } from './types.ts';

type Row = Record<string, unknown>;
const metaOf = (r: Row): StoredSave => ({ schema: Number(r.schema), id: String(r.id), name: String(r.name), nationId: String(r.nation_id), day: Number(r.day), tick: Number(r.tick), savedAt: Number(r.saved_at), auto: !!r.auto });

/** Archivio predefinito: un file, nessuna configurazione. */
export class SqliteStore implements Store {
  readonly kind = 'sqlite' as const;
  private db: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  }
  private tx<T>(f: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = f(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  async init(): Promise<void> {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
    const done = new Set((this.db.prepare('SELECT name FROM schema_migrations').all() as Row[]).map((r) => r.name));
    for (const m of await loadMigrations('sqlite')) if (!done.has(m.name)) this.tx(() => { this.db.exec(m.sql); this.db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(m.name, Date.now()); });
  }
  async ping(): Promise<void> { this.db.prepare('SELECT 1').get(); }
  async close(): Promise<void> { this.db.close(); }

  async listSaves(owner: string): Promise<StoredSave[]> {
    return (this.db.prepare('SELECT id, name, nation_id, day, tick, saved_at, auto, schema FROM saves WHERE owner = ? ORDER BY saved_at DESC').all(owner) as Row[]).map(metaOf);
  }
  async readSave(owner: string, id: string): Promise<Uint8Array | null> {
    return ((this.db.prepare('SELECT data FROM saves WHERE owner = ? AND id = ?').get(owner, id) as Row | undefined)?.data as Uint8Array | undefined) ?? null;
  }
  async writeSave(owner: string, m: StoredSave, data: Uint8Array, limit: number): Promise<boolean> {
    return this.tx(() => {
      const others = this.db.prepare('SELECT count(*) AS n FROM saves WHERE owner = ? AND id <> ?').get(owner, m.id) as Row;
      if (Number(others.n) >= limit) return false;
      this.db.prepare(`INSERT INTO saves (owner, id, name, nation_id, day, tick, saved_at, auto, data, schema) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (owner, id) DO UPDATE SET name = excluded.name, nation_id = excluded.nation_id, day = excluded.day, tick = excluded.tick, saved_at = excluded.saved_at, auto = excluded.auto, data = excluded.data, schema = excluded.schema`)
        .run(owner, m.id, m.name, m.nationId, m.day, m.tick, m.savedAt, m.auto ? 1 : 0, data, m.schema);
      return true;
    });
  }
  async deleteSave(owner: string, id: string): Promise<boolean> { return this.db.prepare('DELETE FROM saves WHERE owner = ? AND id = ?').run(owner, id).changes > 0; }

  private info(r: Row): SessionInfo {
    const players = (this.db.prepare('SELECT player, nation_id FROM session_players WHERE session_id = ? ORDER BY player').all(r.id as string) as Row[]).map((p) => ({ player: String(p.player), nationId: String(p.nation_id) }));
    return { schema: Number(r.schema), id: String(r.id), name: String(r.name), owner: String(r.owner), day: Number(r.day), tick: Number(r.tick), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at), players };
  }
  async createSession(s: SessionInfo, data: Uint8Array): Promise<void> {
    this.tx(() => {
      this.db.prepare('INSERT INTO sessions (id, name, owner, day, tick, created_at, updated_at, data, schema) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(s.id, s.name, s.owner, s.day, s.tick, s.createdAt, s.updatedAt, data, s.schema);
      for (const p of s.players) this.db.prepare('INSERT INTO session_players (session_id, player, nation_id) VALUES (?, ?, ?)').run(s.id, p.player, p.nationId);
    });
  }
  async updateSession(id: string, tick: number, day: number, updatedAt: number, data: Uint8Array): Promise<void> {
    this.db.prepare('UPDATE sessions SET tick = ?, day = ?, updated_at = ?, data = ? WHERE id = ?').run(tick, day, updatedAt, data, id);
  }
  async getSession(id: string): Promise<SessionInfo | null> {
    const r = this.db.prepare('SELECT id, name, owner, day, tick, created_at, updated_at, schema FROM sessions WHERE id = ?').get(id) as Row | undefined;
    return r ? this.info(r) : null;
  }
  async readSession(id: string): Promise<Uint8Array | null> { return ((this.db.prepare('SELECT data FROM sessions WHERE id = ?').get(id) as Row | undefined)?.data as Uint8Array | undefined) ?? null; }
  async listSessions(player: string): Promise<SessionInfo[]> {
    return (this.db.prepare('SELECT s.id, s.name, s.owner, s.day, s.tick, s.created_at, s.updated_at, s.schema FROM sessions s JOIN session_players p ON p.session_id = s.id WHERE p.player = ? ORDER BY s.updated_at DESC').all(player) as Row[]).map((r) => this.info(r));
  }
  async deleteSession(id: string): Promise<boolean> { return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0; }
}
