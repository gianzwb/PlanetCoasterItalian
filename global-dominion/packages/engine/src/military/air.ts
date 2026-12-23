// Guerra aerea: basi, pianificazione, sortite, pattuglie, intercettazione, difesa contraerea. Profilo di volo e carburante in fuel.ts.
import {
  TICKS_PER_HOUR, UNITS, alongLine, alongTimed, bearing, haversineKm, lineKm, type AirState, type Army, type ArmyOrder, type CityId, type CommandResult, type FuelInfo, type LngLat, type MoveTarget, type MovementLeg, type NationId, type ProvinceId, type TargetClass,
} from '@gd/shared';
import { OK, fail, type Ctx } from '../core/context.ts';
import { airAutonomy, aircraftOn, armyPower, atWar, effective, friends, hasAirfield, isAlive, isStealth, report, runtime, statOf, unitCount, type ArmyX } from './armies.ts';
import { BUILDING, ROUND, cover, damageBuildings, destroyArmy, envAt, expectedDamage, hit, logRanged, powerOf, removeArmy, type Power } from './combat.ts';
import {
  HOVER, LOITER, airLeg, airOf, angle, baseCapacity, burnAhead, crowd, curve, envelope, exitHeading, flightPhase, freeSlots, groundSpeed, kmText, legBurn, legHours, racetrack, rangeLeftKm, refuelStep, refuelTicks, timeText, type AirX, type Envelope, type LegOptions,
} from './fuel.ts';
import { remainingHours, reschedule, setRoute, updatePosition } from './movement.ts';
import { err, isError, type Plan, type Planned } from './orders.ts';
import { sliceEdge, statics } from './statics.ts';
import type { LegX } from './pathfinding.ts';
import { detects } from './vision.ts';

export { rangeLeftKm };
export const REARM = TICKS_PER_HOUR;
const STRIKE = 1.5; // una sortita vale un'ora e mezza di fuoco
const RESERVE = 0.05; // riserva che nessun piano può intaccare
const TIGHT = 0.12; // sotto questo margine l'ordine parte con un avviso
const DASH = 100; // km finali di un attacco alla massima velocità
const ALERT = 3; // tick per il decollo su allarme
const INTERCEPT = 280; // km dalla base entro cui si decolla su allarme
const MISSILE = 45; // km a cui l'intercettore ingaggia
const HELI = 2, PLANE = 3; // indici in TARGET_CLASSES
type Base = NonNullable<Army['base']>;
export const patrolRadius = (a: Army): number => { let r = Infinity; for (const u of a.units) r = Math.min(r, UNITS[u.type].category === 'helicopter' ? 80 : UNITS[u.type].category === 'drone' ? 110 : 170); return r; };
export const airSpeed = (a: Army): number => envelope(a).cruise;
/** In zona e operativo (gira sul circuito d'attesa). */
export const onStation = (a: Army): boolean => a.airborne && a.order.kind === 'patrol' && a.air?.phase === 'station';
const isHuman = (ctx: Ctx, a: Army): boolean => ctx.state.nations[a.owner]?.human === true;

/* ── Basi ── */
export function provinceBase(ctx: Ctx, a: Army, id: ProvinceId): boolean {
  const p = ctx.state.provinces[id];
  return !!p && friends(ctx, a.owner, p.owner) && hasAirfield(ctx, id);
}
export function carrierRoom(ctx: Ctx, c: Army, a: Army): boolean {
  if (!isAlive(ctx, c) || c.owner !== a.owner || !a.units.every((u) => UNITS[u.type].carrierCapable)) return false;
  return freeSlots(ctx, c, a) >= unitCount(a);
}
/** Posti liberi per il reparto in una base a terra? Gli atterraggi d'emergenza non ne tengono conto. */
export function baseRoom(ctx: Ctx, a: Army, id: ProvinceId): boolean {
  if ((airOf(a).dest ?? a.base)?.provinceId === id) return true;
  return (crowd(ctx.state, true).get(id) ?? 0) + unitCount(a) <= baseCapacity(ctx, id);
}
const posOf = (ctx: Ctx, b: Base): LngLat | null => (b.provinceId ? ctx.world.province(b.provinceId).center : ctx.state.armies[b.carrierId!]?.pos ?? null);
export function basePos(ctx: Ctx, a: Army): LngLat | null {
  if (a.base?.provinceId && !provinceBase(ctx, a, a.base.provinceId)) return null;
  return a.base ? posOf(ctx, a.base) : null;
}
const baseName = (ctx: Ctx, b: Base): string => (b.provinceId ? ctx.world.province(b.provinceId).cityName : ctx.state.armies[b.carrierId!]?.name ?? 'portaerei');
/** Base amica più vicina entro maxKm. */
export function nearestBase(ctx: Ctx, a: Army, pos: LngLat, maxKm: number): Base | null {
  let best: Base | null = null, bd = maxKm;
  const lat = maxKm / 111;
  for (const id in ctx.state.provinces) {
    const c = ctx.world.province(id).center;
    if (Math.abs(c[1] - pos[1]) > lat || !friends(ctx, a.owner, ctx.state.provinces[id]!.owner) || !hasAirfield(ctx, id)) continue;
    const d = haversineKm(pos, c);
    if (d < bd) { bd = d; best = { provinceId: id }; }
  }
  if (a.units.every((u) => UNITS[u.type].carrierCapable)) for (const id in ctx.state.armies) {
    const c = ctx.state.armies[id]!;
    if (c.owner !== a.owner || c.domain !== 'sea' || !c.units.some((u) => u.type === 'carrier')) continue;
    const d = haversineKm(pos, c.pos);
    if (d < bd && carrierRoom(ctx, c, a)) { bd = d; best = { carrierId: id }; }
  }
  return best;
}
/** Orientamento della pista: fisso per ogni aeroporto, la rotta della nave per le portaerei. Null = decollo verticale. */
function runway(ctx: Ctx, b: Base | null, e: Envelope, toward: number): number | null {
  if (e.heli || !b) return null;
  if (b.carrierId) return ctx.state.armies[b.carrierId]?.heading ?? null;
  let h = 7;
  for (let i = 0; i < b.provinceId!.length; i++) h = (h * 31 + b.provinceId!.charCodeAt(i)) % 180;
  return angle(h, toward) <= 90 ? h : h + 180;
}
/** Dove sarà un'armata fra `hours` ore: per rientrare su una portaerei in movimento. */
function posAfter(ctx: Ctx, a: Army, hours: number): LngLat {
  const m = a.movement;
  if (!m || a.battleId) return a.pos;
  let left = hours;
  for (let i = 0; i < m.legs.length; i++) {
    const l = m.legs[i] as LegX, done = i === 0 ? m.progressKm : 0, pts = l.edge === null ? l.points : sliceEdge(statics(ctx.world), ctx.world.edges[l.edge]!, l.k0, l.k1);
    const len = Math.max(0.01, l.edge === null ? l.km : lineKm(pts)), sp = l.speeds ?? [l.speed], t0 = hoursTo(pts, sp, (done / l.km) * len), t1 = hoursTo(pts, sp, len) - t0;
    if (left <= t1) return alongTimed(pts, sp, t0 + left).pos;
    left -= t1;
  }
  return m.destination.pos;
}
function hoursTo(pts: LngLat[], sp: number[], km: number): number {
  let h = 0, left = km;
  for (let i = 1; i < pts.length && left > 0; i++) { const d = Math.min(left, haversineKm(pts[i - 1]!, pts[i]!)); h += d / Math.max(0.1, sp[i - 1] ?? sp[sp.length - 1]!); left -= d; }
  return h;
}
/** Punto d'incontro con la base, tenendo conto del moto della portaerei. */
function rendezvous(ctx: Ctx, from: LngLat, b: Base, e: Envelope): LngLat | null {
  const now = posOf(ctx, b), c = b.carrierId ? ctx.state.armies[b.carrierId] : undefined;
  if (!now || !c?.movement) return now;
  let p = now;
  for (let i = 0; i < 4; i++) p = posAfter(ctx, c, haversineKm(from, p) / (e.cruise * 0.95));
  return p;
}

/* ── Volo ── */
/** Km da mettere in conto per manovre e discesa oltre alla linea retta del rientro. */
const allowance = (e: Envelope): number => (e.heli ? 8 : 3.2 * e.turn + 15);
const homeNeed = (e: Envelope, from: LngLat, to: LngLat): number => (haversineKm(from, to) + allowance(e)) / e.range;
/** Posizione e prua da cui comincia il prossimo percorso. */
function pose(ctx: Ctx, a: Army, e: Envelope, toward: LngLat): { from: LngLat; h0: number | null; climb: boolean } {
  if (a.airborne) return { from: a.pos, h0: e.heli && a.air?.phase === 'station' ? null : a.heading, climb: false };
  const from = (a.base && posOf(ctx, a.base)) ?? a.pos;
  return { from, h0: runway(ctx, a.base, e, bearing(from, toward)), climb: true };
}
/** Mette in volo il reparto lungo i tratti dati e tiene il conto del consumo previsto. */
function follow(ctx: Ctx, a: ArmyX, legs: MovementLeg[], order: ArmyOrder, dest?: LngLat): void {
  const x = airOf(a), e = envelope(a), end = dest ?? legs[legs.length - 1]!.points[legs[legs.length - 1]!.points.length - 1]!;
  settle(a, e);
  if (!a.airborne) { a.airborne = true; a.provinceId = null; a.nextFireTick = Math.max(a.nextFireTick, ctx.state.tick); }
  setRoute(ctx, a, legs, { pos: [end[0], end[1]] }, order);
  if (x.slack) {
    a.movement!.progressKm = Math.min(legs[0]!.km * 0.5, x.slack * (legs[0]!.speeds?.[0] ?? legs[0]!.speed));
    updatePosition(ctx, a); reschedule(ctx, a);
  }
  delete x.slack; delete x.eta;
  x.rem = burnAhead(a, e);
  x.readyTick = 0; delete x.rate;
  x.phase = flightPhase(a, e);
  if (order.kind !== 'patrol') delete x.home;
}
/** Vola verso un punto, virando dalla prua attuale. */
export function fly(ctx: Ctx, a: ArmyX, to: LngLat, order: ArmyOrder, o: LegOptions & { h1?: number | null } = {}): void {
  const e = envelope(a), p = pose(ctx, a, e, to);
  follow(ctx, a, [airLeg(curve(p.from, p.h0, to, o.h1 ?? null, e.turn), e, { climb: p.climb, ...o })], order, to);
}
/** Consuma il carburante del percorso già volato. */
function settle(a: Army, e: Envelope): void {
  const x = airOf(a);
  if (!a.airborne) return;
  const rem = burnAhead(a, e);
  x.fuel = Math.max(0, x.fuel - Math.max(0, (x.rem ?? rem) - rem));
  x.rem = rem;
}
/** Volo diretto alla base con avvicinamento alla pista. */
function flyHome(ctx: Ctx, a: ArmyX, b: Base, order: ArmyOrder): void {
  const e = envelope(a), to = rendezvous(ctx, a.pos, b, e)!, near = b.carrierId && haversineKm(a.pos, to) < 30;
  fly(ctx, a, to, order, { land: true, h1: near ? null : runway(ctx, b, e, bearing(a.pos, to)) });
}
function land(ctx: Ctx, a: ArmyX): void {
  const b = a.base!, x = airOf(a), keep = a.order.kind === 'patrol' && x.home && isHuman(ctx, a);
  a.movement = null; a.airborne = false;
  if (!keep) a.order = { kind: 'idle' };
  if (b.provinceId) {
    const p = ctx.world.province(b.provinceId);
    a.pos = [p.center[0], p.center[1]]; a.node = p.landNode; a.provinceId = p.id;
  } else { const c = ctx.state.armies[b.carrierId!]!; a.pos = [c.pos[0], c.pos[1]]; a.node = null; a.provinceId = null; }
  a.nextFireTick = Math.max(a.nextFireTick, ctx.state.tick + REARM);
  delete x.rem; delete x.eta; delete x.slack; delete x.home; delete x.warned; delete x.dest; delete x.axis;
  x.phase = x.fuel < 1 ? 'refuelling' : 'ready';
  x.readyTick = x.fuel < 1 ? ctx.state.tick + refuelTicks(ctx, a) : 0;
}
/** Rientro alla base; se è persa o fuori portata, alla più vicina raggiungibile. Senza approdi si resta in volo finché c'è carburante. */
export function goHome(ctx: Ctx, a: ArmyX): void {
  const x = airOf(a), e = envelope(a);
  if (!a.airborne) { if (basePos(ctx, a)) standDown(ctx, a); else evacuateArmy(ctx, a, null); return; }
  settle(a, e);
  const back: ArmyOrder = a.order.kind === 'patrol' && basePos(ctx, a) ? a.order : { kind: 'return' };
  const left = x.fuel * e.range, spare = allowance(e) * 0.6;
  let to = basePos(ctx, a);
  if (!to || haversineKm(a.pos, to) + spare > left) {
    const b = nearestBase(ctx, a, a.pos, Math.max(0, left - spare)) ?? (to ? null : nearestBase(ctx, a, a.pos, Infinity));
    if (b) {
      a.base = b; to = basePos(ctx, a);
      report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'warning', title: `${a.name} dirottato`, body: `La base di partenza non è più raggiungibile: atterraggio a ${baseName(ctx, b)}.`, pos: a.pos, armyId: a.id });
    }
  }
  if (!to) { // nessun approdo al mondo: attesa sul posto, si riprova finché dura il carburante
    const axis = a.heading, legs = [airLeg(racetrack(a.pos, e.turn, axis, e), e, { pace: e.heli ? HOVER : LOITER })];
    a.base = null;
    follow(ctx, a, legs, { kind: 'return' });
    return;
  }
  flyHome(ctx, a, a.base!, back);
  if (back.kind === 'patrol') x.home = true;
}
/** Il reparto a terra rinuncia alla missione. */
function standDown(ctx: Ctx, a: ArmyX): void {
  const x = airOf(a);
  a.order = { kind: 'idle' };
  delete x.dest;
  x.phase = x.fuel < 1 ? 'refuelling' : 'ready';
  x.readyTick = x.fuel < 1 ? ctx.state.tick + refuelTicks(ctx, a) : 0;
}
function crash(ctx: Ctx, a: ArmyX): void {
  const s = ctx.state;
  s.nations[a.owner]!.stats.unitsLost += unitCount(a);
  report(ctx, { type: 'armyDestroyed', audience: [a.owner], severity: 'danger', title: `${a.name}: velivoli perduti`, body: 'Carburante esaurito senza alcuna base raggiungibile: gli equipaggi hanno abbandonato i velivoli.', pos: [a.pos[0], a.pos[1]], armyId: a.id, data: { owner: a.owner } });
  removeArmy(ctx, a);
}
/** Chiamata dal movimento quando l'ultimo tratto è concluso. */
export function airArrived(ctx: Ctx, a: ArmyX): void {
  const o = a.order, x = airOf(a);
  x.fuel = Math.max(0, x.fuel - (x.rem ?? 0)); x.rem = 0;
  if (x.eta !== undefined) x.slack = Math.max(0, 1 / TICKS_PER_HOUR - x.eta);
  a.movement = null;
  if (o.kind === 'strike') return strike(ctx, a);
  if (o.kind === 'attackArmy') return pursue(ctx, a);
  if (o.kind === 'patrol' && !x.home) return hold(ctx, a, o);
  const to = basePos(ctx, a);
  if (!to) return goHome(ctx, a);
  const d = haversineKm(a.pos, to);
  if (d > 12) { // portaerei spostata
    if (x.fuel * envelope(a).range < d) return goHome(ctx, a);
    return flyHome(ctx, a, a.base!, o);
  }
  const rebased = o.kind === 'move', r = a.route;
  land(ctx, a);
  if (r?.status === 'active' && !r.loop && r.next === r.points.length - 1 && haversineKm(r.points[r.next]!.pos, a.pos) < 15) r.next = r.points.length;
  if (rebased) report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'info', title: `${a.name} trasferito`, pos: a.pos, armyId: a.id, body: `Nuova base: ${baseName(ctx, a.base!)}.`, ...(a.provinceId ? { provinceId: a.provinceId } : {}) });
}
/** In zona: percorre il circuito d'attesa, due giri per volta. */
function hold(ctx: Ctx, a: ArmyX, o: Extract<ArmyOrder, { kind: 'patrol' }>): void {
  const x = airOf(a), e = envelope(a), first = x.phase !== 'station';
  x.axis ??= a.heading;
  const lap = airLeg(racetrack(o.center, o.radiusKm, x.axis, e), e, { pace: e.heli ? HOVER : LOITER });
  follow(ctx, a, [lap, { ...lap }], o, o.center);
  x.phase = 'station';
  if (first) a.nextFireTick = Math.max(a.nextFireTick, ctx.state.tick + 5);
}
/** Raggio operativo misurato dalla base. */
export function inReach(ctx: Ctx, a: Army, pos: LngLat, factor = 1): boolean {
  const b = basePos(ctx, a) ?? a.pos;
  return haversineKm(b, pos) <= airAutonomy(a) * factor;
}
/** Trasferimento di sola andata fattibile con il carburante a bordo. */
export const inFerryRange = (a: Army, pos: LngLat): boolean => { const e = envelope(a); return haversineKm(a.pos, pos) + allowance(e) <= (airOf(a).fuel - RESERVE) * e.range; };

/* ── Pianificazione ── */
const prepTicks = (ctx: Ctx, a: Army, e: Envelope, quick = false): number => (quick ? ALERT : Math.max(1, Math.round((e.prep * TICKS_PER_HOUR) / 60 / Math.min(1.5, Math.max(0.7, groundSpeed(ctx, a))))));
/** Tick che mancano al decollo per un nuovo ordine; 0 se già in volo. */
function delay(ctx: Ctx, a: Army, e: Envelope, quick = false): number {
  if (a.airborne) return 0;
  const x = airOf(a), t = prepTicks(ctx, a, e, quick);
  return x.phase === 'preparing' ? Math.max(1, Math.min(t, x.readyTick - ctx.state.tick)) : t;
}
/** Carburante: disponibile, necessario e residuo; errore se non basta, avviso se il margine è ridotto. */
function fuelCheck(ctx: Ctx, a: Army, e: Envelope, needed: number, trip: string): { error: string } | { fuel: FuelInfo; warning?: string } {
  const x = airOf(a), q = (n: number) => Math.round(n * 1000) / 1000, fuel = { available: q(x.fuel), needed: q(needed), left: q(x.fuel - needed) };
  if (needed + RESERVE > x.fuel) {
    const want = (needed + RESERVE) * e.range, have = x.fuel * e.range, head = `Carburante insufficiente: ${trip} richiede ${kmText(want)} di volo, riserva compresa, ma l’autonomia attuale è di ${kmText(have)}.`;
    if (needed + RESERVE > 1) return { error: `${head} Neanche il pieno (${kmText(e.range)}) basta: trasferisci il reparto in una base più vicina.` };
    return { error: `${head} ${a.airborne ? 'Rientra alla base per il rifornimento.' : `Attendi il rifornimento: bastano circa ${timeText(refuelTicks(ctx, a, e, needed + RESERVE + 0.01))}.`}` };
  }
  return { fuel, ...(fuel.left < TIGHT ? { warning: `Margine ridotto: rientro con circa il ${Math.max(0, Math.round(fuel.left * 100))}% di carburante.` } : {}) };
}
const tooFar = (what: string, d: number, max: number): string => `${what} fuori dal raggio operativo: dista ${kmText(d)} dalla base e il limite è ${kmText(max)}. Trasferisci il reparto in una base più vicina.`;

export function planAir(ctx: Ctx, a: ArmyX, target: Exclude<MoveTarget, { cityId: CityId }>, attack: boolean): Planned {
  let pos: LngLat, order: ArmyOrder = { kind: 'move' }, base: Base | undefined, war: NationId | undefined, provinceId: ProvinceId | undefined, quick = false;
  if (attack) {
    if ('armyId' in target) {
      const t = ctx.state.armies[target.armyId];
      if (!t || !detects(ctx, a.owner, t)) return err('Bersaglio non più visibile.');
      if (friends(ctx, a.owner, t.owner)) return err('Non puoi attaccare unità amiche.');
      if (t.airborne) {
        if (!canIntercept(a)) return err('Il bersaglio è in volo: servono caccia per intercettarlo.');
        order = { kind: 'attackArmy', targetId: t.id }; quick = true;
      } else {
        if (!canStrike(a)) return err('Questi velivoli non possono attaccare bersagli in superficie: usa Pattuglia.');
        order = { kind: 'strike', targetId: t.id };
      }
      if (!atWar(ctx, a.owner, t.owner)) war = t.owner;
      pos = t.pos;
    } else if ('provinceId' in target) {
      if (!canStrike(a)) return err('Questi velivoli non possono attaccare bersagli in superficie: usa Pattuglia.');
      const p = ctx.state.provinces[target.provinceId];
      if (!p) return err('Provincia sconosciuta.');
      if (friends(ctx, a.owner, p.owner)) return err('Non puoi attaccare un territorio amico.');
      if (!atWar(ctx, a.owner, p.owner)) war = p.owner;
      pos = ctx.world.province(p.id).center; provinceId = p.id; order = { kind: 'strike', provinceId: p.id };
    } else return err('Seleziona un’armata o una provincia nemica da colpire.');
  } else if ('armyId' in target) {
    const c = ctx.state.armies[target.armyId];
    if (!c || !carrierRoom(ctx, c, a)) return err('Quella unità non può accogliere questi velivoli.');
    pos = c.pos; base = { carrierId: c.id };
  } else if ('provinceId' in target) {
    if (!ctx.state.provinces[target.provinceId]) return err('Provincia sconosciuta.');
    if (!provinceBase(ctx, a, target.provinceId)) return err('Serve una base aerea o un aeroporto amico. Per operare qui usa Pattuglia o Attacca.');
    if (!baseRoom(ctx, a, target.provinceId)) return err(`Base al completo: ${ctx.world.province(target.provinceId).cityName} può ospitare ${baseCapacity(ctx, target.provinceId)} velivoli. Amplia la base aerea o scegline un’altra.`);
    pos = ctx.world.province(target.provinceId).center; base = { provinceId: target.provinceId }; provinceId = target.provinceId;
  } else { // punto sulla mappa: base o portaerei nelle vicinanze
    const b = nearestBase(ctx, a, target.pos, 60);
    if (!b) return err('Gli aerei possono trasferirsi solo su basi aeree, aeroporti o portaerei amiche.');
    base = b; pos = posOf(ctx, b)!;
    if (b.provinceId) { provinceId = b.provinceId; if (!baseRoom(ctx, a, b.provinceId)) return err('Base al completo: amplia la base aerea o scegline un’altra.'); }
  }
  const p = sortie(ctx, a, pos, base ? { base } : { strike: true, quick });
  return 'error' in p ? p : { ...p, destination: { pos: [pos[0], pos[1]], ...(provinceId ? { provinceId } : {}) }, order, ...(base ? { base } : {}), ...(war ? { war } : {}) };
}
type Sortie = Pick<Plan, 'legs' | 'hours' | 'km' | 'embarks' | 'fuel' | 'warning'>;
/** Calcola andata, consumo con rientro e fattibilità di una missione. */
function sortie(ctx: Ctx, a: ArmyX, target: LngLat, o: { base?: Base; strike?: boolean; quick?: boolean; patrol?: Extract<ArmyOrder, { kind: 'patrol' }> }): Sortie | { error: string } {
  const e = envelope(a), home = basePos(ctx, a), x = airOf(a), wait = delay(ctx, a, e, o.quick);
  if (!o.base) {
    if (!home) return err('Il reparto non ha una base in cui rientrare: trasferiscilo prima.');
    const d = haversineKm(home, target), max = airAutonomy(a);
    if (d > max) return err(tooFar(o.patrol ? 'Zona' : 'Bersaglio', d, max));
  }
  const to = o.base ? rendezvous(ctx, a.pos, o.base, e)! : target, p = pose(ctx, a, e, to);
  let entry = to, h1: number | null = null;
  if (o.base) h1 = runway(ctx, o.base, e, bearing(p.from, to));
  else if (o.patrol) { h1 = (bearing(p.from, to) + 90) % 360; entry = racetrack(o.patrol.center, o.patrol.radiusKm, h1, e)[0]!; }
  const path = curve(p.from, p.h0, entry, h1, e.turn), make = (dash: number) => airLeg(path, e, { climb: p.climb, land: !!o.base, dash });
  let leg = make(0);
  const back = o.base ? 0 : homeNeed(e, to, home!);
  if (o.quick) { const d = make(e.max > e.cruise ? 4000 : 0); if (legBurn(d, e) + back + RESERVE <= x.fuel) leg = d; }
  else if (o.strike && !e.heli && e.max > e.cruise * 1.1) { const d = make(DASH); if (legBurn(d, e) + back + TIGHT <= x.fuel) leg = d; }
  const c = fuelCheck(ctx, a, e, legBurn(leg, e) + back, o.base ? 'il trasferimento' : 'la missione con rientro');
  if ('error' in c) return c;
  return { legs: [leg], km: leg.km, hours: legHours(leg) + wait / TICKS_PER_HOUR, embarks: false, ...c };
}
/** Applica un piano: a terra comincia la preparazione, in volo il reparto cambia rotta con una virata. */
export function launchAir(ctx: Ctx, a: ArmyX, p: Pick<Plan, 'order' | 'base' | 'legs'>): void {
  const x = airOf(a);
  if (a.airborne) {
    if (p.base) a.base = p.base;
    delete x.axis; delete x.home;
    follow(ctx, a, p.legs, p.order);
    return;
  }
  const t = delay(ctx, a, envelope(a), p.order.kind === 'attackArmy');
  a.order = p.order;
  if (p.base) x.dest = p.base; else delete x.dest;
  delete x.axis;
  x.phase = 'preparing'; x.readyTick = ctx.state.tick + t;
}
/** Fine della preparazione: l'ordine viene ricontrollato con la situazione del momento. */
function takeOff(ctx: Ctx, a: ArmyX): void {
  const o = a.order, x = airOf(a);
  let p: { legs: MovementLeg[]; base?: Base; war?: NationId } | { error: string };
  switch (o.kind) {
    case 'strike': p = planAir(ctx, a, o.targetId ? { armyId: o.targetId } : { provinceId: o.provinceId! }, true); break;
    case 'attackArmy': p = planAir(ctx, a, { armyId: o.targetId }, true); break;
    case 'move': p = x.dest ? planAir(ctx, a, x.dest.provinceId ? { provinceId: x.dest.provinceId } : { armyId: x.dest.carrierId! }, false) : { error: 'Destinazione non più valida.' }; break;
    case 'patrol': p = sortie(ctx, a, o.center, { patrol: o }); break;
    case 'return': { // rotta a tappe
      const r = a.route;
      if (!r || r.status !== 'active') return standDown(ctx, a);
      const pts = r.points.map((q) => q.pos), i = Math.min(r.next, pts.length);
      p = planAirRoute(ctx, a, r.loop ? [...pts.slice(i), ...pts.slice(0, i)] : pts.slice(i), r.loop);
      break;
    }
    default: return standDown(ctx, a);
  }
  if (!('error' in p) && p.war) p = { error: 'Siamo in pace con il proprietario del bersaglio.' };
  if ('error' in p) {
    if (o.kind === 'return' && a.route) { a.route.status = 'blocked'; a.route.reason = p.error; }
    report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'warning', title: `${a.name}: missione annullata`, body: p.error, pos: [a.pos[0], a.pos[1]], armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId } : {}) });
    return standDown(ctx, a);
  }
  if (p.base) a.base = p.base;
  delete x.dest;
  // si parte dalla pista, anche se la portaerei si è mossa
  a.pos = [...p.legs[0]!.points[0]!];
  follow(ctx, a, p.legs, a.order);
}
/** Ordine di pattuglia per l'aviazione. */
export function airPatrol(ctx: Ctx, a: ArmyX, pos: LngLat, radiusKm?: number): CommandResult {
  const order: Extract<ArmyOrder, { kind: 'patrol' }> = { kind: 'patrol', center: [pos[0], pos[1]], radiusKm: Math.min(300, Math.max(10, radiusKm ?? 60)) };
  const p = planAirPatrol(ctx, a, order.center, order.radiusKm);
  if (isError(p)) return fail(p.error);
  launchAir(ctx, a, p);
  return OK;
}
export function planAirPatrol(ctx: Ctx, a: ArmyX, pos: LngLat, radiusKm = 60): Planned {
  const order: Extract<ArmyOrder, { kind: 'patrol' }> = { kind: 'patrol', center: [pos[0], pos[1]], radiusKm }, p = sortie(ctx, a, pos, { patrol: order });
  return 'error' in p ? p : { ...p, order, destination: { pos: [pos[0], pos[1]] } };
}
/** Annulla la missione in qualunque momento: prima del decollo il reparto resta a terra, in volo rientra. */
export function airRecall(ctx: Ctx, a: ArmyX): CommandResult {
  if (!a.airborne) {
    if (a.order.kind === 'idle' && airOf(a).phase !== 'preparing') return fail('Il reparto è già alla base.');
    standDown(ctx, a);
    return OK;
  }
  a.order = { kind: 'return' };
  goHome(ctx, a);
  return OK;
}
/** Null se il reparto può ricevere subito una missione, altrimenti il motivo. */
export function airReady(ctx: Ctx, a: Army): string | null {
  const x = airOf(a);
  if (a.airborne) return 'Il reparto è già in volo.';
  if (x.phase === 'preparing' || a.order.kind !== 'idle') return 'Il reparto si sta già preparando al decollo.';
  if (!basePos(ctx, a)) return 'Il reparto non ha una base operativa.';
  if (x.fuel < 1) return `Rifornimento in corso: pronto fra ${timeText(refuelTicks(ctx, a))}.`;
  return null;
}
export const splitAir = (a: Army): AirState | null => { if (a.domain !== 'air') return null; const x = airOf(a); return { phase: x.fuel < 1 ? 'refuelling' : 'ready', fuel: x.fuel, readyTick: 0 }; };
/** Media del carburante quando due reparti si uniscono (prima di sommare le unità). */
export function mergeAir(a: Army, b: Army): void {
  if (a.domain !== 'air') return;
  const x = airOf(a), n = unitCount(a), k = unitCount(b);
  x.fuel = (x.fuel * n + airOf(b).fuel * k) / Math.max(1, n + k);
  delete x.dest;
  x.phase = x.fuel < 1 ? 'refuelling' : 'ready'; x.readyTick = 0;
}

/* ── Rotte a tappe ── */
export interface AirRoutePlan { legs: MovementLeg[]; km: number; hours: number; fuel: FuelInfo; warning?: string; base?: Base }
const MAX_LAPS = 12, MAX_LEGS = 160;
/** Volo su più tappe sorvolate con virate continue, un tratto per tappa, più il rientro. Se l'ultima tappa è un'altra base, ci si atterra. */
export function planAirRoute(ctx: Ctx, a: ArmyX, points: LngLat[], loop: boolean): AirRoutePlan | { error: string } {
  const e = envelope(a), x = airOf(a);
  if (!points.length) return err('La rotta non ha tappe.');
  if (!basePos(ctx, a)) return err('Il reparto non ha una base in cui rientrare: trasferiscilo prima.');
  const last = points[points.length - 1]!, end = loop ? null : nearestBase(ctx, a, last, 15), moves = end && (end.provinceId !== a.base?.provinceId || end.carrierId !== a.base?.carrierId) && (!end.provinceId || baseRoom(ctx, a, end.provinceId));
  const base: Base = moves ? end : a.base!, legs: MovementLeg[] = [];
  let p = pose(ctx, a, e, points[0]!), burn = 0;
  const add = (to: LngLat, home: boolean) => {
    const l = airLeg(curve(p.from, p.h0, to, home ? runway(ctx, base, e, bearing(p.from, to)) : null, e.turn), e, { climb: p.climb, land: home });
    legs.push(l); burn += legBurn(l, e);
    p = { from: to, h0: e.heli ? null : exitHeading(l), climb: false };
  };
  const back = () => homeNeed(e, p.from, posOf(ctx, base)!);
  for (let lap = 0; lap < (loop ? MAX_LAPS : 1); lap++) {
    const before = legs.length, was = p, b0 = burn;
    points.forEach((q, i) => { if (!(moves && i === points.length - 1)) add(q, false); });
    if (lap > 0 && (burn + back() + RESERVE > x.fuel || legs.length > MAX_LEGS)) { legs.length = before; p = was; burn = b0; break; }
  }
  add(rendezvous(ctx, p.from, base, e)!, true);
  const c = fuelCheck(ctx, a, e, burn, loop ? 'un giro completo della rotta' : 'la rotta con rientro');
  if ('error' in c) return c;
  return { legs, km: legs.reduce((s, l) => s + l.km, 0), hours: legs.reduce((s, l) => s + legHours(l), 0) + delay(ctx, a, e) / TICKS_PER_HOUR, ...c, ...(moves ? { base } : {}) };
}
/** Esegue la rotta di `a.route`: da terra prepara il decollo e ricalcola il piano alla partenza. */
export function startAirRoute(ctx: Ctx, a: ArmyX, plan: AirRoutePlan): void { launchAir(ctx, a, { legs: plan.legs, order: { kind: 'return' }, ...(plan.base ? { base: plan.base } : {}) }); }

/* ── Ciclo di ogni tick ── */
export function airTick(ctx: Ctx, a: ArmyX, ph: number): void {
  const x = airOf(a), tick = ctx.state.tick;
  if (!a.airborne) {
    const c = a.base?.carrierId ? ctx.state.armies[a.base.carrierId] : undefined;
    if (c) { a.pos = [c.pos[0], c.pos[1]]; a.heading = c.heading; }
    if (x.phase === 'ready' && x.fuel >= 1 && a.order.kind === 'idle') return; // fermo e pronto: il caso di gran lunga più frequente
  }
  const e = envelope(a);
  if (!a.airborne) {
    if (tick % TICKS_PER_HOUR === 0) delete x.rate; // tutti alla stessa ora: l'affollamento delle basi si conta una volta sola
    if (x.fuel < 1 && !refuelStep(ctx, a, e) && !x.warned) {
      x.warned = true;
      if (isHuman(ctx, a)) ctx.emit({ type: 'shortage', audience: [a.owner], severity: 'warning', title: `${a.name}: manca il petrolio`, body: 'Le scorte nazionali non bastano per il pieno: il rifornimento procede molto lentamente.', pos: [a.pos[0], a.pos[1]], armyId: a.id, data: { resource: 'oil' } });
    }
    if (x.phase === 'preparing') {
      if (a.order.kind === 'idle') standDown(ctx, a); else if (tick >= x.readyTick) takeOff(ctx, a);
    } else if (x.fuel < 1) {
      x.phase = 'refuelling';
      if (x.readyTick <= tick || ph % 15 === 0) x.readyTick = tick + refuelTicks(ctx, a, e);
    } else {
      x.phase = 'ready'; x.readyTick = 0;
      if (a.order.kind === 'patrol') launchAir(ctx, a, { order: a.order, legs: [] }); // la pattuglia riprende
    }
    return;
  }
  settle(a, e);
  if (a.movement) x.eta = remainingHours(a);
  if (x.fuel <= 0 && !(a.base && basePos(ctx, a) && haversineKm(a.pos, basePos(ctx, a)!) < 40)) return crash(ctx, a);
  if (!a.movement) return goHome(ctx, a);
  if (x.phase !== 'station') x.phase = flightPhase(a, e);
  const o = a.order;
  if (o.kind === 'attackArmy') { pursue(ctx, a); return; }
  if (onStation(a)) { patrolRound(ctx, a); if (!isAlive(ctx, a) || !a.movement) return; }
  if (ph % (x.phase === 'station' ? 10 : 3) === 0) { alarm(ctx, a); runGauntlet(ctx, a); if (!isAlive(ctx, a)) return; }
  if (ph % 5 === 0) watchFuel(ctx, a, e);
}
/** Rientro automatico quando resta solo il carburante per tornare; dirottamento se la base è caduta o la portaerei si è allontanata. */
function watchFuel(ctx: Ctx, a: ArmyX, e: Envelope): void {
  const x = airOf(a), to = basePos(ctx, a), inbound = (a.order.kind === 'return' && a.movement!.legs.length === 1) || x.home === true;
  if (!to) return goHome(ctx, a);
  if (inbound || a.order.kind === 'move') {
    const c = a.base?.carrierId ? ctx.state.armies[a.base.carrierId] : undefined;
    if (c && haversineKm(rendezvous(ctx, a.pos, a.base!, e)!, a.movement!.destination.pos) > 10) flyHome(ctx, a, a.base!, a.order);
    return;
  }
  if (x.fuel - homeNeed(e, a.pos, to) < (onStation(a) ? RESERVE : RESERVE * 0.5)) goHome(ctx, a);
}

/* ── Difesa aerea ── */
/** Potenza contraerea di un'armata alla distanza data. */
function flak(ctx: Ctx, s: Army, km: number): Power | null {
  const P = new Float64Array(7);
  let any = false;
  const morale = 1 + (ctx.state.nations[s.owner]?.modifiers.combat ?? 0);
  if (s.domain === 'land' && s.embarked) return null;
  for (const u of s.units) {
    const st = statOf(u), t = st.attack, best = Math.max(t.heli ?? 0, t.plane ?? 0);
    if (best < 1.5) continue;
    let r: number;
    if (s.domain === 'air') r = onStation(s) ? patrolRadius(s) : 0;
    else r = st.range > 0 ? Math.min(st.range, 190) : 0;
    if (u.type === 'sam' && s.movement) continue; // batteria in marcia: non operativa
    if (r <= 0 || km > r) continue;
    any = true;
    const e = effective(u, st) * morale;
    P[HELI]! += e * (t.heli ?? 0); P[PLANE]! += e * (t.plane ?? 0);
  }
  return any ? P : null;
}
/** Il reparto in volo attraversa zone difese: chi lo vede e ha armi pronte apre il fuoco. */
export function runGauntlet(ctx: Ctx, a: ArmyX): void {
  const src: { s: ArmyX; d: number }[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], 230, (s) => {
    if (s === a || s.owner === a.owner || s.nextFireTick > ctx.state.tick || s.stance === 'hold' || (s.domain === 'air' && !s.airborne) || !isAlive(ctx, s) || !atWar(ctx, s.owner, a.owner)) return;
    const d = haversineKm(s.pos, a.pos);
    if (d <= 200) src.push({ s, d });
  });
  if (!src.length) return;
  const stealth = isStealth(a);
  for (const { s, d } of src) {
    if (!isAlive(ctx, a)) return;
    if (!isAlive(ctx, s)) continue;
    const P = flak(ctx, s, d);
    if (!P || (stealth && !detects(ctx, s.owner, a))) continue;
    s.nextFireTick = ctx.state.tick + ROUND;
    logRanged(ctx, s, { army: a, pos: a.pos }, 'airStrike');
    a.hitTick = ctx.state.tick; a.hitBy = s.owner;
    const back = s.airborne ? powerOf(ctx, [a], 'defense', { terrain: null, bunker: 0 }) : null;
    hit(ctx, P, [a], 0.85 + ctx.rng() * 0.3, s.owner);
    if (back) hit(ctx, back, [s], 0.85 + ctx.rng() * 0.3, a.owner);
  }
}
export const canIntercept = (a: Army): boolean => a.units.some((u) => (statOf(u).attack.plane ?? 0) >= 5);
/** Allarme: contro un'incursione avvistata decollano fino a due reparti di caccia pronti nelle vicinanze. */
function alarm(ctx: Ctx, a: ArmyX): void {
  if (a.order.kind !== 'strike' && a.order.kind !== 'patrol') return;
  const src: { s: ArmyX; d: number }[] = [];
  let sent = 0;
  runtime(ctx).grid.each(a.pos[0], a.pos[1], INTERCEPT + 20, (s) => {
    if (s.domain !== 'air' || s.owner === a.owner || !isAlive(ctx, s)) return;
    if (s.order.kind === 'attackArmy' && s.order.targetId === a.id) { sent++; return; }
    const x = airOf(s);
    if (s.airborne || s.stance === 'hold' || s.order.kind !== 'idle' || x.phase === 'preparing' || x.fuel < 0.6 || s.nextFireTick > ctx.state.tick || !atWar(ctx, s.owner, a.owner) || !canIntercept(s)) return;
    const d = haversineKm(s.pos, a.pos);
    if (d <= INTERCEPT) src.push({ s, d });
  });
  src.sort((x, y) => x.d - y.d || (x.s.id < y.s.id ? -1 : 1));
  for (const { s } of src) {
    if (sent >= 2) return;
    if (!detects(ctx, s.owner, a)) continue;
    launchAir(ctx, s, { order: { kind: 'attackArmy', targetId: a.id }, legs: [] });
    sent++;
  }
}
/** L'intercettore insegue il bersaglio alla massima velocità, lo ingaggia una volta e rientra. */
function pursue(ctx: Ctx, a: ArmyX): void {
  const o = a.order as Extract<ArmyOrder, { kind: 'attackArmy' }>, t = ctx.state.armies[o.targetId], e = envelope(a), x = airOf(a), home = basePos(ctx, a);
  if (!t || !t.airborne || !home || !atWar(ctx, a.owner, t.owner) || !detects(ctx, a.owner, t)) return goHome(ctx, a);
  const d = haversineKm(a.pos, t.pos);
  if (d <= MISSILE) return duel(ctx, a, t);
  if (x.fuel - homeNeed(e, a.pos, home) < RESERVE * 2 || haversineKm(a.pos, home) > airAutonomy(a)) return goHome(ctx, a);
  const meet = posAfter(ctx, t, d / e.max);
  if (!a.movement || haversineKm(a.movement.destination.pos, meet) > 15) fly(ctx, a, meet, o, { dash: 4000 });
}
function duel(ctx: Ctx, a: ArmyX, t: ArmyX): void {
  const air = { terrain: null, bunker: 0 }, mine = powerOf(ctx, [a], 'attack', air), back = powerOf(ctx, [t], 'defense', air);
  a.nextFireTick = ctx.state.tick + ROUND * 2;
  logRanged(ctx, a, { army: t, pos: t.pos }, 'airStrike');
  t.hitTick = ctx.state.tick; t.hitBy = a.owner;
  hit(ctx, mine, [t], 0.6 * (0.85 + ctx.rng() * 0.3), a.owner);
  hit(ctx, back, [a], 0.6 * (0.85 + ctx.rng() * 0.3), t.owner);
  if (isAlive(ctx, a)) goHome(ctx, a);
}
/** Gli intercettori ormai vicini ingaggiano l'incursore prima che sganci. */
function lastDefence(ctx: Ctx, a: ArmyX): void {
  const near: ArmyX[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], 160, (s) => { if (s.airborne && s.order.kind === 'attackArmy' && s.order.targetId === a.id && isAlive(ctx, s) && haversineKm(s.pos, a.pos) <= 150) near.push(s); });
  for (const s of near) if (isAlive(ctx, a) && isAlive(ctx, s)) duel(ctx, s, a);
}

/* ── Attacchi al suolo ── */
/** Armate nemiche visibili presso una provincia, dalla più redditizia da colpire. */
function garrison(ctx: Ctx, a: ArmyX, id: ProvinceId): ArmyX[] {
  const st = ctx.world.province(id), out: ArmyX[] = [];
  runtime(ctx).grid.each(st.center[0], st.center[1], 60, (t) => {
    if (t.airborne || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || t.provinceId !== id || haversineKm(t.pos, st.center) > 60 || !detects(ctx, a.owner, t)) return;
    out.push(t);
  });
  const P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
  const v = (t: ArmyX) => Math.min(expectedDamage(P, [t]), t.units.reduce((h, u) => h + u.hp, 0));
  return out.sort((x, y) => v(y) - v(x));
}
function bombTarget(ctx: Ctx, a: ArmyX, t: ArmyX, mult: number): void {
  const air = { terrain: null, bunker: 0 }, P = powerOf(ctx, [a], 'attack', air), env = envAt(ctx, t);
  const back = powerOf(ctx, [t], 'defense', air);
  for (let c = 0; c < back.length; c++) if (c !== HELI && c !== PLANE) back[c] = 0;
  const power = t.domain === 'air' && !t.airborne ? 0 : 0.5;
  t.hitTick = ctx.state.tick; t.hitBy = a.owner;
  logRanged(ctx, a, { army: t, pos: t.pos }, 'airStrike');
  hit(ctx, P, [t], mult * (0.85 + ctx.rng() * 0.3) * cover(env), a.owner);
  if (power) hit(ctx, back, [a], power * mult * (0.85 + ctx.rng() * 0.3), t.owner);
}
/** Carburante per raggiungere un punto e poi rientrare. */
function canContinue(ctx: Ctx, a: ArmyX, pos: LngLat): boolean {
  const e = envelope(a), home = basePos(ctx, a);
  return !!home && airOf(a).fuel - homeNeed(e, a.pos, pos) - homeNeed(e, pos, home) >= RESERVE;
}
function strike(ctx: Ctx, a: ArmyX): void {
  const o = a.order as Extract<ArmyOrder, { kind: 'strike' }>;
  if (o.targetId) {
    const t = ctx.state.armies[o.targetId];
    if (t && !t.airborne && atWar(ctx, a.owner, t.owner) && detects(ctx, a.owner, t)) {
      if (haversineKm(a.pos, t.pos) > 25) { if (inReach(ctx, a, t.pos, 1.1) && canContinue(ctx, a, t.pos)) return fly(ctx, a, t.pos, o); } else {
        lastDefence(ctx, a);
        if (isAlive(ctx, a)) bombTarget(ctx, a, t, STRIKE);
      }
    }
  } else if (o.provinceId && atWar(ctx, a.owner, ctx.state.provinces[o.provinceId]!.owner)) {
    lastDefence(ctx, a);
    if (isAlive(ctx, a)) {
      const t = garrison(ctx, a, o.provinceId)[0], P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
      if (!t) logRanged(ctx, a, { province: o.provinceId, pos: ctx.world.province(o.provinceId).center }, 'airStrike');
      damageBuildings(ctx, o.provinceId, (P[BUILDING]! * STRIKE * (t ? 0.3 : 1)) / 700);
      if (t) bombTarget(ctx, a, t, STRIKE * 0.8);
    }
  }
  if (isAlive(ctx, a)) goHome(ctx, a);
}
/** Ogni ora di pattuglia: duello con chi vola nel raggio, altrimenti attacco d'opportunità al suolo. */
export function patrolRound(ctx: Ctx, a: ArmyX): void {
  if (a.nextFireTick > ctx.state.tick) return;
  a.nextFireTick = ctx.state.tick + ROUND;
  if (a.stance === 'hold' || a.stance === 'return_fire') return;
  const r = patrolRadius(a), air = { terrain: null, bunker: 0 }, P = powerOf(ctx, [a], 'attack', air), list: { t: ArmyX; v: number }[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], r + 30, (t) => {
    if (t.owner === a.owner || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || haversineKm(a.pos, t.pos) > r) return;
    const v = Math.min(expectedDamage(P, [t]), t.units.reduce((h, u) => h + u.hp, 0)) * (t.airborne ? 4 : 1);
    if (v > 1) list.push({ t, v });
  });
  list.sort((x, y) => y.v - x.v);
  for (const { t } of list.slice(0, 5)) {
    if (!detects(ctx, a.owner, t)) continue;
    if (t.airborne) {
      const back = powerOf(ctx, [t], 'defense', air);
      logRanged(ctx, a, { army: t, pos: t.pos }, 'airStrike');
      t.hitTick = ctx.state.tick; t.hitBy = a.owner;
      hit(ctx, P, [t], 0.85 + ctx.rng() * 0.3, a.owner); hit(ctx, back, [a], 0.85 + ctx.rng() * 0.3, t.owner);
    } else bombTarget(ctx, a, t, 0.6);
    return;
  }
}

/* ── Basi perdute ── */
/** Decollo d'emergenza da una base caduta, con perdite e con il solo carburante a bordo. */
function evacuateArmy(ctx: Ctx, a: ArmyX, to: NationId | null): void {
  const e = envelope(a), x = airOf(a);
  hurt(a, 0.35);
  const b = a.units.length ? nearestBase(ctx, a, a.pos, x.fuel * e.range - allowance(e) * 0.6) : null;
  if (!b) return destroyArmy(ctx, a, to);
  a.base = b;
  delete x.dest;
  flyHome(ctx, a, b, { kind: 'return' });
}
/** Una provincia ha cambiato padrone: chi era in base tenta la fuga con perdite. */
export function evacuate(ctx: Ctx, id: ProvinceId, to: string): void {
  const st = ctx.world.province(id);
  for (const key in ctx.state.armies) {
    const a = ctx.state.armies[key] as ArmyX;
    if (!a) continue;
    if (a.domain === 'air' && a.base?.provinceId === id && !friends(ctx, a.owner, to)) {
      if (a.airborne) continue; // se ne accorgerà al rientro
      evacuateArmy(ctx, a, to);
    } else if (a.domain === 'sea' && st.portNode !== undefined && a.node === st.portNode && !friends(ctx, a.owner, to)) {
      const e = ctx.world.adjacency[st.portNode]!.find((x) => x.mode === 'sea');
      hurt(a, 0.25);
      if (!e || !a.units.length) { destroyArmy(ctx, a, to); continue; }
      const n = e.a === st.portNode ? e.b : e.a;
      setRoute(ctx, a, [{ to: n, edge: e.id, mode: 'sea', points: [e.a === n ? e.geom[e.geom.length - 1]! : e.geom[0]!, e.a === n ? e.geom[0]! : e.geom[e.geom.length - 1]!], km: Math.max(0.5, e.km), speed: airSpeed(a), ...{ k0: e.a === n ? Math.max(0.5, e.km) : 0, k1: e.a === n ? 0 : Math.max(0.5, e.km) } }], { pos: ctx.world.nodes[n]!.pos }, { kind: 'move' });
    }
  }
}
function hurt(a: Army, share: number): void {
  for (let i = a.units.length - 1; i >= 0; i--) {
    const u = a.units[i]!, max = statOf(u).hp;
    u.hp = Math.round(u.hp * (1 - share) * 1000) / 1000;
    u.count = Math.min(u.count, Math.max(1, Math.ceil(u.hp / (0.6 * max))));
  }
}
/** Valore del bersaglio per l'IA: danno atteso rispetto al rischio contraereo. */
export function strikeValue(ctx: Ctx, a: Army, t: Army): number {
  const P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
  let hp = 0, flakValue = 0;
  for (const u of t.units) { hp += u.hp; flakValue += u.count * Math.max(statOf(u).defense.plane ?? 0, 0); }
  return hp > 0 ? (Math.min(1, (expectedDamage(P, [t]) * STRIKE) / hp) * armyPower(t)) / (1 + flakValue / 25) : 0;
}
export const canStrike = (a: Army): boolean => a.units.some((u) => (['soft', 'armor', 'ship', 'sub', 'building'] as TargetClass[]).some((c) => (statOf(u).attack[c] ?? 0) >= 2.5));
