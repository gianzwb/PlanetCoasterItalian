import type { LngLat, NationId, NodeId, ProvinceId, ResourceId, Terrain } from './ids.ts';

/** Dati statici del mondo, prodotti da tools/world e caricati da motore, server e client. */
export interface WorldData {
  version: number;
  nations: NationStatic[];
  provinces: ProvinceStatic[];
  nav: NavGraph;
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
  cityName: string;
  center: LngLat; // città principale = nodo terrestre
  label: LngLat;
  bbox: [number, number, number, number];
  area: number; // km²
  population: number; // abitanti
  terrain: Terrain; // terreno prevalente
  isCapital: boolean;
  isCity: boolean; // città vera (produce unità) o provincia rurale
  cityTier: 0 | 1 | 2 | 3; // 0 rurale … 3 metropoli
  coastal: boolean;
  resource: ResourceId; // risorsa prodotta in prevalenza
  victoryPoints: number;
  adjacent: ProvinceId[]; // confinanti via terra
  landNode: NodeId;
  portNode?: NodeId; // solo se ha un porto
  hasAirport: boolean; // aeroporto civile reale
  strategic?: string; // es. "Canale di Suez"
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
