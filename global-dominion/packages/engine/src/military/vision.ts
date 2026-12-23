// Avvistamento, radar, unità furtive e vista del giocatore con nebbia di guerra.
import { haversineKm, wrapLng, type Army, type ArmyView, type Battle, type LngLat, type NationId, type ProvinceId, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { airAutonomy, atWar, condition, intel, isAlive, isStealth, leadUnit, maxRange, newEpoch, runtime, statOf, unitCount, type ArmyX } from './armies.ts';
import { rangeLeftKm } from './fuel.ts';
import { afloat } from './movement.ts';
import { legKm, type LegX } from './pathfinding.ts';
import { sliceEdge, statics } from './statics.ts';
import { syncGrid } from './grid-sync.ts';

export interface Sensors { sight: number; radar: number; ground: number; land: number; air: number; sea: number }
const AIR_STEALTH = new Set<UnitTypeId>(['sam', 'mobile_radar', 'awacs', 'stealth_fighter']);
const LAND_STEALTH = new Set<UnitTypeId>(['special_forces', 'recon_vehicle', 'recon_drone']);
const GROUND_RADAR = new Set<UnitTypeId>(['mobile_radar', 'awacs', 'combat_drone', 'recon_drone']);
/** Portate dei sensori: vista, radar aeronavale, radar terrestre, e scoperta di furtivi a terra, in aria e sott'acqua. */
export function sensorsOf(a: Army): Sensors {
  const o: Sensors = { sight: 0, radar: 0, ground: 0, land: 0, air: 0, sea: 0 };
  if (a.domain === 'air' && !a.airborne) { o.sight = 40; return o; }
  if (a.domain === 'land' && a.embarked) { o.sight = 45; return o; }
  for (const u of a.units) {
    const s = statOf(u);
    o.sight = Math.max(o.sight, s.sight); o.radar = Math.max(o.radar, s.radar);
    if (GROUND_RADAR.has(u.type)) o.ground = Math.max(o.ground, s.radar * 0.5);
    if (!s.detectsStealth) continue;
    if (LAND_STEALTH.has(u.type)) o.land = Math.max(o.land, s.sight * 0.7);
    if (AIR_STEALTH.has(u.type)) o.air = Math.max(o.air, s.radar * 0.45);
    if ((s.attack.sub ?? 0) > 0) o.sea = Math.max(o.sea, a.domain === 'air' ? s.sight : s.sight * 0.8);
  }
  return o;
}
/** Quanto un sensore a distanza d rivela dell'armata: 0 nulla, 1 contatto, 2 composizione. */
export function reveal(o: Sensors, t: Army, stealth: boolean, d: number): 0 | 1 | 2 {
  if (stealth) {
    if (t.domain === 'land' && t.embarked) return d <= o.sight ? 2 : d <= o.radar ? 1 : 0;
    const r = t.domain === 'land' ? o.land : t.domain === 'sea' ? o.sea : t.airborne ? o.air : o.sight;
    return r > 0 && d <= r ? 2 : 0;
  }
  if (d <= o.sight) return 2;
  const landed = t.domain === 'land' && !t.embarked;
  return d <= (landed ? o.ground : t.domain === 'air' && !t.airborne ? 0 : o.radar) ? 1 : 0;
}
const MAX_SENSOR = 620;

/** L'armata è visibile a questa nazione (o a chi condivide informazioni con lei)? */
export function detects(ctx: Ctx, nation: NationId, t: Army): 0 | 1 | 2 {
  if (intel(ctx, nation, t.owner)) return 2;
  const st = statics(ctx.world), stealth = isStealth(t);
  let best = 0 as 0 | 1 | 2;
  if (!stealth) {
    st.provGrid.each(t.pos[0], t.pos[1], 320, ({ pos, i }) => {
      if (best < 2 && intel(ctx, nation, ctx.state.provinces[st.provs[i]!.id]!.owner) && haversineKm(pos, t.pos) <= st.provSight[i]!) best = 2;
    });
    if ((best as number) === 2) return 2;
  }
  runtime(ctx).grid.each(t.pos[0], t.pos[1], MAX_SENSOR, (a) => {
    if (best === 2 || !intel(ctx, nation, a.owner) || !isAlive(ctx, a)) return;
    const o = sensorsOf(a), top = Math.max(o.sight, o.radar), d = haversineKm(a.pos, t.pos);
    if (d <= top) best = Math.max(best, reveal(o, t, stealth, d)) as 0 | 1 | 2;
  });
  return best;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pt = (p: LngLat): LngLat => [r3(p[0]), r3(p[1])];
function motionOf(ctx: Ctx, a: ArmyX, whole: boolean): ArmyView['motion'] {
  const m = a.movement;
  if (!m || a.battleId) return null;
  const st = statics(ctx.world), points: LngLat[] = [pt(a.pos)], speeds: number[] = [];
  (whole ? m.legs : m.legs.slice(0, 1)).forEach((l, i) => {
    const x = l as LegX;
    let g: LngLat[];
    if (x.edge !== null) g = sliceEdge(st, ctx.world.edges[x.edge]!, i === 0 ? legKm(x, m.progressKm) : x.k0, x.k1);
    else { // volo: scarta i punti già superati
      let done = i === 0 ? m.progressKm : 0, k = 0;
      while (k < x.points.length - 1) { const d = haversineKm(x.points[k]!, x.points[k + 1]!); if (d > done) break; done -= d; k++; }
      g = x.points.slice(k);
      if (x.speeds) for (let j = k; j < x.speeds.length; j++) speeds.push(x.speeds[j]!);
    }
    for (let j = 1; j < g.length; j++) points.push(pt(g[j]!));
  });
  if (points.length < 2) points.push(pt(a.pos));
  const leg = m.legs[0]!;
  return { points, speed: Math.round(leg.speed * 10) / 10, ...(speeds.length === points.length - 1 ? { speeds } : {}), arrivalTick: whole ? m.arrivalTick : ctx.state.tick + Math.max(1, Math.ceil(((leg.km - m.progressKm) / leg.speed) * 30)) };
}
function viewOf(ctx: Ctx, a: ArmyX, level: 1 | 2, own: boolean): ArmyView {
  const full = level === 2, fighting = a.battleId !== null || ctx.state.tick - (a.hitTick ?? -999) < 30;
  return {
    id: a.id, owner: a.owner, name: full ? a.name : 'Contatto radar', domain: a.domain, intel: full ? 'full' : 'contact',
    units: full ? a.units : [], leadUnit: full ? leadUnit(a) : null, size: full ? unitCount(a) : 0, hp: full ? Math.round(condition(a) * 100) / 100 : 1,
    pos: pt(a.pos), heading: Math.round(a.heading), provinceId: a.provinceId, embarked: a.embarked, airborne: a.airborne,
    stance: own ? a.stance : 'fire_at_will', order: own ? a.order : { kind: a.movement ? 'move' : 'idle' }, inBattle: fighting,
    range: full ? maxRange(a) : 0, autonomy: full && a.domain === 'air' ? airAutonomy(a) : 0, seenTick: ctx.state.tick, route: own ? a.route : null, air: own ? a.air : null, rangeLeftKm: own && a.domain === 'air' ? rangeLeftKm(ctx, a) : 0, sight: 0, radar: 0, base: own ? a.base : null, motion: motionOf(ctx, a, own),
  };
}

export function militaryView(ctx: Ctx, me: NationId): { armies: ArmyView[]; battles: Battle[]; vision: [number, number, number][]; visibleProvinces: Set<ProvinceId> } {
  newEpoch(ctx);
  const list = syncGrid(ctx), g = runtime(ctx).grid, st = statics(ctx.world), s = ctx.state;
  const seen = new Uint8Array(list.length), stealth = new Uint8Array(list.length); // stealth: 0 da calcolare, 1 no, 2 sì
  const visible = new Set<ProvinceId>(), circles: [number, number, number][] = [];
  const spot = (i: number, o: Sensors, pos: LngLat) => {
    if (seen[i] === 2) return;
    const t = list[i]!, d = haversineKm(pos, t.pos);
    if (stealth[i] === 0) stealth[i] = isStealth(t) ? 2 : 1;
    const v = reveal(o, t, stealth[i] === 2, d);
    if (v > seen[i]!) seen[i] = v;
  };
  const mine: number[] = [];
  list.forEach((a, i) => { if (intel(ctx, me, a.owner)) { seen[i] = 2; mine.push(i); } });
  const look = (o: Sensors, pos: LngLat) => {
    g.each(pos[0], pos[1], Math.max(o.sight, o.radar), (_t, i) => spot(i, o, pos));
    st.provGrid.each(pos[0], pos[1], o.sight, (p) => { if (haversineKm(p.pos, pos) <= o.sight) visible.add(st.provs[p.i]!.id); });
  };
  const provSensor: Sensors = { sight: 0, radar: 0, ground: 0, land: 0, air: 0, sea: 0 };
  st.provs.forEach((p, i) => {
    if (!intel(ctx, me, s.provinces[p.id]!.owner)) return;
    visible.add(p.id);
    provSensor.sight = st.provSight[i]!;
    g.each(p.center[0], p.center[1], provSensor.sight, (_t, j) => spot(j, provSensor, p.center));
    circles.push([r1(p.center[0]), r1(p.center[1]), Math.round(st.provSight[i]!)]);
  });
  const done = new Set<string>();
  for (const i of mine) {
    const a = list[i]!, o = sensorsOf(a);
    // armate sovrapposte con gli stessi sensori: basta un controllo
    const key = `${Math.round(a.pos[0] * 20)},${Math.round(a.pos[1] * 20)},${o.sight},${o.radar},${o.ground},${o.land},${o.air},${o.sea}`;
    if (done.has(key)) continue;
    done.add(key);
    look(o, a.pos);
    circles.push([quarter(a.pos[0]), quarter(a.pos[1]), Math.round(o.sight / 10) * 10]);
  }
  const armies: ArmyView[] = [];
  list.forEach((a, i) => { if (seen[i]) armies.push(viewOf(ctx, a, seen[i] as 1 | 2, a.owner === me)); });
  const known = new Set<string>(armies.map((a) => a.id)), battles: Battle[] = [];
  for (const id in s.battles) {
    const b = s.battles[id]!, ids = [...b.attackers, ...b.defenders];
    if (b.defenders.length ? b.defenders.some((x) => known.has(x)) : (b.provinceId !== null && visible.has(b.provinceId)) || b.attackers.some((x) => known.has(x))) {
      const hidden = ids.some((x) => !known.has(x));
      battles.push(hidden ? { ...b, attackers: b.attackers.filter((x) => known.has(x)), defenders: b.defenders.filter((x) => known.has(x)) } : b);
    }
  }
  return { armies, battles, vision: compact(circles), visibleProvinces: visible };
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const quarter = (n: number) => Math.round(wrapLng(n) * 4) / 4;
const MAX_CIRCLES = 260;
/** Elimina i cerchi contenuti in altri: elenco breve e stabile per il disegno della nebbia. */
function compact(c: [number, number, number][]): [number, number, number][] {
  c.sort((a, b) => b[2] - a[2] || a[0] - b[0] || a[1] - b[1]);
  const out: [number, number, number][] = [], cells = new Map<number, number[]>();
  for (const x of c) {
    if (x[2] < 5) continue;
    const cx = Math.floor((x[0] + 180) / 6), cy = Math.floor((x[1] + 90) / 6);
    let inside = false;
    for (let dx = -1; dx <= 1 && !inside; dx++) for (let dy = -1; dy <= 1 && !inside; dy++) for (const k of cells.get((cx + dx) * 100 + cy + dy) ?? []) {
      const o = out[k]!;
      if (haversineKm([x[0], x[1]], [o[0], o[1]]) + x[2] <= o[2] + 8) { inside = true; break; }
    }
    if (inside) continue;
    const key = cx * 100 + cy, cell = cells.get(key);
    if (cell) cell.push(out.length); else cells.set(key, [out.length]);
    out.push(x);
    if (out.length >= MAX_CIRCLES) break;
  }
  return out;
}

/** Ogni ora: segnala agli umani le armate nemiche appena avvistate vicino al proprio territorio. */
export function spotEnemies(ctx: Ctx, me: NationId, mem: { spotted?: Record<string, number> }, notify: (a: Army, n: number) => void): void {
  const s = ctx.state, st = statics(ctx.world), old = mem.spotted ?? {}, now: Record<string, number> = {}, fresh: Army[] = [];
  for (const t of runtime(ctx).grid.items) {
    if (t.owner === me || !isAlive(ctx, t) || !atWar(ctx, me, t.owner)) continue;
    let near = false;
    st.provGrid.each(t.pos[0], t.pos[1], 350, (p) => { if (!near && s.provinces[st.provs[p.i]!.id]!.owner === me && haversineKm(p.pos, t.pos) < 350) near = true; });
    if (!near || !detects(ctx, me, t)) { if (old[t.id] !== undefined && s.tick - old[t.id]! < 720) now[t.id] = old[t.id]!; continue; }
    now[t.id] = s.tick;
    if (old[t.id] === undefined) fresh.push(t);
  }
  mem.spotted = now;
  if (fresh.length) notify(fresh.find((a) => !afloat(a)) ?? fresh[0]!, fresh.length);
}
