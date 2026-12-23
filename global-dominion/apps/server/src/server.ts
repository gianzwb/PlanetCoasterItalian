import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { NewGameOptions, WorldData } from '@gd/shared';
import { SCHEMA, WorldIndex } from '@gd/engine';
import { WebSocketServer } from 'ws';
import { ID, inflate, pack, saveError, unpack } from './codec.ts';
import { RateLimiter, isToken, newToken, playerOf } from './security.ts';
import { DEFAULT_SESSION_CONFIG, SessionError, SessionManager, type SessionConfig } from './sessions.ts';
import { StaticFiles } from './static.ts';
import type { SessionInfo, Store } from './storage/types.ts';

export interface ServerOptions {
  store: Store;
  world: WorldData;
  port: number;
  host?: string;
  staticDir?: string;
  /** Origini esterne autorizzate (client servito altrove). Vuoto = solo stessa origine. */
  corsOrigins?: string[];
  trustProxy?: boolean;
  maxSaveBytes?: number; // corpo della richiesta, compresso o meno
  maxStateBytes?: number; // JSON decompresso
  maxSaves?: number;
  rate?: { capacity: number; perSecond: number };
  sessions?: Partial<SessionConfig>;
}
export interface RunningServer { http: Server; port: number; sessions: SessionManager; close(): Promise<void> }

class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const TOKEN_HEADER = 'x-gd-player';
const TICKET_MS = 30_000;

export async function startServer(o: ServerOptions): Promise<RunningServer> {
  await o.store.init();
  const maxBody = o.maxSaveBytes ?? 12 * 1024 * 1024, maxState = o.maxStateBytes ?? 40 * 1024 * 1024, maxSaves = o.maxSaves ?? 40;
  const world = new WorldIndex(o.world), sessions = new SessionManager(world, o.store, { ...DEFAULT_SESSION_CONFIG, ...o.sessions });
  const statics = o.staticDir && existsSync(join(o.staticDir, 'index.html')) ? new StaticFiles(o.staticDir) : null;
  const limiter = new RateLimiter(o.rate?.capacity ?? 240, o.rate?.perSecond ?? 8), tickets = new Map<string, { player: string; session: string; until: number }>();
  const origins = new Set(o.corsOrigins ?? []), started = Date.now();
  const ipOf = (r: IncomingMessage): string => (o.trustProxy ? String(r.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() : '') || r.socket.remoteAddress || '?';
  const originAllowed = (r: IncomingMessage): boolean => {
    const from = r.headers.origin;
    if (!from || origins.has(from)) return true;
    try { return new URL(from).host === r.headers.host; } catch { return false; }
  };
  const auth = (r: IncomingMessage): string => {
    const t = r.headers[TOKEN_HEADER];
    if (!isToken(t)) throw new HttpError(401, 'Gettone del giocatore assente o non valido.');
    return playerOf(t);
  };
  const body = (r: IncomingMessage, limit: number): Promise<Buffer> => new Promise((resolve, reject) => {
    if (Number(r.headers['content-length'] ?? 0) > limit) return reject(new HttpError(413, 'Contenuto troppo grande.'));
    const parts: Buffer[] = []; let n = 0;
    r.on('data', (c: Buffer) => { n += c.length; if (n > limit) { reject(new HttpError(413, 'Contenuto troppo grande.')); r.pause(); } else parts.push(c); });
    r.on('end', () => resolve(Buffer.concat(parts))); r.on('error', reject); r.on('aborted', () => reject(new HttpError(400, 'Richiesta interrotta.')));
  });
  const json = async (r: IncomingMessage, limit: number): Promise<unknown> => {
    let b = await body(r, limit);
    if (r.headers['content-encoding'] === 'gzip') { try { b = await inflate(b, maxState); } catch (e) { throw new HttpError((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 400, 'Contenuto compresso non valido o troppo grande.'); } }
    try { return JSON.parse(b.toString('utf8')); } catch { throw new HttpError(400, 'JSON non valido.'); }
  };
  const reply = (res: ServerResponse, status: number, data?: unknown): void => {
    if (data === undefined) { res.writeHead(status).end(); return; }
    const text = JSON.stringify(data);
    res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Length', Buffer.byteLength(text));
    res.writeHead(status).end(text);
  };
  const publicInfo = (s: SessionInfo, player: string) => ({ id: s.id, name: s.name, day: s.day, tick: s.tick, createdAt: s.createdAt, updatedAt: s.updatedAt, owner: s.owner === player, nationId: s.players.find((p) => p.player === player)?.nationId ?? null, players: s.players.length, compatible: s.schema === SCHEMA });

  async function api(req: IncomingMessage, res: ServerResponse, path: string[]): Promise<void> {
    const [area, id, action] = path, method = req.method ?? 'GET';
    const only = (...m: string[]): void => { if (!m.includes(method)) { res.setHeader('Allow', m.join(', ')); throw new HttpError(405, 'Metodo non consentito.'); } };
    if (area === 'health' && !id) {
      only('GET'); await o.store.ping();
      return reply(res, 200, { ok: true, storage: o.store.kind, worldVersion: o.world.version, sessions: sessions.liveCount, uptime: Math.round((Date.now() - started) / 1000) });
    }
    if (area === 'players' && !id) { only('POST'); const token = newToken(); return reply(res, 201, { token, player: playerOf(token) }); }
    if (area === 'saves' && !action) {
      const me = auth(req);
      if (!id) { only('GET'); return reply(res, 200, await o.store.listSaves(me)); }
      if (!ID.test(id)) throw new HttpError(400, 'Identificativo non valido.');
      only('GET', 'PUT', 'DELETE');
      if (method === 'GET') {
        const data = await o.store.readSave(me, id);
        if (!data) throw new HttpError(404, 'Salvataggio non trovato.');
        const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
        res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
        if (!gz) return reply(res, 200, await unpack(data));
        res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Content-Length', data.length); res.writeHead(200).end(data); return;
      }
      if (method === 'DELETE') { if (!(await o.store.deleteSave(me, id))) throw new HttpError(404, 'Salvataggio non trovato.'); return reply(res, 204); }
      const v = await json(req, maxBody), err = saveError(v, id);
      if (err) throw new HttpError(422, err);
      const save = v as Parameters<typeof pack>[0], { name, nationId, day, tick, savedAt, auto } = save.meta;
      if (!(await o.store.writeSave(me, { schema: save.schema, id, name, nationId, day, tick, savedAt, auto }, await pack(save), maxSaves))) throw new HttpError(409, `Limite di ${maxSaves} salvataggi raggiunto.`);
      return reply(res, 204);
    }
    if (area === 'sessions') {
      const me = auth(req);
      if (!id) {
        only('GET', 'POST');
        if (method === 'GET') return reply(res, 200, (await sessions.list(me)).map((s) => publicInfo(s, me)));
        const v = (await json(req, 4096)) as { name?: unknown; options?: Partial<NewGameOptions> } | null, op = v?.options;
        if (!op || typeof op.nationId !== 'string' || !world.nations.has(op.nationId) || !['easy', 'normal', 'hard'].includes(op.difficulty as string) || (op.seed !== undefined && !Number.isInteger(op.seed))) throw new HttpError(422, 'Opzioni della partita non valide.');
        const name = typeof v!.name === 'string' && v!.name.trim() ? v!.name.trim().slice(0, 80) : world.nation(op.nationId).name;
        const s = await sessions.create(me, name, { nationId: op.nationId, difficulty: op.difficulty!, seed: op.seed ?? randomBytes(4).readUInt32LE() });
        return reply(res, 201, publicInfo(s, me));
      }
      if (!ID.test(id)) throw new HttpError(400, 'Identificativo non valido.');
      if (action === 'ticket') { // il browser non può inviare intestazioni sul WebSocket: biglietto monouso di 30 s
        only('POST'); await sessions.get(me, id);
        const ticket = randomBytes(24).toString('base64url');
        tickets.set(ticket, { player: me, session: id, until: Date.now() + TICKET_MS });
        return reply(res, 201, { ticket, path: `/ws?ticket=${ticket}`, expiresIn: TICKET_MS });
      }
      if (!action) {
        only('GET', 'DELETE');
        if (method === 'GET') return reply(res, 200, publicInfo(await sessions.get(me, id), me));
        await sessions.remove(me, id); return reply(res, 204);
      }
    }
    throw new HttpError(404, 'Risorsa non trovata.');
  }

  const http = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin');
      const from = req.headers.origin;
      if (from && origins.has(from)) {
        res.setHeader('Access-Control-Allow-Origin', from); res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE'); res.setHeader('Access-Control-Allow-Headers', `Content-Type, Content-Encoding, ${TOKEN_HEADER}`); res.setHeader('Access-Control-Max-Age', '600'); reply(res, 204); return; }
      }
      if (url.pathname.startsWith('/api/')) {
        if (!limiter.allow(ipOf(req))) { res.setHeader('Retry-After', '5'); throw new HttpError(429, 'Troppe richieste: riprova tra qualche secondo.'); }
        if (req.method !== 'GET' && !originAllowed(req)) throw new HttpError(403, 'Origine non autorizzata.');
        return api(req, res, url.pathname.slice(5).split('/').filter(Boolean));
      }
      if (statics && (req.method === 'GET' || req.method === 'HEAD') && (await statics.handle(req, res, url.pathname))) return;
      throw new HttpError(404, 'Risorsa non trovata.');
    })().catch((e: unknown) => {
      const status = e instanceof HttpError || e instanceof SessionError ? e.status : 500;
      if (status === 500) console.error(`[http] ${req.method} ${req.url?.split('?')[0]}`, e);
      if (res.headersSent) { res.destroy(); return; }
      if (status === 413) res.setHeader('Connection', 'close');
      reply(res, status, { error: status === 500 ? 'Errore interno del server.' : (e as Error).message });
    });
  });
  http.requestTimeout = 60_000; http.headersTimeout = 15_000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: { threshold: 2048 } });
  const alive = new WeakSet<object>();
  http.on('upgrade', (req, socket, head) => {
    const refuse = (code: number, text: string) => { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    socket.on('error', () => socket.destroy());
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return refuse(404, 'Not Found');
    if (!originAllowed(req)) return refuse(403, 'Forbidden');
    if (!limiter.allow(ipOf(req))) return refuse(429, 'Too Many Requests');
    const key = url.searchParams.get('ticket') ?? '', t = tickets.get(key);
    tickets.delete(key);
    if (!t || t.until < Date.now()) return refuse(401, 'Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => {
      alive.add(ws);
      ws.on('pong', () => alive.add(ws)); ws.on('error', () => ws.terminate());
      sessions.connect(ws, t.player, t.session).catch((e: unknown) => {
        if (!(e instanceof SessionError)) console.error('[ws]', e);
        if (ws.readyState === ws.OPEN) { ws.send(JSON.stringify({ t: 'error', message: e instanceof SessionError ? e.message : 'Impossibile aprire la partita.' })); ws.close(4000); }
      });
    });
  });
  const housekeeping = setInterval(() => {
    const now = Date.now();
    limiter.sweep(now);
    for (const [k, t] of tickets) if (t.until < now) tickets.delete(k);
    for (const ws of wss.clients) { if (!alive.has(ws)) { ws.terminate(); continue; } alive.delete(ws); ws.ping(); }
  }, 30_000);

  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port, o.host ?? '0.0.0.0', () => { http.off('error', reject); resolve(); }); });
  let closing: Promise<void> | null = null;
  return {
    http, sessions, port: (http.address() as AddressInfo).port,
    close: () => (closing ??= (async () => {
      clearInterval(housekeeping);
      const stopped = new Promise<void>((r) => http.close(() => r()));
      await sessions.close(); // salva prima di staccare i client
      setTimeout(() => { for (const ws of wss.clients) ws.terminate(); http.closeAllConnections(); }, 500).unref();
      http.closeIdleConnections();
      await stopped; wss.close(); await o.store.close();
    })()),
  };
}
