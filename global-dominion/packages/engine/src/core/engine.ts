import {
  TICKS_PER_DAY, TICKS_PER_HOUR, tickToDay, type Command, type CommandResult, type GameState, type NationId, type NewGameOptions, type Query, type QueryResults, type QueryType, type SaveGame, type WorldData,
} from '@gd/shared';
import type { Ctx } from './context.ts';
import { fail } from './context.ts';
import { COMMANDS, QUERIES, SYSTEMS } from './registry.ts';
import { SCHEMA, createState } from './newGame.ts';
import { WorldIndex } from './worldIndex.ts';
import { refreshBudgets } from '../systems/economy.ts';

const MAX_EVENTS = 400;

/** Simulazione deterministica: stesso seme + stessi comandi agli stessi tick = stesso stato. */
export class GameEngine {
  readonly world: WorldIndex;
  readonly state: GameState;
  readonly ctx: Ctx;

  private constructor(world: WorldIndex, state: GameState) {
    this.world = world;
    this.state = state;
    this.ctx = {
      world, state, systems: SYSTEMS,
      rng: () => { // mulberry32
        let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      emit: (e) => {
        state.events.push({ ...e, id: state.nextId++, tick: state.tick });
        if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
      },
      nextId: (prefix) => `${prefix}${state.nextId++}`,
      dispatch: (n, c) => this.dispatch(n, c),
    };
  }
  static create(world: WorldData | WorldIndex, options: NewGameOptions): GameEngine {
    const idx = world instanceof WorldIndex ? world : new WorldIndex(world);
    const e = new GameEngine(idx, createState(idx, options));
    for (const s of SYSTEMS) s.init?.(e.ctx);
    refreshBudgets(e.ctx); // il mantenimento dipende dagli eserciti creati dopo l'economia
    return e;
  }
  static load(world: WorldData | WorldIndex, save: Pick<SaveGame, 'state'>): GameEngine {
    if (save.state?.schema !== SCHEMA) throw new Error(`Versione del salvataggio non supportata: ${save.state?.schema}`);
    return new GameEngine(world instanceof WorldIndex ? world : new WorldIndex(world), structuredClone(save.state));
  }
  step(ticks = 1): void {
    for (let i = 0; i < ticks && !this.state.outcome; i++) {
      const t = ++this.state.tick;
      for (const s of SYSTEMS) s.tick?.(this.ctx);
      if (t % TICKS_PER_HOUR === 0) for (const s of SYSTEMS) s.hourly?.(this.ctx);
      if (t % TICKS_PER_DAY === 0) for (const s of SYSTEMS) s.daily?.(this.ctx);
    }
  }
  dispatch(nationId: NationId, command: Command): CommandResult {
    const n = this.state.nations[nationId];
    if (!n?.alive) return fail('La nazione non è più in gioco.');
    if (this.state.outcome) return fail('La partita è terminata.');
    const h = COMMANDS[command.type] as ((c: Ctx, n: NationId, k: Command) => CommandResult) | undefined;
    return h ? h(this.ctx, nationId, command) : fail(`Comando non supportato: ${command.type}`);
  }
  query<T extends QueryType>(nationId: NationId, query: Extract<Query, { type: T }>): QueryResults[T] {
    const h = QUERIES[query.type] as ((c: Ctx, n: NationId, q: Query) => QueryResults[T]) | undefined;
    if (!h) throw new Error(`Interrogazione non supportata: ${query.type}`);
    return h(this.ctx, nationId, query);
  }
  save(meta: { id: string; name: string; auto: boolean; savedAt: number }): SaveGame {
    const { state } = this;
    return { schema: SCHEMA, meta: { ...meta, nationId: state.playerNationId, day: tickToDay(state.tick), tick: state.tick }, state: structuredClone(state) };
  }
}
