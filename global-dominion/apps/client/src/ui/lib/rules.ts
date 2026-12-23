// Regole ripetute lato client solo per spiegare in anticipo perché un'azione non è disponibile: il motore resta l'autorità.
import {
  BUILDINGS, BUILDING_EFFECTS as BE, BUILDING_IDS, TECHS, UNITS, tickToDay, unitTechId,
  type BuildingId, type CityStatic, type CityView, type NationState, type ProvinceStatic, type ProvinceView, type TechDef, type UnitTypeId,
} from '@gd/shared';
import { LEVEL } from './format.ts';

export function unitLevelOf(me: NationState | null, t: UnitTypeId): number {
  let l = 0;
  if (me) for (let i = 1; i <= UNITS[t].levels.length; i++) if (me.techs.includes(unitTechId(t, i))) l = i;
  return l;
}
/** Porto: solo nella città principale di una provincia portuale. */
export const hasPort = (st: ProvinceStatic | undefined, c: CityStatic): boolean => c.isMain && st?.portNode !== undefined;
/** Prerequisito mancante, breve; null = producibile (risorse escluse). */
export function produceBlock(me: NationState | null, st: ProvinceStatic, p: ProvinceView, city: CityStatic, c: CityView, t: UnitTypeId): string | null {
  const u = UNITS[t];
  if ((u.coastalOnly || u.domain === 'sea') && !hasPort(st, city)) return 'Serve un porto';
  if (!unitLevelOf(me, t)) return 'Da ricercare';
  for (const b of BUILDING_IDS) { const need = u.requires[b] ?? 0; if ((c.buildings[b] ?? 0) < need) return `Serve ${BUILDINGS[b].name.toLowerCase()}\u00a0${LEVEL[need]}`; }
  if (st.nationId !== p.owner && p.morale < 30) return 'Popolazione ostile (morale sotto 30%)';
  return null;
}
export function produceHours(me: NationState | null, c: CityView, t: UnitTypeId): number {
  const u = UNITS[t], base = u.domain === 'land' ? 'army_base' : u.domain === 'air' ? 'air_base' : 'naval_base';
  let speed = 1 + (me?.modifiers.productionSpeed ?? 0) + BE.baseProductionSpeed * Math.max(0, (c.buildings[base] ?? 0) - 1);
  if (u.category === 'infantry') speed += BE.recruitingInfantrySpeed * (c.buildings.recruiting_office ?? 0);
  return u.buildHours / speed;
}
/** Edifici costruibili in una città o nel territorio della provincia. */
export const siteBuildings = (st: ProvinceStatic, city: CityStatic | null): BuildingId[] =>
  BUILDING_IDS.filter((b) => BUILDINGS[b].site === (city ? 'city' : 'province') && !(BUILDINGS[b].coastalOnly && !(city && hasPort(st, city))));
export function buildBlock(works: { buildings?: ProvinceView['buildings']; construction?: ProvinceView['construction'] }, b: BuildingId): string | null {
  if ((works.buildings?.[b] ?? 0) >= BUILDINGS[b].maxLevel) return 'Livello massimo';
  return works.construction ? 'Cantiere già in corso' : null;
}
/** I cantieri, anche urbani, vanno più in fretta con le infrastrutture della provincia. */
export const buildHours = (me: NationState | null, p: ProvinceView, b: BuildingId, level: number): number =>
  BUILDINGS[b].buildHours(level) / (1 + (me?.modifiers.buildSpeed ?? 0) + BE.infrastructureBuildSpeed * (p.buildings?.infrastructure ?? 0));
/** Livello della base aerea: il migliore fra le città della provincia. Un aeroporto civile basta per operare, non per produrre. */
export const airBaseLevel = (st: ProvinceStatic, cities: Record<string, CityView>): number => Math.max(0, ...st.cityIds.map((id) => cities[id]?.buildings.air_base ?? 0));
export const hasAirfield = (st: ProvinceStatic, cities: Record<string, CityView>): boolean => st.hasAirport || airBaseLevel(st, cities) > 0;
export const researchSpeed = (me: NationState | null, labs: number): number => Math.max(0.3, 1 + (me?.modifiers.researchSpeed ?? 0) + Math.min(BE.labResearchSpeedMax, labs * BE.labResearchSpeed));

export type TechStatus = 'done' | 'active' | 'ready' | 'day' | 'locked';
export function techStatus(me: NationState, t: TechDef, tick: number): TechStatus {
  if (me.techs.includes(t.id)) return 'done';
  if (me.research.some((r) => r.techId === t.id)) return 'active';
  if (t.requires.some((r) => !me.techs.includes(r))) return 'locked';
  return tickToDay(tick) < t.minDay ? 'day' : 'ready';
}
export const missingTechs = (me: NationState, t: TechDef): string[] => t.requires.filter((r) => !me.techs.includes(r)).map((r) => TECHS[r]?.name ?? r);
