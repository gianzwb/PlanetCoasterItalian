// PROVVISORIO — di competenza dell'agente Backend/Economia: costi, tempi, prerequisiti e ramo economico.
import { UNIT_TYPE_IDS, unitTechId, type TechId } from '../ids.ts';
import type { TechBranch, TechDef, UnitCategory } from '../catalogTypes.ts';
import { UNITS } from './units.ts';
const branchOf: Record<UnitCategory, TechBranch> = {
  infantry: 'infantry', armor: 'armor', support: 'support', helicopter: 'air', aircraft: 'air', drone: 'air', ship: 'navy', submarine: 'navy',
};
const list: TechDef[] = UNIT_TYPE_IDS.flatMap((type) => UNITS[type].levels.map(({ level }) => ({
  id: unitTechId(type, level), name: `${UNITS[type].name} ${level}`, branch: branchOf[UNITS[type].category], unit: { type, level },
  description: UNITS[type].description, cost: { money: 2000 * level, electronics: 400 * level }, hours: 12 * level, minDay: 1 + (level - 1) * 6,
  requires: level > 1 ? [unitTechId(type, level - 1)] : [],
})));
export const TECHS: Record<TechId, TechDef> = Object.fromEntries(list.map((t) => [t.id, t]));
/** Tecnologie note a tutti all'inizio. */
export const STARTING_TECHS: TechId[] = (['infantry', 'recon_vehicle', 'mbt', 'towed_artillery', 'spaag', 'multirole', 'attack_heli', 'corvette', 'frigate', 'transport_ship'] as const).map((t) => unitTechId(t, 1));
