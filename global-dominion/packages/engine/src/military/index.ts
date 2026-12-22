// Di competenza dell'agente Gameplay. Mantenere queste esportazioni.
import type { CommandHandlers, EngineSystem, QueryHandlers } from '../core/context.ts';
import type { Army, ArmyView, Battle, GameState, NationId, ProvinceId, UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';

export const militarySystems: EngineSystem[] = [];
export const militaryCommands: CommandHandlers = {};
export const militaryQueries: QueryHandlers = {};

/** Crea unità in una provincia (o le unisce alla guarnigione ferma compatibile). Usata dalla produzione. */
export function spawnUnit(_ctx: Ctx, _nation: NationId, _province: ProvinceId, _type: UnitTypeId, _level: number, _count = 1): Army {
  throw new Error('spawnUnit: non implementata');
}
/** Vista militare filtrata dalla nebbia di guerra. */
export function militaryView(_ctx: Ctx, _nation: NationId): {
  armies: ArmyView[]; battles: Battle[]; vision: [number, number, number][]; visibleProvinces: Set<ProvinceId>;
} {
  return { armies: [], battles: [], vision: [], visibleProvinces: new Set() };
}
/** Forza militare indicativa (classifica, IA, diplomazia). */
export function militaryStrength(_state: GameState, _nation: NationId): number { return 0; }
