import { randomBytes } from 'node:crypto';
import { SPEEDS, tickToDay, type ClientMessage, type GameSpeed, type HostMessage, type NewGameOptions } from '@gd/shared';
import { GameEngine, GameSession, SCHEMA, WorldIndex } from '@gd/engine';
import type { WebSocket } from 'ws';
import { OLD_SAVE, commandError, pack, queryError, unpack } from './codec.ts';
import { RateLimiter } from './security.ts';
import type { SessionInfo, Store } from './storage/types.ts';

export interface SessionConfig { autosaveMs: number; idleMs: number; maxPerPlayer: number; maxLive: number; pumpMs: number }
export const DEFAULT_SESSION_CONFIG: SessionConfig = { autosaveMs: 60_000, idleMs: 5 * 60_000, maxPerPlayer: 10, maxLive: 50, pumpMs: 50 };
export class SessionError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

const MAX_BUFFER = 24 * 1024 * 1024; // un client che non legge viene staccato, non accumulato
interface Live {
  info: SessionInfo;
  game: GameSession;
  sockets: Map<WebSocket, string>; // connessione → nazione osservata
  savedTick: number;
  dirty: boolean; // ordini impartiti dopo l'ultimo salvataggio (anche in pausa)
  savedDay: number;
  savedAt: number;
  idleSince: number;
  saving: Promise<void> | null;
}
/**
 * Partite persistenti. Ogni sessione viva possiede una GameSession (la stessa del Web Worker) e uno o più
 * collegamenti. L'associazione giocatore → nazione è nel database: oggi c'è un giocatore per sessione e il tempo
 * si ferma quando nessuno è collegato.
 */
export class SessionManager {
  private live = new Map<string, Live>();
  private opening = new Map<string, Promise<Live>>();
  private timer: ReturnType<typeof setInterval>;
  private closed = false;
  private world: WorldIndex;
  private store: Store;
  private cfg: SessionConfig;
  constructor(world: WorldIndex, store: Store, cfg: SessionConfig) {
    this.world = world; this.store = store; this.cfg = cfg;
    this.timer = setInterval(() => this.pump(), cfg.pumpMs);
  }

  async create(player: string, name: string, options: NewGameOptions): Promise<SessionInfo> {
    if ((await this.store.listSessions(player)).length >= this.cfg.maxPerPlayer) throw new SessionError(409, `Hai già ${this.cfg.maxPerPlayer} partite sul server: eliminane una.`);
    let engine: GameEngine;
    try { engine = GameEngine.create(this.world, options); } catch (e) { throw new SessionError(400, e instanceof Error ? e.message : 'Opzioni non valide.'); }
    const now = Date.now(), id = randomBytes(12).toString('base64url');
    const info: SessionInfo = { schema: SCHEMA, id, name, owner: player, day: 1, tick: 0, createdAt: now, updatedAt: now, players: [{ player, nationId: options.nationId }] };
    await this.store.createSession(info, await pack(engine.save({ id, name, auto: false, savedAt: now })));
    return info;
  }
  /** Informazioni aggiornate: per le partite vive il giorno è quello in memoria. */
  async get(player: string, id: string): Promise<SessionInfo> {
    const s = await this.store.getSession(id);
    if (!s || !s.players.some((p) => p.player === player)) throw new SessionError(404, 'Partita non trovata.');
    const l = this.live.get(id);
    return l ? { ...s, tick: l.game.engine!.state.tick, day: tickToDay(l.game.engine!.state.tick) } : s;
  }
  list(player: string): Promise<SessionInfo[]> { return this.store.listSessions(player); }
  async remove(player: string, id: string): Promise<void> {
    const s = await this.get(player, id);
    if (s.owner !== player) throw new SessionError(403, 'Solo chi ha creato la partita può eliminarla.');
    const l = this.live.get(id);
    if (l) { this.live.delete(id); for (const ws of l.sockets.keys()) ws.close(4001, 'Partita eliminata'); await l.saving?.catch(() => {}); }
    await this.store.deleteSession(id);
  }

  private open(id: string): Promise<Live> {
    const ready = this.live.get(id);
    if (ready) return Promise.resolve(ready);
    let p = this.opening.get(id);
    if (!p) {
      p = this.load(id).finally(() => this.opening.delete(id));
      this.opening.set(id, p);
    }
    return p;
  }
  private async load(id: string): Promise<Live> {
    if (this.live.size >= this.cfg.maxLive) throw new SessionError(503, 'Il server è al completo: riprova tra poco.');
    const [info, data] = await Promise.all([this.store.getSession(id), this.store.readSession(id)]);
    if (!info || !data) throw new SessionError(404, 'Partita non trovata.');
    if (info.schema !== SCHEMA) throw new SessionError(410, OLD_SAVE);
    const save = await unpack(data);
    const l = { info, sockets: new Map(), savedTick: save.state.tick, dirty: false, savedDay: tickToDay(save.state.tick), savedAt: Date.now(), idleSince: Date.now(), saving: null } as unknown as Live;
    l.game = new GameSession({ world: this.world, now: () => Date.now(), send: (m) => this.broadcast(l, m) });
    l.game.attach(GameEngine.load(this.world, save), info.players[0]!.nationId);
    if (this.closed) throw new SessionError(503, 'Il server si sta spegnendo.');
    this.live.set(id, l);
    return l;
  }
  private broadcast(l: Live, m: HostMessage): void {
    if (!l.sockets.size) return;
    const text = JSON.stringify(m);
    for (const ws of l.sockets.keys()) {
      if (ws.bufferedAmount > MAX_BUFFER) ws.terminate();
      else if (ws.readyState === ws.OPEN) ws.send(text);
    }
  }
  /** Collega una connessione già autenticata alla sua nazione. */
  async connect(ws: WebSocket, player: string, id: string): Promise<void> {
    const early: string[] = [], hold = (data: unknown) => { if (early.length < 50) early.push(String(data)); };
    ws.on('message', hold); // i messaggi arrivati durante il caricamento non vanno persi
    const nation = (await this.get(player, id)).players.find((p) => p.player === player)!.nationId;
    const l = await this.open(id);
    if (ws.readyState !== ws.OPEN) return;
    l.sockets.set(ws, nation);
    const say = (m: HostMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
    say({ t: 'ready' });
    const speed = l.sockets.size > 1 ? l.game.speed : 0; // chi rientra trova la partita in pausa
    l.game.attach(l.game.engine!, nation); // vista completa per tutti i collegati
    if (speed) l.game.handle({ t: 'speed', speed });
    const limiter = new RateLimiter(80, 40);
    const receive = (raw: string) => {
      if (!limiter.allow('ws')) return say({ t: 'error', message: 'Troppi messaggi: rallenta.' });
      let m: ClientMessage;
      try { m = JSON.parse(raw) as ClientMessage; } catch { return say({ t: 'error', message: 'Messaggio non valido.' }); }
      const bad = messageError(m);
      if (bad) return say({ t: 'error', message: bad });
      if (m.t === 'command') { const e = commandError(m.command); if (e) return say({ t: 'commandResult', id: m.id, result: { ok: false, error: e } }); }
      if (m.t === 'query') { const e = queryError(m.query); if (e) return say({ t: 'error', message: e }); }
      if (m.t === 'command') l.dirty = true;
      try { l.game.handle(m); } catch (e) { console.error(`[sessione ${id}]`, e); }
      if (m.t === 'save') void this.persist(l);
    };
    ws.off('message', hold);
    ws.on('message', (data) => receive(String(data)));
    ws.on('close', () => {
      l.sockets.delete(ws);
      if (l.sockets.size) return;
      l.game.speed = 0; l.idleSince = Date.now();
      void this.persist(l);
    });
    for (const raw of early) receive(raw);
  }

  private pump(): void {
    const now = Date.now();
    for (const [id, l] of this.live) {
      try { l.game.pump(25); } catch (e) { l.game.speed = 0; console.error(`[sessione ${id}]`, e); this.broadcast(l, { t: 'error', message: 'Errore nella simulazione: partita in pausa.' }); }
      const tick = l.game.engine!.state.tick;
      if ((l.dirty || tick !== l.savedTick) && !l.saving && (now - l.savedAt >= this.cfg.autosaveMs || tickToDay(tick) !== l.savedDay)) void this.persist(l);
      if (!l.sockets.size && !l.saving && now - l.idleSince >= this.cfg.idleMs && tick === l.savedTick && !l.dirty) this.live.delete(id);
    }
  }
  /** Salva se è cambiato qualcosa dall'ultima volta. Le scritture della stessa sessione non si sovrappongono. */
  private async persist(l: Live): Promise<void> {
    while (l.saving) await l.saving.catch(() => {});
    const e = l.game.engine!, tick = e.state.tick, now = Date.now();
    if (!l.dirty && tick === l.savedTick) return;
    l.dirty = false;
    l.saving = (async () => {
      const data = await pack(e.save({ id: l.info.id, name: l.info.name, auto: true, savedAt: now }));
      await this.store.updateSession(l.info.id, tick, tickToDay(tick), now, data);
      l.savedTick = tick; l.savedDay = tickToDay(tick); l.savedAt = now;
    })();
    try { await l.saving; } catch (err) { l.savedAt = now; l.dirty = true; // si ritenta al prossimo intervallo
      console.error(`[salvataggio ${l.info.id}]`, err instanceof Error ? err.message : err); } finally { l.saving = null; }
  }
  /** Chiusura ordinata: ferma il tempo, salva tutto, saluta i client. */
  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await Promise.all([...this.live.values()].map(async (l) => { l.game.speed = 0; await this.persist(l); for (const ws of l.sockets.keys()) ws.close(1012, 'Riavvio del server'); }));
    this.live.clear();
  }
  get liveCount(): number { return this.live.size; }
}

function messageError(m: unknown): string | null {
  if (!m || typeof m !== 'object') return 'Messaggio non valido.';
  const x = m as Record<string, unknown>;
  switch (x.t) {
    case 'new': case 'load': return 'Le partite sul server si creano e si riprendono da /api/sessions.';
    case 'speed': return (SPEEDS as readonly number[]).includes(x.speed as GameSpeed) ? null : 'Velocità non valida.';
    case 'command': return Number.isInteger(x.id) && !!x.command && typeof (x.command as { type?: unknown }).type === 'string' ? null : 'Comando non valido.';
    case 'query': return Number.isInteger(x.id) && !!x.query && typeof (x.query as { type?: unknown }).type === 'string' ? null : 'Interrogazione non valida.';
    case 'save': return Number.isInteger(x.id) && typeof x.name === 'string' && x.name.length <= 80 && typeof x.auto === 'boolean' ? null : 'Richiesta di salvataggio non valida.';
    default: return 'Tipo di messaggio sconosciuto.';
  }
}
