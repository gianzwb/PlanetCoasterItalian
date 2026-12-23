// Profilo di volo e carburante: traiettorie con virate vere, velocità per segmento, consumi, rifornimento a terra.
import { TICKS_PER_HOUR, UNITS, bearing, greatCircle, haversineKm, lerpLngLat, type AirState, type Army, type GameState, type LngLat, type MovementLeg, type ProvinceId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { buildingLevel } from '../core/helpers.ts';
import { carrierSlots, statOf, unitCount } from './armies.ts';

/** Estensioni serializzabili di AirState, usate solo dall'aviazione. */
export interface AirX extends AirState {
  /** Consumo ancora previsto sul percorso in corso (quota di serbatoio). */
  rem?: number;
  /** Pattuglia che sta rientrando: atterra, fa il pieno e, se la nazione è umana, riparte. */
  home?: boolean;
  /** Base di arrivo di un trasferimento non ancora partito. */
  dest?: NonNullable<Army['base']>;
  /** Asse del circuito d'attesa. */
  axis?: number;
  /** Ore di volo rimaste sul percorso: l'avanzo del tick d'arrivo passa al tratto successivo, senza soste in aria. */
  eta?: number;
  slack?: number;
  /** Ritmo di rifornimento della base, aggiornato ogni ora. */
  rate?: number;
  /** Carenza di petrolio già segnalata in questa sosta. */
  warned?: boolean;
}
export const airOf = (a: Army): AirX => (a.air ??= { phase: 'ready', fuel: 1, readyTick: 0 }) as AirX;

/* ── Prestazioni del reparto: comanda il velivolo peggiore ── */
export interface Envelope { cruise: number; max: number; range: number; turn: number; prep: number; refuel: number; /** Petrolio per un pieno dell'intero reparto. */ tank: number; heli: boolean }
export function envelope(a: Army): Envelope {
  const e: Envelope = { cruise: Infinity, max: Infinity, range: Infinity, turn: 0, prep: 0, refuel: 0, tank: 0, heli: true };
  for (const u of a.units) {
    const s = statOf(u), f = s.air ?? { cruise: s.speed, max: s.speed, rangeKm: s.autonomy * 2.5, oilPerHour: 0, refuelMinutes: 60, prepMinutes: 30, turnRadiusKm: 10 };
    e.cruise = Math.min(e.cruise, f.cruise); e.max = Math.min(e.max, f.max); e.range = Math.min(e.range, f.rangeKm);
    e.turn = Math.max(e.turn, f.turnRadiusKm); e.prep = Math.max(e.prep, f.prepMinutes); e.refuel = Math.max(e.refuel, f.refuelMinutes);
    e.tank += (u.count * f.oilPerHour * f.rangeKm) / f.cruise;
    if (UNITS[u.type].category !== 'helicopter') e.heli = false;
  }
  if (!Number.isFinite(e.cruise)) return { cruise: 400, max: 400, range: 1000, turn: 5, prep: 30, refuel: 60, tank: 0, heli: false };
  e.max = Math.max(e.max, e.cruise);
  return e;
}
export const rangeLeftKm = (_ctx: Ctx, a: Army): number => Math.round(airOf(a).fuel * envelope(a).range);

/* ── Consumi ── */
/** Consumo orario relativo alla crociera: minimo in attesa, forte alla massima velocità. */
const thirst = (x: number): number => (x <= 0.75 ? 0.65 : x <= 1 ? 0.65 + (x - 0.75) * 1.4 : x ** 2.4);
export const LOITER = 0.75, HOVER = 0.4;

interface Track { km: number[]; burn: number[]; up: number; down: number }
const tracks = new WeakMap<MovementLeg, Track>();
/** Distanze e consumi progressivi (in km equivalenti di crociera), inizio e fine delle rampe di velocità. */
function trackOf(l: MovementLeg, cruise: number): Track {
  let t = tracks.get(l);
  if (!t) {
    t = { km: [0], burn: [0], up: 0, down: 0 };
    const v = (i: number) => l.speeds?.[i] ?? l.speed;
    for (let i = 1; i < l.points.length; i++) {
      const d = haversineKm(l.points[i - 1]!, l.points[i]!), x = v(i - 1) / cruise;
      t.km.push(t.km[i - 1]! + d); t.burn.push(t.burn[i - 1]! + (d * thirst(x)) / x);
    }
    const n = l.points.length - 1;
    t.down = t.km[n]!;
    let i = 0;
    if (v(0) < 0.6 * cruise) while (i < n && v(i) < 0.95 * cruise) i++;
    t.up = t.km[i]!;
    let j = n;
    if (v(n - 1) < 0.6 * cruise) while (j > i && v(j - 1) < 0.95 * cruise) j--;
    t.down = t.km[j]!;
    tracks.set(l, t);
  }
  return t;
}
const interp = (xs: number[], ys: number[], x: number): number => {
  let lo = 0, hi = xs.length - 1;
  if (x >= xs[hi]!) return ys[hi]!;
  while (lo < hi - 1) { const m = (lo + hi) >> 1; if (xs[m]! <= x) lo = m; else hi = m; }
  const w = xs[hi]! - xs[lo]!;
  return w > 0 ? ys[lo]! + ((ys[hi]! - ys[lo]!) * (x - xs[lo]!)) / w : ys[lo]!;
};
/** Quota di serbatoio ancora da consumare sul percorso in corso. */
export function burnAhead(a: Army, e: Envelope): number {
  const m = a.movement;
  if (!m) return 0;
  let km = 0;
  m.legs.forEach((l, i) => { const t = trackOf(l, e.cruise); km += t.burn[t.burn.length - 1]! - (i === 0 ? interp(t.km, t.burn, m.progressKm) : 0); });
  return km / e.range;
}
export const legBurn = (l: MovementLeg, e: Envelope): number => { const t = trackOf(l, e.cruise); return t.burn[t.burn.length - 1]! / e.range; };
/** Fase di volo dedotta dalla posizione lungo il percorso. */
export function flightPhase(a: Army, e: Envelope): AirState['phase'] {
  const m = a.movement!, l = m.legs[0]!, t = trackOf(l, e.cruise), end = t.km[t.km.length - 1]!, last = m.legs.length === 1;
  if (m.progressKm < t.up) return 'takeoff';
  if (last && t.down < end && m.progressKm >= t.down) return end - m.progressKm < (e.heli ? 3 : 12) ? 'landing' : 'approach';
  return 'cruise';
}

/* ── Traiettorie ── */
const R = 6371, rad = Math.PI / 180;
/** Punto a `km` da `p` nella direzione data. */
export function destination(p: LngLat, deg: number, km: number): LngLat {
  const d = km / R, b = deg * rad, la = p[1] * rad, s = Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b), lat = Math.asin(Math.max(-1, Math.min(1, s)));
  const lng = p[0] + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * s) / rad;
  return [((((lng + 180) % 360) + 360) % 360) - 180, lat / rad];
}
const norm = (d: number): number => { const x = ((d % 360) + 360) % 360; return x > 359.8 ? 0 : x; };
/** Differenza fra due direzioni, 0-180. */
export const angle = (a: number, b: number): number => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const ARC = 12; // gradi fra due punti di una virata
function arc(center: LngLat, from: number, sweep: number, side: number, r: number, out: LngLat[]): void {
  const n = Math.max(1, Math.ceil(sweep / ARC));
  for (let i = 1; i <= n; i++) out.push(destination(center, from + side * ((sweep * i) / n) - side * 90, r));
}
/**
 * Percorso con raggio di virata costante (alla Dubins): virata iniziale dalla prua `h0`, tratto diretto, virata finale per arrivare con prua `h1`.
 * Prua null = libera. Le direzioni sono calcolate sulla sfera, quindi vale a qualunque distanza.
 */
export function curve(from: LngLat, h0: number | null, to: LngLat, h1: number | null, r: number): LngLat[] {
  let best: { len: number; build: () => LngLat[] } | null = null;
  const sides = (h: number | null) => (h === null ? [0] : [1, -1]);
  for (const s0 of sides(h0)) for (const s1 of sides(h1)) {
    const c0 = s0 ? destination(from, h0! + s0 * 90, r) : from, c1 = s1 ? destination(to, h1! + s1 * 90, r) : to;
    const d = haversineKm(c0, c1), k = s0 && s1 ? (s0 === s1 ? 0 : 2 * r) : s0 || s1 ? r : 0;
    if (d < k) continue;
    const off = k > 0 ? (Math.asin(Math.min(1, k / d)) / rad) * (s0 || -s1) : 0, out0 = bearing(c0, c1) + off, in1 = (d < 0.01 ? out0 : bearing(c1, c0) + 180) + off;
    const a0 = s0 ? norm(s0 * (out0 - h0!)) : 0, a1 = s1 ? norm(s1 * (h1! - in1)) : 0;
    const len = Math.sqrt(Math.max(0, d * d - k * k)) + (a0 + a1) * rad * r;
    if (best && best.len <= len) continue;
    best = { len, build: () => {
      const out: LngLat[] = [[from[0], from[1]]];
      if (a0 > 0.2) arc(c0, h0!, a0, s0, r, out);
      const p = out[out.length - 1]!, q = s1 && a1 > 0.2 ? destination(c1, in1 - s1 * 90, r) : to;
      if (haversineKm(p, q) > 0.2) for (const x of greatCircle(p, q, 120).slice(1)) out.push(x);
      if (s1 && a1 > 0.2) arc(c1, in1, a1, s1, r, out);
      return out;
    } };
  }
  const pts = (best ?? { build: () => [from, to] as LngLat[] }).build();
  pts[pts.length - 1] = [to[0], to[1]];
  return pts;
}

const RAMP: [km: number, share: number][] = [[4, 0.35], [10, 0.5], [20, 0.65], [35, 0.8], [55, 0.92]], RAMP_HELI: typeof RAMP = [[0.8, 0.35], [2.2, 0.6], [4.5, 0.85]];
export interface LegOptions { climb?: boolean; land?: boolean; /** Km finali alla velocità massima. */ dash?: number; /** Quota della crociera (attesa). */ pace?: number }
const round = (x: number): number => Math.round(x * 1e5) / 1e5;
/** Trasforma una traiettoria in tratto di volo con velocità per segmento: salita, crociera, scatto finale, discesa. */
export function airLeg(pts: LngLat[], e: Envelope, o: LegOptions = {}): MovementLeg {
  const raw: LngLat[] = pts.map((p) => [round(p[0]), round(p[1])]), cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1]! + haversineKm(raw[i - 1]!, raw[i]!));
  const total = cum[cum.length - 1]!, ramp = e.heli ? RAMP_HELI : RAMP, k = Math.min(1, (total * 0.45) / ramp[ramp.length - 1]![0]);
  const dash = o.dash ? Math.min(o.dash, total * 0.8) : 0, base = e.cruise * (o.pace ?? 1), cuts: number[] = [];
  for (const [km] of ramp) { if (o.climb) cuts.push(km * k); if (o.land) cuts.push(total - km * k); }
  if (dash) cuts.push(total - dash, total - dash * 0.85);
  const speedAt = (x: number): number => {
    let v = base;
    if (dash && x > total - dash) v = x > total - dash * 0.85 ? e.max : (base + e.max) / 2;
    if (o.climb) for (const [km, s] of ramp) if (x < km * k) { v = Math.min(v, e.cruise * s); break; }
    if (o.land) for (const [km, s] of ramp) if (total - x < km * k) { v = Math.min(v, e.cruise * s); break; }
    return Math.round(v * 10) / 10;
  };
  cuts.sort((a, b) => a - b);
  const points: LngLat[] = [raw[0]!], speeds: number[] = [];
  let at = 0, c = 0;
  const push = (p: LngLat, x: number) => { if (x - at < 0.05 && points.length > 1) { points[points.length - 1] = p; return; } points.push(p); speeds.push(speedAt((at + x) / 2)); at = x; };
  for (let i = 1; i < raw.length; i++) {
    for (; c < cuts.length && cuts[c]! < cum[i]! - 0.05; c++) if (cuts[c]! > cum[i - 1]! + 0.05) { const q = lerpLngLat(raw[i - 1]!, raw[i]!, (cuts[c]! - cum[i - 1]!) / (cum[i]! - cum[i - 1]!)); push([round(q[0]), round(q[1])], cuts[c]!); }
    push(raw[i]!, cum[i]!);
  }
  if (points.length < 2) { points.push([raw[raw.length - 1]![0], raw[raw.length - 1]![1]]); speeds.push(speedAt(0)); }
  let km = 0, h = 0;
  for (let i = 1; i < points.length; i++) { const d = haversineKm(points[i - 1]!, points[i]!); km += d; h += d / speeds[i - 1]!; }
  km = Math.max(0.01, km);
  return { to: null, edge: null, mode: 'air', points, km, speed: h > 0 ? km / h : speeds[0]!, speeds };
}
export const legHours = (l: MovementLeg): number => l.km / l.speed;
/** Prua all'uscita di un tratto. */
export const exitHeading = (l: MovementLeg): number => bearing(l.points[l.points.length - 2]!, l.points[l.points.length - 1]!);

/** Circuito d'attesa a ippodromo attorno a un centro: due rettilinei paralleli all'asse e due virate. Il primo punto è l'ingresso, con prua = asse. */
export function racetrack(center: LngLat, radiusKm: number, axis: number, e: Envelope): LngLat[] {
  const reach = e.heli ? Math.min(Math.max(radiusKm, 6), 15) : Math.max(radiusKm, e.turn), r = Math.min(reach, Math.max(e.turn, reach * 0.4)), s = reach - r;
  const at = (along: number, side: number): LngLat => destination(destination(center, axis, along), axis + 90, side);
  const out: LngLat[] = [at(-s, -r)];
  if (s > 0.5) out.push(at(s, -r));
  arc(destination(center, axis, s), axis, 180, 1, r, out);
  if (s > 0.5) out.push(at(-s, r));
  arc(destination(center, axis, -s), axis + 180, 180, 1, r, out);
  out[out.length - 1] = [out[0]![0], out[0]![1]];
  return out;
}

/* ── Basi: posti e velocità di rifornimento ── */
/** Velivoli che una provincia può ospitare: piazzole dell'aeroporto civile più quelle della base aerea. */
export function baseCapacity(ctx: Ctx, id: ProvinceId): number {
  const l = buildingLevel(ctx, id, 'air_base');
  return (ctx.world.province(id).hasAirport ? 8 : 0) + (l > 0 ? 8 + 8 * l : 0);
}
const crowds = new WeakMap<GameState, { tick: number; m: Map<string, number> }>();
/** Velivoli assegnati a ogni base (in volo, a terra o in arrivo). */
export function crowd(s: GameState, fresh = false): Map<string, number> {
  let c = crowds.get(s);
  if (!c || fresh || c.tick !== s.tick) {
    c = { tick: s.tick, m: new Map() };
    for (const id in s.armies) {
      const a = s.armies[id]!;
      if (a.domain !== 'air') continue;
      const b = (a.air as AirX | null)?.dest ?? a.base, k = b?.provinceId ?? b?.carrierId;
      if (k) c.m.set(k, (c.m.get(k) ?? 0) + unitCount(a));
    }
    crowds.set(s, c);
  }
  return c.m;
}
/** Fattore di velocità a terra: 1 = base aerea di livello 1. */
export function groundSpeed(ctx: Ctx, a: Army): number {
  const b = a.base;
  if (b?.carrierId) return ctx.state.armies[b.carrierId] ? 0.9 : 0.5;
  if (!b?.provinceId) return 0.5;
  const l = buildingLevel(ctx, b.provinceId, 'air_base'), cap = baseCapacity(ctx, b.provinceId), used = crowd(ctx.state).get(b.provinceId) ?? 0;
  const main = ctx.world.province(b.provinceId).cityIds[0], damage = Math.max(ctx.state.provinces[b.provinceId]!.buildingDamage, main ? ctx.state.cities[main]!.damage : 0);
  return (l > 0 ? 1 + 0.25 * (l - 1) : 0.6) * (1 - 0.5 * damage) * (used > cap ? Math.max(0.3, cap / used) : 1);
}
export const freeSlots = (ctx: Ctx, c: Army, a: Army): number => { let n = carrierSlots(c); for (const id in ctx.state.armies) { const x = ctx.state.armies[id]!; if (x !== a && x.base?.carrierId === c.id) n -= unitCount(x); } return n; };

/* ── Rifornimento ── */
/** Tick mancanti al pieno, senza carenze. */
export const refuelTicks = (ctx: Ctx, a: Army, e = envelope(a), upTo = 1): number => Math.ceil((Math.max(0, upTo - airOf(a).fuel) * e.refuel * TICKS_PER_HOUR) / 60 / (airOf(a).rate ?? groundSpeed(ctx, a)) - 1e-6);
const EMERGENCY = 0.2; // ritmo garantito dalle scorte di emergenza quando manca il petrolio
/** Un tick di rifornimento, pagato in petrolio dalla nazione. Restituisce false se le scorte non bastano. */
export function refuelStep(ctx: Ctx, a: Army, e: Envelope): boolean {
  const x = airOf(a), nat = ctx.state.nations[a.owner]!, step = Math.min(1 - x.fuel, (x.rate ??= groundSpeed(ctx, a)) / Math.max(1, (e.refuel * TICKS_PER_HOUR) / 60)), oil = step * e.tank;
  if (step <= 0) return true;
  const paid = oil > 0 ? Math.min(1, nat.resources.oil / oil) : 1;
  nat.resources.oil = Math.max(0, nat.resources.oil - oil * paid);
  x.fuel = Math.min(1, x.fuel + step * Math.max(EMERGENCY, paid));
  if (x.fuel > 1 - 1e-6) { x.fuel = 1; delete x.rate; }
  return paid >= 0.999;
}

/* ── Testi ── */
export const kmText = (km: number): string => `${String(Math.round(km)).replace(/\B(?=(\d{3})+$)/g, '.')} km`;
export const timeText = (ticks: number): string => { const m = Math.max(1, Math.round(ticks * (60 / TICKS_PER_HOUR))); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
