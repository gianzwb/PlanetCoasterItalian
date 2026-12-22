import { TICKS_PER_SECOND_1X, type ClientMessage, type GameSpeed, type HostMessage, type NationId, type WorldData } from '@gd/shared';
import { GameEngine } from '../core/engine.ts';
import { ViewBuilder } from '../core/view.ts';
import { WorldIndex } from '../core/worldIndex.ts';

export interface SessionOptions { world: WorldData | WorldIndex; send: (m: HostMessage) => void; now: () => number }

/**
 * Sessione di gioco indipendente dal trasporto: usata dal Web Worker (single player) e dal server WebSocket.
 * Chiamare pump() regolarmente (~50 ms): il tempo simulato dipende dall'orologio, mai dal rendering.
 */
export class GameSession {
  engine: GameEngine | null = null;
  speed: GameSpeed = 0;
  private view: ViewBuilder | null = null;
  private acc = 0;
  private last: number;
  private lastSent = 0;
  private dirty = false;
  private world: WorldIndex;
  private o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
    this.world = o.world instanceof WorldIndex ? o.world : new WorldIndex(o.world);
    this.last = o.now();
  }
  attach(engine: GameEngine, viewer: NationId = engine.state.playerNationId): void {
    this.engine = engine;
    this.view = new ViewBuilder(engine, viewer);
    this.speed = 0; this.acc = 0; this.last = this.o.now();
    this.sendView();
  }
  handle(m: ClientMessage): void {
    try {
      if (m.t === 'new') return this.attach(GameEngine.create(this.world, m.options));
      if (m.t === 'load') return this.attach(GameEngine.load(this.world, m.save));
      const e = this.engine;
      if (!e) return this.o.send({ t: 'error', message: 'Nessuna partita attiva.' });
      const me = e.state.playerNationId;
      switch (m.t) {
        case 'speed': this.speed = m.speed; this.sendView(); break;
        case 'command': {
          const result = e.dispatch(me, m.command);
          this.o.send({ t: 'commandResult', id: m.id, result });
          if (result.ok) this.sendView();
          break;
        }
        case 'query': this.o.send({ t: 'queryResult', id: m.id, result: e.query(me, m.query as never) }); break;
        case 'save': {
          const savedAt = this.o.now();
          this.o.send({ t: 'saved', id: m.id, save: e.save({ id: m.auto ? 'auto' : `s${savedAt.toString(36)}`, name: m.name, auto: m.auto, savedAt }) });
        }
      }
    } catch (err) {
      this.o.send({ t: 'error', message: err instanceof Error ? err.message : String(err) });
      if (m.t !== 'new' && m.t !== 'load') throw err;
    }
  }
  /** Avanza la simulazione in base al tempo reale trascorso, con un tetto per non bloccare il thread. */
  pump(budgetMs = 40): void {
    const now = this.o.now();
    const dt = Math.min(1000, now - this.last);
    this.last = now;
    if (!this.engine || !this.speed) return;
    this.acc += (dt / 1000) * TICKS_PER_SECOND_1X * this.speed;
    while (this.acc >= 1 && this.o.now() - now < budgetMs) {
      this.engine.step(); this.acc--; this.dirty = true;
      if (this.engine.state.outcome) { this.speed = 0; this.acc = 0; }
    }
    if (this.acc > 8) this.acc = 8; // dispositivo lento: rallenta invece di accumulare debito
    if (this.dirty && now - this.lastSent >= 200) this.sendView();
  }
  sendView(): void {
    if (!this.view) return;
    this.lastSent = this.o.now(); this.dirty = false;
    this.o.send({ t: 'view', view: this.view.build(), speed: this.speed });
  }
}
