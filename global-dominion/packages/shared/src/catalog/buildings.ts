import type { BuildingId, ResourceBundle } from '../ids.ts';
import type { BuildingDef } from '../catalogTypes.ts';

/**
 * Edifici. Gli effetti economici sono in BUILDING_EFFECTS e letti da packages/engine/src/systems;
 * quelli militari (bunker, ospedale, strade, basi) dal motore militare tramite `province.buildings`.
 */
export const BUILDING_EFFECTS = {
  industryResource: 0.2, // produzione della risorsa principale, per livello
  industryMoney: 0.08,
  infrastructureOutput: 0.07,
  infrastructureBuildSpeed: 0.05,
  recruitingManpower: 0.3,
  recruitingInfantrySpeed: 0.1,
  baseProductionSpeed: 0.12, // per livello oltre il primo
  labResearchSpeed: 0.05, // nazionale, per livello
  labResearchSpeedMax: 0.4,
} as const;
/** Denaro al giorno per livello. */
export const BUILDING_UPKEEP: Record<BuildingId, number> = {
  industry: 30, infrastructure: 15, recruiting_office: 15, army_base: 25, air_base: 35, naval_base: 35, bunker: 10, hospital: 20, research_lab: 50,
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const E = BUILDING_EFFECTS;
const cost = (base: ResourceBundle, growth: number, extra: ResourceBundle = {}) => (level: number): ResourceBundle => {
  const out: ResourceBundle = {};
  for (const [k, v] of Object.entries(base)) out[k as keyof ResourceBundle] = Math.round((v * (1 + growth * (level - 1))) / 50) * 50;
  // `extra` entra dal secondo livello
  if (level > 1) for (const [k, v] of Object.entries(extra)) out[k as keyof ResourceBundle] = (out[k as keyof ResourceBundle] ?? 0) + v * (level - 1);
  return out;
};
const hrs = (first: number, step: number) => (level: number): number => first + step * (level - 1);

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  industry: {
    id: 'industry', name: 'Zona industriale', maxLevel: 5, requiresCity: true,
    description: 'Fabbriche, raffinerie e terminal merci. Aumenta la risorsa prodotta dalla provincia e le entrate fiscali.',
    cost: cost({ money: 2200, materials: 1600 }, 0.7, { electronics: 250 }), buildHours: hrs(18, 8),
    effects: [1, 2, 3, 4, 5].map((l) => `+${pct(E.industryResource * l)} risorsa principale, +${pct(E.industryMoney * l)} entrate`),
  },
  infrastructure: {
    id: 'infrastructure', name: 'Infrastrutture', maxLevel: 3, requiresCity: false,
    description: 'Autostrade, ferrovie e reti elettriche. Le truppe si muovono più in fretta e la provincia rende di più.',
    cost: cost({ money: 1300, materials: 1100 }, 0.8), buildHours: hrs(16, 8),
    effects: [1, 2, 3].map((l) => `+${pct(E.infrastructureOutput * l)} a tutta la produzione, spostamenti su strada più rapidi, cantieri +${pct(E.infrastructureBuildSpeed * l)}`),
  },
  recruiting_office: {
    id: 'recruiting_office', name: 'Ufficio reclutamento', maxLevel: 3, requiresCity: true,
    description: 'Distretti militari e centri di addestramento. Necessario per la fanteria; aumenta la manodopera e accorcia l’addestramento.',
    cost: cost({ money: 1000, materials: 500 }, 0.7), buildHours: hrs(10, 6),
    effects: [1, 2, 3].map((l) => `+${pct(E.recruitingManpower * l)} manodopera, fanteria addestrata +${pct(E.recruitingInfantrySpeed * l)} più in fretta`),
  },
  army_base: {
    id: 'army_base', name: "Base dell'esercito", maxLevel: 5, requiresCity: true,
    description: 'Caserme, officine e depositi. Necessaria per corazzati, artiglieria e unità di supporto.',
    cost: cost({ money: 1500, materials: 1200 }, 0.6, { electronics: 150 }), buildHours: hrs(14, 7),
    effects: ['Sblocca blindati, artiglieria trainata e contraerea', ...[2, 3, 4, 5].map((l) => `Sblocca mezzi più avanzati, produzione terrestre +${pct(E.baseProductionSpeed * (l - 1))}`)],
  },
  air_base: {
    id: 'air_base', name: 'Base aerea', maxLevel: 5, requiresCity: true,
    description: 'Piste, hangar e radar di avvicinamento. Necessaria per produrre e far operare aerei ed elicotteri.',
    cost: cost({ money: 2200, materials: 1500 }, 0.6, { electronics: 300 }), buildHours: hrs(18, 8),
    effects: ['Sblocca elicotteri e caccia leggeri', ...[2, 3, 4, 5].map((l) => `Sblocca velivoli più avanzati, produzione aerea +${pct(E.baseProductionSpeed * (l - 1))}`)],
  },
  naval_base: {
    id: 'naval_base', name: 'Base navale', maxLevel: 5, requiresCity: true, coastalOnly: true,
    description: 'Cantieri, bacini e moli militari. Necessaria per navi e sottomarini.',
    cost: cost({ money: 2300, materials: 1900 }, 0.6, { electronics: 250 }), buildHours: hrs(20, 8),
    effects: ['Sblocca corvette e trasporti', ...[2, 3, 4, 5].map((l) => `Sblocca navi maggiori, cantieri navali +${pct(E.baseProductionSpeed * (l - 1))}`)],
  },
  bunker: {
    id: 'bunker', name: 'Bunker', maxLevel: 3, requiresCity: false,
    description: 'Fortificazioni e rifugi. Riduce i danni subiti dalle truppe che difendono la provincia.',
    cost: cost({ money: 1000, materials: 1500 }, 0.7), buildHours: hrs(14, 6),
    effects: ['Difesa della provincia migliorata', 'Difesa della provincia nettamente migliorata', 'Difesa della provincia massima'],
  },
  hospital: {
    id: 'hospital', name: 'Ospedale militare', maxLevel: 3, requiresCity: true,
    description: 'Cura le truppe ferme in provincia e sostiene il morale della popolazione.',
    cost: cost({ money: 1400, materials: 700, electronics: 200 }, 0.6), buildHours: hrs(14, 6),
    effects: [1, 2, 3].map((l) => `Recupero delle truppe di livello ${l}, +${l * 2} morale nella provincia`),
  },
  research_lab: {
    id: 'research_lab', name: 'Laboratorio di ricerca', maxLevel: 3, requiresCity: true,
    description: 'Centri di sviluppo militare e università tecniche. Accelera tutte le ricerche della nazione.',
    cost: cost({ money: 2600, materials: 900, electronics: 600 }, 0.7, { rareEarths: 150 }), buildHours: hrs(20, 8),
    effects: [1, 2, 3].map((l) => `Ricerca nazionale +${pct(E.labResearchSpeed * l)} (massimo complessivo ${pct(E.labResearchSpeedMax)})`),
  },
};
