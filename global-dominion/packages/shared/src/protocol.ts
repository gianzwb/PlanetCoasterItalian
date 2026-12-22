import type {
  ArmyId, BuildingId, LngLat, NationId, ProvinceId, ResourceBundle, TechId, TradableId, UnitTypeId,
} from './ids.ts';
import type { Domain } from './catalogTypes.ts';
import type {
  ArmyOrder, Battle, Coalition, DiploMessage, Difficulty, GameEvent, GameOutcome, GameSettings, GameState, MarketState, NationState,
  NewsIssue, Proposal, ProvinceState, Relation, Stance, TradeDeal, TradeTerms, TreatyType, UnitStack,
} from './state.ts';
import type { GameSpeed } from './time.ts';

/* ───────────── Comandi: unico modo di modificare lo stato (giocatore, IA, rete) ───────────── */
export type MoveTarget = { provinceId: ProvinceId } | { pos: LngLat } | { armyId: ArmyId };

export type Command =
  // militari (packages/engine/src/military)
  | { type: 'move'; armyIds: ArmyId[]; target: MoveTarget; append?: boolean }
  | { type: 'attack'; armyIds: ArmyId[]; target: MoveTarget }
  | { type: 'patrol'; armyIds: ArmyId[]; pos: LngLat }
  | { type: 'stop'; armyIds: ArmyId[] }
  | { type: 'returnToBase'; armyIds: ArmyId[] }
  | { type: 'merge'; armyIds: ArmyId[] }
  | { type: 'split'; armyId: ArmyId; take: { stackId: string; count: number }[] }
  | { type: 'renameArmy'; armyId: ArmyId; name: string }
  | { type: 'stance'; armyIds: ArmyId[]; stance: Stance }
  | { type: 'disband'; armyId: ArmyId }
  // produzione e costruzioni (packages/engine/src/systems)
  | { type: 'produce'; provinceId: ProvinceId; unit: UnitTypeId }
  | { type: 'cancelProduction'; provinceId: ProvinceId; index: number } // 0 = in corso, 1.. = coda
  | { type: 'build'; provinceId: ProvinceId; building: BuildingId }
  | { type: 'cancelBuild'; provinceId: ProvinceId }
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
export type CommandType = Command['type'];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;
export type CommandResult = { ok: true } | { ok: false; error: string }; // error: italiano, mostrabile

/* ───────────── Interrogazioni in sola lettura ───────────── */
export type Query =
  | { type: 'previewMove'; armyIds: ArmyId[]; target: MoveTarget; attack?: boolean }
  | { type: 'previewBattle'; armyIds: ArmyId[]; targetId: ArmyId };
export type QueryType = Query['type'];
export interface QueryResults {
  previewMove: { ok: boolean; error?: string; points: LngLat[]; km: number; hours: number; arrivalTick: number; willDeclareWarOn?: NationId; embarks?: boolean };
  previewBattle: { ok: boolean; error?: string; attackerLoss: number; defenderLoss: number; winChance: number }; // 0-1
}

/* ───────────── Vista del giocatore (con nebbia di guerra) ───────────── */
export interface ProvinceView {
  id: ProvinceId;
  owner: NationId;
  morale: number;
  visible: boolean;
  capturedTick: number;
  /** Presenti solo per province proprie, alleate o avvistate. */
  buildings?: ProvinceState['buildings'];
  buildingDamage?: number;
  construction?: ProvinceState['construction'];
  production?: ProvinceState['production'];
  queue?: UnitTypeId[];
  /** Produzione giornaliera, solo proprie. */
  output?: ResourceBundle;
}
export interface ArmyView {
  id: ArmyId;
  owner: NationId;
  name: string;
  domain: Domain;
  /** full: composizione nota; contact: solo contatto radar (units vuoto). */
  intel: 'full' | 'contact';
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
  inBattle: boolean;
  range: number; // km, raggio massimo di tiro
  autonomy: number; // km, raggio operativo (aerei)
  base: { provinceId?: ProvinceId; carrierId?: ArmyId } | null;
  /** Percorso rimanente dalla posizione attuale. Per nemici: solo il tratto in corso. */
  motion: { points: LngLat[]; speed: number; arrivalTick: number } | null;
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
