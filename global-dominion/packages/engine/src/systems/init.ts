import { BUILDINGS, STARTING_TECHS, TECHS, UNITS, unitTechId, type BuildingId, type TechId, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { buildingLevel, editRelation } from '../core/helpers.ts';
import { potential, refreshBudgets, refreshCapacity, refreshModifiers } from './economy.ts';
import { BLOCS, PAIRS, PROGRAMS, personalityOf } from './geopolitics.ts';
import { initMarket } from './market.ts';
import { aiMemory, clamp, ownedProvinces } from './memory.ts';

/** Primi livelli già noti per fascia (cumulativi: la fascia 1 riceve anche quelli delle successive). */
const TIER_UNITS: Record<number, UnitTypeId[]> = {
  5: ['infantry', 'recon_vehicle', 'towed_artillery', 'corvette', 'transport_ship'],
  4: ['mbt', 'spaag', 'multirole', 'attack_heli'],
  3: ['frigate', 'mech_infantry', 'ifv', 'mobile_radar'],
  2: ['fighter', 'destroyer', 'sp_artillery', 'sam', 'naval_infantry', 'airborne_infantry', 'recon_drone', 'maritime_patrol', 'tank_destroyer'],
  1: ['attack_aircraft', 'mlrs', 'gunship_heli', 'asw_heli', 'attack_submarine', 'special_forces', 'awacs', 'combat_drone', 'cruiser', 'strategic_bomber'],
};
/** Aggiunge una tecnologia con tutti i suoi prerequisiti. */
function learn(techs: Set<TechId>, id: TechId): void {
  if (techs.has(id) || !TECHS[id]) return;
  for (const r of TECHS[id]!.requires) learn(techs, r);
  techs.add(id);
}
function initTechs(ctx: Ctx, n: string, tier: number): void {
  const techs = new Set<TechId>();
  for (let t = 5; t >= tier; t--) for (const u of TIER_UNITS[t] ?? []) learn(techs, unitTechId(u, 1));
  if (tier <= 4) for (const t of STARTING_TECHS) learn(techs, t);
  for (const u in PROGRAMS) if (PROGRAMS[u]!.includes(n) && tier <= 4) learn(techs, unitTechId(u as UnitTypeId, 1));
  if (tier <= 2) { learn(techs, 'eco:tax:1'); learn(techs, 'eco:metallurgy:1'); }
  if (tier === 1) { learn(techs, 'eco:research:1'); learn(techs, 'eco:semiconductors:1'); }
  ctx.state.nations[n]!.techs = [...techs];
}
/** Edifici di partenza coerenti con rango della città, costa, aeroporto e fascia della nazione. */
function initBuildings(ctx: Ctx, n: string, tier: number): void {
  const s = ctx.state, st = ctx.world.nation(n), cities = st.provinceIds.map((id) => ctx.world.province(id)).filter((p) => p.isCity).sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.cityTier - a.cityTier || b.population - a.population);
  // gli edifici territoriali vanno alla provincia, quelli urbani alla sua città principale
  const set = (id: string, b: BuildingId, l: number) => { const e = BUILDINGS[b].site === 'province' ? s.provinces[id]!.buildings : s.cities[ctx.world.province(id).cityIds[0]!]!.buildings; e[b] = Math.max(e[b] ?? 0, l); };
  const strong = tier <= 2;
  let air = 0, naval = 0;
  cities.forEach((p, i) => {
    const main = p.isCapital || i === 0;
    // livelli alti solo nei centri principali: il resto del territorio va sviluppato
    set(p.id, 'army_base', main ? (tier === 1 ? 4 : tier === 2 ? 3 : tier === 3 ? 2 : 1) : strong && p.cityTier >= 2 ? 2 : 1);
    if (p.cityTier >= 2 || main) set(p.id, 'industry', main ? clamp(4 - tier, 1, 3) : tier <= 2 && p.cityTier === 3 ? 2 : 1);
    if (p.cityTier === 3 && tier <= 3) set(p.id, 'infrastructure', tier === 1 ? 2 : 1);
    set(p.id, 'recruiting_office', main && tier <= 3 ? (tier === 3 ? 1 : 2) : 1); // la fanteria si addestra in ogni città
    if (p.hasAirport && tier <= 4 && (air < [0, 14, 6, 3, 1][tier]!)) { set(p.id, 'air_base', air === 0 ? clamp(5 - tier, 1, 4) : strong && air < 4 ? 2 : 1); air++; }
    if (p.portNode !== undefined && naval < [0, 8, 4, 2, 1, 1][tier]!) { set(p.id, 'naval_base', naval === 0 ? clamp(5 - tier, 1, 4) : strong && naval < 3 ? 2 : 1); naval++; }
    if (main && tier <= 3) { set(p.id, 'hospital', 1); set(p.id, 'research_lab', tier === 1 ? 2 : 1); }
    if (tier === 1 && i > 0 && i < 4) set(p.id, 'research_lab', 1);
    // città secondarie: distretti militari nelle grandi, caserme e officine nelle metropoli
    for (const id of p.cityIds.slice(1)) {
      const c = ctx.world.city(id), b = s.cities[id]!.buildings;
      if (c.tier >= 2) b.recruiting_office = 1;
      if (c.tier === 3 && tier <= 3) b.army_base = 1;
    }
  });
  // chi ha portaerei di partenza deve avere un cantiere in grado di mantenerle
  if (PROGRAMS.carrier!.includes(n)) {
    const port = cities.find((p) => buildingLevel(ctx, p.id, 'naval_base'));
    if (port) set(port.id, 'naval_base', Math.max(3, UNITS.carrier.requires.naval_base ?? 1));
  }
}
function initRelations(ctx: Ctx): void {
  const s = ctx.state, known = (n: string) => !!s.nations[n];
  for (const b of BLOCS) {
    const m = b.members.filter(known);
    for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) {
      const r = editRelation(s, m[i]!, m[j]!);
      r.opinion += b.opinion;
      for (const t of b.treaties) if (!r.treaties.includes(t)) r.treaties.push(t);
    }
  }
  for (const [a, b, op, treaties] of PAIRS) if (known(a) && known(b)) {
    const r = editRelation(s, a, b);
    r.opinion += op;
    // tra rivali dichiarati i patti di blocco non reggono, salvo quello di non aggressione tra alleati formali
    for (const t of treaties ?? []) if (!r.treaties.includes(t)) r.treaties.push(t);
  }
  // vicini: una lieve cordialità o diffidenza, che varia da partita a partita
  for (const p of ctx.world.data.provinces) for (const q of p.adjacent) {
    const o = ctx.world.province(q).nationId;
    if (o > p.nationId && !s.relations[`${p.nationId}|${o}`]) editRelation(s, p.nationId, o).opinion = Math.round(-12 + ctx.rng() * 34);
  }
  for (const k in s.relations) { const r = s.relations[k]!; r.opinion = clamp(Math.round(r.opinion), -100, 90); }
}
export function initWorld(ctx: Ctx): void {
  const s = ctx.state;
  for (const st of ctx.world.data.nations) {
    const nat = s.nations[st.id]!;
    nat.personality = personalityOf(st, ctx.rng());
    aiMemory(s, st.id);
    initTechs(ctx, st.id, st.tier);
    initBuildings(ctx, st.id, st.tier);
  }
  initRelations(ctx);
  for (const id in s.provinces) {
    const p = ctx.world.province(id);
    s.provinces[id]!.morale = Math.round((p.isCapital ? 82 : 75) + (ctx.rng() - 0.5) * 8);
  }
  for (const n in s.nations) { refreshModifiers(ctx, n); refreshCapacity(ctx, n); }
  initMarket(ctx);
  refreshBudgets(ctx);
  for (const n in s.nations) {
    const nat = s.nations[n]!, ps = ownedProvinces(s, n);
    nat.morale = ps.length ? ps.reduce((a, id) => a + s.provinces[id]!.morale, 0) / ps.length : 0;
    // scorte: circa quattro giorni di produzione, con un minimo per avviare subito qualcosa
    const boost = nat.human ? (s.settings.difficulty === 'easy' ? 1.5 : s.settings.difficulty === 'hard' ? 0.85 : 1) : 1;
    const base = ps.reduce((a, id) => { const x = potential(ctx.world, id); for (const k of Object.keys(a) as (keyof typeof a)[]) a[k] += x[k]; return a; }, { money: 0, food: 0, oil: 0, materials: 0, electronics: 0, rareEarths: 0, manpower: 0 });
    const floor = { money: 4000, food: 1500, oil: 1200, materials: 2500, electronics: 900, rareEarths: 300, manpower: 1500 };
    for (const k of Object.keys(base) as (keyof typeof base)[]) nat.resources[k] = Math.round(Math.min(nat.capacity[k] * (k === 'food' ? 0.5 : 0.7), Math.max(floor[k], base[k] * 3.5)) * boost);
  }
}
