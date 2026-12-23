// Motore militare minimo per provare i sistemi economici in isolamento (usato con vi.mock).
import { UNITS, unitStats, type Army, type GameState, type NationId, type ProvinceId, type UnitTypeId } from '@gd/shared';
import { captureProvince, enemiesOf } from '../../src/core/helpers.ts';
import type { CommandHandlers, Ctx, EngineSystem, QueryHandlers } from '../../src/core/context.ts';

export const militaryCommands: CommandHandlers = {};
export const militaryQueries: QueryHandlers = {};
export const militaryStrength = (s: GameState, n: NationId): number => {
  let v = 0;
  for (const id in s.armies) if (s.armies[id]!.owner === n) for (const u of s.armies[id]!.units) v += u.count * (UNITS[u.type].cost.money ?? 1000) / 100;
  return v;
};
export const militaryView = () => ({ armies: [], battles: [], vision: [], visibleProvinces: new Set<ProvinceId>() });
export function spawnUnit(ctx: Ctx, nation: NationId, province: ProvinceId, type: UnitTypeId, level: number, count = 1): Army {
  const s = ctx.state, st = ctx.world.province(province), domain = UNITS[type].domain;
  const a = Object.values(s.armies).find((x) => x.owner === nation && x.provinceId === province && x.domain === domain)
    ?? (() => { const id = ctx.nextId('a'); return (s.armies[id] = { id, owner: nation, name: `Armata ${id}`, domain, units: [], pos: st.center, heading: 0, node: st.landNode, provinceId: province, movement: null, order: { kind: 'idle' }, route: null, air: null, stance: 'fire_at_will', embarked: false, base: null, airborne: false, battleId: null, nextFireTick: 0 }); })();
  const hp = unitStats(type, level).hp * count, twin = a.units.find((u) => u.type === type && u.level === level);
  if (twin) { twin.count += count; twin.hp += hp; } else a.units.push({ id: ctx.nextId('u'), type, level, count, hp });
  return a;
}
/** Ogni giorno, su ogni fronte, il più forte può prendere una provincia confinante. */
export const militarySystems: EngineSystem[] = [{
  id: 'fake-military',
  init(ctx) {
    for (const n of ctx.world.data.nations) spawnUnit(ctx, n.id, n.capitalProvinceId, 'infantry', 1, (6 - n.tier) * 3);
  },
  daily(ctx) {
    const s = ctx.state;
    for (const n of Object.keys(s.nations)) for (const f of enemiesOf(s, n)) {
      if (!s.nations[n]!.alive || militaryStrength(s, n) * (0.7 + ctx.rng() * 0.6) <= militaryStrength(s, f)) continue;
      const hit = Object.values(s.provinces).find((p) => p.owner === f && ctx.world.province(p.id).adjacent.some((q) => s.provinces[q]!.owner === n));
      s.nations[n]!.stats.unitsLost++; s.nations[f]!.stats.unitsLost += 2;
      if (hit && ctx.rng() < 0.5) captureProvince(ctx, hit.id, n);
    }
  },
  onNationDefeated(ctx, n) { for (const id of Object.keys(ctx.state.armies)) if (ctx.state.armies[id]!.owner === n) delete ctx.state.armies[id]; },
}];
export const baseCapacity = (): number => 99;
export const crowd = (): Map<string, number> => new Map();
