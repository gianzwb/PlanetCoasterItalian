// Rotte a tappe, pattuglie di superficie e ricongiungimenti: tutto ciò che un'armata prosegue da sola dopo l'arrivo.
import { haversineKm, wrapLng, type Army, type ArmyRoute, type CommandResult, type LngLat, type MoveTarget, type NationId, type PathInfo, type ProvinceId, type QueryResults, type RoutePoint } from '@gd/shared';
import { OK, fail, type Ctx } from '../core/context.ts';
import { airReady, airRecall, mergeAir, planAirRoute, startAirRoute } from './air.ts';
import { addStacks, aircraftOn, mayEnter, report, statOf, type ArmyX } from './armies.ts';
import { removeArmy, retreat } from './combat.ts';
import { halt, legHours, ticksFor } from './movement.ts';
import { execute, isError, planOrder, planPoints, validPos, warError, type Plan } from './orders.ts';

export const MAX_POINTS = 30, MAX_SAVED = 20, MAX_NAME = 40;

/* ───────────── Convalida ───────────── */
/** Ripulisce i punti ricevuti; una città vale sempre la sua posizione esatta. */
export function cleanPoints(ctx: Ctx, list: unknown): RoutePoint[] | { error: string } {
  if (!Array.isArray(list) || !list.length) return { error: 'La rotta deve avere almeno una tappa.' };
  if (list.length > MAX_POINTS) return { error: `Una rotta può avere al massimo ${MAX_POINTS} tappe.` };
  const out: RoutePoint[] = [];
  for (const p of list as RoutePoint[]) {
    const city = p?.cityId !== undefined ? ctx.world.cities.get(p.cityId) : undefined;
    if (p?.cityId !== undefined && !city) return { error: 'Una delle città della rotta non esiste.' };
    const pos = city ? city.pos : p?.pos;
    if (!pos || !validPos(pos)) return { error: 'Una delle tappe ha coordinate non valide.' };
    const label = typeof p.label === 'string' ? p.label.trim().slice(0, MAX_NAME) : '';
    out.push({ pos: lngLat(pos), ...(city ? { cityId: city.id } : {}), ...(label ? { label } : {}) });
  }
  return out;
}
const lngLat = (p: LngLat): LngLat => [Math.abs(p[0]) > 180 ? wrapLng(p[0]) : p[0], p[1]];
export const cleanName = (n: unknown): string => String(n ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
const targetOf = (p: RoutePoint): MoveTarget => (p.cityId ? { cityId: p.cityId } : { pos: p.pos });
/** Punto geografico di una meta qualsiasi, per accodarla a una rotta. */
function pointOf(ctx: Ctx, t: MoveTarget): RoutePoint | null {
  if ('cityId' in t) { const c = ctx.world.cities.get(t.cityId); return c ? { pos: [c.pos[0], c.pos[1]], cityId: c.id, label: c.name } : null; }
  if ('provinceId' in t) { const p = ctx.world.provinces.get(t.provinceId); return p ? { pos: [p.center[0], p.center[1]], label: p.cityName } : null; }
  if ('armyId' in t) { const a = ctx.state.armies[t.armyId]; return a ? { pos: [a.pos[0], a.pos[1]] } : null; }
  return validPos(t.pos) ? { pos: lngLat(t.pos) } : null;
}

/* ───────────── Esecuzione ───────────── */
/** Marcia verso la prossima tappa; se non è possibile la rotta resta in attesa e si ritenta ogni ora. */
function proceed(ctx: Ctx, a: ArmyX): void {
  const r = a.route;
  if (!r || r.status === 'paused') return;
  for (let guard = 0; guard <= r.points.length; guard++) {
    const p = planOrder(ctx, a, targetOf(r.points[r.next]!), false);
    if (isError(p)) return block(ctx, a, p.error);
    if (p.war) return block(ctx, a, warError(ctx, p.war));
    if (r.status === 'blocked') { unblock(r); notify(ctx, a, 'info', `${a.name} riprende la rotta`); }
    if (p.legs.length) { execute(ctx, a, p); return; }
    if (!step(ctx, a)) return; // già sul posto: tappa successiva
  }
  halt(ctx, a);
}
const remaining = (r: ArmyRoute): LngLat[] => { const p = r.points.map((x): LngLat => x.pos); return r.loop ? [...p.slice(r.next), ...p.slice(0, r.next)] : p.slice(r.next); };
const unblock = (r: ArmyRoute): void => { r.status = 'active'; delete r.reason; };
/** Decollo o deviazione in volo lungo le tappe che restano. */
function proceedAir(ctx: Ctx, a: ArmyX): void {
  const r = a.route!, p = planAirRoute(ctx, a, remaining(r), r.loop);
  if ('error' in p) return block(ctx, a, p.error);
  if (r.status === 'blocked') unblock(r);
  startAirRoute(ctx, a, p);
}
/** Segna la tappa come raggiunta. Falso se la rotta è conclusa. */
function step(ctx: Ctx, a: ArmyX): boolean {
  const r = a.route!;
  r.next++;
  if (r.next < r.points.length) return true;
  if (r.loop) { r.next = 0; return true; }
  a.route = null;
  if (a.domain !== 'air') a.order = { kind: 'idle' };
  notify(ctx, a, 'good', `${a.name}: rotta completata`, a.domain === 'air' ? 'Il reparto rientra alla base.' : undefined);
  return false;
}
function block(ctx: Ctx, a: ArmyX, reason: string): void {
  const r = a.route!, first = r.status !== 'blocked';
  r.status = 'blocked'; r.reason = reason;
  if (a.domain !== 'air') halt(ctx, a);
  if (first) notify(ctx, a, 'warning', `${a.name}: rotta interrotta`, `${reason} Nuovo tentativo ogni ora.`);
}
function notify(ctx: Ctx, a: Army, severity: 'info' | 'good' | 'warning', title: string, body?: string): void {
  report(ctx, { type: 'armyArrived', audience: [a.owner], severity, title, ...(body ? { body } : {}), pos: [a.pos[0], a.pos[1]], armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId } : {}) });
}
/** Chiamata all'arrivo di truppe e navi. Vero se l'armata ha altro da fare. */
export function routeArrived(ctx: Ctx, a: ArmyX): boolean {
  if (a.order.kind === 'patrol') { nextPatrol(ctx, a); return true; }
  if (a.order.kind === 'join') { followJoin(ctx, a); return true; }
  if (a.route?.status !== 'active' || a.order.kind !== 'move') return false;
  if (step(ctx, a)) proceed(ctx, a);
  return true;
}
/** Un tratto di volo intermedio è finito: una tappa in meno. */
export function routeLegDone(ctx: Ctx, a: ArmyX): void {
  if (a.route?.status === 'active' && a.order.kind === 'return') step(ctx, a);
}
/** Passaggio negato al confine: si cerca un'altra strada, altrimenti ci si ferma. */
export function passageDenied(ctx: Ctx, a: ArmyX, dest: { provinceId?: ProvinceId; pos: LngLat }): void {
  if (a.route?.status === 'active' && a.order.kind === 'move') { proceed(ctx, a); return; }
  if (a.order.kind === 'patrol') { nextPatrol(ctx, a); return; }
  const p = a.order.kind === 'move' ? planOrder(ctx, a, { pos: dest.pos }, false) : null;
  if (p && !isError(p) && !p.war && p.legs.length) { execute(ctx, a, p); notify(ctx, a, 'warning', `${a.name} cambia percorso`, 'Il passaggio previsto non è più consentito.'); return; }
  a.order = { kind: 'idle' };
  notify(ctx, a, 'warning', `${a.name}: passaggio negato`, 'Il territorio successivo appartiene a una nazione con cui siamo in pace.');
}
/** Controllo orario: ripartenze dopo battaglie, rifornimenti e blocchi. */
export function routeHourly(ctx: Ctx, a: ArmyX): void {
  if (a.battleId || a.movement) return;
  if (a.domain === 'air') {
    const r = a.route;
    if (!r || r.status === 'paused' || a.airborne) return;
    if (r.next >= r.points.length) { a.route = null; notify(ctx, a, 'good', `${a.name}: rotta completata`); return; }
    if (airReady(ctx, a) === null) proceedAir(ctx, a);
    return;
  }
  if (a.order.kind === 'patrol') { nextPatrol(ctx, a); return; }
  if (a.route && a.route.status !== 'paused' && (a.order.kind === 'idle' || a.order.kind === 'move')) proceed(ctx, a);
}

/* ───────────── Pattuglia di superficie ───────────── */
const offset = (c: LngLat, km: number, deg: number): LngLat => {
  const r = (deg * Math.PI) / 180, lat = c[1] + (Math.cos(r) * km) / 111.2;
  return [wrapLng(c[0] + (Math.sin(r) * km) / (111.2 * Math.max(0.1, Math.cos((c[1] * Math.PI) / 180)))), Math.max(-84, Math.min(84, lat))];
};
/** Prossimo punto del giro attorno al centro della zona. Se nessuno è raggiungibile si sorveglia da fermi e si ritenta. */
export function nextPatrol(ctx: Ctx, a: ArmyX): boolean {
  const o = a.order;
  if (o.kind !== 'patrol') return false;
  const dx = (a.pos[0] - o.center[0]) * Math.cos((o.center[1] * Math.PI) / 180), dy = a.pos[1] - o.center[1];
  const now = haversineKm(a.pos, o.center) > 1 ? (Math.atan2(dx, dy) * 180) / Math.PI : 0;
  for (const turn of [72, 144, 216, 288, 0]) {
    const p = planOrder(ctx, a, { pos: offset(o.center, o.radiusKm * 0.8, now + turn) }, false);
    if (isError(p) || p.war || !p.legs.length || p.embarks || haversineKm(p.destination.pos, o.center) > o.radiusKm * 1.4 || p.km > o.radiusKm * 8) continue;
    execute(ctx, a, { ...p, order: o });
    return true;
  }
  return false;
}

/* ───────────── Ricongiungimento ───────────── */
/** `b` confluisce in `a`. */
export function absorb(ctx: Ctx, a: ArmyX, b: ArmyX): void {
  mergeAir(a, b);
  addStacks(a, b.units);
  a.nextFireTick = Math.max(a.nextFireTick, b.nextFireTick);
  for (const f of aircraftOn(ctx.state, b.id)) f.base = { carrierId: a.id };
  removeArmy(ctx, b);
}
const JOIN_KM = 3;
/** Raggiunge l'armata scelta, seguendola se si sposta, e vi si unisce. */
export function followJoin(ctx: Ctx, a: ArmyX): void {
  if (a.order.kind !== 'join' || a.battleId) return;
  const t = ctx.state.armies[a.order.targetId] as ArmyX | undefined;
  if (!t || t.owner !== a.owner || t.domain !== a.domain) { halt(ctx, a); notify(ctx, a, 'warning', `${a.name}: ricongiungimento annullato`, 'L’armata da raggiungere non esiste più.'); return; }
  if (haversineKm(a.pos, t.pos) < JOIN_KM && a.embarked === t.embarked) {
    if (t.battleId) { if (a.movement) halt(ctx, a, a.order); return; }
    const dest = t.movement?.destination.pos;
    absorb(ctx, t, a);
    if (dest) { // comanda l'unità più lenta: il percorso va ricalcolato
      const p = planOrder(ctx, t, { pos: dest }, false);
      if (!isError(p) && !p.war && p.legs.length) execute(ctx, t, { ...p, order: t.order });
    }
    notify(ctx, t, 'info', `${a.name} si è unita a ${t.name}`);
    return;
  }
  if (a.movement && haversineKm(a.movement.destination.pos, t.pos) < 5) return;
  const p = planOrder(ctx, a, { armyId: t.id }, false);
  if (isError(p) || p.war || !p.legs.length) { if (a.movement) halt(ctx, a, a.order); return; }
  execute(ctx, a, { ...p, order: a.order });
}

/* ───────────── Comandi ───────────── */
/** Avvia subito la rotta assegnata: se la prima tappa è impossibile il comando fallisce e nulla cambia. */
function launch(ctx: Ctx, a: ArmyX, r: ArmyRoute): CommandResult {
  const active = r.status === 'active', air = a.domain === 'air';
  if (active) {
    if (air) { const p = planAirRoute(ctx, a, remaining(r), r.loop); if ('error' in p) return fail(p.error); } else {
      const p = planOrder(ctx, a, targetOf(r.points[r.next]!), false);
      if (isError(p)) return fail(p.error);
      if (p.war) return fail(warError(ctx, p.war));
    }
  }
  if (a.battleId && !retreat(ctx, a)) return fail('L’armata è stata annientata durante lo sganciamento.');
  a.route = r;
  if (!active) stand(ctx, a); else if (air) proceedAir(ctx, a); else { a.order = { kind: 'move' }; proceed(ctx, a); }
  return OK;
}
export function setRouteCommand(ctx: Ctx, a: ArmyX, points: RoutePoint[], c: { loop?: boolean; name?: string; paused?: boolean }): CommandResult {
  const name = cleanName(c.name);
  return launch(ctx, a, { ...(name ? { name } : {}), points: points.map((p) => ({ ...p, pos: [p.pos[0], p.pos[1]] })), next: 0, loop: c.loop === true && points.length > 1, status: c.paused === true ? 'paused' : 'active' });
}
/** Modifica durante la marcia: si ricalcola solo se cambia la tappa in corso. */
export function editRouteCommand(ctx: Ctx, a: ArmyX, points: RoutePoint[], next: number, loop?: boolean): CommandResult {
  const old = a.route;
  if (!old) return fail('L’armata non sta seguendo una rotta.');
  const n = Math.min(points.length - 1, Math.max(0, Number.isInteger(next) ? next : 0)), was = old.points[old.next]?.pos, now = points[n]!.pos;
  const r: ArmyRoute = { ...old, points, next: n, loop: (loop ?? old.loop) && points.length > 1 };
  const same = !!was && was[0] === now[0] && was[1] === now[1];
  if (r.status === 'paused' || (a.domain !== 'air' && same && (a.movement || a.battleId) && r.status === 'active')) { a.route = r; return OK; }
  unblock(r);
  if (a.battleId) { a.route = r; a.movement = null; a.order = { kind: 'move' }; return OK; } // riprende dalla nuova tappa dopo lo scontro
  return launch(ctx, a, r);
}
/** Interrompe il moto; gli aerei rientrano, chi combatte continua a combattere. */
function stand(ctx: Ctx, a: ArmyX): CommandResult {
  if (a.domain === 'air') { if (a.airborne || a.order.kind !== 'idle') airRecall(ctx, a); } else if (a.battleId) { a.movement = null; a.order = { kind: 'idle' }; } else halt(ctx, a);
  return OK;
}
export function pauseRoute(ctx: Ctx, a: ArmyX): CommandResult {
  const r = a.route!;
  r.status = 'paused'; delete r.reason;
  return stand(ctx, a);
}
export function routeControlCommand(ctx: Ctx, a: ArmyX, action: 'pause' | 'resume' | 'skip' | 'cancel'): CommandResult {
  const r = a.route;
  if (!r) return fail('L’armata non sta seguendo una rotta.');
  switch (action) {
    case 'pause': return pauseRoute(ctx, a);
    case 'resume': {
      if (r.status === 'active') return OK;
      const next = { ...r };
      unblock(next);
      if (a.battleId) { a.route = next; a.order = { kind: 'move' }; return OK; }
      return launch(ctx, a, next);
    }
    case 'skip': {
      if (r.next + 1 >= r.points.length && !r.loop) return routeControlCommand(ctx, a, 'cancel');
      const next: ArmyRoute = { ...r, next: (r.next + 1) % r.points.length };
      if (r.status === 'paused') { a.route = next; return OK; }
      unblock(next);
      if (a.battleId) { a.route = next; a.movement = null; return OK; }
      return launch(ctx, a, next);
    }
    case 'cancel': a.route = null; return stand(ctx, a);
    default: return fail('Azione sulla rotta non valida.');
  }
}
/** `move` con append: la meta diventa l'ultima tappa della rotta (creata al momento, se manca). Null se non c'è nulla a cui accodarla. */
export function appendPoint(ctx: Ctx, a: ArmyX, t: MoveTarget): CommandResult | null {
  const p = pointOf(ctx, t);
  if (!p) return fail('Destinazione sconosciuta.');
  if (!a.route && !(a.movement && a.order.kind === 'move')) return null;
  if (a.domain === 'land') {
    const id = ctx.world.provinceAt(p.pos), owner = id ? ctx.state.provinces[id]!.owner : null;
    if (owner && !mayEnter(ctx, a.owner, owner)) return fail(warError(ctx, owner));
  }
  if (a.route) {
    if (a.route.points.length >= MAX_POINTS) return fail(`Una rotta può avere al massimo ${MAX_POINTS} tappe.`);
    if (a.domain === 'air' && a.route.status === 'active') return editRouteCommand(ctx, a, [...a.route.points, p], a.route.next);
    a.route.points.push(p);
    return OK;
  }
  const d = a.movement!.destination, r: ArmyRoute = { points: [{ pos: [d.pos[0], d.pos[1]] }, p], next: 0, loop: false, status: 'active' };
  if (a.domain === 'air') return launch(ctx, a, r);
  a.route = r;
  return OK;
}

/* ───────────── Rotte salvate ───────────── */
export function saveRouteCommand(ctx: Ctx, n: NationId, c: { name: string; points: RoutePoint[]; loop: boolean; routeId?: string }): CommandResult {
  const points = cleanPoints(ctx, c.points), name = cleanName(c.name), all = ctx.state.savedRoutes;
  if ('error' in points) return fail(points.error);
  if (!name) return fail('Dai un nome alla rotta.');
  const old = c.routeId !== undefined ? all[c.routeId] : undefined;
  if (c.routeId !== undefined && old?.owner !== n) return fail('Rotta salvata non trovata.');
  if (!old && Object.values(all).filter((r) => r.owner === n).length >= MAX_SAVED) return fail(`Puoi salvare al massimo ${MAX_SAVED} rotte: eliminane una.`);
  const id = old?.id ?? ctx.nextId('R');
  all[id] = { id, owner: n, name, points, loop: c.loop === true && points.length > 1 };
  return OK;
}
export function deleteRouteCommand(ctx: Ctx, n: NationId, id: string): CommandResult {
  if (ctx.state.savedRoutes[id]?.owner !== n) return fail('Rotta salvata non trovata.');
  delete ctx.state.savedRoutes[id];
  return OK;
}

/* ───────────── Anteprima ───────────── */
const toInfo = (ctx: Ctx, p: Plan, from: LngLat, before: number): PathInfo => ({
  ok: true, points: planPoints(ctx, p, from), km: Math.round(p.km * 10) / 10, hours: p.hours, arrivalTick: ctx.state.tick + (p.legs.length || before ? ticksFor(before + p.hours) : 0),
  ...(p.war ? { willDeclareWarOn: p.war } : {}), ...(p.embarks ? { embarks: true } : {}),
});
/** Tratti fra una tappa e l'altra per l'armata più lenta del gruppo; con `loop` si aggiunge il ritorno alla prima tappa. */
export function previewRoute(ctx: Ctx, list: ArmyX[], raw: unknown, loop: boolean): QueryResults['previewRoute'] {
  const none = { km: 0, hours: 0, legs: [] as PathInfo[] }, points = cleanPoints(ctx, raw);
  if (!list.length) return { ok: false, error: 'Nessuna armata selezionata.', ...none };
  if ('error' in points) return { ok: false, error: points.error, ...none };
  const pace = (x: Army) => Math.min(...x.units.map((u) => statOf(u).speed)), a = [...list].sort((x, y) => pace(x) - pace(y))[0]!;
  if (a.domain === 'air') {
    const p = planAirRoute(ctx, a, points.map((x) => x.pos), loop);
    if ('error' in p) return { ok: false, error: p.error, ...none };
    let h = p.hours - p.legs.reduce((s, l) => s + legHours(l), 0); // preparazione a terra
    const legs = p.legs.map((l): PathInfo => { const hours = legHours(l); h += hours; return { ok: true, points: l.points, km: Math.round(l.km * 10) / 10, hours, arrivalTick: ctx.state.tick + ticksFor(h) }; });
    if (p.warning && legs.length) legs[0]!.warning = p.warning;
    return { ok: true, km: Math.round(p.km), hours: p.hours, legs, fuel: p.fuel };
  }
  const legs: PathInfo[] = [];
  let km = 0, hours = 0, x: ArmyX = { ...a, battleId: null };
  for (const q of loop && points.length > 1 ? [...points, points[0]!] : points) {
    const p = planOrder(ctx, x, targetOf(q), false);
    if (isError(p)) { legs.push({ ok: false, error: p.error, points: [], km: 0, hours: 0, arrivalTick: ctx.state.tick }); return { ok: false, error: `Tappa ${legs.length}: ${p.error}`, km: Math.round(km), hours, legs }; }
    legs.push(toInfo(ctx, p, x.pos, hours));
    km += p.km; hours += p.hours;
    if (!p.legs.length) continue;
    const l = p.legs[p.legs.length - 1]!, end = p.destination.pos, node = l.to, kind = node !== null ? ctx.world.nodes[node]!.kind : null, wet = kind ? kind !== 'land' : l.mode === 'sea';
    x = { ...x, movement: null, at: null, pos: [end[0], end[1]], node, provinceId: node !== null ? ctx.world.nodes[node]!.provinceId ?? null : wet ? null : ctx.world.provinceAt(end), embarked: x.domain === 'land' && wet };
  }
  return { ok: true, km: Math.round(km), hours, legs };
}
