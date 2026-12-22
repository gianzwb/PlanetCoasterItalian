import { UNITS, unitStats, type LngLat, type ProvinceId, type UnitTypeId, type WorldData } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine, editRelation } from '../../src/index.ts';
import { createArmy, makeStack, type ArmyX } from '../../src/military/armies.ts';
import { removeArmy } from '../../src/military/combat.ts';

/** Partita sul mondo di prova senza eserciti iniziali e senza IA (salvo richiesta). */
export function game(o: { ai?: boolean; armies?: boolean; seed?: number; world?: WorldData; human?: string } = {}): GameEngine {
  const e = GameEngine.create(o.world ?? createMiniWorld(), { nationId: o.human ?? 'AAA', difficulty: 'normal', seed: o.seed ?? 5 });
  if (!o.armies) for (const id in e.state.armies) removeArmy(e.ctx, e.state.armies[id]!);
  if (!o.ai) for (const n in e.state.nations) e.state.nations[n]!.human = true; // l'IA muove solo nazioni non umane
  for (const n in e.state.nations) { e.state.nations[n]!.morale = 75; e.state.nations[n]!.modifiers = {}; }
  return e;
}
export const war = (e: GameEngine, a: string, b: string): void => { editRelation(e.state, a, b).war = true; };
/** Schiera un'armata in una provincia ('port' = nel porto). */
export function put(e: GameEngine, owner: string, where: ProvinceId, units: [UnitTypeId, number, number?][], spot: 'city' | 'port' = 'city'): ArmyX {
  const p = e.world.province(where), node = spot === 'port' ? p.portNode! : p.landNode, air = UNITS[units[0]![0]].domain === 'air';
  if (air) { const b = e.state.provinces[where]!.buildings; b.air_base = Math.max(1, b.air_base ?? 0); }
  return createArmy(e.ctx, owner, units.map(([t, n, l]) => makeStack(e.ctx, t, l ?? 1, n)), { node, pos: e.world.nodes[node]!.pos, provinceId: where }, { ...(air ? { base: { provinceId: where } } : {}), embarked: spot === 'port' && UNITS[units[0]![0]].domain === 'land' });
}
export function putAtSea(e: GameEngine, owner: string, pos: LngLat, units: [UnitTypeId, number, number?][]): ArmyX {
  const n = e.world.nearestNode(pos, ['sea'])!;
  return createArmy(e.ctx, owner, units.map(([t, k, l]) => makeStack(e.ctx, t, l ?? 1, k)), { node: n.id, pos: n.pos, provinceId: null });
}
export const hp = (a: ArmyX | undefined): number => (a ? a.units.reduce((s, u) => s + u.hp, 0) : 0);
export const full = (a: ArmyX): number => a.units.reduce((s, u) => s + u.count * unitStats(u.type, u.level).hp, 0);
export const ok = (r: { ok: boolean; error?: string }): void => { if (!r.ok) throw new Error(`Comando rifiutato: ${r.error}`); };
