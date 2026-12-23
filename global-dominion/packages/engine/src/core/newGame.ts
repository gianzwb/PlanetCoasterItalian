import {
  DEFAULT_START_DATE, STARTING_TECHS, TRADABLE_IDS, type CityState, type Doctrine, type GameState, type NationState, type NationStatic, type NewGameOptions, type ProvinceState, type TradableId,
} from '@gd/shared';
import type { WorldIndex } from './worldIndex.ts';
import { emptyResources } from './helpers.ts';

export const SCHEMA = 2;
const EASTERN = new Set(['RUS', 'CHN', 'BLR', 'PRK', 'IRN', 'SYR', 'KAZ', 'UZB', 'TKM', 'KGZ', 'TJK', 'ARM', 'AZE', 'MNG', 'VNM', 'LAO', 'CUB', 'VEN', 'NIC', 'IND', 'PAK', 'BGD', 'MMR', 'ETH', 'ERI', 'DZA', 'LBY', 'AGO', 'SDN', 'UKR', 'SRB', 'GEO', 'MDA']);
const doctrineOf = (n: NationStatic): Doctrine => (EASTERN.has(n.id) ? 'eastern' : n.continent === 'europe' || n.continent === 'africa' ? 'european' : 'western');

/** Stato neutro: i sistemi lo completano in init() (risorse, edifici, eserciti, relazioni, prezzi). */
export function createState(world: WorldIndex, o: NewGameOptions): GameState {
  if (!world.nations.has(o.nationId)) throw new Error(`Nazione non valida: ${o.nationId}`);
  const seed = (o.seed ?? 1) >>> 0;
  const nations: Record<string, NationState> = {};
  for (const n of world.data.nations) {
    nations[n.id] = {
      id: n.id, alive: true, human: n.id === o.nationId, doctrine: doctrineOf(n), personality: 'balanced', capitalProvinceId: n.capitalProvinceId,
      resources: emptyResources(), income: emptyResources(), expenses: emptyResources(), capacity: emptyResources(),
      techs: [...STARTING_TECHS], research: [], researchSlots: 2, modifiers: {},
      victoryPoints: n.provinceIds.reduce((s, id) => s + world.province(id).victoryPoints, 0), morale: 75, shortages: [],
      stats: { unitsLost: 0, unitsKilled: 0, provincesCaptured: 0, provincesLost: 0 },
    };
  }
  const provinces: Record<string, ProvinceState> = {};
  let totalVp = 0;
  for (const p of world.data.provinces) {
    totalVp += p.victoryPoints;
    provinces[p.id] = {
      id: p.id, owner: p.nationId, morale: 75, buildings: {}, buildingDamage: 0, construction: null, capturedTick: -1,
    };
  }
  const cities: Record<string, CityState> = {};
  for (const c of world.data.cities) cities[c.id] = { id: c.id, provinceId: c.provinceId, buildings: {}, damage: 0, construction: null, production: null, queue: [] };
  const per = <T,>(f: () => T) => Object.fromEntries(TRADABLE_IDS.map((k) => [k, f()])) as Record<TradableId, T>;
  return {
    schema: SCHEMA, seed, rng: seed || 1, tick: 0, startDate: DEFAULT_START_DATE,
    settings: { difficulty: o.difficulty, victoryGoal: Math.round(totalVp * 0.35) },
    playerNationId: o.nationId, humanNations: [o.nationId], nations, provinces, cities, armies: {}, savedRoutes: {}, intel: { [o.nationId]: { sightings: {}, seen: {} } }, battles: {},
    market: { prices: per(() => 1), history: per(() => []), stock: per(() => 0) },
    relations: {}, coalitions: {}, proposals: {}, tradeDeals: {}, messages: [], news: [], events: [], ai: {}, outcome: null, nextId: 1,
  };
}
