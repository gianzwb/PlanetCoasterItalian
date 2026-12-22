import type {
  Command, CommandOf, CommandResult, CommandType, GameEvent, GameState, NationId, QueryOf, QueryResults, QueryType,
} from './types.ts';
import type { WorldIndex } from './worldIndex.ts';

/** Contesto passato a ogni sistema: niente Date.now(), niente Math.random(). */
export interface Ctx {
  world: WorldIndex;
  state: GameState;
  systems: readonly EngineSystem[];
  /** Casuale deterministico in [0,1). */
  rng(): number;
  emit(event: Omit<GameEvent, 'id' | 'tick'>): void;
  nextId(prefix: string): string;
  /** Esegue un comando per conto di una nazione (usato dall'IA). */
  dispatch(nationId: NationId, command: Command): CommandResult;
}

/** Un sistema del motore. Ordine di esecuzione = ordine di registrazione in core/registry.ts. */
export interface EngineSystem {
  id: string;
  /** Alla creazione della partita (non al caricamento). */
  init?(ctx: Ctx): void;
  tick?(ctx: Ctx): void;
  /** Ogni TICKS_PER_HOUR tick. */
  hourly?(ctx: Ctx): void;
  /** Ogni TICKS_PER_DAY tick. */
  daily?(ctx: Ctx): void;
  /** Una provincia ha cambiato proprietario (già aggiornato nello stato). */
  onProvinceCaptured?(ctx: Ctx, provinceId: string, from: NationId, to: NationId): void;
  onNationDefeated?(ctx: Ctx, nationId: NationId, by: NationId | null): void;
}
export type CommandHandlers = { [T in CommandType]?: (ctx: Ctx, nationId: NationId, command: CommandOf<T>) => CommandResult };
export type QueryHandlers = { [T in QueryType]?: (ctx: Ctx, nationId: NationId, query: QueryOf<T>) => QueryResults[T] };
export const OK: CommandResult = { ok: true };
export const fail = (error: string): CommandResult => ({ ok: false, error });
