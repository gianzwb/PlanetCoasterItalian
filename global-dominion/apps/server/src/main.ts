import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadWorld } from '@gd/shared';
import { startServer } from './server.ts';

/**
 * Variabili d'ambiente (tutte facoltative):
 *   PORT (8787) · HOST (0.0.0.0) · DATABASE_URL (PostgreSQL; altrimenti SQLite) · SQLITE_PATH (apps/server/data/gd.sqlite)
 *   WORLD_PATH (con navgrid.json nella stessa cartella) · STATIC_DIR (apps/client/dist) · CORS_ORIGINS (elenco separato da virgole) · TRUST_PROXY=1
 */
const env = process.env, here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const staticDir = env.STATIC_DIR ? resolve(env.STATIC_DIR) : here('../../client/dist');
const worldPath = [env.WORLD_PATH, here('../../client/public/world/world.json'), resolve(staticDir, 'world/world.json')].find((p) => p && existsSync(p));
if (!worldPath) { console.error('Dati del mondo non trovati: generare apps/client/public/world/world.json o impostare WORLD_PATH.'); process.exit(1); }
const store = env.DATABASE_URL ? new (await import('./storage/postgres.ts')).PostgresStore(env.DATABASE_URL) : new (await import('./storage/sqlite.ts')).SqliteStore(env.SQLITE_PATH ? resolve(env.SQLITE_PATH) : here('../data/gd.sqlite'));
const port = Number(env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error(`PORT non valida: ${env.PORT}`); process.exit(1); }

// world.json può avere un altro nome; navgrid.json sta sempre accanto
const readData = (file: string): Promise<unknown> => readFile(file === 'world.json' ? worldPath : resolve(dirname(worldPath), file), 'utf8').then((t) => JSON.parse(t) as unknown);
try {
  const world = await loadWorld(readData);
  const server = await startServer({
    store, port, host: env.HOST, staticDir, trustProxy: env.TRUST_PROXY === '1', world,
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
