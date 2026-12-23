import type { BuildingId, ResourceBundle, TechId, UnitTypeId } from './ids.ts';

export type Domain = 'land' | 'air' | 'sea';
export type UnitCategory = 'infantry' | 'armor' | 'support' | 'helicopter' | 'aircraft' | 'drone' | 'ship' | 'submarine';
/** Classe del bersaglio, per attacco/difesa. */
export const TARGET_CLASSES = ['soft', 'armor', 'heli', 'plane', 'ship', 'sub', 'building'] as const;
export type TargetClass = (typeof TARGET_CLASSES)[number];
export type Doctrine = 'western' | 'european' | 'eastern';

/** Scheda di volo. Velocità in km/h, plausibili per i modelli rappresentati. */
export interface AirSpec {
  cruise: number; // velocità di crociera con carico: quella normale di trasferimento (= UnitLevelStats.speed)
  max: number; // velocità massima, usata solo per brevi tratti (intercettazione, fuga) a consumo maggiorato
  /** Percorrenza totale con il pieno a velocità di crociera, km. Il raggio operativo è `autonomy`. */
  rangeKm: number;
  oilPerHour: number; // petrolio per unità e ora di volo, prelevato al rifornimento
  refuelMinutes: number; // da serbatoio vuoto
  prepMinutes: number; // preparazione prima del decollo
  turnRadiusKm: number; // raggio di virata alla scala della mappa
}

export interface UnitLevelStats {
  level: number; // da 1
  /** Mezzo reale di riferimento per dottrina, es. { western: 'M1A1 Abrams', … } */
  model: Record<Doctrine, string>;
  hp: number; // per singola unità
  attack: Partial<Record<TargetClass, number>>; // danno per ora di combattimento quando attacca
  defense: Partial<Record<TargetClass, number>>; // danno per ora quando è attaccata
  speed: number; // km/h su strada/pianura, in volo, in mare
  range: number; // km, raggio di tiro (0 = contatto)
  sight: number; // km, avvistamento visivo
  radar: number; // km, 0 = nessun radar
  /** Aerei/elicotteri: raggio operativo in km. Terra/mare: autonomia dichiarata in km. */
  autonomy: number;
  air?: AirSpec; // solo aerei, elicotteri e droni
  stealth: boolean; // visibile solo da chi ha detection adeguata
  detectsStealth: boolean;
}

export interface UnitTypeDef {
  id: UnitTypeId;
  name: string;
  category: UnitCategory;
  domain: Domain;
  targetClass: TargetClass;
  description: string;
  cost: ResourceBundle; // livello 1; il costo cresce per livello (vedi unitCost)
  upkeep: ResourceBundle; // al giorno
  buildHours: number;
  requires: Partial<Record<BuildingId, number>>; // edifici minimi nella città che la produce
  coastalOnly?: boolean;
  carrierCapable?: boolean; // può operare da portaerei
  carrierSlots?: number; // solo portaerei
  terrainMod: Partial<Record<string, number>>; // moltiplicatore di forza per Terrain
  levels: UnitLevelStats[]; // almeno 3
}

export interface BuildingDef {
  id: BuildingId;
  name: string;
  description: string;
  maxLevel: number;
  cost: (level: number) => ResourceBundle; // costo per raggiungere `level`
  buildHours: (level: number) => number;
  /** Dove si costruisce: dentro una città oppure nel territorio della provincia (anche rurale). */
  site: 'city' | 'province';
  coastalOnly?: boolean;
  effects: string[]; // testo per livello, per l'interfaccia
}

export type TechBranch = 'infantry' | 'armor' | 'support' | 'air' | 'navy' | 'economy';
export interface TechDef {
  id: TechId;
  name: string;
  branch: TechBranch;
  unit?: { type: UnitTypeId; level: number };
  description: string;
  cost: ResourceBundle;
  hours: number;
  minDay: number; // giorno di gioco minimo
  requires: TechId[];
  /** Effetti economici, es. { oilOutput: 0.1 } */
  effects?: Record<string, number>;
}
