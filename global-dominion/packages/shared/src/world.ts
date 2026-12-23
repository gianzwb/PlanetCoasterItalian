import type { NavGrid } from './navgrid.ts';
import type { CityId, LngLat, NationId, NodeId, ProvinceId, ResourceId, Terrain } from './ids.ts';

/**
 * Dati statici del mondo, prodotti da tools/world. `world.json` contiene tutto tranne `grid`, che sta in `navgrid.json`:
 * motore, server e test li uniscono con `loadWorld()` (navgrid.ts). Il client grafico può farne a meno.
 */
export interface WorldData {
  version: number;
  nations: NationStatic[];
  provinces: ProvinceStatic[];
  /** Centri urbani: entità distinte dalle province, da zero a più per provincia. */
  cities: CityStatic[];
  nav: NavGraph;
  grid?: NavGrid;
}

export type Continent = 'europe' | 'asia' | 'africa' | 'north_america' | 'south_america' | 'oceania';
/** 1 = superpotenza … 5 = micro-stato. */
export type NationTier = 1 | 2 | 3 | 4 | 5;

export interface NationStatic {
  id: NationId;
  iso2: string; // minuscolo, per la bandiera
  name: string; // italiano
  nameEn: string;
  color: string; // colore politico sulla mappa, #rrggbb
  continent: Continent;
  tier: NationTier;
  population: number; // abitanti
  gdp: number; // milioni USD
  capitalProvinceId: ProvinceId;
  provinceIds: ProvinceId[];
  center: LngLat; // punto per etichetta/inquadratura
  bbox: [number, number, number, number];
}

export interface ProvinceStatic {
  id: ProvinceId;
  index: number; // posizione in WorldData.provinces = feature id nel GeoJSON
  nationId: NationId; // proprietario storico
  name: string;
  /** Città della provincia, la principale per prima. Vuoto = provincia rurale. */
  cityIds: CityId[];
  /** Località del centro amministrativo: la città principale o, nelle province rurali, un paese. */
  cityName: string;
  center: LngLat; // centro amministrativo = nodo terrestre = punto da occupare per conquistare la provincia
  label: LngLat;
  bbox: [number, number, number, number];
  area: number; // km²
  population: number; // abitanti, città comprese
  terrain: Terrain; // terreno prevalente
  isCapital: boolean;
  isCity: boolean; // ha almeno una città (= cityIds.length > 0)
  cityTier: 0 | 1 | 2 | 3; // rango della città principale, 0 = provincia rurale
  coastal: boolean;
  resource: ResourceId; // risorsa prodotta in prevalenza
  victoryPoints: number;
  adjacent: ProvinceId[]; // confinanti via terra
  landNode: NodeId;
  portNode?: NodeId; // solo se ha un porto
  hasAirport: boolean; // aeroporto civile reale
  strategic?: string; // es. "Canale di Suez"
}

/** Città: centro urbano dentro una provincia. Produce unità e ospita gli edifici urbani; segue il proprietario della provincia. */
export interface CityStatic {
  id: CityId;
  index: number; // posizione in WorldData.cities = feature id dell'area urbana in geo/cities
  provinceId: ProvinceId;
  name: string;
  pos: LngLat;
  population: number; // abitanti dell'area urbana
  tier: 1 | 2 | 3; // 1 cittadina, 2 grande città, 3 metropoli
  isCapital: boolean; // capitale nazionale
  isMain: boolean; // centro amministrativo della provincia
  coastal: boolean;
  areaKm2: number; // estensione urbana
  victoryPoints: number; // importanza strategica (già compresa nei punti della provincia)
}

export type NavMode = 'land' | 'sea' | 'port'; // port = tratto città⇄porto (imbarco)
export interface NavNode {
  id: NodeId;
  pos: LngLat;
  kind: 'land' | 'sea' | 'port';
  provinceId?: ProvinceId;
}
export interface NavEdge {
  id: number;
  a: NodeId;
  b: NodeId;
  mode: NavMode;
  km: number;
  terrain: Terrain; // prevalente (ignorato in mare)
  road: 0 | 1 | 2; // 0 nessuna, 1 secondaria, 2 principale
  geom: LngLat[]; // da a verso b, estremi inclusi; nessun salto di antimeridiano > 180°
}
export interface NavGraph {
  nodes: NavNode[];
  edges: NavEdge[];
}
