/** Identificatori condivisi. Ogni id è una stringa stabile e serializzabile. */
export type NationId = string; // ISO 3166-1 alpha-3, es. "ITA"
export type ProvinceId = string; // "<NAZIONE>-<nn>", es. "ITA-03"
export type CityId = string; // "<PROVINCIA>-c<n>", es. "ITA-03-c1"
export type ArmyId = string;
export type BattleId = string;
export type NodeId = number; // indice in NavGraph.nodes
export type EdgeId = number; // indice in NavGraph.edges
export type LngLat = [number, number];

export const RESOURCE_IDS = ['money', 'food', 'oil', 'materials', 'electronics', 'rareEarths', 'manpower'] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];
export type ResourceBundle = Partial<Record<ResourceId, number>>;
export type Resources = Record<ResourceId, number>;
/** Risorse scambiabili in borsa (tutte tranne denaro e manodopera). */
export const TRADABLE_IDS = ['food', 'oil', 'materials', 'electronics', 'rareEarths'] as const;
export type TradableId = (typeof TRADABLE_IDS)[number];

export const TERRAINS = ['plains', 'forest', 'hills', 'mountains', 'desert', 'jungle', 'tundra', 'urban', 'swamp'] as const;
export type Terrain = (typeof TERRAINS)[number];

export const UNIT_TYPE_IDS = [
  // fanteria
  'infantry', 'mech_infantry', 'naval_infantry', 'airborne_infantry', 'special_forces',
  // corazzati
  'recon_vehicle', 'ifv', 'mbt', 'tank_destroyer',
  // supporto
  'towed_artillery', 'sp_artillery', 'mlrs', 'spaag', 'sam', 'mobile_radar',
  // elicotteri
  'attack_heli', 'gunship_heli', 'asw_heli',
  // aerei
  'fighter', 'multirole', 'stealth_fighter', 'attack_aircraft', 'maritime_patrol',
  'strategic_bomber', 'stealth_bomber', 'awacs', 'recon_drone', 'combat_drone',
  // marina
  'corvette', 'frigate', 'destroyer', 'cruiser', 'attack_submarine', 'missile_submarine', 'carrier', 'transport_ship',
] as const;
export type UnitTypeId = (typeof UNIT_TYPE_IDS)[number];

export const BUILDING_IDS = [
  'industry', 'infrastructure', 'recruiting_office', 'army_base', 'air_base', 'naval_base', 'bunker', 'hospital', 'research_lab',
] as const;
export type BuildingId = (typeof BUILDING_IDS)[number];

/** Ricerche: `unit:<tipo>:<livello>` per le unità, `eco:<nome>:<livello>` per l'economia. */
export type TechId = string;
export const unitTechId = (type: UnitTypeId, level: number): TechId => `unit:${type}:${level}`;
