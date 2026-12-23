// Modulo militare: esercito, movimento, combattimento, visibilità. Regole e tabelle in docs/MILITARY.md.
import { buildingLevel } from '../core/helpers.ts';
import { TICKS_PER_HOUR, UNITS, haversineKm, type Army, type CityId, type Domain, type GameState, type LngLat, type NationId, type ProvinceId, type UnitTypeId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../core/context.ts';
import { militaryAi } from '../ai/military/index.ts';
import { airTick, evacuate } from './air.ts';
import {
  addStacks, armyPower, createArmy, friends, isAlive, makeStack, markMoved, memory, newEpoch, phaseOf, report, sameSpot, statOf, strengthCache, touch, unitCount, type ArmyX,
} from './armies.ts';
import { engage, rangedFire, removeArmy, standingChecks, tickBattles } from './combat.ts';
import { syncGrid } from './grid-sync.ts';
import { CONTACT_LAND, CONTACT_SEA, advance, afloat, hostilesNear } from './movement.ts';
import { chase, holdAtRange, isError, planOrder, execute } from './orders.ts';
import { followJoin, routeHourly } from './routes.ts';
import { deployInitialForces } from './setup.ts';
import { SCAN_EVERY, detects, remember, spotEnemies } from './vision.ts';

export { militaryCommands, militaryQueries } from './commands.ts';
export { militaryView } from './vision.ts';
export { baseCapacity, crowd } from './fuel.ts';

/* ── Riparazione e cura ── */
const HEAL_FIELD = 0.03, HEAL_HOME = 0.1, HEAL_HOSPITAL = 0.1, HEAL_BASE = 0.05; // quota di salute al giorno
function heal(ctx: Ctx, a: Army): void {
  if (a.battleId || a.movement || a.airborne || a.embarked || !a.units.length) return;
  const p = a.provinceId ? ctx.state.provinces[a.provinceId] : undefined, home = !!p && friends(ctx, a.owner, p.owner);
  const base = a.domain === 'land' ? 'army_base' : a.domain === 'air' ? 'air_base' : 'naval_base';
  let k = home || a.base?.carrierId ? HEAL_HOME : HEAL_FIELD;
  if (home) k += HEAL_HOSPITAL * buildingLevel(ctx, p.id, 'hospital') * (1 - p.buildingDamage) + HEAL_BASE * buildingLevel(ctx, p.id, base) * (1 - p.buildingDamage);
  for (const u of a.units) { const max = u.count * statOf(u).hp; if (u.hp < max) u.hp = Math.min(max, Math.round((u.hp + (max * k) / 24) * 1000) / 1000); }
}
/** Condotta aggressiva: attacca di propria iniziativa il nemico visibile più vicino, se le forze lo consentono. */
function autoEngage(ctx: Ctx, a: ArmyX): void {
  if (a.stance !== 'aggressive' || a.domain === 'air' || a.battleId || a.embarked || !(a.order.kind === 'patrol' || (a.order.kind === 'idle' && !a.movement))) return;
  let best: Army | null = null, bd = a.domain === 'land' ? 200 : 280;
  const wet = afloat(a), power = armyPower(a);
  for (const t of hostilesNear(ctx, a, a.pos, bd)) {
    const d = haversineKm(a.pos, t.pos);
    if (d < bd && afloat(t) === wet && armyPower(t) < power * 1.2 && detects(ctx, a.owner, t)) { bd = d; best = t; }
  }
  if (!best) return;
  const p = planOrder(ctx, a, { armyId: best.id }, true);
  if (!isError(p) && !p.war) execute(ctx, a, p);
}

const engine: EngineSystem = {
  id: 'military',
  init: deployInitialForces,
  tick(ctx) {
    const s = ctx.state, tick = s.tick;
    newEpoch(ctx);
    for (const a of syncGrid(ctx) as readonly ArmyX[]) {
      if (!a.movement || a.battleId || !isAlive(ctx, a)) continue;
      if (a.domain !== 'air' && (a.order.kind === 'attackArmy' || a.order.kind === 'attackProvince') && holdAtRange(ctx, a)) continue;
      const x = a.pos[0], y = a.pos[1];
      advance(ctx, a);
      if (a.domain === 'air' || a.battleId || !isAlive(ctx, a)) continue;
      for (const b of hostilesNear(ctx, a, a.pos, afloat(a) ? CONTACT_SEA : CONTACT_LAND, true)) {
        // solo chi si avvicina provoca lo scontro: chi si sgancia può allontanarsi
        if (haversineKm([x, y], b.pos) + 1e-6 >= haversineKm(a.pos, b.pos)) engage(ctx, a, b);
        if (a.battleId) break;
      }
    }
    markMoved(s);
    const list = syncGrid(ctx) as readonly ArmyX[];
    tickBattles(ctx);
    for (const a of list) {
      if (!isAlive(ctx, a)) continue;
      const ph = tick + phaseOf(a.id);
      if (a.domain === 'air') airTick(ctx, a, ph);
      else {
        if (a.nextFireTick <= tick && ph % 5 === 0) rangedFire(ctx, a);
        if (a.order.kind === 'attackArmy' && ph % 10 === 0 && isAlive(ctx, a)) chase(ctx, a);
        if (a.order.kind === 'join' && ph % 10 === 0 && isAlive(ctx, a)) followJoin(ctx, a);
      }
      if (ph % TICKS_PER_HOUR === 0 && isAlive(ctx, a)) { standingChecks(ctx, a); if (!isAlive(ctx, a)) continue; autoEngage(ctx, a); routeHourly(ctx, a); heal(ctx, a); }
    }
    if (tick % SCAN_EVERY === 0) for (const n of s.humanNations) if (s.nations[n]?.alive) remember(ctx, n);
  },
  hourly(ctx) {
    for (const n of ctx.state.humanNations) if (ctx.state.nations[n]?.alive) {
      newEpoch(ctx); syncGrid(ctx);
      spotEnemies(ctx, n, memory(ctx.state, n), (a, k) => report(ctx, {
        type: 'enemySpotted', audience: [n], severity: 'warning', title: k > 1 ? `${k} formazioni nemiche avvistate` : 'Formazione nemica avvistata',
        body: `${ctx.world.nation(a.owner).name}: ${a.provinceId ? `nei pressi di ${ctx.world.province(a.provinceId).cityName}` : 'in mare'}.`, pos: [a.pos[0], a.pos[1]], armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId } : {}),
      }));
    }
  },
  daily(ctx) {
    const s = ctx.state, fighting = new Set(Object.values(s.battles).map((b) => b.provinceId));
    for (const id in s.provinces) { const p = s.provinces[id]!; if (fighting.has(id)) continue; if (p.buildingDamage > 0) p.buildingDamage = Math.max(0, Math.round((p.buildingDamage - 0.08) * 1e4) / 1e4); for (const c of ctx.world.province(id).cityIds) { const x = s.cities[c]!; if (x.damage > 0) x.damage = Math.max(0, Math.round((x.damage - 0.08) * 1e4) / 1e4); } }
  },
  onProvinceCaptured(ctx, id, _from, to) { newEpoch(ctx); evacuate(ctx, id, to); touch(ctx.state); },
  onNationDefeated(ctx, n) { for (const id in ctx.state.armies) { const a = ctx.state.armies[id]; if (a?.owner === n) removeArmy(ctx, a); } },
};
export const militarySystems: EngineSystem[] = [engine, militaryAi];

const MAX_JOIN = 10;
/** Dove compaiono le unità prodotte: la città indicata, il porto per le navi, la pista per gli aerei. */
function deployment(ctx: Ctx, id: ProvinceId, domain: Domain, cityId?: CityId): { node: number | null; pos: LngLat; provinceId: ProvinceId } {
  const st = ctx.world.province(id), nodes = ctx.world.nodes;
  if (domain === 'sea') { const node = st.portNode ?? ctx.world.nearestNode(st.center, ['sea'])!.id; return { node, pos: nodes[node]!.pos, provinceId: id }; }
  const c = domain === 'land' && cityId !== undefined ? ctx.world.cities.get(cityId) : undefined;
  if (!c || c.isMain || c.provinceId !== id || !ctx.world.data.grid || haversineKm(c.pos, st.center) < 1) return { node: st.landNode, pos: nodes[st.landNode]!.pos, provinceId: id };
  return { node: null, pos: c.pos, provinceId: id };
}
/** Crea unità in una provincia, nella città indicata (o le unisce alla guarnigione ferma compatibile). Usata dalla produzione. */
export function spawnUnit(ctx: Ctx, nation: NationId, province: ProvinceId, type: UnitTypeId, level: number, count = 1, cityId?: CityId): Army {
  const def = UNITS[type], at = deployment(ctx, province, def.domain, cityId), stack = makeStack(ctx, type, level, count);
  for (const id in ctx.state.armies) {
    const a = ctx.state.armies[id]!;
    if (a.owner !== nation || a.domain !== def.domain || a.movement || a.airborne || a.battleId || !sameSpot(a, at) || a.order.kind === 'join' || (a.air && a.air.phase !== 'ready') || unitCount(a) + count > MAX_JOIN) continue;
    const fits = def.domain === 'air' ? a.units.every((u) => u.type === type) : a.units.some((u) => UNITS[u.type].category === def.category) || (def.domain === 'land' && unitCount(a) >= 2 && !a.units.some((u) => u.type === 'special_forces'));
    if (!fits || (type === 'special_forces' && !a.units.every((u) => u.type === type))) continue;
    addStacks(a, [stack]);
    touch(ctx.state);
    return a;
  }
  return createArmy(ctx, nation, [stack], at, def.domain === 'air' ? { base: { provinceId: province } } : {});
}
/** Forza militare indicativa (classifica, IA, diplomazia). */
export function militaryStrength(state: GameState, nation: NationId): number {
  return strengthCache(state).get(nation) ?? 0;
}
