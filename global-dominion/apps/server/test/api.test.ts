import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import pg from 'pg';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { relationKey, type Command, type HostMessage, type SaveGame } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine, SCHEMA, spawnUnit } from '@gd/engine';
import { LIMITS, commandError, pack, queryError, unpack } from '../src/codec.ts';
import { newToken, playerOf } from '../src/security.ts';
import { startServer, type RunningServer, type ServerOptions } from '../src/server.ts';
import { PostgresStore } from '../src/storage/postgres.ts';
import { SqliteStore } from '../src/storage/sqlite.ts';
import type { Store } from '../src/storage/types.ts';

const PG_URL = process.env.TEST_DATABASE_URL ?? 'postgres://gd_test:gd_test@127.0.0.1:5432/gd_test';
const pgReady = await (async () => { const c = new pg.Client({ connectionString: PG_URL, connectionTimeoutMillis: 1500 }); try { await c.connect(); await c.end(); return true; } catch { return false; } })();
if (!pgReady) console.warn('PostgreSQL non raggiungibile: le prove su questo archivio vengono saltate.');
const world = createMiniWorld();
const makeSave = (id = 's1'): SaveGame => { const e = GameEngine.create(world, { nationId: 'AAA', difficulty: 'normal', seed: 3 }); return e.save({ id, name: 'Prova', auto: false, savedAt: 1000 }); };

interface Backend { name: string; setup(): Promise<{ open: () => Store; destroy: () => Promise<void> }> }
const backends: Backend[] = [
  { name: 'sqlite', async setup() { const dir = mkdtempSync(join(tmpdir(), 'gd-')); return { open: () => new SqliteStore(join(dir, 'x', 'gd.sqlite')), destroy: async () => rmSync(dir, { recursive: true, force: true }) }; } },
  { name: 'postgres', async setup() {
    const schema = `t_${process.pid}_${Date.now()}`, run = async (sql: string) => { const c = new pg.Client({ connectionString: PG_URL }); await c.connect(); await c.query(sql); await c.end(); };
    await run(`CREATE SCHEMA ${schema}`);
    return { open: () => new PostgresStore(`${PG_URL}?options=${encodeURIComponent(`-c search_path=${schema}`)}`), destroy: () => run(`DROP SCHEMA ${schema} CASCADE`) };
  } },
];
let nextPort = 8900 + (process.pid % 500);
const boot = (store: Store, extra: Partial<ServerOptions> = {}): Promise<RunningServer> => startServer({ store, world, port: nextPort++, host: '127.0.0.1', rate: { capacity: 10_000, perSecond: 1000 }, ...extra });
class Api {
  token = ''; base: string;
  constructor(port: number) { this.base = `http://127.0.0.1:${port}`; }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const raw = body instanceof Uint8Array || typeof body === 'string';
    const r = await fetch(this.base + path, { method, headers: { ...(this.token ? { 'x-gd-player': this.token } : {}), ...headers }, body: body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body) });
    const text = await r.text(); return { status: r.status, data: text ? JSON.parse(text) : null, headers: r.headers };
  }
  async login() { this.token = (await this.call('POST', '/api/players')).data.token; return this; }
}
/** Client WebSocket di prova: raccoglie i messaggi e permette di attenderne uno. */
class Client {
  got: HostMessage[] = []; private waiters: (() => void)[] = []; closed = false; code = 0; ws: WebSocket;
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (d) => { this.got.push(JSON.parse(String(d))); for (const w of this.waiters.splice(0)) w(); });
    this.ws.on('close', (c) => { this.closed = true; this.code = c; for (const w of this.waiters.splice(0)) w(); }); this.ws.on('error', () => {});
  }
  send(m: unknown) { this.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
  async until<T extends HostMessage['t']>(t: T, f: (m: Extract<HostMessage, { t: T }>) => boolean = () => true, ms = 8000): Promise<Extract<HostMessage, { t: T }>> {
    const end = Date.now() + ms;
    for (;;) {
      const m = this.got.find((x) => x.t === t && f(x as never)); if (m) return m as never;
      if (this.closed || Date.now() > end) throw new Error(`Messaggio ${t} non arrivato (${this.closed ? `chiuso ${this.code}` : 'tempo scaduto'})`);
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, 200); });
    }
  }
}
const join1 = async (api: Api, id: string) => { const t = await api.call('POST', `/api/sessions/${id}/ticket`); expect(t.status).toBe(201); return new Client(api.base.replace('http', 'ws') + t.data.path); };

for (const b of backends) describe.skipIf(b.name === 'postgres' && !pgReady)(`server su ${b.name}`, () => {
  let env: Awaited<ReturnType<Backend['setup']>>, srv: RunningServer, api: Api;
  beforeAll(async () => { env = await b.setup(); srv = await boot(env.open()); api = await new Api(srv.port).login(); });
  afterAll(async () => { await srv?.close(); await env?.destroy(); });

  it('stato di salute e risorse inesistenti', async () => {
    expect((await api.call('GET', '/api/health')).data).toMatchObject({ ok: true, storage: b.name });
    expect((await api.call('GET', '/api/nulla')).status).toBe(404); expect((await api.call('PATCH', '/api/saves')).status).toBe(405);
  });
  it('salvataggi: ciclo completo, anche compresso', async () => {
    const s = makeSave(); expect((await api.call('PUT', '/api/saves/s1', s)).status).toBe(204);
    const z = { ...s, meta: { ...s.meta, id: 's2', savedAt: 2000, auto: true } }; expect((await api.call('PUT', '/api/saves/s2', gzipSync(JSON.stringify(z)), { 'content-encoding': 'gzip' })).status).toBe(204);
    expect((await api.call('GET', '/api/saves')).data.map((m: { id: string }) => m.id)).toEqual(['s2', 's1']); expect((await api.call('GET', '/api/saves')).data[0]).toEqual({ ...z.meta, schema: SCHEMA });
    const back = (await api.call('GET', '/api/saves/s1')).data as SaveGame; expect(back).toEqual(JSON.parse(JSON.stringify(s))); expect(() => GameEngine.load(world, back).step(30)).not.toThrow();
    await api.call('PUT', '/api/saves/s1', { ...s, meta: { ...s.meta, name: 'Rinominata' } }); expect((await api.call('GET', '/api/saves')).data).toHaveLength(2); expect((await api.call('GET', '/api/saves')).data[1].name).toBe('Rinominata');
    expect((await api.call('DELETE', '/api/saves/s2')).status).toBe(204); expect((await api.call('DELETE', '/api/saves/s2')).status).toBe(404); expect((await api.call('GET', '/api/saves/s2')).status).toBe(404);
  });
  it('ogni giocatore vede solo i propri dati; serve un gettone valido', async () => {
    const other = await new Api(srv.port).login(); expect((await other.call('GET', '/api/saves')).data).toEqual([]); expect((await other.call('GET', '/api/saves/s1')).status).toBe(404); expect((await other.call('DELETE', '/api/saves/s1')).status).toBe(404);
    expect((await new Api(srv.port).call('GET', '/api/saves')).status).toBe(401); expect((await new Api(srv.port).call('GET', '/api/saves', undefined, { 'x-gd-player': 'ciao' })).status).toBe(401);
  });
  it('rifiuta salvataggi malformati', async () => {
    const s = makeSave('ok'), put = (v: unknown, id = 'ok') => api.call('PUT', `/api/saves/${id}`, v).then((r) => r.status);
    expect(await put('{rotto')).toBe(400); expect(await put({})).toBe(422); expect(await put({ ...s, schema: 99 })).toBe(422); expect(await put(s, 'altro')).toBe(422); expect(await put({ ...s, state: { schema: 1 } })).toBe(422);
    expect(await put({ ...s, meta: { ...s.meta, tick: -1 } })).toBe(422); expect(await put({ ...s, meta: { ...s.meta, name: 'x'.repeat(200) } })).toBe(422); expect(await put(s, 'a%2F..%2Fb')).toBe(400);
    expect((await api.call('PUT', '/api/saves/ok', Buffer.from('nonzip'), { 'content-encoding': 'gzip' })).status).toBe(400);
  });
  it('sessione: crea, elenca, gioca via WebSocket, riprende dopo il riavvio, elimina', async () => {
    expect((await api.call('POST', '/api/sessions', { options: { nationId: 'ZZZ', difficulty: 'normal' } })).status).toBe(422);
    const s = (await api.call('POST', '/api/sessions', { name: 'Campagna', options: { nationId: 'AAA', difficulty: 'normal', seed: 5 } })).data; expect(s).toMatchObject({ name: 'Campagna', nationId: 'AAA', day: 1, tick: 0, owner: true, players: 1 });
    expect((await api.call('GET', '/api/sessions')).data).toHaveLength(1);
    const stranger = await new Api(srv.port).login(); expect((await stranger.call('POST', `/api/sessions/${s.id}/ticket`)).status).toBe(404); expect((await stranger.call('DELETE', `/api/sessions/${s.id}`)).status).toBe(404);

    const c = await join1(api, s.id); await c.until('ready'); const v = await c.until('view', (m) => m.view.full); expect(v.view.playerNationId).toBe('AAA'); expect(v.view.provinces!.length).toBe(world.provinces.length);
    c.send({ t: 'command', id: 1, command: { type: 'research', techId: 'eco:agriculture:1' } }); expect((await c.until('commandResult', (m) => m.id === 1)).result).toEqual({ ok: true });
    c.send({ t: 'command', id: 2, command: { type: 'research', techId: 'boh' } }); expect((await c.until('commandResult', (m) => m.id === 2)).result.ok).toBe(false);
    c.send({ t: 'speed', speed: 8 }); const played = (await c.until('view', (m) => m.view.tick >= 12)).view.tick; c.send({ t: 'speed', speed: 0 });
    c.send({ t: 'load', save: {} }); await c.until('error', (m) => /api\/sessions/.test(m.message)); c.send('{'); await c.until('error', (m) => /non valido/.test(m.message)); c.send({ t: 'speed', speed: 100 }); await c.until('error', (m) => /Velocità/.test(m.message));
    c.send({ t: 'save', id: 9, name: 'Copia', auto: false }); expect((await c.until('saved', (m) => m.id === 9)).save.state.tick).toBeGreaterThanOrEqual(played);

    await srv.close(); // spegnimento ordinato: salva e congeda i client
    await new Promise((r) => setTimeout(r, 50)); expect(c.closed).toBe(true); expect(c.code).toBe(1012);
    srv = await boot(env.open()); const token = api.token; api = new Api(srv.port); api.token = token;
    const again = (await api.call('GET', '/api/sessions')).data[0]; expect(again.id).toBe(s.id); expect(again.tick).toBeGreaterThanOrEqual(played);
    const d = await join1(api, s.id), w = (await d.until('view', (m) => m.view.full)).view; expect(w.tick).toBe(again.tick); expect(w.me!.research.map((r) => r.techId)).toContain('eco:agriculture:1');
    d.send({ t: 'speed', speed: 8 }); await d.until('view', (m) => m.view.tick > w.tick + 5);
    d.ws.close(); await new Promise((r) => setTimeout(r, 400)); const t1 = (await api.call('GET', `/api/sessions/${s.id}`)).data.tick; await new Promise((r) => setTimeout(r, 400)); expect((await api.call('GET', `/api/sessions/${s.id}`)).data.tick).toBe(t1); // senza giocatori il tempo è fermo
    const store = env.open(); await store.init(); expect((await store.getSession(s.id))!.tick).toBe(t1); await store.close(); // già su disco
    expect((await api.call('DELETE', `/api/sessions/${s.id}`)).status).toBe(204); expect((await api.call('GET', '/api/sessions')).data).toEqual([]);
  });
  it('biglietti WebSocket monouso e origine controllata', async () => {
    const s = (await api.call('POST', '/api/sessions', { options: { nationId: 'BBB', difficulty: 'easy' } })).data, t = (await api.call('POST', `/api/sessions/${s.id}/ticket`)).data, url = `ws://127.0.0.1:${srv.port}${t.path}`;
    const refused = (u: string, o?: object) => new Promise<number>((r) => { const w = new WebSocket(u, o); w.on('unexpected-response', (_q, x) => { r(x.statusCode!); w.on('error', () => {}); w.terminate(); }); w.on('open', () => { r(0); w.close(); }); w.on('error', () => {}); });
    expect(await refused(url, { origin: 'http://malevolo.example' })).toBe(403); const a = new Client(url); await a.until('ready'); expect(await refused(url)).toBe(401); expect(await refused(`ws://127.0.0.1:${srv.port}/ws`)).toBe(401); expect(await refused(`ws://127.0.0.1:${srv.port}/altro?ticket=x`)).toBe(404); a.ws.close();
  });
});

describe('continuità', () => {
  it('volo e rotta in corso: il riavvio del server non cambia l’evoluzione della partita', async () => {
    const e = GameEngine.create(world, { nationId: 'AAA', difficulty: 'normal', seed: 9 });
    e.state.relations[relationKey('AAA', 'BBB')] = { war: true, treaties: [], opinion: -80, sinceTick: 0 };
    const wing = spawnUnit(e.ctx, 'AAA', 'AAA-02', 'multirole', 1, 3)!;
    expect(e.dispatch('AAA', { type: 'attack', armyIds: [wing.id], target: { provinceId: 'BBB-02' } })).toEqual({ ok: true });
    const men = spawnUnit(e.ctx, 'AAA', 'AAA-01', 'mbt', 1, 2)!, stops = ['AAA-02', 'AAA-03', 'AAA-01'].map((id) => ({ pos: world.provinces.find((p) => p.id === id)!.center }));
    expect(e.dispatch('AAA', { type: 'setRoute', armyIds: [men.id], points: stops, loop: true, name: 'Ronda' })).toEqual({ ok: true });
    expect(e.dispatch('AAA', { type: 'saveRoute', name: 'Ronda', points: stops, loop: true })).toEqual({ ok: true });
    e.step(30); expect(e.state.armies[wing.id]!.airborne).toBe(true); expect(e.state.armies[men.id]!.movement).not.toBeNull();
    const dir = mkdtempSync(join(tmpdir(), 'gd-volo-')), open = () => new SqliteStore(join(dir, 'gd.sqlite'));
    let srv = await boot(open());
    try {
      const api = await new Api(srv.port).login(), me = playerOf(api.token), store = open(); await store.init();
      const info = { schema: SCHEMA, id: 'volo', name: 'Volo', owner: me, day: 1, tick: e.state.tick, createdAt: 1, updatedAt: 1, players: [{ player: me, nationId: 'AAA' }] };
      await store.createSession(info, await pack(e.save({ id: 'volo', name: 'Volo', auto: false, savedAt: 1 })));
      for (let round = 0; round < 2; round++) { // due riavvii, entrambi con il reparto in missione
        const c = await join1(api, 'volo'), first = await c.until('view', (m) => m.view.full), from = first.view.tick;
        expect(world.cities.filter((x) => x.provinceId.startsWith('AAA')).every((x) => first.view.cities!.some((y) => y.id === x.id))).toBe(true); expect(first.view.savedRoutes).toHaveLength(1); expect(first.view.armies.find((a) => a.id === men.id)!.route).toMatchObject({ name: 'Ronda', loop: true, status: 'active' });
        expect(first.view.armies.find((a) => a.id === wing.id)!.air).not.toBeNull();
        c.send({ t: 'speed', speed: 0.5 }); expect((await c.until('view', (m) => m.speed === 0.5)).view.tick).toBeGreaterThanOrEqual(from);
        c.send({ t: 'speed', speed: 8 }); await c.until('view', (m) => m.view.tick >= from + 12);
        await srv.close(); srv = await boot(open()); api.base = new Api(srv.port).base;
      }
      const after = (await unpack((await store.readSession('volo'))!)).state; await store.close();
      e.step(after.tick - e.state.tick);
      expect(JSON.stringify(after)).toBe(JSON.stringify(e.state));
      const again = GameEngine.load(world, { state: after }); again.step(500); e.step(500);
      expect(JSON.stringify(again.state)).toBe(JSON.stringify(e.state));
    } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it('archivio della versione precedente: partite elencate come non compatibili, mai aperte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gd-v1-')), file = join(dir, 'gd.sqlite'), db = new DatabaseSync(file);
    const api = new Api(0); api.token = newToken(); const me = playerOf(api.token);
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)'); db.exec(readFileSync(new URL('../migrations/sqlite/001_init.sql', import.meta.url), 'utf8')); db.prepare('INSERT INTO schema_migrations VALUES (?, 0)').run('001_init.sql');
    const old = gzipSync(JSON.stringify({ schema: 1, meta: {}, state: { schema: 1, tick: 5 } }));
    db.prepare('INSERT INTO saves VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(me, 'vecchio', 'Vecchia', 'AAA', 1, 5, 1, 0, old);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('v1', 'Vecchia', me, 1, 5, 1, 1, old); db.prepare('INSERT INTO session_players VALUES (?, ?, ?)').run('v1', me, 'AAA'); db.close();
    const srv = await boot(new SqliteStore(file)); api.base = `http://127.0.0.1:${srv.port}`;
    try {
      expect((await api.call('GET', '/api/saves')).data).toMatchObject([{ id: 'vecchio', schema: 1 }]);
      expect((await api.call('GET', '/api/sessions')).data).toMatchObject([{ id: 'v1', compatible: false }]);
      const c = await join1(api, 'v1'); expect((await c.until('error')).message).toMatch(/versione precedente/);
      const s = makeSave('x'); expect((await api.call('PUT', '/api/saves/x', { ...s, schema: 1, state: { ...s.state, schema: 1 } })).data.error).toMatch(/versione precedente/);
      expect((await api.call('DELETE', '/api/sessions/v1')).status).toBe(204); expect((await api.call('DELETE', '/api/saves/vecchio')).status).toBe(204);
    } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('forma dei comandi', () => {
  const P = { pos: [12.5, 41.9] }, A = ['a1'];
  const good: Command[] = [
    { type: 'move', armyIds: A, target: { pos: [180, -90] }, append: true }, { type: 'move', armyIds: A, target: { cityId: 'AAA-01-c1' } }, { type: 'attack', armyIds: A, target: { armyId: 'a2' } },
    { type: 'patrol', armyIds: A, pos: [1, 2], radiusKm: 80 }, { type: 'defend', armyIds: A }, { type: 'retreat', armyIds: A },
    { type: 'setRoute', armyIds: A, points: [{ pos: [1, 2], cityId: 'AAA-01-c1', label: 'Roma' }, { pos: [3, 4] }], loop: true, name: 'Ronda', paused: false },
    { type: 'editRoute', armyId: 'a1', points: [{ pos: [1, 2] }], next: 0 }, { type: 'routeControl', armyIds: A, action: 'skip' }, { type: 'saveRoute', name: 'R', points: [{ pos: [1, 2] }], loop: false }, { type: 'deleteRoute', routeId: 'r1' },
    { type: 'split', armyId: 'a1', take: [{ stackId: 'u1', count: 2 }] }, { type: 'build', site: { cityId: 'AAA-01-c1' }, building: 'army_base' }, { type: 'build', site: { provinceId: 'AAA-01' }, building: 'bunker' },
    { type: 'produce', cityId: 'AAA-01-c1', unit: 'infantry' }, { type: 'research', techId: 'eco:agriculture:1' }, { type: 'marketBuy', resource: 'oil', amount: 100 }, { type: 'leaveCoalition' },
    { type: 'propose', to: 'BBB', kind: 'trade', trade: { give: { money: 5 }, get: { oil: 3 }, days: 5 } }, { type: 'propose', to: 'BBB', kind: 'treaty', treaty: 'nonAggression', message: 'Pace' },
  ];
  it('accetta ogni forma prevista dal contratto, anche dopo il passaggio in JSON', () => { for (const c of good) expect([c.type, commandError(JSON.parse(JSON.stringify(c)))]).toEqual([c.type, null]); });
  it('rifiuta coordinate, elenchi, testi e chiavi fuori contratto', () => {
    const many = (n: number) => Array.from({ length: n }, () => P), bad: unknown[] = [
      null, [], 'move', {}, { type: 'constructor' }, { type: '__proto__' }, { type: 'boh' }, { type: 'move' }, { type: 'move', armyIds: 'a1', target: P }, { type: 'move', armyIds: [], target: P }, { type: 'move', armyIds: [1], target: P },
      { type: 'move', armyIds: Array(LIMITS.armies + 1).fill('a1'), target: P }, { type: 'move', armyIds: ['constructor'], target: P }, { type: 'move', armyIds: A, target: { pos: [181, 0] } }, { type: 'move', armyIds: A, target: { pos: [0, 91] } }, { type: 'move', armyIds: A, target: { pos: [null, 1] } },
      { type: 'move', armyIds: A, target: { pos: ['1', 1] } }, { type: 'move', armyIds: A, target: { pos: [1, 2, 3] } }, { type: 'move', armyIds: A, target: { ...P, cityId: 'x' } }, { type: 'move', armyIds: A, target: P, extra: 1 }, { type: 'patrol', armyIds: A, ...P, radiusKm: -1 },
      { type: 'setRoute', armyIds: A, points: [] }, { type: 'setRoute', armyIds: A, points: many(LIMITS.points + 1) }, { type: 'setRoute', armyIds: A, points: [{ ...P, label: 'x'.repeat(200) }] }, { type: 'setRoute', armyIds: A, points: many(2), name: 'x'.repeat(200) }, { type: 'setRoute', armyIds: A, points: many(2), loop: 'sì' },
      { type: 'editRoute', armyId: 'a1', points: many(2), next: 0.5 }, { type: 'editRoute', armyId: 'a1', points: many(2), next: -1 }, { type: 'routeControl', armyIds: A, action: 'vola' }, { type: 'build', site: { provinceId: 'A', cityId: 'B' }, building: 'bunker' }, { type: 'build', site: {}, building: 'bunker' }, { type: 'build', site: { provinceId: 'A' }, building: 'toString' },
      { type: 'split', armyId: 'a1', take: [{ stackId: 'u1', count: 1.5 }] }, { type: 'marketBuy', resource: 'money', amount: 1 }, { type: 'marketBuy', resource: 'oil', amount: null }, { type: 'propose', to: 'BBB', kind: 'trade', trade: { give: { oro: 1 }, get: {}, days: 1 } }, { type: 'declareWar', target: 'toString' }, { type: 'sendMessage', to: 'BBB', text: 'x'.repeat(LIMITS.text + 1) },
    ];
    for (const c of bad) expect([JSON.stringify(c)?.slice(0, 90), typeof commandError(c)]).toEqual([JSON.stringify(c)?.slice(0, 90), 'string']);
    expect(queryError({ type: 'previewRoute', armyIds: A, points: many(3), loop: true })).toBeNull(); expect(queryError({ type: 'previewMove', armyIds: A, target: { pos: [NaN, 0] } })).toMatch(/target/); expect(queryError({ type: 'hasOwnProperty' })).toMatch(/sconosciuto/);
  });
  it('sul WebSocket un comando malformato riceve la sua risposta e la partita prosegue', async () => {
    const srv = await boot(new SqliteStore(':memory:')), api = await new Api(srv.port).login();
    try {
      const s = (await api.call('POST', '/api/sessions', { options: { nationId: 'AAA', difficulty: 'normal', seed: 5 } })).data, c = await join1(api, s.id); await c.until('view');
      c.send({ t: 'command', id: 1, command: { type: 'move', armyIds: ['a1'], target: { pos: [1e9, 0] } } });
      expect((await c.until('commandResult', (m) => m.id === 1)).result).toMatchObject({ ok: false, error: expect.stringMatching(/target/) });
      c.send({ t: 'speed', speed: 0.5 }); await c.until('view', (m) => m.speed === 0.5 && m.view.tick >= 1); c.ws.close();
    } finally { await srv.close(); }
  });
});

describe('limiti e sicurezza', () => {
  it('dimensione, numero di salvataggi, frequenza e origine', async () => {
    const srv = await boot(new SqliteStore(':memory:'), { maxSaveBytes: 400_000, maxStateBytes: 2_000_000, maxSaves: 2, rate: { capacity: 30, perSecond: 0.001 }, corsOrigins: ['https://gioco.example'] }), api = await new Api(srv.port).login();
    try {
      expect((await api.call('PUT', '/api/saves/big', 'x'.repeat(500_000))).status).toBe(413);
      expect((await api.call('PUT', '/api/saves/bomba', gzipSync(Buffer.alloc(5_000_000)), { 'content-encoding': 'gzip' })).status).toBe(413);
      const put = (id: string) => api.call('PUT', `/api/saves/${id}`, gzipSync(JSON.stringify(makeSave(id))), { 'content-encoding': 'gzip' });
      expect([(await put('a')).status, (await put('b')).status, (await put('c')).status, (await put('a')).status]).toEqual([204, 204, 409, 204]);
      expect((await api.call('POST', '/api/players', undefined, { origin: 'https://altro.example' })).status).toBe(403);
      const ok = await api.call('GET', '/api/health', undefined, { origin: 'https://gioco.example' }); expect(ok.headers.get('access-control-allow-origin')).toBe('https://gioco.example');
      let last = 0; for (let i = 0; i < 40; i++) last = (await api.call('GET', '/api/health')).status; expect(last).toBe(429);
    } finally { await srv.close(); }
  });
  it('serve la build del client senza uscire dalla cartella', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs'); const dir = mkdtempSync(join(tmpdir(), 'gd-web-')); mkdirSync(join(dir, 'dist/assets'), { recursive: true });
    writeFileSync(join(dir, 'dist/index.html'), '<h1>GD</h1>'); writeFileSync(join(dir, 'dist/assets/a.js'), 'x'.repeat(5000)); writeFileSync(join(dir, 'segreto.txt'), 'no');
    const srv = await boot(new SqliteStore(':memory:'), { staticDir: join(dir, 'dist') }), get = (p: string) => fetch(`http://127.0.0.1:${srv.port}${p}`);
    try {
      expect(await (await get('/')).text()).toBe('<h1>GD</h1>'); expect(await (await get('/partita')).text()).toBe('<h1>GD</h1>'); const js = await get('/assets/a.js'); expect(js.headers.get('content-encoding')).toBe('gzip'); expect(js.headers.get('cache-control')).toMatch(/immutable/); expect((await js.text()).length).toBe(5000);
      for (const p of ['/..%2Fsegreto.txt', '/%2e%2e/segreto.txt', '/assets/manca.js', '/%00']) expect((await get(p)).status).toBe(404);
    } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
