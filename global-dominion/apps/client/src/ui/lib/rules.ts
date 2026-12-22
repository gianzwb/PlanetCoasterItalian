// Regole ripetute lato client solo per spiegare in anticipo perché un'azione non è disponibile: il motore resta l'autorità.
import {
  BUILDINGS, BUILDING_EFFECTS as BE, BUILDING_IDS, TECHS, UNITS, tickToDay, unitTechId,
  type BuildingId, type NationState, type ProvinceStatic, type ProvinceView, type TechDef, type UnitTypeId,
} from '@gd/shared';
import { LEVEL } from './format.ts';

export function unitLevelOf(me: NationState | null, t: UnitTypeId): number {
  let l = 0;
  if (me) for (let i = 1; i <= UNITS[t].levels.length; i++) if (me.techs.includes(unitTechId(t, i))) l = i;
  return l;
}
/** Prerequisito mancante, breve; null = producibile (risorse escluse). */
export function produceBlock(me: NationState | null, st: ProvinceStatic, p: ProvinceView, t: UnitTypeId): string | null {
  const u = UNITS[t];
  if ((u.coastalOnly || u.domain === 'sea') && st.portNode === undefined) return 'Serve un porto';
  if (!unitLevelOf(me, t)) return 'Da ricercare';
  for (const b of BUILDING_IDS) { const need = u.requires[b] ?? 0; if ((p.buildings?.[b] ?? 0) < need) return `Serve ${BUILDINGS[b].name.toLowerCase()} ${LEVEL[need]}`; }
  if (st.nationId !== p.owner && p.morale < 30) return 'Popolazione ostile (morale sotto 30%)';
  return null;
}
export function produceHours(me: NationState | null, p: ProvinceView, t: UnitTypeId): number {
  const u = UNITS[t], base = u.domain === 'land' ? 'army_base' : u.domain === 'air' ? 'air_base' : 'naval_base';
  let speed = 1 + (me?.modifiers.productionSpeed ?? 0) + BE.baseProductionSpeed * Math.max(0, (p.buildings?.[base] ?? 0) - 1);
  if (u.category === 'infantry') speed += BE.recruitingInfantrySpeed * (p.buildings?.recruiting_office ?? 0);
  return u.buildHours / speed;
}
export function buildBlock(st: ProvinceStatic, p: ProvinceView, b: BuildingId): string | null {
  const d = BUILDINGS[b];
  if (d.requiresCity && !st.isCity) return 'Solo nelle città';
  if (d.coastalOnly && (!st.coastal || st.portNode === undefined)) return 'Serve un porto';
  if ((p.buildings?.[b] ?? 0) >= d.maxLevel) return 'Livello massimo';
  if (p.construction) return 'Cantiere già in corso';
  return null;
}
export const buildHours = (me: NationState | null, p: ProvinceView, b: BuildingId, level: number): number =>
  BUILDINGS[b].buildHours(level) / (1 + (me?.modifiers.buildSpeed ?? 0) + BE.infrastructureBuildSpeed * (p.buildings?.infrastructure ?? 0));
export const researchSpeed = (me: NationState | null, labs: number): number => Math.max(0.3, 1 + (me?.modifiers.researchSpeed ?? 0) + Math.min(BE.labResearchSpeedMax, labs * BE.labResearchSpeed));

export type TechStatus = 'done' | 'active' | 'ready' | 'day' | 'locked';
export function techStatus(me: NationState, t: TechDef, tick: number): TechStatus {
  if (me.techs.includes(t.id)) return 'done';
  if (me.research.some((r) => r.techId === t.id)) return 'active';
  if (t.requires.some((r) => !me.techs.includes(r))) return 'locked';
  return tickToDay(tick) < t.minDay ? 'day' : 'ready';
}
export const missingTechs = (me: NationState, t: TechDef): string[] => t.requires.filter((r) => !me.techs.includes(r)).map((r) => TECHS[r]?.name ?? r);
