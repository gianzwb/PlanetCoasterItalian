import pg from 'pg';
import { loadMigrations } from './migrate.ts';
import type { SessionInfo, SessionPlayer, Store, StoredSave } from './types.ts';

type Row = Record<string, unknown>;
const metaOf = (r: Row): StoredSave => ({ schema: Number(r.schema), id: String(r.id), name: String(r.name), nationId: String(r.nation_id), day: Number(r.day), tick: Number(r.tick), savedAt: Number(r.saved_at), auto: r.auto === true });
const SESSION_SELECT = `SELECT s.id, s.name, s.owner, s.day, s.tick, s.created_at, s.updated_at, s.schema,
  (SELECT coalesce(json_agg(json_build_object('player', q.player, 'nationId', q.nation_id) ORDER BY q.player), '[]') FROM session_players q WHERE q.session_id = s.id) AS players FROM sessions s`;
const infoOf = (r: Row): SessionInfo => ({ schema: Number(r.schema), id: String(r.id), name: String(r.name), owner: String(r.owner), day: Number(r.day), tick: Number(r.tick), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at), players: r.players as SessionPlayer[] });

/** PostgreSQL: attivo quando è impostata DATABASE_URL. */
export class PostgresStore implements Store {
  readonly kind = 'postgres' as const;
  private pool: pg.Pool;
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000 });
    this.pool.on('error', (e) => console.error('[postgres]', e.message)); // connessione inattiva caduta: il pool la rimpiazza
  }
  private async tx<T>(f: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); const r = await f(c); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  async init(): Promise<void> {
    const list = await loadMigrations('postgres');
    await this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(727401)'); // più server avviati insieme: migra uno solo
      await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
      const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r: Row) => r.name));
      for (const m of list) if (!done.has(m.name)) { await c.query(m.sql); await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [m.name]); }
    });
  }
  async ping(): Promise<void> { await this.pool.query('SELECT 1'); }
  async close(): Promise<void> { await this.pool.end(); }

  async listSaves(owner: string): Promise<StoredSave[]> {
    return (await this.pool.query('SELECT id, name, nation_id, day, tick, saved_at, auto, schema FROM saves WHERE owner = $1 ORDER BY saved_at DESC', [owner])).rows.map(metaOf);
  }
  async readSave(owner: string, id: string): Promise<Uint8Array | null> { return (await this.pool.query('SELECT data FROM saves WHERE owner = $1 AND id = $2', [owner, id])).rows[0]?.data ?? null; }
  async writeSave(owner: string, m: StoredSave, data: Uint8Array, limit: number): Promise<boolean> {
    return this.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [owner]); // il limite vale anche con scritture simultanee
      const n = await c.query('SELECT count(*)::int AS n FROM saves WHERE owner = $1 AND id <> $2', [owner, m.id]);
      if (n.rows[0].n >= limit) return false;
      await c.query(`INSERT INTO saves (owner, id, name, nation_id, day, tick, saved_at, auto, data, schema) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (owner, id) DO UPDATE SET name = excluded.name, nation_id = excluded.nation_id, day = excluded.day, tick = excluded.tick, saved_at = excluded.saved_at, auto = excluded.auto, data = excluded.data, schema = excluded.schema`,
      [owner, m.id, m.name, m.nationId, m.day, m.tick, m.savedAt, m.auto, Buffer.from(data), m.schema]);
      return true;
    });
  }
  async deleteSave(owner: string, id: string): Promise<boolean> { return ((await this.pool.query('DELETE FROM saves WHERE owner = $1 AND id = $2', [owner, id])).rowCount ?? 0) > 0; }

  async createSession(s: SessionInfo, data: Uint8Array): Promise<void> {
    await this.tx(async (c) => {
      await c.query('INSERT INTO sessions (id, name, owner, day, tick, created_at, updated_at, data, schema) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [s.id, s.name, s.owner, s.day, s.tick, s.createdAt, s.updatedAt, Buffer.from(data), s.schema]);
      for (const p of s.players) await c.query('INSERT INTO session_players (session_id, player, nation_id) VALUES ($1, $2, $3)', [s.id, p.player, p.nationId]);
    });
  }
  async updateSession(id: string, tick: number, day: number, updatedAt: number, data: Uint8Array): Promise<void> {
    await this.pool.query('UPDATE sessions SET tick = $2, day = $3, updated_at = $4, data = $5 WHERE id = $1', [id, tick, day, updatedAt, Buffer.from(data)]);
  }
  async getSession(id: string): Promise<SessionInfo | null> { const r = (await this.pool.query(`${SESSION_SELECT} WHERE s.id = $1`, [id])).rows[0]; return r ? infoOf(r) : null; }
  async readSession(id: string): Promise<Uint8Array | null> { return (await this.pool.query('SELECT data FROM sessions WHERE id = $1', [id])).rows[0]?.data ?? null; }
  async listSessions(player: string): Promise<SessionInfo[]> {
    return (await this.pool.query(`${SESSION_SELECT} JOIN session_players p ON p.session_id = s.id WHERE p.player = $1 ORDER BY s.updated_at DESC`, [player])).rows.map(infoOf);
  }
  async deleteSession(id: string): Promise<boolean> { return ((await this.pool.query('DELETE FROM sessions WHERE id = $1', [id])).rowCount ?? 0) > 0; }
}
