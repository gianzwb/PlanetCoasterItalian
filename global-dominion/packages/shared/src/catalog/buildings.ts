// PROVVISORIO — di competenza dell'agente Backend/Economia: bilanciare e completare, stessa interfaccia.
import { BUILDING_IDS, type BuildingId } from '../ids.ts';
import type { BuildingDef } from '../catalogTypes.ts';
const names: Record<BuildingId, [string, number, boolean]> = {
  industry: ['Zona industriale', 5, true],
  infrastructure: ['Infrastrutture', 3, false],
  recruiting_office: ['Ufficio reclutamento', 3, true],
  army_base: ["Base dell'esercito", 5, true],
  air_base: ['Base aerea', 5, true],
  naval_base: ['Base navale', 5, true],
  bunker: ['Bunker', 3, false],
  hospital: ['Ospedale militare', 3, true],
  research_lab: ['Laboratorio di ricerca', 3, true],
};
export const BUILDINGS = Object.fromEntries(BUILDING_IDS.map((id) => {
  const [name, maxLevel, requiresCity] = names[id];
  const def: BuildingDef = {
    id, name, description: name, maxLevel, requiresCity, coastalOnly: id === 'naval_base',
    cost: (l) => ({ money: 1000 * l, materials: 900 * l }), buildHours: (l) => 12 * l,
    effects: Array.from({ length: maxLevel }, (_, i) => `Livello ${i + 1}`),
  };
  return [id, def];
})) as Record<BuildingId, BuildingDef>;
