// Avvistamento, radar, unità furtive e vista del giocatore con nebbia di guerra.
import { TICKS_PER_HOUR, haversineKm, lerpLngLat, wrapLng, type Army, type ArmyView, type Battle, type BuildingId, type LngLat, type NationId, type ProvinceId, type Sighting, type Terrain, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { airAutonomy, atWar, condition, intel, isAlive, isStealth, leadUnit, maxRange, newEpoch, runtime, statOf, unitCount, type ArmyX } from './armies.ts';
import { rangeLeftKm } from './fuel.ts';
import { afloat } from './movement.ts';
import { legKm, type LegX } from './pathfinding.ts';
import { sliceEdge, statics, terrainAt } from './statics.ts';
import { syncGrid } from './grid-sync.ts';

/** Portate in km. `sight` riconosce la composizione; gli altri rilevano un contatto, salvo i furtivi (land/air/sea) che vengono riconosciuti. */
export interface Sensors {
  sight: number;
  /** Radar contro velivoli in volo, contro navi e contro truppe a terra. */ radar: number; ships: number; ground: number;
  /** Informatori e posti di osservazione: solo un contatto a terra. */ local: number;
  /** Scoperta di unità furtive. */ land: number; air: number; sea: number;
  /** Osserva dall'alto: la copertura del terreno conta la metà. */ high: boolean;
}
const NONE: Sensors = { sight: 0, radar: 0, ships: 0, ground: 0, local: 0, land: 0, air: 0, sea: 0, high: false };
const AIR_STEALTH = new Set<UnitTypeId>(['sam', 'mobile_radar', 'awacs', 'stealth_fighter']);
const LAND_STEALTH = new Set<UnitTypeId>(['special_forces', 'recon_vehicle', 'recon_drone']);
const GROUND_RADAR = new Set<UnitTypeId>(['mobile_radar', 'awacs', 'combat_drone', 'recon_drone']);
/** Quanto si riduce la distanza a cui le truppe vengono scorte, per terreno in cui si trovano. */
export const CONCEAL: Record<Terrain, number> = { plains: 1, desert: 1, tundra: 1, swamp: 0.8, hills: 0.8, forest: 0.55, mountains: 0.55, urban: 0.5, jungle: 0.4 };
/** Vantaggio di quota dell'osservatore a terra. */
const HEIGHT: Partial<Record<Terrain, number>> = { hills: 1.1, mountains: 1.25 };

/** Sensori di un'armata nella posizione attuale. */
export function sensorsOf(ctx: Ctx, a: Army): Sensors {
  if (a.domain === 'air' && !a.airborne) return { ...NONE, sight: 25 };
  if (a.domain === 'land' && a.embarked) return { ...NONE, sight: 45 };
  const o: Sensors = { ...NONE, high: a.domain === 'air' };
  for (const u of a.units) {
    const s = statOf(u);
    o.sight = Math.max(o.sight, s.sight); o.radar = Math.max(o.radar, s.radar);
    if (GROUND_RADAR.has(u.type)) o.ground = Math.max(o.ground, s.radar * 0.5);
    if (!s.detectsStealth) continue;
    if (LAND_STEALTH.has(u.type)) o.land = Math.max(o.land, s.sight * 0.7);
    if (AIR_STEALTH.has(u.type)) o.air = Math.max(o.air, s.radar * 0.45);
    if ((s.attack.sub ?? 0) > 0) o.sea = Math.max(o.sea, a.domain === 'air' ? s.sight : s.sight * 0.8);
  }
  o.ships = o.radar;
  if (a.domain === 'land') { const t = terrainAt(ctx.world, a.pos, a.provinceId); o.sight *= (t && HEIGHT[t]) ?? 1; }
  return o;
}
/** Osservazione locale attorno alle città e sensori degli edifici: nulla di ciò che sta fuori da questi raggi è noto. */
export const LOCAL_KM = 30;
type Buildings = Partial<Record<BuildingId, number>>;
function stationOf(b: Buildings, damage: number, town: boolean): Sensors | null {
  const on = damage < 0.8, army = on ? b.army_base ?? 0 : 0, air = on ? b.air_base ?? 0 : 0, naval = on ? b.naval_base ?? 0 : 0, bunker = b.bunker ?? 0;
  if (!town && !army && !air && !naval && !bunker) return null;
  return {
    ...NONE, local: town ? LOCAL_KM : 0,
    sight: Math.max(army ? 20 + 4 * army : 0, bunker ? 12 + 4 * bunker : 0, air ? 20 : 0, naval ? 30 : 0),
    radar: Math.max(air ? 160 + 40 * air : 0, naval ? 80 + 20 * naval : 0), ships: naval ? 70 + 20 * naval : 0,
  };
}
const MAX_STATION = 380;
/** Postazioni fisse di una provincia: edifici del territorio al centro, basi e osservatori nelle rispettive città. */
function eachStation(ctx: Ctx, i: number, visit: (o: Sensors, pos: LngLat) => void): void {
  const st = statics(ctx.world), p = st.provs[i]!, ps = ctx.state.provinces[p.id]!, cities = st.provCities[i]!;
  const c0 = stationOf(ps.buildings, ps.buildingDamage, p.isCity && !cities.length);
  if (c0) visit(c0, p.center);
  for (const c of cities) { const x = ctx.state.cities[c.id]!; visit(stationOf(x.buildings, x.damage, true)!, c.pos); }
}

/** Fattore di occultamento di un'armata a terra (1 = allo scoperto). */
export function concealment(ctx: Ctx, t: Army): number {
  if (t.domain !== 'land' || t.embarked) return 1;
  const k = terrainAt(ctx.world, t.pos, t.provinceId);
  return (k ? CONCEAL[k] : 1) * (t.order.kind === 'defend' && !t.movement ? 0.85 : 1);
}
/** Quanto un sensore a distanza d rivela dell'armata: 0 nulla, 1 contatto, 2 composizione. */
export function reveal(o: Sensors, t: Pick<Army, 'domain' | 'embarked' | 'airborne'>, stealth: boolean, d: number, hide = 1): 0 | 1 | 2 {
  const landed = t.domain === 'land' && !t.embarked, h = landed ? (o.high ? (1 + hide) / 2 : hide) : 1;
  if (stealth) {
    if (t.domain === 'land' && t.embarked) return d <= o.sight ? 2 : d <= o.ships ? 1 : 0;
    const r = t.domain === 'land' ? o.land * h : t.domain === 'sea' ? o.sea : t.airborne ? o.air : o.sight;
    return r > 0 && d <= r ? 2 : 0;
  }
  if (d <= o.sight * h) return 2;
  const r = landed ? Math.max(o.ground * Math.sqrt(h), o.local * h) : t.domain === 'air' ? (t.airborne ? o.radar : o.local) : o.ships;
  return d <= r ? 1 : 0;
}
const reachOf = (o: Sensors): number => Math.max(o.sight, o.radar, o.ships, o.ground, o.local);
const MAX_SENSOR = 620;

/** L'armata è rilevata da questa nazione o da chi condivide informazioni con lei? Contano solo i sensori, non la proprietà del territorio. */
export function detects(ctx: Ctx, nation: NationId, t: Army): 0 | 1 | 2 {
  if (intel(ctx, nation, t.owner)) return 2;
  const st = statics(ctx.world), stealth = isStealth(t), hide = concealment(ctx, t), s = ctx.state;
  let best = 0 as 0 | 1 | 2;
  runtime(ctx).grid.each(t.pos[0], t.pos[1], t.domain === 'land' && !t.embarked ? 330 : MAX_SENSOR, (a) => {
    if (best === 2 || !intel(ctx, nation, a.owner) || !isAlive(ctx, a)) return;
    const d = haversineKm(a.pos, t.pos), o = sensorsOf(ctx, a);
    if (d <= reachOf(o)) best = Math.max(best, reveal(o, t, stealth, d, hide)) as 0 | 1 | 2;
  });
  if ((best as number) === 2 || stealth) return best;
  const km = t.airborne ? MAX_STATION : t.domain === 'sea' || t.embarked ? 180 : 45;
  const look = (b: Buildings, damage: number, town: boolean, pos: LngLat) => {
    const o = stationOf(b, damage, town), d = o ? haversineKm(pos, t.pos) : Infinity;
    if (o && d <= reachOf(o)) best = Math.max(best, reveal(o, t, false, d, hide)) as 0 | 1 | 2;
  };
  st.cityGrid.each(t.pos[0], t.pos[1], km, (c) => {
    if (best === 2) return;
    const x = s.cities[c.id]!;
    if (t.airborne && !x.buildings.air_base && !x.buildings.naval_base) return;
    if (intel(ctx, nation, s.provinces[c.provinceId]!.owner)) look(x.buildings, x.damage, true, c.pos);
  });
  st.provGrid.each(t.pos[0], t.pos[1], km, ({ pos, i }) => {
    if (best === 2) return;
    const p = s.provinces[st.provs[i]!.id]!;
    if (intel(ctx, nation, p.owner)) look(p.buildings, p.buildingDamage, st.provs[i]!.isCity && !st.provCities[i]!.length, pos);
  });
  return best;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pt = (p: LngLat): LngLat => [r3(p[0]), r3(p[1])];
/** Percorso visibile: intero per il giocatore; degli altri si intuisce solo la direzione, per un paio d'ore di marcia. */
const FOE_HOURS = 1.5;
function motionOf(ctx: Ctx, a: ArmyX, whole: boolean): ArmyView['motion'] {
  const m = a.movement;
  if (!m || a.battleId) return null;
  const st = statics(ctx.world), points: LngLat[] = [pt(a.pos)], speeds: number[] = [];
  let hours = 0, last: LngLat = a.pos;
  outer: for (let i = 0; i < m.legs.length; i++) {
    const x = m.legs[i] as LegX;
    let g: LngLat[], k = 0;
    if (x.edge !== null) g = sliceEdge(st, ctx.world.edges[x.edge]!, i === 0 ? legKm(x, m.progressKm) : x.k0, x.k1);
    else { // tratto libero: scarta i punti già superati
      let done = i === 0 ? m.progressKm : 0;
      while (k < x.points.length - 2) { const d = haversineKm(x.points[k]!, x.points[k + 1]!); if (d > done) break; done -= d; k++; }
      g = x.points.slice(k);
    }
    for (let j = 1; j < g.length; j++) {
      const v = Math.round((x.speeds?.[k + j - 1] ?? x.speed) * 10) / 10, d = haversineKm(last, g[j]!), h = d / Math.max(0.1, v);
      if (!whole && hours + h > FOE_HOURS) { points.push(pt(lerpLngLat(last, g[j]!, (FOE_HOURS - hours) / h))); speeds.push(v); hours = FOE_HOURS; break outer; }
      points.push(pt(g[j]!)); speeds.push(v); hours += h; last = g[j]!;
    }
    if (!whole && a.domain !== 'air' && x.edge !== null) break;
  }
  if (points.length < 2) { points.push(pt(a.pos)); speeds.push(Math.round(m.legs[0]!.speed)); }
  return { points, speed: speeds[0]!, ...(speeds.some((v) => v !== speeds[0]) ? { speeds } : {}), arrivalTick: whole ? m.arrivalTick : ctx.state.tick + Math.max(1, Math.ceil(hours * TICKS_PER_HOUR)) };
}
function viewOf(ctx: Ctx, a: ArmyX, level: 1 | 2, own: boolean): ArmyView {
  const o = own || level === 2 ? sensorsOf(ctx, a) : NONE, full = level === 2, fighting = a.battleId !== null || ctx.state.tick - (a.hitTick ?? -999) < 30;
  return {
    id: a.id, owner: a.owner, name: full ? a.name : a.domain === 'land' && !a.embarked ? 'Movimento segnalato' : 'Contatto radar', domain: a.domain, intel: full ? 'full' : 'contact',
    units: full ? a.units : [], leadUnit: full ? leadUnit(a) : null, size: full ? unitCount(a) : 0, hp: full ? Math.round(condition(a) * 100) / 100 : 1,
    pos: pt(a.pos), heading: Math.round(a.heading), provinceId: a.provinceId, embarked: a.embarked, airborne: a.airborne,
    stance: own ? a.stance : 'fire_at_will', order: own ? a.order : { kind: a.movement ? 'move' : 'idle' }, inBattle: fighting,
    range: full ? maxRange(a) : 0, autonomy: full && a.domain === 'air' ? airAutonomy(a) : 0, seenTick: ctx.state.tick, route: own ? a.route : null, air: own ? a.air : null, rangeLeftKm: own && a.domain === 'air' ? rangeLeftKm(ctx, a) : 0, sight: Math.round(o.sight), radar: Math.round(o.radar), base: own ? a.base : null, motion: motionOf(ctx, a, own),
  };
}

/* ───────────── Osservazione di una nazione ───────────── */
/** Quello che i sensori di una nazione (e di chi condivide con lei) rilevano in questo momento. */
interface Scan { list: readonly ArmyX[]; seen: Uint8Array; eyes: { o: Sensors; pos: LngLat }[]; visible: Set<ProvinceId>; circles: [number, number, number][] }
function scan(ctx: Ctx, me: NationId): Scan {
  const list = syncGrid(ctx) as readonly ArmyX[], g = runtime(ctx).grid, st = statics(ctx.world), s = ctx.state;
  const seen = new Uint8Array(list.length), stealth = new Uint8Array(list.length), hide = new Float32Array(list.length); // stealth: 0 da calcolare, 1 no, 2 sì
  const visible = new Set<ProvinceId>(), circles: [number, number, number][] = [], eyes: Scan['eyes'] = [], mine: number[] = [];
  list.forEach((a, i) => { if (intel(ctx, me, a.owner)) { seen[i] = 2; mine.push(i); } });
  const look = (o: Sensors, pos: LngLat) => {
    eyes.push({ o, pos });
    g.each(pos[0], pos[1], reachOf(o), (t, i) => {
      if (seen[i] === 2) return;
      if (stealth[i] === 0) { stealth[i] = isStealth(t) ? 2 : 1; hide[i] = concealment(ctx, t); }
      const v = reveal(o, t, stealth[i] === 2, haversineKm(pos, t.pos), hide[i]!);
      if (v > seen[i]!) seen[i] = v;
    });
  };
  st.provs.forEach((p, i) => {
    if (!intel(ctx, me, s.provinces[p.id]!.owner)) return;
    visible.add(p.id);
    eachStation(ctx, i, (o, pos) => { look(o, pos); circles.push([r1(pos[0]), r1(pos[1]), Math.round(Math.max(o.sight, o.local))]); });
  });
  const done = new Set<string>();
  for (const i of mine) {
    const a = list[i]!, o = sensorsOf(ctx, a);
    // armate sovrapposte con gli stessi sensori: basta un controllo
    const key = `${Math.round(a.pos[0] * 20)},${Math.round(a.pos[1] * 20)},${o.sight},${o.radar},${o.ground},${o.land},${o.air},${o.sea}`;
    if (done.has(key)) continue;
    done.add(key);
    look(o, a.pos);
    if (a.provinceId && !a.airborne) visible.add(a.provinceId);
    st.provGrid.each(a.pos[0], a.pos[1], o.sight, (p) => { if (haversineKm(p.pos, a.pos) <= o.sight) visible.add(st.provs[p.i]!.id); });
    circles.push([quarter(a.pos[0]), quarter(a.pos[1]), Math.round(o.sight / 10) * 10]);
  }
  return { list, seen, eyes, visible, circles };
}

/* ── Memoria degli avvistamenti (solo giocatori umani) ── */
interface SightingX extends Sighting { name?: string; embarked?: boolean; airborne?: boolean }
/** Cadenza della memoria, permanenza di un contatto appena perso e durata di un avvistamento (tick). */
export const SCAN_EVERY = 10;
const LINGER = 15, EXPIRE = 720, EXPIRE_AIR = 60;
/** Aggiorna avvistamenti e province osservate. Va chiamata a intervalli fissi: fa parte dello stato. */
export function remember(ctx: Ctx, me: NationId): void {
  const s = ctx.state, tick = s.tick, book = (s.intel[me] ??= { sightings: {}, seen: {} }), now = scan(ctx, me);
  for (const id of now.visible) book.seen[id] = tick;
  const live = new Set<string>();
  now.list.forEach((a, i) => {
    if (!now.seen[i] || !isAlive(ctx, a)) return;
    live.add(a.id);
    if (intel(ctx, me, a.owner)) return;
    const old = book.sightings[a.id], full = now.seen[i] === 2;
    // la composizione già riconosciuta resta nota anche se ora arriva solo il contatto
    book.sightings[a.id] = {
      armyId: a.id, owner: a.owner, domain: a.domain, leadUnit: full ? leadUnit(a) : old?.leadUnit ?? null, size: full ? unitCount(a) : old?.size ?? 0, pos: pt(a.pos), heading: Math.round(a.heading), tick,
      name: full ? a.name : (old as SightingX | undefined)?.name ?? 'Contatto non identificato', ...(a.embarked ? { embarked: true } : {}), ...(a.airborne ? { airborne: true } : {}),
    } as SightingX;
  });
  for (const id in book.sightings) {
    const x = book.sightings[id] as SightingX, a = s.armies[id], age = tick - x.tick;
    if (a && intel(ctx, me, a.owner)) { delete book.sightings[id]; continue; }
    if (live.has(id)) continue;
    if (a && age <= LINGER) { x.pos = pt(a.pos); x.heading = Math.round(a.heading); continue; }
    if (age > (x.airborne ? EXPIRE_AIR : EXPIRE)) { delete book.sightings[id]; continue; }
    // il luogo è di nuovo sotto osservazione e lì non c'è nessuno
    const probe = { domain: x.domain, embarked: x.embarked === true, airborne: x.airborne === true }, stealth = !!a && isStealth(a);
    const t = x.domain === 'land' && !x.embarked ? terrainAt(ctx.world, x.pos, ctx.world.provinceAt(x.pos)) : null, hide = t ? CONCEAL[t] : 1;
    if (now.eyes.some((e) => { const r = reachOf(e.o); return Math.abs(e.pos[1] - x.pos[1]) * 110 <= r && reveal(e.o, probe, stealth, haversineKm(e.pos, x.pos), hide) > 0; })) delete book.sightings[id];
  }
}
/** Ultima posizione nota, non aggiornata. */
function staleView(ctx: Ctx, x: SightingX): ArmyView {
  return {
    id: x.armyId, owner: x.owner, name: x.name ?? 'Ultimo avvistamento', domain: x.domain, intel: 'stale', units: [], leadUnit: x.leadUnit, size: x.size, hp: 1, pos: [x.pos[0], x.pos[1]], heading: x.heading,
    provinceId: x.domain === 'sea' || x.embarked || x.airborne ? null : ctx.world.provinceAt(x.pos), embarked: x.embarked === true, airborne: x.airborne === true, stance: 'fire_at_will', order: { kind: 'idle' }, inBattle: false,
    range: 0, autonomy: 0, seenTick: x.tick, route: null, air: null, rangeLeftKm: 0, sight: 0, radar: 0, base: null, motion: null,
  };
}

export function militaryView(ctx: Ctx, me: NationId): { armies: ArmyView[]; battles: Battle[]; vision: [number, number, number][]; visibleProvinces: Set<ProvinceId> } {
  newEpoch(ctx);
  const { list, seen, visible, circles } = scan(ctx, me), s = ctx.state, armies: ArmyView[] = [], known = new Set<string>(), book = s.intel[me]?.sightings ?? {};
  list.forEach((a, i) => {
    // un contatto appena perso resta sullo schermo per qualche minuto, poi diventa un ultimo avvistamento
    const x = book[a.id], level = seen[i] || (x && s.tick - x.tick <= LINGER ? 1 : 0);
    if (!level) return;
    const v = viewOf(ctx, a, level as 1 | 2, a.owner === me);
    if (!seen[i]) v.seenTick = x!.tick; // non è più osservato in questo momento
    armies.push(v); known.add(a.id);
  });
  for (const id in book) if (!known.has(id)) armies.push(staleView(ctx, book[id]!));
  const battles: Battle[] = [];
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
const MAX_CIRCLES = 600;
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
