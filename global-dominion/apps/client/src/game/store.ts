import { create } from 'zustand';
import type {
  ArmyId, ArmyView, Battle, CityId, CityStatic, CityView, Coalition, Command, CommandResult, DiploMessage, GameEvent, GameOutcome, GameSettings, GameSpeed, HostMessage, LngLat, MarketState,
  NationId, NationPublic, NationState, NationStatic, NewGameOptions, NewsIssue, PathInfo, Proposal, ProvinceId, ProvinceStatic, ProvinceView, Query, QueryResults, QueryType, Relation, RoutePoint, SaveGame, SavedRoute, TradeDeal, ViewUpdate, WorldData,
} from '@gd/shared';
import { createLocalHost, type GameHost } from './host.ts';

export type Phase = 'loading' | 'menu' | 'playing';
/** Modalità del prossimo tocco sulla mappa. */
export type MapMode = 'select' | 'move' | 'attack' | 'patrol' | 'route' | 'group';
/** political: colori nazionali. strategic: colori per rapporto col giocatore (vedi StrategicColors). Solo aspetto: i dati non cambiano. */
export type MapStyle = 'political' | 'strategic';
/** Classi della modalità strategica. `ownNational`: il territorio proprio usa il colore nazionale invece di `own`. */
export interface StrategicColors { own: string; ownNational: boolean; ally: string; neutral: string; enemy: string; unknown: string; uncontrolled: string }
export const DEFAULT_STRATEGIC: StrategicColors = { own: '#3f8f4a', ownNational: false, ally: '#9ccf86', neutral: '#3b5f92', enemy: '#b23a33', unknown: '#1d242c', uncontrolled: '#77766f' };
/** Bozza di rotta in modifica sulla mappa (mapMode 'route'). Le tappe si aggiungono toccando la mappa e si trascinano. */
export interface RouteDraft {
  armyIds: ArmyId[];
  points: RoutePoint[];
  /** Solo se si modifica una rotta già in corso: indice della prossima tappa; quelle precedenti sono compiute e bloccate. */
  next: number;
  editing: boolean;
  loop: boolean;
  name: string;
  selected: number | null; // tappa evidenziata
  preview: QueryResults['previewRoute'] | null;
}
/** Elemento sotto il puntatore (desktop), per il suggerimento. x,y in pixel della finestra. */
export type HoverTarget = { kind: 'city'; id: CityId; x: number; y: number } | { kind: 'province'; id: ProvinceId; x: number; y: number } | { kind: 'army'; id: ArmyId; x: number; y: number };
export type PanelId =
  | 'diplomacy' | 'market' | 'cities' | 'city' | 'routes' | 'research' | 'more' | 'army' | 'units' | 'province' | 'nation' | 'news' | 'coalition' | 'saves' | 'settings' | 'events' | 'ranking' | 'help';
export interface Toast { id: number; severity: GameEvent['severity']; title: string; body?: string; pos?: LngLat }
/** `confirm`: ordine trattenuto in attesa di conferma (avviso in `warning` o guerra in `willDeclareWarOn`). */
export type PathPreview = PathInfo & { attack: boolean; confirm?: boolean };

export interface GameStore {
  phase: Phase;
  error: string | null;
  world: WorldData | null;
  nationById: Record<NationId, NationStatic>;
  provinceById: Record<ProvinceId, ProvinceStatic>;
  cityById: Record<CityId, CityStatic>;

  /* stato di gioco (vista del giocatore) */
  tick: number;
  startDate: number;
  speed: GameSpeed;
  settings: GameSettings | null;
  playerNationId: NationId | null;
  me: NationState | null;
  provinces: Record<ProvinceId, ProvinceView>;
  cities: Record<CityId, CityView>;
  savedRoutes: SavedRoute[];
  armies: Record<ArmyId, ArmyView>;
  battles: Battle[];
  vision: [number, number, number][];
  nations: Record<NationId, NationPublic>;
  market: MarketState | null;
  relations: Record<string, Relation>;
  coalitions: Record<string, Coalition>;
  proposals: Proposal[];
  tradeDeals: TradeDeal[];
  messages: DiploMessage[];
  news: NewsIssue[];
  events: GameEvent[]; // più recenti in coda, max 200
  outcome: GameOutcome | null;
  /** performance.now() alla ricezione dell'ultimo aggiornamento, per interpolare il moto. */
  viewAt: number;

  /* interfaccia */
  /** Al più uno fra provincia, città e armate è selezionato. */
  selectedProvinceId: ProvinceId | null;
  selectedCityId: CityId | null;
  selectedArmyIds: ArmyId[];
  mapMode: MapMode;
  mapStyle: MapStyle;
  strategicColors: StrategicColors;
  draft: RouteDraft | null;
  hover: HoverTarget | null;
  panel: PanelId | null;
  /** Argomento del pannello, es. nazione per 'nation'. */
  panelArg: string | null;
  preview: PathPreview | null;
  toasts: Toast[];

  boot(): Promise<void>;
  newGame(o: NewGameOptions): void;
  loadGame(s: SaveGame): void;
  /** Serializza la partita corrente; il salvataggio su disco è in game/saves.ts. */
  requestSave(name: string, auto?: boolean): Promise<SaveGame>;
  exitToMenu(): void;
  setSpeed(s: GameSpeed): void;
  /** Invia un comando; in caso d'errore mostra un toast. */
  command(c: Command): Promise<CommandResult>;
  query<T extends QueryType>(q: Extract<Query, { type: T }>): Promise<QueryResults[T]>;
  selectProvince(id: ProvinceId | null): void;
  selectCity(id: CityId | null): void;
  selectArmies(ids: ArmyId[], additive?: boolean): void;
  clearSelection(): void;
  setMapMode(m: MapMode): void;
  setMapStyle(m: MapStyle): void;
  setStrategicColors(c: Partial<StrategicColors> | null): void; // null = ripristina i predefiniti
  setDraft(d: RouteDraft | null): void; // usare le funzioni di game/interaction.ts, che aggiornano anche l'anteprima
  setHover(h: HoverTarget | null): void;
  openPanel(p: PanelId | null, arg?: string | null): void;
  setPreview(p: PathPreview | null): void;
  toast(t: Omit<Toast, 'id'>): void;
  dismissToast(id: number): void;
}

type EventListener = (events: GameEvent[]) => void;
const eventListeners = new Set<EventListener>();
/** Nuovi eventi di gioco (audio, notifiche). Restituisce la funzione di disiscrizione. */
export const onGameEvents = (cb: EventListener): (() => void) => { eventListeners.add(cb); return () => eventListeners.delete(cb); };

export const WORLD_URL = new URL('world/world.json', document.baseURI).href;
const emptyGame = {
  tick: 0, startDate: 0, speed: 0 as GameSpeed, settings: null, playerNationId: null, me: null, provinces: {}, cities: {}, savedRoutes: [], armies: {}, battles: [], vision: [], nations: {}, market: null,
  relations: {}, coalitions: {}, proposals: [], tradeDeals: [], messages: [], news: [], events: [], outcome: null, viewAt: 0,
  selectedProvinceId: null, selectedCityId: null, selectedArmyIds: [], mapMode: 'select' as MapMode, draft: null, hover: null, panel: null, panelArg: null, preview: null, toasts: [],
};
const LOOK_KEY = 'gd-map-look';
const loadLook = (): { mapStyle: MapStyle; strategicColors: StrategicColors } => {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}') as { mapStyle?: MapStyle; strategicColors?: Partial<StrategicColors> };
    return { mapStyle: v.mapStyle === 'strategic' ? 'strategic' : 'political', strategicColors: { ...DEFAULT_STRATEGIC, ...v.strategicColors } };
  } catch { return { mapStyle: 'political', strategicColors: DEFAULT_STRATEGIC }; }
};
const saveLook = (s: Pick<GameStore, 'mapStyle' | 'strategicColors'>): void => { try { localStorage.setItem(LOOK_KEY, JSON.stringify({ mapStyle: s.mapStyle, strategicColors: s.strategicColors })); } catch { /* vale per questa visita */ } };
let host: GameHost | null = null;
let seq = 1;
/** off: nel menu; waiting: in attesa della prima vista completa; on: partita in corso. Scarta le viste in ritardo della partita precedente. */
let stream: 'off' | 'waiting' | 'on' = 'off';
const waiting = new Map<number, (v: never) => void>();
const ask = <R,>(send: (id: number) => void): Promise<R> => new Promise<R>((resolve) => { const id = seq++; waiting.set(id, resolve as never); send(id); });
const byId = <T extends { id: string }>(a: readonly T[]): Record<string, T> => Object.fromEntries(a.map((x) => [x.id, x]));

export const useGame = create<GameStore>()((set, get) => {
  const applyView = (v: ViewUpdate, speed: GameSpeed) => {
    if (stream === 'off' || (stream === 'waiting' && !v.full)) return;
    stream = 'on';
    const s = get();
    const armies = byId(v.armies);
    const patch: Partial<GameStore> = {
      tick: v.tick, startDate: v.startDate, settings: v.settings, playerNationId: v.playerNationId, armies, battles: v.battles, outcome: v.outcome, speed, viewAt: performance.now(),
    };
    if (v.provinces) patch.provinces = v.full ? byId(v.provinces) : { ...s.provinces, ...byId(v.provinces) };
    if (v.cities) patch.cities = v.full ? byId(v.cities) : { ...s.cities, ...byId(v.cities) };
    if (v.savedRoutes) patch.savedRoutes = v.savedRoutes;
    if (v.vision) patch.vision = v.vision;
    if (v.me) patch.me = v.me;
    if (v.nations) patch.nations = byId(v.nations);
    if (v.market) patch.market = v.market;
    if (v.relations) patch.relations = v.relations;
    if (v.coalitions) patch.coalitions = v.coalitions;
    if (v.proposals) patch.proposals = v.proposals;
    if (v.tradeDeals) patch.tradeDeals = v.tradeDeals;
    if (v.messages) patch.messages = v.messages;
    if (v.news) patch.news = v.news;
    if (v.events.length || v.full) patch.events = [...(v.full ? [] : s.events), ...v.events].slice(-200);
    if (s.selectedArmyIds.some((id) => !armies[id])) patch.selectedArmyIds = s.selectedArmyIds.filter((id) => armies[id]);
    if (s.phase !== 'playing') patch.phase = 'playing';
    set(patch);
    if (v.events.length && !v.full) for (const l of eventListeners) l(v.events);
  };
  const onMessage = (m: HostMessage) => {
    switch (m.t) {
      case 'view': applyView(m.view, m.speed); break;
      case 'commandResult': case 'queryResult': waiting.get(m.id)?.(m.result as never); waiting.delete(m.id); break;
      case 'saved': waiting.get(m.id)?.(m.save as never); waiting.delete(m.id); break;
      case 'error': console.error('[motore]', m.message); set({ error: m.message }); get().toast({ severity: 'danger', title: 'Errore', body: m.message }); break;
      case 'ready': break;
    }
  };
  const send = (m: Parameters<GameHost['send']>[0]) => { if (!host) throw new Error('Motore non avviato'); host.send(m); };
  return {
    phase: 'loading', error: null, world: null, nationById: {}, provinceById: {}, cityById: {}, ...loadLook(), ...emptyGame,
    async boot() {
      if (get().world) return;
      try {
        const res = await fetch(WORLD_URL);
        if (!res.ok) throw new Error(`Mappa non disponibile (${res.status})`);
        const world = (await res.json()) as WorldData;
        host?.close();
        host = createLocalHost(new URL('world/', document.baseURI).href);
        host.onMessage(onMessage);
        set({ world, nationById: byId(world.nations), provinceById: byId(world.provinces), cityById: byId(world.cities), phase: 'menu', error: null });
      } catch (e) { set({ error: e instanceof Error ? e.message : String(e) }); }
    },
    newGame: (options) => { stream = 'waiting'; set({ ...emptyGame }); send({ t: 'new', options }); },
    loadGame: (save) => { stream = 'waiting'; set({ ...emptyGame }); send({ t: 'load', save }); },
    requestSave: (name, auto = false) => ask((id) => send({ t: 'save', id, name, auto })),
    exitToMenu: () => { stream = 'off'; send({ t: 'speed', speed: 0 }); set({ ...emptyGame, phase: 'menu' }); },
    setSpeed: (speed) => { set({ speed }); send({ t: 'speed', speed }); },
    async command(command) {
      const r = await ask<CommandResult>((id) => send({ t: 'command', id, command }));
      if (!r.ok) get().toast({ severity: 'warning', title: r.error });
      return r;
    },
    query: (query) => ask((id) => send({ t: 'query', id, query })),
    selectProvince: (id) => set({ selectedProvinceId: id, selectedCityId: null, selectedArmyIds: [], mapMode: 'select', draft: null, preview: null, panel: id ? 'province' : null, panelArg: id }),
    selectCity: (id) => set({ selectedCityId: id, selectedProvinceId: null, selectedArmyIds: [], mapMode: 'select', draft: null, preview: null, panel: id ? 'city' : null, panelArg: id }),
    selectArmies: (ids, additive = false) => set((s) => {
      const next = additive ? [...new Set([...s.selectedArmyIds, ...ids])] : ids;
      return { selectedArmyIds: next, selectedProvinceId: null, selectedCityId: null, mapMode: 'select', draft: null, preview: null, panel: next.length ? 'army' : null, panelArg: null };
    }),
    clearSelection: () => set({ selectedArmyIds: [], selectedProvinceId: null, selectedCityId: null, mapMode: 'select', draft: null, preview: null, panel: null, panelArg: null }),
    setMapMode: (mapMode) => set({ mapMode, preview: null, hover: null, ...(mapMode === 'route' ? {} : { draft: null }) }),
    setMapStyle: (mapStyle) => { set({ mapStyle }); saveLook(get()); },
    setStrategicColors: (c) => { set((s) => ({ strategicColors: c ? { ...s.strategicColors, ...c } : DEFAULT_STRATEGIC })); saveLook(get()); },
    setDraft: (draft) => set({ draft }),
    setHover: (hover) => { if (hover || get().hover) set({ hover }); },
    openPanel: (panel, arg = null) => set({ panel, panelArg: arg }),
    setPreview: (preview) => set({ preview }),
    toast: (t) => set((s) => ({ toasts: [...s.toasts, { ...t, id: seq++ }].slice(-4) })),
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  };
});
/** Tick frazionario stimato al momento attuale, per animazioni fluide tra due aggiornamenti. */
export function liveTick(s: Pick<GameStore, 'tick' | 'speed' | 'viewAt'>, now = performance.now()): number {
  return s.tick + Math.min(4 * Math.max(1, s.speed), ((now - s.viewAt) / 1000) * 2 * s.speed);
}
