import {
  BUILDINGS, TECHS, UNITS, unitCost, unitTechId, type BuildingId, type Domain, type NationId, type ProvinceId, type ResourceBundle, type TechDef, type UnitTypeId,
} from '@gd/shared';
import type { Ctx } from '../../core/context.ts';
import { canAfford, isAtWar, unitLevel } from '../../core/helpers.ts';
import { foesOf, aiMemory, ownedProvinces } from '../../systems/memory.ts';
import { buildError, produceError } from '../../systems/production.ts';
import { researchError } from '../../systems/research.ts';
import { invested, mayInvest, reserve } from './finance.ts';

/** Composizione di ripiego quando l'IA militare non ha ancora espresso preferenze. */
const DEFAULT_MIX: UnitTypeId[] = [
  'infantry', 'infantry', 'mbt', 'towed_artillery', 'recon_vehicle', 'infantry', 'multirole', 'spaag', 'attack_heli', 'mech_infantry', 'ifv', 'sp_artillery', 'corvette', 'frigate', 'fighter', 'sam', 'destroyer', 'attack_submarine',
];
const wanted = (ctx: Ctx, n: NationId): UnitTypeId[] => {
  const w = aiMemory(ctx.state, n).wantUnits;
  const list = Array.isArray(w) ? w.filter((t) => UNITS[t]) : [];
  return list.length ? list : DEFAULT_MIX;
};
const affordable = (ctx: Ctx, n: NationId, cost: ResourceBundle, keep: number): boolean => {
  const r = ctx.state.nations[n]!.resources;
  return canAfford(r, cost) && r.money - (cost.money ?? 0) >= keep;
};
/** Il bilancio regge altre unità? In pace si tiene un margine ampio per investire. */
export function canSustain(ctx: Ctx, n: NationId): boolean {
  const x = ctx.state.nations[n]!, war = foesOf(ctx.state, n).length > 0;
  if (x.expenses.money > x.income.money * (war ? 0.8 : x.personality === 'aggressive' ? 0.62 : 0.5)) return false;
  // tetto alle forze armate proporzionato al bilancio: eserciti enormi non servono a nessuno
  let units = 0;
  for (const id in ctx.state.armies) { const a = ctx.state.armies[id]!; if (a.owner === n) for (const u of a.units) units += u.count; }
  if (units > x.income.money / (war ? 90 : 140) + 6) return false;
  for (const r of ['food', 'oil'] as const) { const net = x.income[r] - x.expenses[r]; if (net < 0 && x.resources[r] < -net * 4) return false; }
  return true;
}
export function runProduction(ctx: Ctx, n: NationId): void {
  if (!canSustain(ctx, n)) return;
  const s = ctx.state, own = ownedProvinces(s, n), war = foesOf(s, n).length > 0, keep = reserve(ctx, n) * (war ? 0.4 : 1.3);
  const free = own.filter((id) => ctx.world.province(id).isCity && !s.provinces[id]!.production && !s.provinces[id]!.queue.length && (s.provinces[id]!.buildings.army_base || s.provinces[id]!.buildings.air_base || s.provinces[id]!.buildings.naval_base));
  if (!free.length) return;
  let starts = Math.max(1, Math.round((6 - ctx.world.nation(n).tier) * (war ? 1 : 0.5)));
  const list = wanted(ctx, n), mem = aiMemory(s, n);
  let cursor = typeof mem.mixCursor === 'number' ? mem.mixCursor : Math.floor(ctx.rng() * list.length);
  for (let tries = 0; tries < Math.min(list.length, 8) && starts > 0; tries++, cursor++) {
    const t = list[cursor % list.length]!, lvl = unitLevel(s, n, t);
    if (!lvl) continue;
    // nella città che ha la base migliore; tra pari, a rotazione
    const spot = free.findIndex((id) => !produceError(ctx, n, id, t));
    if (spot < 0) continue;
    if (!affordable(ctx, n, unitCost(t, lvl), keep)) { if (war) continue; break; } // in pace si risparmia per il mezzo desiderato
    if (ctx.dispatch(n, { type: 'produce', provinceId: free[spot]!, unit: t }).ok) { free.splice(spot, 1); starts--; }
  }
  mem.mixCursor = cursor % Math.max(1, list.length);
}

/** Valuta i cantieri possibili e avvia il migliore tra quelli sostenibili. */
export function runBuilding(ctx: Ctx, n: NationId): void {
  const s = ctx.state, nat = s.nations[n]!, tier = ctx.world.nation(n).tier, foes = foesOf(s, n), war = foes.length > 0, own = ownedProvinces(s, n);
  let busy = 0;
  for (const id of own) if (s.provinces[id]!.construction) busy++;
  if (busy >= Math.max(1, Math.round((6 - tier) * (war ? 0.8 : 1.6)))) return;
  if (nat.expenses.money > nat.income.money * 0.85 || !mayInvest(ctx, n, 'building')) return;
  const keep = reserve(ctx, n) * 1.2;
  let best: { id: ProvinceId; b: BuildingId; score: number } | null = null;
  const offer = (id: ProvinceId, b: BuildingId, score: number) => {
    if (score <= 0 || buildError(ctx, n, id, b)) return;
    const v = score * (0.8 + ctx.rng() * 0.4);
    if ((!best || v > best.score) && affordable(ctx, n, BUILDINGS[b].cost((s.provinces[id]!.buildings[b] ?? 0) + 1), keep)) best = { id, b, score: v };
  };
  // sblocca le unità desiderate per cui manca solo la base
  const missing = new Map<BuildingId, number>();
  for (const t of new Set(wanted(ctx, n).slice(0, 12))) if (unitLevel(s, n, t)) for (const [b, l] of Object.entries(UNITS[t].requires) as [BuildingId, number][]) missing.set(b, Math.max(missing.get(b) ?? 0, l));
  const top = (b: BuildingId) => own.reduce((m, id) => Math.max(m, s.provinces[id]!.buildings[b] ?? 0), 0);
  for (const [b, l] of missing) if (top(b) >= l) missing.delete(b);
  for (const id of own) {
    const st = ctx.world.province(id), p = s.provinces[id]!, b = p.buildings, core = st.nationId === n ? 1 : 0.5;
    if (st.isCity) {
      const ind = b.industry ?? 0;
      offer(id, 'industry', core * (10 + st.cityTier * 3 - ind * 4) * (war ? 0.6 : 1) * (nat.personality === 'trader' ? 1.3 : 1));
      for (const [k, l] of missing) offer(id, k, (12 + st.cityTier * 2 + (b[k] ?? 0) * 4 + (st.isCapital ? 3 : 0)) * ((b[k] ?? 0) < l ? 1 : 0));
      offer(id, 'army_base', (b.army_base ?? 0) === 0 ? 6 * core : (b.army_base ?? 0) < 2 && st.cityTier >= 2 ? 4 : 0);
      if (tier <= 4) offer(id, 'air_base', !b.air_base && st.hasAirport ? 4 : 0);
      offer(id, 'recruiting_office', nat.resources.manpower < nat.capacity.manpower * 0.1 ? 9 - (b.recruiting_office ?? 0) * 3 : 1);
      if (tier <= 3) offer(id, 'research_lab', st.cityTier >= 2 ? 6 - (b.research_lab ?? 0) * 2.5 : 0);
      if (war) offer(id, 'hospital', st.adjacent.some((q) => isAtWar(s, n, s.provinces[q]!.owner)) ? 6 - (b.hospital ?? 0) * 2 : 0);
    }
    offer(id, 'infrastructure', core * (3.5 + st.cityTier - (b.infrastructure ?? 0) * 2.5));
    if (war || nat.personality === 'defensive') offer(id, 'bunker', st.adjacent.some((q) => s.provinces[q]!.owner !== n && isAtWar(s, n, s.provinces[q]!.owner)) ? 8 - (b.bunker ?? 0) * 3 : 0);
  }
  const pick = best as { id: ProvinceId; b: BuildingId } | null;
  if (!pick) return;
  const price = BUILDINGS[pick.b].cost((s.provinces[pick.id]!.buildings[pick.b] ?? 0) + 1).money ?? 0;
  if (ctx.dispatch(n, { type: 'build', provinceId: pick.id, building: pick.b }).ok) invested(ctx, n, 'building', price);
}

const ALL_TECHS: TechDef[] = Object.values(TECHS);
export function runResearch(ctx: Ctx, n: NationId): void {
  const s = ctx.state, nat = s.nations[n]!;
  if (nat.research.length >= nat.researchSlots || !mayInvest(ctx, n, 'research')) return;
  const keep = reserve(ctx, n) * 0.8, known = new Set(nat.techs), want = new Set(wanted(ctx, n)), domains = new Set<Domain>(['land']);
  for (const id of ownedProvinces(s, n)) { const b = s.provinces[id]!.buildings; if (b.air_base) domains.add('air'); if (b.naval_base) domains.add('sea'); }
  let best: TechDef | null = null, top = -Infinity;
  for (const t of ALL_TECHS) {
    if (known.has(t.id) || !t.requires.every((r) => known.has(r)) || researchError(ctx, n, t.id)) continue;
    let score = 0;
    if (t.unit) {
      if (!domains.has(UNITS[t.unit.type].domain)) continue;
      score = (want.has(t.unit.type) ? 9 : 4) + (t.unit.level > 1 && known.has(unitTechId(t.unit.type, 1)) ? 2 : 0);
    } else score = (nat.personality === 'trader' ? 11 : 8) + (t.effects?.researchSlots ? 6 : 0);
    score = score * (0.7 + ctx.rng() * 0.6) - (t.cost.money ?? 0) / Math.max(1500, nat.income.money * 0.6);
    if (score > top && affordable(ctx, n, t.cost, keep)) { top = score; best = t; }
  }
  if (best && ctx.dispatch(n, { type: 'research', techId: best.id }).ok) invested(ctx, n, 'research', best.cost.money ?? 0);
}
