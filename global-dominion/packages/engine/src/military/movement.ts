// Avanzamento continuo delle armate su archi del grafo, tratti liberi e rotte aeree; conquista, contatto, confini.
import { TICKS_PER_HOUR, bearing, haversineKm, lerpLngLat, type Army, type ArmyOrder, type LngLat, type MovementLeg, type ProvinceId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { captureProvince } from '../core/helpers.ts';
import { atWar, isAlive, mayEnter, placeName, report, runtime, touch, type ArmyX } from './armies.ts';
import { airArrived } from './air.ts';
import { engage } from './combat.ts';
import { edgeKm, pointOnEdge, statics } from './statics.ts';
import { legKm, type LegX, type Route } from './pathfinding.ts';
import { passageDenied, routeArrived, routeLegDone } from './routes.ts';

export const CONTACT_LAND = 6, CONTACT_SEA = 12;
/** Distanza dal centro amministrativo entro cui la provincia si considera occupata. */
export const CAPTURE_KM = 4;
const DT = 1 / TICKS_PER_HOUR;

/* ── Orario di marcia: velocità costante o propria di ogni segmento ── */
interface Profile { km: Float64Array; h: Float64Array }
const profiles = new WeakMap<MovementLeg, Profile>();
function profile(l: MovementLeg): Profile {
  let p = profiles.get(l);
  if (p) return p;
  const n = l.points.length, km = new Float64Array(n), h = new Float64Array(n);
  for (let i = 1; i < n; i++) km[i] = km[i - 1]! + haversineKm(l.points[i - 1]!, l.points[i]!);
  const k = km[n - 1]! > 0 ? l.km / km[n - 1]! : 1; // la lunghezza dichiarata fa fede
  for (let i = 1; i < n; i++) { km[i]! *= k; h[i] = h[i - 1]! + (km[i]! - km[i - 1]!) / Math.max(0.1, l.speeds?.[i - 1] ?? l.speed); }
  profiles.set(l, (p = { km, h }));
  return p;
}
const segmentAt = (a: Float64Array, x: number): number => { let lo = 1, hi = a.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m]! < x) lo = m + 1; else hi = m; } return lo; };
export function legHours(l: MovementLeg): number { return l.speeds ? profile(l).h[l.points.length - 1]! : l.km / l.speed; }
/** Ore impiegate per percorrere i primi `km` del tratto, e inverso. */
function hoursAt(l: MovementLeg, km: number): number {
  if (!l.speeds) return km / l.speed;
  const p = profile(l), i = segmentAt(p.km, km), d = p.km[i]! - p.km[i - 1]!;
  return d > 0 ? p.h[i - 1]! + ((p.h[i]! - p.h[i - 1]!) * Math.max(0, km - p.km[i - 1]!)) / d : p.h[i]!;
}
function kmAt(l: MovementLeg, h: number): number {
  if (!l.speeds) return h * l.speed;
  const p = profile(l), i = segmentAt(p.h, h), d = p.h[i]! - p.h[i - 1]!;
  return d > 0 ? p.km[i - 1]! + ((p.km[i]! - p.km[i - 1]!) * Math.max(0, h - p.h[i - 1]!)) / d : p.km[i]!;
}
/** Velocità in questo punto del tratto. */
export const speedNow = (l: MovementLeg, km: number): number => (l.speeds ? l.speeds[segmentAt(profile(l).km, km) - 1] ?? l.speed : l.speed);

export function remainingHours(a: Army): number {
  const m = a.movement;
  if (!m) return 0;
  let h = 0;
  m.legs.forEach((l, i) => { h += legHours(l) - (i === 0 ? hoursAt(l, m.progressKm) : 0); });
  return h;
}
/** Ore per percorrere i primi `km` di un tratto con velocità variabile. */
function hoursAlong(l: MovementLeg, km: number): number {
  let h = 0, left = km;
  for (let i = 1; i < l.points.length && left > 0; i++) { const d = Math.min(left, haversineKm(l.points[i - 1]!, l.points[i]!)); h += d / l.speeds![i - 1]!; left -= d; }
  return h;
}
/** Avanza su un tratto a velocità variabile: km raggiunti e ore avanzate. */
function glide(l: MovementLeg, km: number, dt: number): { km: number; rest: number } {
  let at = 0;
  for (let i = 1; i < l.points.length; i++) {
    const d = haversineKm(l.points[i - 1]!, l.points[i]!), end = at + d;
    if (end > km) {
      const v = l.speeds![i - 1]!, h = (end - km) / v;
      if (h > dt) return { km: km + dt * v, rest: 0 };
      dt -= h; km = end;
    }
    at = end;
  }
  return { km: l.km, rest: dt };
}
export const ticksFor = (hours: number): number => Math.max(1, Math.ceil(hours * TICKS_PER_HOUR - 1e-6));
export function reschedule(ctx: Ctx, a: Army): void { if (a.movement) a.movement.arrivalTick = ctx.state.tick + ticksFor(remainingHours(a)); }

/** Assegna un percorso (o lo accoda a quello esistente). */
export function setRoute(ctx: Ctx, a: ArmyX, legs: MovementLeg[], destination: { provinceId?: ProvinceId; pos: LngLat }, order: ArmyOrder, append = false): void {
  if (append && a.movement) { a.movement.legs.push(...legs); a.movement.destination = destination; } else {
    a.movement = { legs, progressKm: 0, arrivalTick: 0, destination };
    a.node = null; a.at = null;
  }
  a.order = order;
  reschedule(ctx, a);
}
export const applyRoute = (ctx: Ctx, a: ArmyX, r: Pick<Route, 'legs'>, destination: { provinceId?: ProvinceId; pos: LngLat }, order: ArmyOrder, append = false): void => setRoute(ctx, a, r.legs, destination, order, append);

/** Ferma l'armata dove si trova: a metà di un arco o in un punto qualsiasi. */
export function halt(ctx: Ctx, a: ArmyX, order: ArmyOrder = { kind: 'idle' }): void {
  const leg = a.movement?.legs[0] as LegX | undefined;
  if (leg && leg.edge !== null) {
    const e = ctx.world.edges[leg.edge]!, km = legKm(leg, a.movement!.progressKm);
    if (km <= 1e-6) a.node = e.a; else if (km >= edgeKm(e) - 1e-6) a.node = e.b; else a.at = { edge: e.id, km };
  }
  if (a.movement) a.restTick = ctx.state.tick;
  a.movement = null; a.order = order;
}

/** In acqua: navi, o truppe imbarcate non ancora in fase di sbarco. */
export const afloat = (a: Army): boolean => a.domain === 'sea' || (a.domain === 'land' && a.embarked && a.movement?.legs[0]?.mode !== 'port');

/** Posizione dopo `km` su un tratto (non sull'intero percorso). */
function pointOnLeg(ctx: Ctx, leg: LegX, km: number): { pos: LngLat; heading: number } {
  if (leg.edge !== null) {
    const p = pointOnEdge(statics(ctx.world), ctx.world.edges[leg.edge]!, legKm(leg, km));
    return leg.k1 >= leg.k0 ? p : { pos: p.pos, heading: (p.heading + 180) % 360 };
  }
  const p = profile(leg), i = segmentAt(p.km, km), a = leg.points[i - 1]!, b = leg.points[i]!, d = p.km[i]! - p.km[i - 1]!;
  return { pos: d > 0 ? lerpLngLat(a, b, Math.min(1, Math.max(0, km - p.km[i - 1]!) / d)) : [b[0], b[1]], heading: bearing(a, b) };
}
export function updatePosition(ctx: Ctx, a: ArmyX): void {
  const m = a.movement;
  if (!m) return;
  const leg = m.legs[0] as LegX, p = pointOnLeg(ctx, leg, m.progressKm);
  a.pos = p.pos; a.heading = p.heading;
  a.provinceId = leg.mode === 'air' ? null : whereIs(ctx, a, leg, m.progressKm);
}
/** Provincia reale sotto l'armata; lungo coste e banchine decide l'arco percorso. */
function whereIs(ctx: Ctx, a: ArmyX, leg: LegX, progress: number): ProvinceId | null {
  if (leg.mode === 'sea') return null;
  if (leg.mode === 'land') { const p = ctx.world.provinceAt(a.pos); if (p) return p; }
  if (leg.edge === null) return a.provinceId;
  const s = statics(ctx.world), e = ctx.world.edges[leg.edge]!, near = e.mode === 'port' ? s.nodeProv[e.a]! : s.nodeProv[legKm(leg, progress) < edgeKm(e) / 2 ? e.a : e.b]!;
  return near >= 0 ? s.provs[near]!.id : null;
}
/** Dove si troverà l'armata fra `hours` ore lungo il percorso attuale (l'ultimo punto se arriva prima). */
export function positionIn(ctx: Ctx, a: Army, hours: number): LngLat {
  const m = a.movement;
  if (!m || a.battleId) return [a.pos[0], a.pos[1]];
  let h = hours;
  for (let i = 0; i < m.legs.length; i++) {
    const l = m.legs[i] as LegX, done = i === 0 ? hoursAt(l, m.progressKm) : 0, left = legHours(l) - done;
    if (h < left) return pointOnLeg(ctx, l, kmAt(l, done + h)).pos;
    h -= left;
  }
  const l = m.legs[m.legs.length - 1] as LegX;
  return pointOnLeg(ctx, l, l.km).pos;
}

/** Zona di controllo: distanza a cui un'armata nemica costringe allo scontro chi si avvicina. Le trincee la allargano. */
export const contactKm = (b: Army): number => (afloat(b) ? CONTACT_SEA : b.order.kind === 'defend' && !b.movement ? CONTACT_LAND * 2 : CONTACT_LAND);
/** Nemici terrestri (o navali, se in acqua) entro `km` da un punto; con `zoc` vale la zona di controllo di ciascuno. */
export function hostilesNear(ctx: Ctx, a: Army, pos: LngLat, km: number, zoc = false): Army[] {
  const out: Army[] = [], wet = afloat(a);
  runtime(ctx).grid.each(pos[0], pos[1], (zoc ? km * 2 : km) + 6, (b) => {
    if (b !== a && b.owner !== a.owner && b.domain !== 'air' && afloat(b) === wet && atWar(ctx, a.owner, b.owner) && isAlive(ctx, b) && haversineKm(pos, b.pos) <= (zoc ? Math.max(km, contactKm(b)) : km)) out.push(b);
  });
  return out;
}

/** Conquista una provincia; aerei e navi sorpresi nella base sono gestiti da onProvinceCaptured. */
export function capture(ctx: Ctx, a: Army, id: ProvinceId): void {
  const p = ctx.state.provinces[id]!, from = p.owner, st = ctx.world.province(id), s = ctx.state;
  s.nations[a.owner]!.stats.provincesCaptured++;
  s.nations[from]!.stats.provincesLost++;
  p.buildingDamage = Math.min(1, p.buildingDamage + 0.08);
  captureProvince(ctx, id, a.owner);
  const base = { pos: st.center, provinceId: id, armyId: a.id, data: { from, to: a.owner } };
  report(ctx, { ...base, type: 'provinceCaptured', audience: [a.owner], severity: 'good', title: `${st.cityName} conquistata`, body: `${a.name} ha occupato ${st.name}, strappandola a ${ctx.world.nation(from).name}.` });
  report(ctx, { ...base, type: 'provinceLost', audience: [from], severity: 'danger', title: `${st.cityName} è caduta`, body: `${ctx.world.nation(a.owner).name} ha occupato ${st.name}.` });
}

/** Centro amministrativo ostile e sguarnito a portata di mano: la provincia è occupata. */
export function tryCapture(ctx: Ctx, a: ArmyX): void {
  if (a.domain !== 'land' || a.embarked || !a.provinceId) return;
  const p = ctx.state.provinces[a.provinceId]!;
  if (!atWar(ctx, a.owner, p.owner)) return;
  const c = ctx.world.province(p.id).center;
  if (Math.abs(c[1] - a.pos[1]) * 111 > CAPTURE_KM || haversineKm(c, a.pos) > CAPTURE_KM || hostilesNear(ctx, a, c, CONTACT_LAND).length) return;
  capture(ctx, a, p.id);
}
/** Ore di presenza indisturbata che valgono come occupazione, lontano dal centro. */
const HOLD_HOURS = 12;
/** Armata ferma da tempo in una provincia ostile senza difensori né fortificazioni: la amministra di fatto. */
export function occupy(ctx: Ctx, a: ArmyX): void {
  if (a.domain !== 'land' || a.embarked || a.movement || a.battleId || !a.provinceId || ctx.state.tick - (a.restTick ?? ctx.state.tick) < HOLD_HOURS * TICKS_PER_HOUR) return;
  const p = ctx.state.provinces[a.provinceId]!;
  if (!atWar(ctx, a.owner, p.owner) || (p.buildings.bunker ?? 0) > 0) return;
  for (const b of runtime(ctx).grid.items) if (b.provinceId === p.id && b.domain === 'land' && isAlive(ctx, b) && atWar(ctx, a.owner, b.owner)) return;
  capture(ctx, a, p.id);
}

/** Avanza di un tick. */
export function advance(ctx: Ctx, a: ArmyX): void {
  const m = a.movement!, tick = ctx.state.tick, s = statics(ctx.world);
  const from: LngLat = a.pos, prov = a.provinceId;
  let dt = tick >= m.arrivalTick ? Infinity : DT;
  for (;;) {
    const leg = m.legs[0] as LegX, done = hoursAt(leg, m.progressKm), left = legHours(leg) - done;
    if (left > dt + 1e-9) { m.progressKm = kmAt(leg, done + dt); break; }
    const end = leg.points[leg.points.length - 1]!;
    if (leg.mode === 'air') {
      a.pos = [end[0], end[1]];
      if (leg.points.length > 1) a.heading = bearing(leg.points[leg.points.length - 2]!, a.pos);
      if (m.legs.length === 1) return airArrived(ctx, a);
      dt -= left; m.legs.shift(); m.progressKm = 0;
      routeLegDone(ctx, a);
      if (a.movement !== m) return;
      continue;
    }
    const to = leg.to;
    if (to !== null && a.domain === 'land' && s.kind[to] === 0) {
      const foes = hostilesNear(ctx, a, ctx.world.nodes[to]!.pos, CONTACT_LAND);
      if (foes.length) { updatePosition(ctx, a); engage(ctx, a, foes[0]!); return; }
    }
    dt -= left;
    m.progressKm = leg.km;
    updatePosition(ctx, a);
    if (closed(ctx, a, leg, prov)) return stopAtBorder(ctx, a, from, prov);
    if (to !== null) {
      const at = ctx.world.nodes[to]!.pos;
      a.pos = [at[0], at[1]];
      const pi = s.nodeProv[to]!;
      a.provinceId = pi >= 0 ? s.provs[pi]!.id : null;
      if (a.domain === 'land') a.embarked = s.kind[to] !== 0;
    } else a.pos = [end[0], end[1]];
    tryCapture(ctx, a);
    if (!isAlive(ctx, a) || a.movement !== m) return;
    m.legs.shift(); m.progressKm = 0;
    const next = m.legs[0];
    if (!next) return finish(ctx, a, to, leg);
    if (to !== null && blocked(ctx, a, next, to)) {
      a.node = to; a.movement = null; a.restTick = tick;
      return passageDenied(ctx, a);
    }
  }
  updatePosition(ctx, a);
  const leg = m.legs[0] as LegX;
  if (closed(ctx, a, leg, prov)) return stopAtBorder(ctx, a, from, prov);
  if (leg.mode === 'land') tryCapture(ctx, a);
}
/** Il permesso di transito può essere decaduto dopo la partenza. */
function blocked(ctx: Ctx, a: ArmyX, next: MovementLeg, here: number): boolean {
  if (a.domain !== 'land' || next.edge === null) return false; // i tratti liberi sono controllati al confine
  const s = statics(ctx.world), e = ctx.world.edges[next.edge]!, to = e.a === here ? e.b : e.a, pi = s.nodeProv[to]!;
  if (pi < 0) return false;
  const owner = ctx.state.provinces[s.provs[pi]!.id]!.owner, hp = s.nodeProv[here]!;
  return !mayEnter(ctx, a.owner, owner) && !(hp >= 0 && ctx.state.provinces[s.provs[hp]!.id]!.owner === owner);
}
/** Su un tratto libero: l'armata sta entrando in un territorio che non le è più aperto? */
function closed(ctx: Ctx, a: ArmyX, leg: LegX, prov: ProvinceId | null): boolean {
  if (leg.mode !== 'land' || leg.edge !== null || !a.provinceId || a.provinceId === prov) return false;
  const owner = ctx.state.provinces[a.provinceId]!.owner;
  return !mayEnter(ctx, a.owner, owner) && (!prov || ctx.state.provinces[prov]!.owner !== owner);
}
function stopAtBorder(ctx: Ctx, a: ArmyX, from: LngLat, prov: ProvinceId | null): void {
  a.pos = [from[0], from[1]]; a.provinceId = prov; a.movement = null; a.node = null; a.at = null; a.restTick = ctx.state.tick;
  passageDenied(ctx, a);
}
function finish(ctx: Ctx, a: ArmyX, node: number | null, leg: LegX): void {
  a.movement = null; a.restTick = ctx.state.tick;
  if (node === null) { a.node = null; a.at = leg.edge === null ? null : { edge: leg.edge, km: leg.k1 }; } else { a.node = node; a.at = null; }
  touch(ctx.state);
  if (routeArrived(ctx, a)) return; // tappa intermedia, pattuglia o ricongiungimento: si prosegue
  const o = a.order;
  if (o.kind === 'defend') a.order = { kind: 'defend', since: ctx.state.tick };
  else if (o.kind === 'move' || o.kind === 'return' || o.kind === 'retreat' || (o.kind === 'attackProvince' && a.domain === 'land')) a.order = { kind: 'idle' };
  report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'info', title: `${a.name} a destinazione`, pos: a.pos, armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId, body: `Posizione: ${placeName(ctx, a.pos, a.provinceId)}.` } : {}) });
}
