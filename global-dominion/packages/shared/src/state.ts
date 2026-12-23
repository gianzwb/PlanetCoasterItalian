import type {
  ArmyId, BattleId, BuildingId, CityId, EdgeId, LngLat, NationId, NodeId, ProvinceId, ResourceBundle, Resources, TechId, TradableId, UnitTypeId,
} from './ids.ts';
import type { Doctrine, Domain } from './catalogTypes.ts';

/** Stato completo della partita: JSON puro, nessuna classe, nessun riferimento circolare. */
export interface GameState {
  schema: number;
  seed: number;
  rng: number; // stato del generatore: usare solo ctx.rng()
  tick: number;
  startDate: number;
  settings: GameSettings;
  playerNationId: NationId; // giocatore umano (single player). In multiplayer: vedi humanNations
  humanNations: NationId[];
  nations: Record<NationId, NationState>;
  provinces: Record<ProvinceId, ProvinceState>;
  cities: Record<CityId, CityState>;
  armies: Record<ArmyId, Army>;
  /** Rotte salvate dai giocatori umani, riutilizzabili da qualunque armata. */
  savedRoutes: Record<string, SavedRoute>;
  /** Conoscenza delle nazioni umane: ultimi avvistamenti e province osservate. */
  intel: Record<NationId, NationIntel>;
  battles: Record<BattleId, Battle>;
  market: MarketState;
  relations: Record<string, Relation>; // chiave: relationKey(a, b)
  coalitions: Record<string, Coalition>;
  proposals: Record<string, Proposal>;
  tradeDeals: Record<string, TradeDeal>;
  messages: DiploMessage[];
  news: NewsIssue[];
  events: GameEvent[]; // ultimi eventi (coda limitata)
  ai: Record<NationId, Record<string, unknown>>; // memoria IA, libera per modulo
  outcome: GameOutcome | null;
  nextId: number;
}

export type Difficulty = 'easy' | 'normal' | 'hard';
export interface GameSettings {
  difficulty: Difficulty;
  /** Punti vittoria per vincere da soli (le coalizioni: ×1.3). */
  victoryGoal: number;
}
export interface GameOutcome { kind: 'victory' | 'defeat'; winners: NationId[]; tick: number; reason: string }

export interface NationState {
  id: NationId;
  alive: boolean;
  human: boolean;
  doctrine: Doctrine;
  personality: 'aggressive' | 'balanced' | 'defensive' | 'trader';
  capitalProvinceId: ProvinceId;
  resources: Resources;
  /** Calcolati dal sistema economico, al giorno. */
  income: Resources;
  expenses: Resources;
  capacity: Resources; // tetto di stoccaggio
  techs: TechId[];
  research: ResearchJob[]; // max researchSlots
  researchSlots: number;
  modifiers: Record<string, number>; // somma degli effetti tecnologici
  victoryPoints: number;
  morale: number; // 0-100, media
  shortages: (keyof Resources)[];
  stats: { unitsLost: number; unitsKilled: number; provincesCaptured: number; provincesLost: number };
}
export interface ResearchJob { techId: TechId; startTick: number; endTick: number }

export interface ProvinceState {
  id: ProvinceId;
  owner: NationId;
  morale: number; // 0-100
  buildings: Partial<Record<BuildingId, number>>;
  buildingDamage: number; // 0-1
  /** Cantiere nel territorio (edifici con site 'province'); quelli urbani sono nella città. */
  construction: Construction | null;
  capturedTick: number; // -1 se mai conquistata
}
export interface Construction { building: BuildingId; level: number; startTick: number; endTick: number }
/** Città. Il proprietario è quello della provincia: `provinces[city.provinceId].owner`. */
export interface CityState {
  id: CityId;
  provinceId: ProvinceId;
  buildings: Partial<Record<BuildingId, number>>;
  damage: number; // 0-1, danni agli edifici urbani
  construction: Construction | null;
  production: { unit: UnitTypeId; level: number; startTick: number; endTick: number } | null;
  /** Coda di produzione dopo quella attiva. Le risorse si pagano all'avvio. */
  queue: UnitTypeId[];
}

export interface UnitStack {
  id: string;
  type: UnitTypeId;
  level: number;
  count: number;
  hp: number; // totale: 0 … count * hpMax
}

export type ArmyOrder =
  | { kind: 'idle' }
  | { kind: 'move' } // raggiunge la destinazione; entra in province nemiche e le conquista
  | { kind: 'attackArmy'; targetId: ArmyId }
  | { kind: 'attackProvince'; provinceId: ProvinceId }
  | { kind: 'defend'; since: number } // trincerata: la difesa cresce col tempo da `since` (tick)
  | { kind: 'join'; targetId: ArmyId } // raggiunge un'altra armata e vi si unisce
  | { kind: 'retreat' } // ripiega verso una posizione amica
  | { kind: 'patrol'; center: LngLat; radiusKm: number }
  | { kind: 'strike'; targetId?: ArmyId; provinceId?: ProvinceId } // sortita aerea
  | { kind: 'return' };
export type Stance = 'hold' | 'return_fire' | 'fire_at_will' | 'aggressive';

export interface MovementLeg {
  to: NodeId | null; // null = punto libero
  edge: EdgeId | null;
  mode: 'land' | 'sea' | 'port' | 'air';
  points: LngLat[];
  km: number;
  speed: number; // km/h medi effettivi su questo tratto
  /** Velocità di ogni segmento di `points` (lunghezza points.length - 1) quando varia: terreno, decollo, virate. */
  speeds?: number[];
}
export interface Movement {
  legs: MovementLeg[]; // legs[0] è il tratto in corso
  progressKm: number; // percorsi sul tratto in corso
  arrivalTick: number;
  destination: { provinceId?: ProvinceId; pos: LngLat };
}

export interface RoutePoint { pos: LngLat; cityId?: CityId; label?: string }
/** Rotta a tappe assegnata a un'armata: il motore la segue da solo e ricalcola i percorsi quando serve. */
export interface ArmyRoute {
  name?: string;
  points: RoutePoint[];
  next: number; // indice della prossima tappa
  loop: boolean;
  /** blocked: nessun percorso o serve una decisione (`reason`); il motore ritenta ogni ora. */
  status: 'active' | 'paused' | 'blocked';
  reason?: string;
}
export interface SavedRoute { id: string; owner: NationId; name: string; points: RoutePoint[]; loop: boolean }

export type AirPhase = 'ready' | 'refuelling' | 'preparing' | 'takeoff' | 'cruise' | 'station' | 'approach' | 'landing';
export interface AirState {
  phase: AirPhase;
  fuel: number; // 0-1, comanda il velivolo con meno autonomia
  /** Tick di fine della fase a terra (rifornimento o preparazione); 0 se non applicabile. */
  readyTick: number;
}

export interface Sighting { armyId: ArmyId; owner: NationId; domain: Domain; leadUnit: UnitTypeId | null; size: number; pos: LngLat; heading: number; tick: number }
export interface NationIntel {
  sightings: Record<ArmyId, Sighting>;
  /** Ultimo tick in cui la provincia è stata osservata. Assente = mai: territorio sconosciuto. */
  seen: Record<ProvinceId, number>;
}

export interface Army {
  id: ArmyId;
  owner: NationId;
  name: string;
  domain: Domain;
  units: UnitStack[];
  pos: LngLat;
  heading: number; // gradi, 0 = nord, orario
  node: NodeId | null; // nodo se ferma
  provinceId: ProvinceId | null; // provincia in cui si trova
  movement: Movement | null;
  order: ArmyOrder;
  route: ArmyRoute | null;
  /** Solo aviazione. */
  air: AirState | null;
  stance: Stance;
  embarked: boolean; // truppe di terra su trasporti
  /** Aerei: base (provincia o portaerei). */
  base: { provinceId?: ProvinceId; carrierId?: ArmyId } | null;
  airborne: boolean;
  battleId: BattleId | null;
  nextFireTick: number; // artiglieria/missili
}

export interface Battle {
  id: BattleId;
  pos: LngLat;
  provinceId: ProvinceId | null;
  attackers: ArmyId[];
  defenders: ArmyId[];
  startTick: number;
  nextRoundTick: number;
  ranged: boolean;
}

export interface MarketState {
  prices: Record<TradableId, number>; // denaro per unità
  history: Record<TradableId, number[]>; // un punto al giorno, max 30
  stock: Record<TradableId, number>;
}

export type TreatyType = 'nonAggression' | 'rightOfWay' | 'intelSharing' | 'tradeAgreement';
export interface Relation {
  war: boolean;
  treaties: TreatyType[];
  opinion: number; // -100 … 100
  sinceTick: number;
}
export interface Coalition { id: string; name: string; leader: NationId; members: NationId[]; color: string }
export interface Proposal {
  id: string;
  from: NationId;
  to: NationId;
  kind: 'treaty' | 'peace' | 'coalition' | 'trade';
  treaty?: TreatyType;
  coalitionId?: string;
  trade?: TradeTerms;
  message: string;
  tick: number;
  expiresTick: number;
}
export interface TradeTerms { give: ResourceBundle; get: ResourceBundle; days: number } // al giorno, dal punto di vista di `from`
export interface TradeDeal { id: string; a: NationId; b: NationId; terms: TradeTerms; endTick: number }
export interface DiploMessage { id: string; from: NationId; to: NationId; tick: number; text: string; read: boolean }

export interface NewsIssue { day: number; headline: string; articles: NewsArticle[] }
export interface NewsArticle {
  category: 'war' | 'diplomacy' | 'economy' | 'science' | 'world';
  title: string;
  body: string;
  nations: NationId[];
  provinceId?: ProvinceId;
}

export type GameEventType =
  | 'warDeclared' | 'peaceSigned' | 'treatySigned' | 'treatyBroken' | 'proposalReceived' | 'messageReceived'
  | 'coalitionFormed' | 'coalitionJoined' | 'coalitionLeft'
  | 'provinceCaptured' | 'provinceLost' | 'nationDefeated' | 'uprising'
  | 'battleStarted' | 'battleEnded' | 'armyDestroyed' | 'armyArrived' | 'airStrike' | 'artilleryFired' | 'enemySpotted'
  | 'unitProduced' | 'buildingCompleted' | 'researchCompleted' | 'marketTrade' | 'shortage'
  | 'randomEvent' | 'newspaper' | 'gameOver';
export interface GameEvent {
  id: number;
  tick: number;
  type: GameEventType;
  /** Nazioni che devono ricevere la notifica. Vuoto = evento pubblico mondiale. */
  audience: NationId[];
  severity: 'info' | 'good' | 'warning' | 'danger';
  title: string; // italiano, pronto per l'interfaccia
  body?: string;
  pos?: LngLat;
  provinceId?: ProvinceId;
  armyId?: ArmyId;
  data?: Record<string, string | number | boolean>;
}

export const relationKey = (a: NationId, b: NationId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
