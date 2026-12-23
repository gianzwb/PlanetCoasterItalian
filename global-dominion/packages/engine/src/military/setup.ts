// Forze iniziali: dimensionate sul bilancio reale della nazione, disposte in basi, porti e confini.
import { UNITS, type NationId, type ProvinceId, type ResourceBundle, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { buildingLevel, getRelation, unitLevel } from '../core/helpers.ts';
import { createArmy, hasAirfield, makeStack, type ArmyX } from './armies.ts';
import { carrierRoom } from './air.ts';

type Mix = [UnitTypeId, number][];
interface Formation { at: 'capital' | 'city' | 'border' | 'port' | 'air' | 'carrier'; mix: Mix; minTier?: number; repeat?: boolean }
/** Ordine di priorità: si scorre l'elenco finché c'è bilancio; poi si ripetono le formazioni di linea. */
const PLAN: Formation[] = [
  { at: 'capital', mix: [['infantry', 4], ['spaag', 1]] },
  { at: 'border', mix: [['mbt', 3], ['ifv', 2], ['spaag', 1]], repeat: true },
  { at: 'air', mix: [['multirole', 3]], repeat: true },
  { at: 'port', mix: [['carrier', 1], ['destroyer', 2], ['frigate', 1]], minTier: 2 },
  { at: 'carrier', mix: [['multirole', 4]], minTier: 2 },
  { at: 'port', mix: [['destroyer', 1], ['frigate', 2]], repeat: true },
  { at: 'border', mix: [['infantry', 4], ['towed_artillery', 2], ['recon_vehicle', 1]], repeat: true },
  { at: 'capital', mix: [['sam', 2], ['mobile_radar', 1]] },
  { at: 'air', mix: [['fighter', 3]], repeat: true },
  { at: 'border', mix: [['mech_infantry', 3], ['ifv', 1], ['sp_artillery', 2]], repeat: true },
  { at: 'port', mix: [['attack_submarine', 2]], repeat: true },
  { at: 'air', mix: [['attack_heli', 3]] },
  { at: 'air', mix: [['strategic_bomber', 2]], minTier: 1 },
  { at: 'port', mix: [['corvette', 2]], repeat: true },
  { at: 'air', mix: [['awacs', 1]] },
  { at: 'port', mix: [['missile_submarine', 1]] },
  { at: 'air', mix: [['attack_aircraft', 3]], repeat: true },
  { at: 'city', mix: [['naval_infantry', 3]] },
  { at: 'port', mix: [['transport_ship', 1]] },
  { at: 'air', mix: [['stealth_fighter', 2]] },
  { at: 'air', mix: [['maritime_patrol', 2]] },
  { at: 'city', mix: [['special_forces', 1]] },
  { at: 'air', mix: [['stealth_bomber', 1]], minTier: 1 },
  { at: 'port', mix: [['cruiser', 1], ['destroyer', 1], ['frigate', 1]], minTier: 2 },
  { at: 'border', mix: [['tank_destroyer', 3], ['infantry', 2]] },
  { at: 'air', mix: [['gunship_heli', 2]] },
  { at: 'air', mix: [['asw_heli', 2]] },
  { at: 'air', mix: [['combat_drone', 2]] },
  { at: 'border', mix: [['mlrs', 2], ['infantry', 2]] },
  { at: 'air', mix: [['recon_drone', 1]] },
  { at: 'city', mix: [['airborne_infantry', 2]] },
];
const FALLBACK: Partial<Record<UnitTypeId, UnitTypeId>> = {
  mbt: 'ifv', ifv: 'recon_vehicle', mech_infantry: 'infantry', sp_artillery: 'towed_artillery', destroyer: 'frigate', frigate: 'corvette', fighter: 'multirole',
};
const MAX_ARMIES = [0, 78, 44, 24, 12, 5];

export function deployInitialForces(ctx: Ctx): void {
  for (const st of ctx.world.data.nations) if (ctx.state.nations[st.id]!.alive) deploy(ctx, st.id, st.tier);
}
function deploy(ctx: Ctx, n: NationId, tier: number): void {
  const s = ctx.state, st = ctx.world.nation(n), nat = s.nations[n]!, provs = st.provinceIds.map((id) => ctx.world.province(id));
  if (!provs.length) return;
  const level = (t: UnitTypeId): UnitTypeId | null => (unitLevel(s, n, t) > 0 ? t : FALLBACK[t] ? level(FALLBACK[t]!) : null);
  const inc = nat.income, small = tier >= 5;
  // il mantenimento iniziale deve restare sostenibile; chi ha molti uomini e poco denaro mobilita di più
  const cap = { money: Math.max(small ? 200 : 380, Math.min(inc.money * 0.7, inc.money * 0.45 + inc.manpower * 0.12)), oil: Math.max(40, inc.oil * 0.75 + nat.resources.oil / 60), food: Math.max(80, inc.food * 0.7) };
  const used = { money: 0, oil: 0, food: 0 };
  const fits = (mix: Mix): boolean => {
    let m = 0, o = 0, f = 0;
    for (const [t, k] of mix) { const u: ResourceBundle = UNITS[t].upkeep; m += (u.money ?? 0) * k; o += (u.oil ?? 0) * k; f += (u.food ?? 0) * k; }
    if (used.money + m > cap.money || used.oil + o > cap.oil || used.food + f > cap.food) return false;
    used.money += m; used.oil += o; used.food += f;
    return true;
  };
  const cities = provs.filter((p) => p.isCity).sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.cityTier - a.cityTier || b.population - a.population);
  const capital = provs.find((p) => p.id === nat.capitalProvinceId) ?? cities[0] ?? provs[0]!;
  // confini: prima quelli con i vicini meno amichevoli
  const threat = (id: ProvinceId): number => {
    let w = Infinity;
    for (const q of ctx.world.province(id).adjacent) { const o = ctx.world.province(q).nationId; if (o !== n) w = Math.min(w, getRelation(s, n, o).opinion); }
    return w;
  };
  let border = provs.map((p) => ({ p, w: threat(p.id) })).filter((x) => x.w < Infinity).sort((a, b) => a.w - b.w || Number(b.p.isCity) - Number(a.p.isCity)).map((x) => x.p);
  if (!border.length) border = cities.length ? cities : [capital];
  const lvl = (id: ProvinceId, b: 'air_base' | 'naval_base') => buildingLevel(ctx, id, b);
  const air = provs.filter((p) => hasAirfield(ctx, p.id)).sort((a, b) => lvl(b.id, 'air_base') - lvl(a.id, 'air_base') || b.population - a.population);
  const ports = provs.filter((p) => p.portNode !== undefined).sort((a, b) => lvl(b.id, 'naval_base') - lvl(a.id, 'naval_base') || b.population - a.population);
  const turn = { capital: 0, city: 1, border: 0, port: 0, air: 0, carrier: 0 };
  let made = 0;
  const max = MAX_ARMIES[tier]!;
  const place = (f: Formation): boolean => {
    if (made >= max || (f.minTier !== undefined && tier > f.minTier && !f.mix.some(([t]) => t === 'carrier') && f.at !== 'carrier')) return false;
    const counts = new Map<UnitTypeId, number>();
    for (const [t, k] of f.mix) { const r = level(t); if (r) counts.set(r, (counts.get(r) ?? 0) + k); }
    if (f.mix[0]![0] === 'carrier') { // un gruppo portaerei non deve prosciugare il carburante di tutte le altre armi
      let oil = 0;
      for (const [t, k] of f.mix) oil += (UNITS[t].upkeep.oil ?? 0) * k;
      if (!counts.has('carrier') || oil > cap.oil * 0.25) return false;
    }
    if (!counts.size) return false;
    const mix = [...counts].map(([t, k]): [UnitTypeId, number] => [t, small ? Math.ceil(k / 2) : k]);
    const stacks = () => mix.map(([t, k]) => makeStack(ctx, t, unitLevel(s, n, t), k));
    if (f.at === 'carrier') {
      const c = Object.values(s.armies).find((a) => a.owner === n && a.units.some((u) => u.type === 'carrier'));
      if (!c || !fits(mix)) return false;
      const probe = { units: mix.map(([type, count]) => ({ id: '', type, level: 1, count, hp: 1 })), owner: n } as ArmyX;
      if (!carrierRoom(ctx, c, probe)) return false;
      createArmy(ctx, n, stacks(), { node: null, pos: c.pos, provinceId: null }, { base: { carrierId: c.id } });
    } else if (f.at === 'air') {
      if (!air.length || !fits(mix)) return false;
      const p = air[turn.air++ % Math.min(air.length, 12)]!;
      createArmy(ctx, n, stacks(), { node: p.landNode, pos: p.center, provinceId: p.id }, { base: { provinceId: p.id } });
    } else if (f.at === 'port') {
      if (!ports.length || !fits(mix)) return false;
      const p = ports[turn.port++ % Math.min(ports.length, 8)]!;
      createArmy(ctx, n, stacks(), { node: p.portNode!, pos: ctx.world.nodes[p.portNode!]!.pos, provinceId: p.id });
    } else {
      if (!fits(mix)) return false;
      const list = f.at === 'capital' ? [capital] : f.at === 'city' ? (cities.length ? cities : [capital]) : border;
      const p = list[turn[f.at]++ % list.length]!;
      createArmy(ctx, n, stacks(), { node: p.landNode, pos: p.center, provinceId: p.id });
    }
    made++;
    return true;
  };
  place(PLAN[0]!);
  // presidi leggeri nelle città principali
  const garrisons = Math.min(cities.length - 1, [0, 22, 12, 7, 4, 1][tier]!);
  for (let i = 1; i <= garrisons; i++) { const c = turn.city; turn.city = i; if (!place({ at: 'city', mix: [['infantry', 2]] })) break; turn.city = c; }
  for (const f of PLAN.slice(1)) place(f);
  for (let round = 0; round < 6 && made < max; round++) {
    let any = false;
    for (const f of PLAN) if (f.repeat && place(f)) any = true;
    if (!any) break;
  }
  // il bilancio residuo diventa difesa territoriale: fanteria senza consumi di carburante
  const militia = () => place({ at: 'city', mix: [['infantry', 3]] });
  for (let i = 0; i < cities.length * 2; i++) if (!militia()) break;
}
