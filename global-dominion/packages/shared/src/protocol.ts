import type {
  ArmyId, BuildingId, CityId, LngLat, NationId, ProvinceId, ResourceBundle, TechId, TradableId, UnitTypeId,
} from './ids.ts';
import type { Domain } from './catalogTypes.ts';
import type {
  AirState, ArmyOrder, ArmyRoute, Battle, CityState, Coalition, DiploMessage, Difficulty, GameEvent, GameOutcome, GameSettings, GameState, MarketState, NationState,
  NewsIssue, Proposal, ProvinceState, Relation, RoutePoint, SavedRoute, Stance, TradeDeal, TradeTerms, TreatyType, UnitStack,
} from './state.ts';
import type { GameSpeed } from './time.ts';

/* ───────────── Comandi: unico modo di modificare lo stato (giocatore, IA, rete) ───────────── */
/**
 * pos: coordinata esatta, ovunque sia raggiungibile. cityId: la città. provinceId: il centro amministrativo della provincia.
 */
export type MoveTarget = { provinceId: ProvinceId } | { cityId: CityId } | { pos: LngLat } | { armyId: ArmyId };

export type Command =
  // militari (packages/engine/src/military)
  | { type: 'move'; armyIds: ArmyId[]; target: MoveTarget; append?: boolean }
  | { type: 'attack'; armyIds: ArmyId[]; target: MoveTarget }
  | { type: 'patrol'; armyIds: ArmyId[]; pos: LngLat; radiusKm?: number }
  | { type: 'defend'; armyIds: ArmyId[]; target?: MoveTarget } // senza target: si trincera dove si trova
  | { type: 'retreat'; armyIds: ArmyId[] } // truppe e navi: posizione amica sicura più vicina
  // rotte a tappe
  | { type: 'setRoute'; armyIds: ArmyId[]; points: RoutePoint[]; loop?: boolean; name?: string; paused?: boolean } // sostituisce la rotta attuale
  | { type: 'editRoute'; armyId: ArmyId; points: RoutePoint[]; next: number; loop?: boolean } // aggiunge, toglie, sposta, riordina durante la marcia
  | { type: 'routeControl'; armyIds: ArmyId[]; action: 'pause' | 'resume' | 'skip' | 'cancel' }
  | { type: 'saveRoute'; name: string; points: RoutePoint[]; loop: boolean; routeId?: string }
  | { type: 'deleteRoute'; routeId: string }
  | { type: 'stop'; armyIds: ArmyId[] }
  | { type: 'returnToBase'; armyIds: ArmyId[] }
  | { type: 'merge'; armyIds: ArmyId[] } // se lontane, le altre raggiungono la prima e si uniscono all'arrivo
  | { type: 'split'; armyId: ArmyId; take: { stackId: string; count: number }[] }
  | { type: 'renameArmy'; armyId: ArmyId; name: string }
  | { type: 'stance'; armyIds: ArmyId[]; stance: Stance }
  | { type: 'disband'; armyId: ArmyId }
  // produzione e costruzioni (packages/engine/src/systems)
  | { type: 'produce'; cityId: CityId; unit: UnitTypeId }
  | { type: 'cancelProduction'; cityId: CityId; index: number } // 0 = in corso, 1.. = coda
  | { type: 'build'; site: BuildSite; building: BuildingId }
  | { type: 'cancelBuild'; site: BuildSite }
  | { type: 'upgradeUnits'; armyId: ArmyId } // porta le unità al livello ricercato
  // ricerca
  | { type: 'research'; techId: TechId }
  | { type: 'cancelResearch'; techId: TechId }
  // mercato
  | { type: 'marketBuy'; resource: TradableId; amount: number }
  | { type: 'marketSell'; resource: TradableId; amount: number }
  // diplomazia
  | { type: 'declareWar'; target: NationId }
  | { type: 'propose'; to: NationId; kind: 'treaty' | 'peace' | 'coalition' | 'trade'; treaty?: TreatyType; trade?: TradeTerms; message?: string }
  | { type: 'respond'; proposalId: string; accept: boolean }
  | { type: 'cancelTreaty'; target: NationId; treaty: TreatyType }
  | { type: 'createCoalition'; name: string }
  | { type: 'leaveCoalition' }
  | { type: 'kickFromCoalition'; target: NationId }
  | { type: 'sendMessage'; to: NationId; text: string }
  | { type: 'markMessagesRead'; from: NationId };
export type BuildSite = { provinceId: ProvinceId } | { cityId: CityId };
export type CommandType = Command['type'];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;
export type CommandResult = { ok: true } | { ok: false; error: string }; // error: italiano, mostrabile

/* ───────────── Interrogazioni in sola lettura ───────────── */
export type Query =
  | { type: 'previewMove'; armyIds: ArmyId[]; target: MoveTarget; attack?: boolean }
  | { type: 'previewRoute'; armyIds: ArmyId[]; points: RoutePoint[]; loop?: boolean }
  | { type: 'previewBattle'; armyIds: ArmyId[]; targetId: ArmyId };
export type QueryType = Query['type'];
export interface QueryResults {
  previewMove: PathInfo;
  /** legs[i]: dal punto precedente (o dalla posizione attuale) alla tappa i. */
  previewRoute: { ok: boolean; error?: string; km: number; hours: number; legs: PathInfo[]; fuel?: FuelInfo };
  previewBattle: { ok: boolean; error?: string; attackerLoss: number; defenderLoss: number; winChance: number }; // 0-1
}

export interface PathInfo {
  ok: boolean; error?: string; points: LngLat[]; km: number; hours: number; arrivalTick: number; willDeclareWarOn?: NationId; embarks?: boolean;
  /** Avviso che non impedisce la partenza, in italiano (es. rientro con poco carburante). */
  warning?: string;
  /** Solo aviazione. */
  fuel?: FuelInfo;
}
/** Quote di serbatoio 0-1: disponibile alla partenza, necessaria per la missione con rientro, residua al ritorno. */
export interface FuelInfo { available: number; needed: number; left: number }

/* ───────────── Vista del giocatore (con nebbia di guerra) ───────────── */
export interface ProvinceView {
  id: ProvinceId;
  owner: NationId;
  morale: number;
  visible: boolean; // osservata in questo momento da sensori propri o condivisi
  /** Ultimo tick di osservazione; -1 = mai, territorio sconosciuto. */
  seenTick: number;
  capturedTick: number;
  /** Presenti solo per province proprie, alleate o avvistate. */
  buildings?: ProvinceState['buildings'];
  buildingDamage?: number;
  construction?: ProvinceState['construction'];
  /** Produzione giornaliera, solo proprie. */
  output?: ResourceBundle;
}
/** Presenti solo per città proprie, alleate o osservate; `production`, `queue` e `construction` solo proprie e alleate. */
export interface CityView { id: CityId; provinceId: ProvinceId; buildings: CityState['buildings']; damage: number; construction?: CityState['construction']; production?: CityState['production']; queue?: UnitTypeId[] }
export interface ArmyView {
  id: ArmyId;
  owner: NationId;
  name: string;
  domain: Domain;
  /**
   * full: composizione nota; contact: solo contatto radar (units vuoto);
   * stale: ultimo avvistamento, informazione NON aggiornata (posizione e stima al tick `seenTick`, motion null).
   */
  intel: 'full' | 'contact' | 'stale';
  seenTick: number; // = tick corrente se rilevata ora
  units: UnitStack[];
  leadUnit: UnitTypeId | null; // unità rappresentativa per lo sprite
  size: number; // numero totale di unità
  hp: number; // 0-1
  pos: LngLat;
  heading: number;
  provinceId: ProvinceId | null;
  embarked: boolean;
  airborne: boolean;
  stance: Stance;
  order: ArmyOrder;
  route: ArmyRoute | null; // solo proprie
  air: AirState | null; // solo proprie
  rangeLeftKm: number; // aerei propri: percorrenza residua
  inBattle: boolean;
  range: number; // km, raggio massimo di tiro
  autonomy: number; // km, raggio operativo (aerei)
  sight: number; // km, raggio di osservazione (0 se ignoto)
  radar: number; // km
  base: { provinceId?: ProvinceId; carrierId?: ArmyId } | null;
  /** Percorso rimanente dalla posizione attuale. Per nemici: solo il tratto in corso. */
  motion: { points: LngLat[]; speed: number; /** km/h di ogni segmento, se variano: usare alongTimed(). */ speeds?: number[]; arrivalTick: number } | null;
}
export interface NationPublic {
  id: NationId;
  alive: boolean;
  human: boolean;
  victoryPoints: number;
  provinceCount: number;
  morale: number;
  coalitionId: string | null;
  militaryRank: number;
}
/** Aggiornamento verso il client. Le sezioni assenti non sono cambiate; provinces è parziale (solo variazioni). */
export interface ViewUpdate {
  full: boolean; // true = sostituisce tutto (primo invio, caricamento)
  tick: number;
  startDate: number;
  settings: GameSettings;
  playerNationId: NationId;
  provinces?: ProvinceView[];
  cities?: CityView[]; // parziale, come provinces
  savedRoutes?: SavedRoute[];
  armies: ArmyView[]; // sempre completo: tutte quelle visibili
  battles: Battle[];
  /** Cerchi di avvistamento per disegnare la nebbia: [lng, lat, km]. */
  vision?: [number, number, number][];
  me?: NationState;
  nations?: NationPublic[];
  market?: MarketState;
  /** Tutte le relazioni, chiave relationKey. */
  relations?: Record<string, Relation>;
  coalitions?: Record<string, Coalition>;
  proposals?: Proposal[]; // ricevute o inviate dal giocatore
  tradeDeals?: TradeDeal[];
  messages?: DiploMessage[];
  news?: NewsIssue[];
  events: GameEvent[]; // nuovi eventi dall'ultimo invio
  outcome: GameOutcome | null;
}

/* ───────────── Salvataggi e protocollo host (worker o WebSocket) ───────────── */
export interface NewGameOptions { nationId: NationId; difficulty: Difficulty; seed?: number }
export interface SaveMeta { id: string; name: string; nationId: NationId; day: number; tick: number; savedAt: number; auto: boolean }
export interface SaveGame { schema: number; meta: SaveMeta; state: GameState }

export type ClientMessage =
  | { t: 'new'; options: NewGameOptions }
  | { t: 'load'; save: SaveGame }
  | { t: 'speed'; speed: GameSpeed }
  | { t: 'command'; id: number; command: Command }
  | { t: 'query'; id: number; query: Query }
  | { t: 'save'; id: number; name: string; auto: boolean };
export type HostMessage =
  | { t: 'ready' }
  | { t: 'view'; view: ViewUpdate; speed: GameSpeed }
  | { t: 'commandResult'; id: number; result: CommandResult }
  | { t: 'queryResult'; id: number; result: QueryResults[QueryType] }
  | { t: 'saved'; id: number; save: SaveGame }
  | { t: 'error'; message: string };
