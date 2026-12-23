// Avanzamento continuo delle armate lungo archi reali e rotte aeree; ingresso nei nodi, conquista, contatto.
import { TICKS_PER_HOUR, alongLine, bearing, haversineKm, lineKm, type Army, type ArmyOrder, type LngLat, type MovementLeg, type ProvinceId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { captureProvince } from '../core/helpers.ts';
import { atWar, isAlive, mayEnter, report, runtime, touch, type ArmyX } from './armies.ts';
import { airArrived } from './air.ts';
import { engage } from './combat.ts';
import { edgeKm, pointOnEdge, statics } from './statics.ts';
import { legKm, type LegX, type Route } from './pathfinding.ts';

export const CONTACT_LAND = 6, CONTACT_SEA = 12;
const DT = 1 / TICKS_PER_HOUR;

export function remainingHours(a: Army): number {
  const m = a.movement;
  if (!m) return 0;
  let h = 0;
  m.legs.forEach((l, i) => { h += i === 0 && l.speeds ? l.km / l.speed - hoursAlong(l, m.progressKm) : (l.km - (i === 0 ? m.progressKm : 0)) / l.speed; });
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
export const applyRoute = (ctx: Ctx, a: ArmyX, r: Route, destination: { provinceId?: ProvinceId; pos: LngLat }, order: ArmyOrder, append = false): void => setRoute(ctx, a, r.legs, destination, order, append);

/** Ferma l'armata dove si trova, anche a metà di un arco. */
export function halt(ctx: Ctx, a: ArmyX, order: ArmyOrder = { kind: 'idle' }): void {
  const leg = a.movement?.legs[0] as LegX | undefined;
  if (leg && leg.edge !== null) {
    const e = ctx.world.edges[leg.edge]!, km = legKm(leg, a.movement!.progressKm);
    if (km <= 1e-6) a.node = e.a; else if (km >= edgeKm(e) - 1e-6) a.node = e.b; else a.at = { edge: e.id, km };
  }
  a.movement = null; a.order = order;
}

/** In acqua: navi, o truppe imbarcate non ancora in fase di sbarco. */
export const afloat = (a: Army): boolean => a.domain === 'sea' || (a.domain === 'land' && a.embarked && a.movement?.legs[0]?.mode !== 'port');

const airCum = new WeakMap<MovementLeg, number>();
export function updatePosition(ctx: Ctx, a: ArmyX): void {
  const m = a.movement;
  if (!m) return;
  const leg = m.legs[0] as LegX;
  if (leg.edge === null) {
    let len = airCum.get(leg);
    if (len === undefined) airCum.set(leg, (len = lineKm(leg.points)));
    const p = alongLine(leg.points, (m.progressKm / leg.km) * len);
    a.pos = p.pos; a.heading = p.heading; a.provinceId = null;
    return;
  }
  const s = statics(ctx.world), e = ctx.world.edges[leg.edge]!, km = legKm(leg, m.progressKm), p = pointOnEdge(s, e, km);
  a.pos = p.pos;
  a.heading = leg.k1 >= leg.k0 ? p.heading : (p.heading + 180) % 360;
  const near = e.mode === 'land' ? s.nodeProv[km < edgeKm(e) / 2 ? e.a : e.b]! : e.mode === 'port' ? s.nodeProv[e.a]! : -1;
  a.provinceId = near >= 0 ? s.provs[near]!.id : null;
}

/** Nemici terrestri (o navali, se in acqua) a contatto con un punto. */
export function hostilesNear(ctx: Ctx, a: Army, pos: LngLat, km: number): Army[] {
  const out: Army[] = [], wet = afloat(a);
  runtime(ctx).grid.each(pos[0], pos[1], km + 6, (b) => {
    if (b !== a && b.owner !== a.owner && b.domain !== 'air' && afloat(b) === wet && atWar(ctx, a.owner, b.owner) && isAlive(ctx, b) && haversineKm(pos, b.pos) <= km) out.push(b);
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

/** Provincia terrestre ostile e sguarnita sotto i piedi dell'armata: la occupa. */
export function tryCapture(ctx: Ctx, a: ArmyX, node: number): void {
  const s = statics(ctx.world), pi = s.nodeProv[node]!;
  if (a.domain !== 'land' || s.kind[node] !== 0 || pi < 0) return;
  const id = s.provs[pi]!.id;
  if (atWar(ctx, a.owner, ctx.state.provinces[id]!.owner)) capture(ctx, a, id);
}

/** Avanza di un tick. */
export function advance(ctx: Ctx, a: ArmyX): void {
  const m = a.movement!, tick = ctx.state.tick, s = statics(ctx.world);
  let dt = tick >= m.arrivalTick && m.legs.length === 1 ? Infinity : DT;
  for (;;) {
    const leg = m.legs[0] as LegX, left = (leg.km - m.progressKm) / leg.speed;
    if (leg.edge === null && Number.isFinite(dt) && leg.speeds) {
      const g = glide(leg, m.progressKm, dt);
      if (g.km < leg.km - 1e-6) { m.progressKm = g.km; break; }
      if (m.legs.length > 1) { m.legs.shift(); m.progressKm = 0; dt = g.rest; if (a.route?.status === 'active') a.route.next = a.route.loop ? (a.route.next + 1) % a.route.points.length : a.route.next + 1; continue; }
    } else if (left > dt + 1e-9) { m.progressKm += dt * leg.speed; break; }
    if (leg.edge === null) { // volo: ultimo tratto
      a.pos = [...leg.points[leg.points.length - 1]!];
      if (leg.points.length > 1) a.heading = bearing(leg.points[leg.points.length - 2]!, a.pos);
      return airArrived(ctx, a);
    }
    const to = leg.to;
    if (to !== null && a.domain === 'land' && s.kind[to] === 0) {
      const foes = hostilesNear(ctx, a, ctx.world.nodes[to]!.pos, CONTACT_LAND);
      if (foes.length) { updatePosition(ctx, a); engage(ctx, a, foes[0]!); return; }
    }
    dt -= left;
    m.progressKm = leg.km;
    updatePosition(ctx, a);
    if (to !== null) {
      const at = ctx.world.nodes[to]!.pos;
      a.pos = [at[0], at[1]];
      const pi = s.nodeProv[to]!;
      a.provinceId = pi >= 0 ? s.provs[pi]!.id : null;
      if (a.domain === 'land') { a.embarked = s.kind[to] !== 0; tryCapture(ctx, a, to); }
      if (!isAlive(ctx, a) || a.movement !== m) return;
    }
    m.legs.shift(); m.progressKm = 0;
    const next = m.legs[0];
    if (!next) return finish(ctx, a, to, leg);
    if (to !== null && blocked(ctx, a, next, to)) {
      a.node = to; a.movement = null; a.order = { kind: 'idle' };
      report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'warning', title: `${a.name}: passaggio negato`, body: 'La provincia successiva appartiene a una nazione con cui siamo in pace.', pos: a.pos, armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId } : {}) });
      return;
    }
  }
  updatePosition(ctx, a);
}
/** Il permesso di transito può essere decaduto dopo la partenza. */
function blocked(ctx: Ctx, a: ArmyX, next: MovementLeg, here: number): boolean {
  if (a.domain !== 'land') return false;
  const s = statics(ctx.world), e = ctx.world.edges[next.edge!]!, to = e.a === here ? e.b : e.a, pi = s.nodeProv[to]!;
  if (pi < 0) return false;
  const owner = ctx.state.provinces[s.provs[pi]!.id]!.owner, hp = s.nodeProv[here]!;
  return !mayEnter(ctx, a.owner, owner) && !(hp >= 0 && ctx.state.provinces[s.provs[hp]!.id]!.owner === owner);
}
function finish(ctx: Ctx, a: ArmyX, node: number | null, leg: LegX): void {
  a.movement = null;
  if (node === null) { a.node = null; a.at = { edge: leg.edge!, km: leg.k1 }; } else { a.node = node; a.at = null; }
  const o = a.order;
  if (o.kind === 'move' || o.kind === 'return' || (o.kind === 'attackProvince' && a.domain === 'land')) a.order = { kind: 'idle' };
  touch(ctx.state);
  report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'info', title: `${a.name} a destinazione`, pos: a.pos, armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId, body: `Posizione: ${ctx.world.province(a.provinceId).cityName}.` } : {}) });
}
