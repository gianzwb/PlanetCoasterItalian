// Funzioni di base sulle armate: creazione, statistiche, relazioni memorizzate per fase.
import {
  UNITS, haversineKm, relationKey, unitStats, type Army, type Domain, type GameState, type LngLat, type NationId, type NodeId, type ProvinceId, type UnitLevelStats, type UnitStack, type UnitTypeDef, type UnitTypeId,
} from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { areAllied, buildingLevel, canEnter, isAtWar, sharesIntel } from '../core/helpers.ts';
import { PointGrid } from './grid.ts';
import { statics } from './statics.ts';

/** Estensioni serializzabili di Army, usate solo dal modulo militare. */
export interface ArmyX extends Army {
  /** Posizione lungo un arco quando l'armata è ferma a metà strada (km da edge.a). */
  at?: { edge: number; km: number } | null;
  /** Tick dell'ultimo colpo a distanza subito: per la vista e per la stance 'return_fire'. */
  hitTick?: number;
  hitBy?: string;
  /** Da quando è ferma: misura l'occupazione delle province e lo stazionamento. */
  restTick?: number;
}

/* ── Stato derivato (mai salvato) ── */
export interface Runtime {
  grid: PointGrid<Army>;
  /** Elenco delle armate nell'ordine dello stato; `null` dopo creazioni o rimozioni. */ list: Army[] | null; gridTick: number; dirty: boolean;
  strength: Map<NationId, number> | null; strengthTick: number;
  rel: Uint8Array; relEpoch: Uint32Array; war: Uint8Array; warEpoch: Uint32Array; /** Chiavi di relazione già composte. */ keys: (string | undefined)[]; epoch: number; nNations: number;
}
const runtimes = new WeakMap<GameState, Runtime>();
export function runtime(ctx: Ctx): Runtime {
  let r = runtimes.get(ctx.state);
  if (!r) {
    const n = statics(ctx.world).nationIds.length;
    r = { grid: new PointGrid<Army>(), list: null, gridTick: -1, dirty: true, strength: null, strengthTick: -1, rel: new Uint8Array(n * n), relEpoch: new Uint32Array(n * n), war: new Uint8Array(n * n), warEpoch: new Uint32Array(n * n), keys: new Array(n * n), epoch: 1, nNations: n };
    runtimes.set(ctx.state, r);
  }
  return r;
}
/** Da chiamare all'inizio di ogni fase: le relazioni possono essere cambiate. */
export const newEpoch = (ctx: Ctx): void => { runtime(ctx).epoch++; };
/** Dopo ogni modifica agli eserciti: invalida le cache derivate. */
export function touch(s: GameState): void { const r = runtimes.get(s); if (r) r.strength = null; }
/** Posizioni cambiate: la griglia va ricostruita. */
export function markMoved(s: GameState): void { const r = runtimes.get(s); if (r) r.dirty = true; }
/** Armate create o rimosse. */
export function markList(s: GameState): void { const r = runtimes.get(s); if (r) { r.dirty = true; r.list = null; } }

const WAR = 1, ALLY = 2, INTEL = 4, ENTER = 8;
const pair = (ctx: Ctx, r: Runtime, a: NationId, b: NationId): number => { const x = statics(ctx.world).nationIdx; return x.get(a)! * r.nNations + x.get(b)!; };
/** Relazioni non belliche, memorizzate per fase. */
function rel(ctx: Ctx, a: NationId, b: NationId): number {
  if (a === b) return ALLY | INTEL | ENTER;
  const r = runtime(ctx), i = pair(ctx, r, a, b);
  if (r.relEpoch[i] !== r.epoch) {
    const s = ctx.state;
    r.rel[i] = (isAtWar(s, a, b) ? WAR : 0) | (areAllied(s, a, b) ? ALLY : 0) | (sharesIntel(s, a, b) ? INTEL : 0) | (canEnter(s, a, b) ? ENTER : 0);
    r.relEpoch[i] = r.epoch;
  }
  return r.rel[i]!;
}
export function atWar(ctx: Ctx, a: NationId, b: NationId): boolean {
  if (a === b) return false;
  const r = runtime(ctx), i = pair(ctx, r, a, b);
  if (r.warEpoch[i] !== r.epoch) { r.war[i] = ctx.state.relations[(r.keys[i] ??= relationKey(a, b))]?.war ? 1 : 0; r.warEpoch[i] = r.epoch; }
  return r.war[i] === 1;
}
export const friends = (ctx: Ctx, a: NationId, b: NationId): boolean => (rel(ctx, a, b) & (ALLY | WAR)) === ALLY;
export const intel = (ctx: Ctx, a: NationId, b: NationId): boolean => (rel(ctx, a, b) & (INTEL | WAR)) === INTEL;
export const mayEnter = (ctx: Ctx, a: NationId, b: NationId): boolean => (rel(ctx, a, b) & ENTER) !== 0;

/** Stesso luogo ai fini di unione, schieramento e rifornimento. */
export const SAME_KM = 3;
export const sameSpot = (a: Pick<Army, 'pos' | 'node'>, b: Pick<Army, 'pos' | 'node'>): boolean => (a.node !== null && a.node === b.node) || (Math.abs(a.pos[1] - b.pos[1]) < 0.03 && haversineKm(a.pos, b.pos) < SAME_KM);
/** Nome del luogo per i messaggi: la città vicina oppure la provincia. */
export function placeName(ctx: Ctx, pos: LngLat, id: ProvinceId): string {
  const st = ctx.world.province(id);
  if (haversineKm(pos, st.center) < 20) return st.cityName;
  let best = st.name, bd = 20;
  for (const c of ctx.world.citiesOf(id)) { const d = haversineKm(pos, c.pos); if (d < bd) { bd = d; best = c.name; } }
  return best;
}

/* ── Statistiche ── */
export const defOf = (u: Pick<UnitStack, 'type'>): UnitTypeDef => UNITS[u.type];
export const statOf = (u: Pick<UnitStack, 'type' | 'level'>): UnitLevelStats => unitStats(u.type, u.level);
export const unitCount = (a: Army): number => { let n = 0; for (const u of a.units) n += u.count; return n; };
export const isAlive = (ctx: Ctx, a: Army): boolean => ctx.state.armies[a.id] === a;
/** Quota di potenza conservata da un reparto danneggiato. */
export const effective = (u: UnitStack, st: UnitLevelStats): number => u.count * (0.35 + 0.65 * Math.min(1, u.hp / (u.count * st.hp)));
export function condition(a: Army): number {
  let hp = 0, max = 0;
  for (const u of a.units) { hp += u.hp; max += u.count * statOf(u).hp; }
  return max > 0 ? hp / max : 0;
}
/** Raggio di tiro massimo contro bersagli di superficie. */
export function maxRange(a: Army): number {
  let r = 0;
  for (const u of a.units) if (firesAtSurface(u.type)) r = Math.max(r, statOf(u).range);
  return r;
}
const surface = new Map<UnitTypeId, boolean>();
/** Artiglieria e navi: unità che sparano a distanza su bersagli di superficie (SAM e contraerea escluse). */
export function firesAtSurface(t: UnitTypeId): boolean {
  let v = surface.get(t);
  if (v === undefined) {
    const l = UNITS[t].levels[0]!;
    v = l.range > 0 && UNITS[t].domain !== 'air' && t !== 'sam' && t !== 'spaag' && t !== 'transport_ship' && t !== 'carrier';
    surface.set(t, v);
  }
  return v;
}
export const airAutonomy = (a: Army): number => { let r = Infinity; for (const u of a.units) r = Math.min(r, statOf(u).autonomy); return Number.isFinite(r) ? r : 0; };
export const isStealth = (a: Army): boolean => a.units.length > 0 && a.units.every((u) => statOf(u).stealth);
export const isHeavy = (t: UnitTypeId): boolean => { const c = UNITS[t].category; return c === 'armor' ? t !== 'recon_vehicle' : c === 'support' && t !== 'mobile_radar'; };
const POWER = new Map<string, number>();
/** Valore bellico indicativo di una singola unità. */
export function unitPower(type: UnitTypeId, level: number): number {
  const k = type + level;
  let p = POWER.get(k);
  if (p === undefined) {
    const s = unitStats(type, level), a = s.attack, d = s.defense, w = { soft: 1, armor: 1, heli: 0.35, plane: 0.45, ship: 0.6, sub: 0.35, building: 0.15 } as const;
    let v = 0.4;
    for (const c in w) v += ((a[c as keyof typeof w] ?? 0) + (d[c as keyof typeof w] ?? 0) * 0.8) * w[c as keyof typeof w];
    POWER.set(k, (p = Math.sqrt(v * s.hp) * (s.range > 0 ? 1.15 : 1)));
  }
  return p;
}
export function armyPower(a: Army): number {
  let p = 0;
  for (const u of a.units) p += effective(u, statOf(u)) * unitPower(u.type, u.level);
  return p;
}
/** Unità più rappresentativa (per sprite e nomi). */
export function leadUnit(a: Army): UnitTypeId | null {
  let best: UnitTypeId | null = null, v = -1;
  for (const u of a.units) { const x = u.count * unitPower(u.type, u.level) * (u.type === 'carrier' ? 5 : 1); if (x > v) { v = x; best = u.type; } }
  return best;
}
/** Numero stabile ricavato dall'id: distribuisce i controlli periodici su tick diversi. */
export function phaseOf(id: string): number { let h = 0; for (let i = 1; i < id.length; i++) h = (h * 10 + id.charCodeAt(i) - 48) | 0; return h < 0 ? -h : h; }

/* ── Memoria per nazione (nello stato, quindi salvata) ── */
export interface MilMemory { seq?: Record<string, number>; spotted?: Record<string, number>; plan?: InvasionPlan | null; wantUnits?: UnitTypeId[]; warTargets?: { id: NationId; score: number }[]; scoutTick?: number }
export interface InvasionPlan { target: ProvinceId; port: ProvinceId; since: number; stage: 'gather' | 'sail'; need: number }
export const memory = (s: GameState, n: NationId): MilMemory => (s.ai[n] ??= {}) as MilMemory;

/** Forza per nazione, calcolata al più una volta per tick (o dopo una modifica agli eserciti). */
export function strengthCache(s: GameState): Map<NationId, number> {
  const r = runtimes.get(s);
  if (r?.strength && r.strengthTick === s.tick) return r.strength;
  const m = new Map<NationId, number>();
  for (const id in s.armies) { const a = s.armies[id]!; m.set(a.owner, (m.get(a.owner) ?? 0) + armyPower(a)); }
  for (const [k, v] of m) m.set(k, Math.round(v));
  if (r) { r.strength = m; r.strengthTick = s.tick; }
  return m;
}

/* ── Nomi ── */
const FEM = new Set(['Divisione', 'Brigata', 'Squadriglia', 'Flotta', 'Batteria', 'Flottiglia', 'Task force']);
function unitNoun(lead: UnitTypeId, domain: Domain): string {
  const c = UNITS[lead].category;
  if (domain === 'sea') return c === 'submarine' ? 'Flottiglia sommergibili' : lead === 'carrier' ? 'Gruppo portaerei' : lead === 'transport_ship' ? 'Squadra anfibia' : 'Squadra navale';
  if (c === 'helicopter') return 'Reggimento elicotteri';
  if (c === 'drone') return 'Gruppo droni';
  if (domain === 'air') return lead === 'strategic_bomber' || lead === 'stealth_bomber' ? 'Stormo bombardieri' : lead === 'awacs' || lead === 'maritime_patrol' ? 'Gruppo sorveglianza' : 'Stormo caccia';
  switch (lead) {
    case 'infantry': return 'Divisione di fanteria';
    case 'mech_infantry': return 'Divisione meccanizzata';
    case 'naval_infantry': return 'Brigata da sbarco';
    case 'airborne_infantry': return 'Brigata paracadutisti';
    case 'special_forces': return 'Reggimento incursori';
    case 'recon_vehicle': return 'Reggimento esplorante';
    case 'ifv': case 'mbt': return 'Divisione corazzata';
    case 'tank_destroyer': return 'Brigata controcarro';
    case 'towed_artillery': case 'sp_artillery': case 'mlrs': return 'Brigata d’artiglieria';
    default: return 'Brigata contraerea';
  }
}
function makeName(ctx: Ctx, nation: NationId, lead: UnitTypeId, domain: Domain): string {
  const noun = unitNoun(lead, domain), m = memory(ctx.state, nation), seq = (m.seq ??= {});
  const n = (seq[noun] = (seq[noun] ?? 0) + 1), first = noun.split(' ')[0]!;
  return `${n}${FEM.has(first) || first === 'Squadra' ? 'ª' : '°'} ${noun}`;
}

/* ── Creazione, fusione, rimozione ── */
export const makeStack = (ctx: Ctx, type: UnitTypeId, level: number, count: number): UnitStack => ({ id: ctx.nextId('u'), type, level, count, hp: count * unitStats(type, level).hp });
export function addStacks(a: Army, stacks: UnitStack[]): void {
  for (const s of stacks) {
    const same = a.units.find((u) => u.type === s.type && u.level === s.level);
    if (same) { same.count += s.count; same.hp += s.hp; } else a.units.push(s);
  }
}
/** Stacca unità da un'armata, con la salute in proporzione. */
export function detach(ctx: Ctx, a: Army, take: ReadonlyMap<string, number>): UnitStack[] {
  const out: UnitStack[] = [];
  for (let i = a.units.length - 1; i >= 0; i--) {
    const u = a.units[i]!, k = take.get(u.id) ?? 0;
    if (k <= 0) continue;
    if (k >= u.count) { out.unshift(u); a.units.splice(i, 1); continue; }
    const hp = Math.round((u.hp * k * 1000) / u.count) / 1000;
    out.unshift({ id: ctx.nextId('u'), type: u.type, level: u.level, count: k, hp });
    u.count -= k; u.hp = Math.round((u.hp - hp) * 1000) / 1000;
  }
  return out;
}
export function createArmy(ctx: Ctx, owner: NationId, units: UnitStack[], at: { node: NodeId | null; pos: LngLat; provinceId: ProvinceId | null }, extra: Partial<ArmyX> = {}): ArmyX {
  const domain = UNITS[units[0]!.type].domain;
  const a: ArmyX = {
    id: ctx.nextId('A'), owner, name: '', domain, units, pos: [at.pos[0], at.pos[1]], heading: 0, node: at.node, provinceId: at.provinceId, movement: null,
    order: { kind: 'idle' }, route: null, air: domain === 'air' ? { phase: 'ready', fuel: 1, readyTick: 0 } : null, stance: 'fire_at_will', embarked: false, base: null, airborne: false, battleId: null, nextFireTick: 0, ...extra,
  };
  a.name = extra.name ?? makeName(ctx, owner, leadUnit(a)!, domain);
  ctx.state.armies[a.id] = a;
  touch(ctx.state); markList(ctx.state);
  return a;
}
export const carrierSlots = (a: Army): number => { let n = 0; for (const u of a.units) n += (UNITS[u.type].carrierSlots ?? 0) * u.count; return n; };
export const aircraftOn = (s: GameState, carrierId: string): Army[] => { const out: Army[] = []; for (const k in s.armies) if (s.armies[k]!.base?.carrierId === carrierId) out.push(s.armies[k]!); return out; };

/** Una provincia può ospitare aerei? */
export function hasAirfield(ctx: Ctx, id: ProvinceId): boolean {
  return buildingLevel(ctx, id, 'air_base') >= 1 || ctx.world.provinces.get(id)?.hasAirport === true;
}
const HUMAN_ONLY = new Set(['battleStarted', 'battleEnded', 'airStrike', 'artilleryFired', 'enemySpotted', 'armyArrived', 'armyDestroyed', 'provinceCaptured', 'provinceLost']);
/** Emette un evento; quelli tattici fra nazioni IA non interessano nessuno e non vengono accodati. */
export function report(ctx: Ctx, e: Parameters<Ctx['emit']>[0]): void {
  if (HUMAN_ONLY.has(e.type)) {
    const audience = e.audience.filter((n) => ctx.state.nations[n]?.human);
    if (!audience.length) return;
    e = { ...e, audience };
  }
  ctx.emit(e);
}
