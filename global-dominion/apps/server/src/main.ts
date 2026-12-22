import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorldData } from '@gd/shared';
import { startServer } from './server.ts';
import { PostgresStore } from './storage/postgres.ts';
import { SqliteStore } from './storage/sqlite.ts';

/**
 * Variabili d'ambiente (tutte facoltative):
 *   PORT (8787) · HOST (0.0.0.0) · DATABASE_URL (PostgreSQL; altrimenti SQLite) · SQLITE_PATH (apps/server/data/gd.sqlite)
 *   WORLD_PATH · STATIC_DIR (apps/client/dist) · CORS_ORIGINS (elenco separato da virgole) · TRUST_PROXY=1
 */
const env = process.env, here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const staticDir = env.STATIC_DIR ? resolve(env.STATIC_DIR) : here('../../client/dist');
const worldPath = [env.WORLD_PATH, here('../../client/public/world/world.json'), resolve(staticDir, 'world/world.json')].find((p) => p && existsSync(p));
if (!worldPath) { console.error('Dati del mondo non trovati: generare apps/client/public/world/world.json o impostare WORLD_PATH.'); process.exit(1); }
const store = env.DATABASE_URL ? new PostgresStore(env.DATABASE_URL) : new SqliteStore(env.SQLITE_PATH ? resolve(env.SQLITE_PATH) : here('../data/gd.sqlite'));
const port = Number(env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error(`PORT non valida: ${env.PORT}`); process.exit(1); }

try {
  const server = await startServer({
    store, port, host: env.HOST, staticDir, trustProxy: env.TRUST_PROXY === '1', world: JSON.parse(readFileSync(worldPath, 'utf8')) as WorldData,
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  });
  console.log(`Global Dominion in ascolto sulla porta ${server.port} · archivio ${store.kind} · client ${existsSync(resolve(staticDir, 'index.html')) ? 'servito' : 'assente'}`);
  const stop = (signal: string) => {
    console.log(`${signal}: salvataggio delle partite e chiusura…`);
    setTimeout(() => { console.error('Chiusura forzata.'); process.exit(1); }, 15_000).unref();
    server.close().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
  };
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => stop(s));
} catch (e) { console.error('Avvio non riuscito:', e instanceof Error ? e.message : e); process.exit(1); }
