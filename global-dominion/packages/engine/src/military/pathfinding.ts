// Percorsi: A* sul grafo di navigazione (lunghe distanze, mare, imbarchi) e sulla griglia (movimento libero), con costo = tempo.
import { TERRAINS, cellAt, haversineKm, isLandCell, type Army, type LngLat, type MovementLeg, type NationId, type NavEdge, type NodeId, type Terrain, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { buildingLevel } from '../core/helpers.ts';
import { atWar, isHeavy, mayEnter, statOf, type ArmyX } from './armies.ts';
import { gridPath, gridReach, isSea, nearestLand, nearestSea, pullSea, seaLine, type CellCost, type GridPath } from './gridpath.ts';
import { EARTH_R, edgeKm, pointOnEdge, sliceEdge, statics, type Statics } from './statics.ts';

export const TRANSPORT_SPEED = 42; // km/h delle truppe imbarcate
const EMBARK_H = 3, DISEMBARK_H = 2, ASSAULT_H = 4;
const HOSTILE_SPEED = 0.55;
const INFRA_BONUS = 0.1;
const ROAD_SPEED = [0.7, 1, 1.25] as const;
const ROAD_RELIEF = [0, 0.35, 0.65] as const; // quota della penalità di terreno annullata dalla strada
const FOOT: Record<Terrain, number> = { plains: 1, desert: 0.9, hills: 0.85, forest: 0.8, urban: 0.9, tundra: 0.75, mountains: 0.6, jungle: 0.6, swamp: 0.55 };
const TRACK: Record<Terrain, number> = { plains: 1, desert: 0.95, hills: 0.75, forest: 0.6, urban: 0.8, tundra: 0.75, mountains: 0.38, jungle: 0.36, swamp: 0.35 };
const T_IDX = Object.fromEntries(TERRAINS.map((t, i) => [t, i])) as Record<Terrain, number>;

/** Tratto su arco: k0 → k1 sono le distanze da edge.a di partenza e arrivo (serializzate con lo stato). */
export interface LegX extends MovementLeg { k0: number; k1: number }
/** Distanza da edge.a dopo `progress` km del tratto. */
export const legKm = (l: LegX, progress: number): number => (l.k1 >= l.k0 ? Math.min(l.k1, l.k0 + progress) : Math.max(l.k1, l.k0 - progress));

export type Locus = { node: NodeId } | { edge: number; km: number };

/** Caratteristiche di marcia di un'armata: comanda l'unità più lenta su ogni terreno. */
export interface Mover {
  owner: NationId; naval: boolean; marine: boolean; para: boolean;
  speed: number; table: Float64Array; // velocità per terreno × strada
  max: number; // limite superiore per l'euristica
}
export function moverOf(a: Pick<Army, 'owner' | 'domain' | 'units'>): Mover {
  let speed = Infinity;
  const table = new Float64Array(TERRAINS.length * 3).fill(Infinity);
  for (const u of a.units) {
    const v = statOf(u).speed;
    speed = Math.min(speed, v);
    if (a.domain !== 'land') continue;
    const f = isHeavy(u.type) ? TRACK : FOOT;
    for (let t = 0; t < TERRAINS.length; t++) for (let r = 0; r < 3; r++) {
      const base = f[TERRAINS[t]!];
      table[t * 3 + r] = Math.min(table[t * 3 + r]!, v * (base + (1 - base) * ROAD_RELIEF[r]!) * ROAD_SPEED[r]!);
    }
  }
  const only = (x: UnitTypeId) => a.units.every((u) => u.type === x);
  const naval = a.domain === 'sea';
  return { owner: a.owner, naval, marine: only('naval_infantry'), para: only('airborne_infantry'), speed, table, max: naval ? speed : Math.max(speed * 1.25 * (1 + 3 * INFRA_BONUS), TRANSPORT_SPEED) };
}

function transportsAt(ctx: Ctx, m: Mover, node: NodeId): boolean {
  for (const k in ctx.state.armies) { const a = ctx.state.armies[k]!; if (a.node === node && a.owner === m.owner && a.domain === 'sea' && a.units.some((u) => u.type === 'transport_ship')) return true; }
  return false;
}
/** Velocità effettiva percorrendo l'arco verso `to`. */
export function legSpeed(ctx: Ctx, s: Statics, m: Mover, e: NavEdge, to: NodeId, precise = false): number {
  if (m.naval) return m.speed;
  if (e.mode === 'sea') return TRANSPORT_SPEED;
  const from = e.a === to ? e.b : e.a, pTo = s.nodeProv[to]!, pFrom = s.nodeProv[from]!;
  const stTo = pTo >= 0 ? ctx.state.provinces[s.provs[pTo]!.id] : undefined;
  if (e.mode === 'port') {
    const landing = s.kind[to] === 0, hostile = stTo !== undefined && atWar(ctx, m.owner, stTo.owner);
    let h = landing ? (hostile ? ASSAULT_H : DISEMBARK_H) : EMBARK_H;
    if (m.marine) h *= 0.5;
    if (!hostile) h *= 1 - 0.12 * Math.min(5, stTo ? buildingLevel(ctx, stTo.id, 'naval_base') : 0);
    if (precise && !hostile && transportsAt(ctx, m, landing ? from : to)) h *= 0.5;
    return edgeKm(e) / h;
  }
  let v = m.table[T_IDX[e.terrain] * 3 + e.road]!;
  const stFrom = pFrom >= 0 ? ctx.state.provinces[s.provs[pFrom]!.id] : undefined;
  let infra = 0;
  if (stTo && mayEnter(ctx, m.owner, stTo.owner) && !atWar(ctx, m.owner, stTo.owner)) infra += (stTo.buildings.infrastructure ?? 0) * (1 - stTo.buildingDamage) * 0.5;
  if (stFrom && mayEnter(ctx, m.owner, stFrom.owner) && !atWar(ctx, m.owner, stFrom.owner)) infra += (stFrom.buildings.infrastructure ?? 0) * (1 - stFrom.buildingDamage) * 0.5;
  v *= 1 + INFRA_BONUS * Math.min(3, infra);
  if (!m.para && stTo && atWar(ctx, m.owner, stTo.owner)) v *= HOSTILE_SPEED;
  return v;
}

/* ── Memoria di lavoro riutilizzata: nessun significato fra una ricerca e l'altra ── */
let G = new Float64Array(0), F = new Float64Array(0), from = new Int32Array(0), via = new Int32Array(0), stamp = new Int32Array(0), closed = new Int32Array(0), run = 0;
let heap = new Int32Array(256), hs = 0;
function push(n: number): void {
  if (hs === heap.length) { const h = new Int32Array(hs * 2); h.set(heap); heap = h; }
  let i = hs++;
  const f = F[n]!;
  while (i > 0) { const p = (i - 1) >> 1, q = heap[p]!; if (F[q]! <= f) break; heap[i] = q; i = p; }
  heap[i] = n;
}
function pop(): number {
  const top = heap[0]!, last = heap[--hs]!;
  const f = F[last]!;
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= hs) break;
    if (c + 1 < hs && F[heap[c + 1]!]! < F[heap[c]!]!) c++;
    if (F[heap[c]!]! >= f) break;
    heap[i] = heap[c]!; i = c;
  }
  heap[i] = last;
  return top;
}

export interface Route { legs: MovementLeg[]; hours: number; km: number; embarks: boolean }
/** Nodo da cui si entra o esce dal grafo, con le ore necessarie per raggiungerlo fuori dal grafo. */
export interface Access { node: NodeId; hours: number }
export interface RouteOptions { /** Considera già in guerra con questa nazione (anteprime). */ assumeWar?: NationId; /** Proprietario della provincia di partenza: consente di uscirne. */ exitFrom?: NationId }

/** Primo e ultimo nodo dell'ultima ricerca riuscita. */
const lastEnds: [NodeId, NodeId] = [-1, -1];
/** Percorso più rapido sul grafo, o null se irraggiungibile. */
export function findRoute(ctx: Ctx, m: Mover, start: Locus | Access[], goal: Locus | Access[], o: RouteOptions = {}): Route | null {
  const s = statics(ctx.world), { edges } = ctx.world;
  const end = (e: NavEdge, k: number): LngLat => (k <= 1e-6 ? e.geom[0]! : k >= edgeKm(e) - 1e-6 ? e.geom[e.geom.length - 1]! : pointOnEdge(s, e, k).pos);
  // nello stato si salvano solo gli estremi: la geometria completa si ricava da edge + k0/k1
  const partial = (e: NavEdge, a: number, b: number): LegX => {
    const to = b >= a ? e.b : e.a, km = Math.abs(b - a);
    return { to: b <= 1e-6 ? e.a : b >= edgeKm(e) - 1e-6 ? e.b : null, edge: e.id, mode: e.mode, points: [end(e, a), end(e, b)], km: Math.max(1e-6, km), speed: legSpeed(ctx, s, m, e, to, true), k0: a, k1: b };
  };
  if (!Array.isArray(start) && !Array.isArray(goal) && 'edge' in start && 'edge' in goal && start.edge === goal.edge) {
    const l = partial(edges[start.edge]!, start.km, goal.km);
    return { legs: [l], hours: l.km / l.speed, km: l.km, embarks: false };
  }
  const can = (owner: NationId) => mayEnter(ctx, m.owner, owner) || owner === o.assumeWar || owner === o.exitFrom;
  /** Nodo percorribile? */
  const passable = (n: number, viaMode: NavEdge['mode']): boolean => {
    const k = s.kind[n]!;
    if (k === 1) return true;
    if (m.naval && k === 0) return false;
    const p = s.nodeProv[n]!;
    if (p < 0) return true;
    const owner = ctx.state.provinces[s.provs[p]!.id]!.owner;
    if (!can(owner)) return false;
    // porti nemici: le navi non vi attraccano, le truppe possono solo sbarcarvi
    if (k === 2 && (atWar(ctx, m.owner, owner) || owner === o.assumeWar)) return !m.naval && viaMode === 'sea';
    return true;
  };
  if (G.length < s.n) { G = new Float64Array(s.n); F = new Float64Array(s.n); from = new Int32Array(s.n); via = new Int32Array(s.n); stamp = new Int32Array(s.n); closed = new Int32Array(s.n); run = 0; }
  run++; hs = 0;
  // destinazione: un nodo, oppure un punto dell'arco raggiungibile da entrambi gli estremi
  let gx: number, gy: number, gz: number, slack = 0; // slack: distanza fra le mete alternative
  const ends: { node: number; extra: number; km: number }[] = [];
  if (Array.isArray(goal)) {
    const c = goal[0]?.node;
    if (c === undefined) return null;
    gx = s.ux[c]!; gy = s.uy[c]!; gz = s.uz[c]!;
    for (const x of goal) { ends.push({ node: x.node, extra: x.hours, km: 0 }); slack = Math.max(slack, Math.hypot(s.ux[x.node]! - gx, s.uy[x.node]! - gy, s.uz[x.node]! - gz) * EARTH_R); }
  } else if ('node' in goal) { gx = s.ux[goal.node]!; gy = s.uy[goal.node]!; gz = s.uz[goal.node]!; ends.push({ node: goal.node, extra: 0, km: 0 }); } else {
    const e = edges[goal.edge]!, p = pointOnEdge(s, e, goal.km).pos, la = (p[1] * Math.PI) / 180, lo = (p[0] * Math.PI) / 180;
    gx = Math.cos(la) * Math.cos(lo); gy = Math.cos(la) * Math.sin(lo); gz = Math.sin(la);
    if (usable(m, e)) {
      ends.push({ node: e.a, extra: goal.km / legSpeed(ctx, s, m, e, e.b), km: goal.km });
      ends.push({ node: e.b, extra: (edgeKm(e) - goal.km) / legSpeed(ctx, s, m, e, e.a), km: edgeKm(e) - goal.km });
    }
  }
  const h = (n: number) => { const dx = s.ux[n]! - gx, dy = s.uy[n]! - gy, dz = s.uz[n]! - gz; return Math.max(0, EARTH_R * Math.sqrt(dx * dx + dy * dy + dz * dz) - slack) / m.max; };
  const open = (n: number, g: number, par: number, edge: number) => {
    if (stamp[n] === run && G[n]! <= g) return;
    stamp[n] = run; G[n] = g; F[n] = g + h(n) * 0.9999; from[n] = par; via[n] = edge; push(n);
  };
  if (Array.isArray(start)) for (const x of start) open(x.node, x.hours, -1, -1); else if ('node' in start) open(start.node, 0, -1, -1); else {
    const e = edges[start.edge]!;
    // il nodo appena lasciato è sempre raggiungibile (dietrofront)
    if (start.km <= 1e-6 || passable(e.a, e.mode) || s.kind[e.a] === 1) open(e.a, start.km / legSpeed(ctx, s, m, e, e.a), -1, -1);
    if (passable(e.b, e.mode)) open(e.b, (edgeKm(e) - start.km) / legSpeed(ctx, s, m, e, e.b), -1, -1);
  }
  let best = Infinity, bestEnd: (typeof ends)[number] | null = null;
  while (hs > 0) {
    const n = pop();
    if (F[n]! >= best) break;
    if (closed[n] === run) continue;
    closed[n] = run;
    const g = G[n]!;
    for (const x of ends) if (x.node === n && g + x.extra < best) { best = g + x.extra; bestEnd = x; }
    for (let i = s.adjStart[n]!, end = s.adjStart[n + 1]!; i < end; i++) {
      const t = s.adjNode[i]!;
      if (closed[t] === run) continue;
      const e = edges[s.adjEdge[i]!]!;
      if (!usable(m, e) || !passable(t, e.mode)) continue;
      const g2 = g + edgeKm(e) / legSpeed(ctx, s, m, e, t);
      if (stamp[t] !== run || g2 < G[t]!) open(t, g2, n, e.id);
    }
  }
  if (!bestEnd) return null;
  const legs: LegX[] = [];
  let n = bestEnd.node;
  lastEnds[1] = n;
  while (from[n]! >= 0) { const e = edges[via[n]!]!; legs.push(n === e.b ? partial(e, 0, edgeKm(e)) : partial(e, edgeKm(e), 0)); n = from[n]!; }
  legs.reverse();
  lastEnds[0] = n;
  if (!Array.isArray(start) && 'edge' in start) { const e = edges[start.edge]!, to = n === e.a ? 0 : edgeKm(e); if (Math.abs(to - start.km) > 1e-6) legs.unshift(partial(e, start.km, to)); }
  if (!Array.isArray(goal) && 'edge' in goal && bestEnd.km > 1e-6) { const e = edges[goal.edge]!; legs.push(partial(e, bestEnd.node === e.a ? 0 : edgeKm(e), goal.km)); }
  let hours = 0, km = 0, embarks = false;
  for (const l of legs) { hours += l.km / l.speed; km += l.km; if (l.mode === 'port' && l.to !== null && s.kind[l.to] === 2) embarks = true; }
  return { legs, hours, km, embarks };
}
const usable = (m: Mover, e: NavEdge): boolean => (m.naval ? e.mode === 'sea' : true);

/* ───────────── Movimento libero ───────────── */
/** Estremo di un viaggio: coordinata esatta e, se coincide col grafo, il punto corrispondente. */
export interface Place { pos: LngLat; at: Locus | null; /** In acqua. */ wet: boolean; /** La coordinata va raggiunta anche se la cella è d'acqua (centri su isolette). */ exact?: boolean; /** Raggio in km entro cui ripiegare sulla terra più vicina. */ snapKm?: number }
export interface TravelOptions extends RouteOptions { /** Spostamenti in blocco dell'IA: solo grafo quando gli estremi vi appartengono. */ light?: boolean }
/** Distanza entro cui si cerca il percorso intero sulla griglia. */
const DIRECT_KM = 450;
const HOSTILE_AVOID = 1.3;
/** Celle esaminate al massimo per raggiungere il grafo da zone remote. */
const REMOTE_NODES = 60_000;

function cellCost(ctx: Ctx, s: Statics, m: Mover, o: RouteOptions): CellCost {
  const owner = (p: number) => ctx.state.provinces[s.provs[p]!.id]!, foe = (n: NationId) => atWar(ctx, m.owner, n) || n === o.assumeWar;
  return {
    table: m.table, vmax: m.speed * 1.25,
    prov: (i) => {
      const p = owner(i);
      if (foe(p.owner)) return m.para ? 1 : HOSTILE_SPEED;
      if (mayEnter(ctx, m.owner, p.owner)) return 1 + INFRA_BONUS * Math.min(3, (p.buildings.infrastructure ?? 0) * (1 - p.buildingDamage));
      return p.owner === o.exitFrom ? 1 : 0;
    },
    avoid: (i) => { const n = owner(i).owner; return foe(n) ? HOSTILE_AVOID : mayEnter(ctx, m.owner, n) ? 1 : 1.5; },
  };
}
const seaCost = (v: number): CellCost => ({ table: SEA_TABLE, prov: () => 1, avoid: () => 1, vmax: v, sea: v });
const SEA_TABLE = new Float64Array(27);
export const seaSpeed = (m: Mover): number => (m.naval ? m.speed : TRANSPORT_SPEED);

const freeLeg = (p: GridPath, mode: 'land' | 'sea', to: NodeId | null): LegX => ({ to, edge: null, mode, points: p.points, km: p.km, speed: p.hours > 0 && p.km > 0 ? p.km / p.hours : 30, ...(mode === 'land' && p.speeds.some((v) => v !== p.speeds[0]) ? { speeds: p.speeds } : {}), k0: 0, k1: p.km });
function seaLeg(points: LngLat[], v: number, to: NodeId | null): LegX {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1]!, points[i]!);
  km = Math.max(1e-3, km);
  return { to, edge: null, mode: 'sea', points, km, speed: v, k0: 0, k1: km };
}
const assemble = (legs: MovementLeg[], embarks: boolean): Route => { let hours = 0, km = 0; for (const l of legs) { hours += l.km / l.speed; km += l.km; } return { legs, hours, km, embarks }; };
/** Terra tollerata vicino a un porto o a un nodo la cui cella non è d'acqua. */
const COAST_SLACK = 16;

/** Percorso migliore fra due punti qualsiasi: griglia da vicino, grafo da lontano con i due estremi rifiniti sulla griglia. */
export function travel(ctx: Ctx, m: Mover, from: Place, to: Place, o: TravelOptions = {}): Route | null {
  return direct(ctx, m, from, to, o) ?? (m.naval || !ctx.world.data.grid ? null : viaBeach(ctx, m, from, to, o));
}
/** Coste senza porto né strade (isole minori): imbarco e sbarco sulla spiaggia, più lenti di quelli in porto. */
const BEACH_H = 5, BEACH_KM = 90;
function viaBeach(ctx: Ctx, m: Mover, from: Place, to: Place, o: TravelOptions): Route | null {
  const grid = ctx.world.data.grid!, s = statics(ctx.world), cost = cellCost(ctx, s, m, o), provs = s.provs.length;
  const shore = (p: Place, landing: boolean): { sea: Place; legs: LegX[] } | null => {
    if (p.wet || !isLandCell(cellAt(grid, p.pos))) return null;
    const sea = nearestSea(grid, p.pos, BEACH_KM), land = sea && nearestLand(grid, sea, 12);
    if (!sea || !land) return null;
    const walk = landing ? gridPath(grid, cost, provs, land, p.pos, { exactGoal: true, maxNodes: 8000 }) : gridPath(grid, cost, provs, p.pos, land, { exactGoal: true, maxNodes: 8000 });
    if (!walk) return null;
    const points: LngLat[] = landing ? [sea, land] : [land, sea], km = Math.max(0.5, haversineKm(sea, land)), h = BEACH_H * (m.marine ? 0.5 : 1);
    const boat: LegX = { to: null, edge: null, mode: 'port', points, km, speed: km / h, k0: 0, k1: km }, march = walk.km > 0.05 ? [freeLeg(walk, 'land', null)] : [];
    return { sea: { pos: sea, at: null, wet: true }, legs: landing ? [boat, ...march] : [...march, boat] };
  };
  const b = shore(to, true);
  if (b) { const r = direct(ctx, m, from, b.sea, o); if (r) return assemble([...r.legs, ...b.legs], true); }
  const a = shore(from, false);
  if (!a) return null;
  const r = direct(ctx, m, a.sea, to, o);
  if (r) return assemble([...a.legs, ...r.legs], true);
  const r2 = b && direct(ctx, m, a.sea, b.sea, o);
  return r2 ? assemble([...a.legs, ...r2.legs, ...b.legs], true) : null;
}
function direct(ctx: Ctx, m: Mover, from: Place, to: Place, o: TravelOptions): Route | null {
  const grid = ctx.world.data.grid, s = statics(ctx.world);
  if (!grid) return findRoute(ctx, m, from.at ?? nearestLocus(ctx, from), to.at ?? nearestLocus(ctx, to), o);
  const provs = s.provs.length, d = haversineKm(from.pos, to.pos);
  if (from.wet && to.wet) {
    const v = seaSpeed(m), end = to.at && 'node' in to.at ? to.at.node : null, sa = isSea(grid, from.pos) && !atPort(s, from) ? 0 : COAST_SLACK, sb = isSea(grid, to.pos) && !atPort(s, to) ? 0 : COAST_SLACK;
    const line = d < 4000 ? seaLine(grid, from.pos, to.pos, sa, sb) : null;
    if (line) return assemble([seaLeg(line, v, end)], false);
    if (d < DIRECT_KM && !(o.light && from.at && to.at)) {
      const p = gridPath(grid, seaCost(v), provs, from.pos, to.pos, { exactGoal: true, maxNodes: 12_000 });
      if (p && p.km < d * 3) return assemble([seaLeg(p.points, v, end)], false);
    }
  } else if (!from.wet && !to.wet) {
    if (o.light && from.at && to.at) { const r = findRoute(ctx, m, from.at, to.at, o); if (r) return r; }
    if (d <= DIRECT_KM) {
      const p = gridPath(grid, cellCost(ctx, s, m, o), provs, from.pos, to.pos, { exactGoal: to.exact === true, goalSnap: snapCells(grid.res, to) });
      if (p) {
        const near = assemble([freeLeg(p, 'land', to.at && 'node' in to.at && to.exact ? to.at.node : null)], false);
        if (d < 40 || p.hours < (2.5 * d) / (m.speed * 0.6) + 4) return near;
        const alt = viaGraph(ctx, s, m, from, to, o); // giro lungo: forse conviene la strada principale o il mare
        return alt && alt.hours < near.hours ? alt : near;
      }
    }
  }
  return viaGraph(ctx, s, m, from, to, o);
}
const snapCells = (res: number, p: Place): number => Math.max(2, Math.ceil(((p.snapKm ?? 12) * res) / 111));
const atPort = (s: Statics, p: Place): boolean => !!p.at && 'node' in p.at && s.kind[p.at.node] === 2;
function nearestLocus(ctx: Ctx, p: Place): Locus { return { node: ctx.world.nearestNode(p.pos, p.wet ? ['sea', 'port'] : ['land'])!.id }; }

function viaGraph(ctx: Ctx, s: Statics, m: Mover, from: Place, to: Place, o: TravelOptions): Route | null {
  const grid = ctx.world.data.grid!, provs = s.provs.length, cost = cellCost(ctx, s, m, o), v = seaSpeed(m), nodes = ctx.world.nodes;
  const remote = new Set<Place>(); // lontano da ogni strada: niente ricerca del punto d'innesto migliore
  const access = (p: Place): Locus | Access[] => {
    if (p.at) return p.at;
    if (!p.wet) {
      const near = gridReach(grid, cost, provs, p.pos, (c) => s.landCells.get(c), 4, 220, 5000);
      if (near.length) return near;
      remote.add(p);
      const wide = gridReach(grid, cost, provs, p.pos, (c) => s.landCells.get(c), 2, 1200, 40_000);
      if (wide.length) return wide;
      // regioni remote, senza strade per centinaia di chilometri: si punta dritti al nodo più vicino in linea d'aria
      const far: { id: number; km: number }[] = [];
      s.nodeGrid.each(p.pos[0], p.pos[1], 1400, (n) => { if (n.kind === 'land') far.push({ id: n.id, km: haversineKm(n.pos, p.pos) }); });
      far.sort((a, b) => a.km - b.km || a.id - b.id);
      for (const x of far.slice(0, 2)) { const g = gridPath(grid, cost, provs, p.pos, nodes[x.id]!.pos, { exactGoal: true, maxNodes: REMOTE_NODES }); if (g) return [{ node: x.id, hours: g.hours }]; }
      return [];
    }
    const list: { id: number; km: number }[] = [], slack = isSea(grid, p.pos) ? 0 : COAST_SLACK;
    for (let r = 500; r <= 2000 && !list.length; r *= 2) s.nodeGrid.each(p.pos[0], p.pos[1], r, (n) => { if (n.kind === 'sea') { const km = haversineKm(n.pos, p.pos); if (km <= r) list.push({ id: n.id, km }); } });
    list.sort((a, b) => a.km - b.km || a.id - b.id);
    const out: Access[] = [];
    for (const x of list.slice(0, 24)) { if (out.length >= 5) break; if (seaLine(grid, p.pos, nodes[x.id]!.pos, slack, 0)) out.push({ node: x.id, hours: x.km / v }); }
    return out.length ? out : gridReach(grid, seaCost(v), provs, p.pos, (c) => s.seaCells.get(c), 3, 600, 15_000);
  };
  const start = access(from), goal = access(to);
  if ((Array.isArray(start) && !start.length) || (Array.isArray(goal) && !goal.length)) return null;
  const r = findRoute(ctx, m, start, goal, o);
  if (!r) return null;
  const legs = r.legs as LegX[], [first, last] = lastEnds;
  // estremi a terra: si raggiunge (o si lascia) la strada più avanti lungo il percorso, non per forza al primo nodo
  if (!to.at) {
    if (to.wet) { const l = seaEnd(ctx, m, provs, nodes[last]!.pos, to.pos, v, null); if (!l) return null; legs.push(l); } else {
      let k = legs.length; // k = primo tratto sostituito
      while (!remote.has(to) && k > 0 && legs[k - 1]!.mode === 'land' && legs[k - 1]!.edge !== null && (k === legs.length || haversineKm(startOf(ctx, legs[k]!), to.pos) < 90) && (k > 1 || Array.isArray(start) || 'node' in start)) k--;
      const done = attach(k, legs.length, (i) => (i < legs.length ? startNode(ctx, legs[i]!) : last), (n) => gridPath(grid, cost, provs, nodes[n]!.pos, to.pos, { exactGoal: to.exact === true, goalSnap: snapCells(grid.res, to), maxNodes: REMOTE_NODES }));
      if (!done) return null;
      legs.splice(done.at, Infinity, ...(done.path.km > 0.05 ? [freeLeg(done.path, 'land', null)] : []));
    }
  }
  if (!from.at) {
    if (from.wet) { const l = seaEnd(ctx, m, provs, from.pos, nodes[first]!.pos, v, first); if (!l) return null; legs.unshift(l); } else {
      let k = 0; // tratti iniziali sostituiti
      while (!remote.has(from) && k < legs.length && legs[k]!.mode === 'land' && legs[k]!.edge !== null && legs[k]!.to !== null && (k === 0 || haversineKm(nodes[legs[k - 1]!.to!]!.pos, from.pos) < 90)) k++;
      const done = attach(-k, 0, (i) => (i < 0 ? legs[-i - 1]!.to! : first), (n) => gridPath(grid, cost, provs, from.pos, nodes[n]!.pos, { exactGoal: true, maxNodes: REMOTE_NODES }));
      if (!done) return null;
      const n = done.at < 0 ? legs[-done.at - 1]!.to! : first;
      legs.splice(0, -done.at, ...(done.path.km > 0.05 ? [freeLeg(done.path, 'land', n)] : []));
    }
  }
  if (!o.light) smoothSea(ctx, legs, v);
  return assemble(legs, r.embarks);
}
/** Prova l'aggancio più lontano, poi quello immediato. */
function attach(far: number, near: number, node: (i: number) => NodeId, path: (n: NodeId) => GridPath | null): { at: number; path: GridPath } | null {
  for (const at of far === near ? [near] : [far, near]) { const p = path(node(at)); if (p) return { at, path: p }; }
  return null;
}
const startNode = (ctx: Ctx, l: LegX): NodeId => { const e = ctx.world.edges[l.edge!]!; return l.k0 <= l.k1 ? e.a : e.b; };
const startOf = (ctx: Ctx, l: LegX): LngLat => ctx.world.nodes[startNode(ctx, l)]!.pos;
function seaEnd(ctx: Ctx, m: Mover, provs: number, a: LngLat, b: LngLat, v: number, node: NodeId | null): LegX | null {
  const grid = ctx.world.data.grid!, line = seaLine(grid, a, b, isSea(grid, a) ? 0 : COAST_SLACK, isSea(grid, b) ? 0 : COAST_SLACK);
  if (line) return seaLeg(line, v, node);
  const p = gridPath(grid, seaCost(seaSpeed(m)), provs, a, b, { exactGoal: true });
  return p && seaLeg(p.points, v, node);
}
/** Unisce i tratti di mare consecutivi in una rotta tesa, senza passare per ogni nodo. */
function smoothSea(ctx: Ctx, legs: LegX[], v: number): void {
  const s = statics(ctx.world), grid = ctx.world.data.grid!;
  for (let i = 0; i < legs.length; i++) {
    if (legs[i]!.mode !== 'sea') continue;
    let j = i;
    const pts: LngLat[] = [];
    while (j < legs.length && legs[j]!.mode === 'sea') {
      const l = legs[j]!, g = l.edge === null ? l.points : sliceEdge(s, ctx.world.edges[l.edge]!, l.k0, l.k1);
      for (let k = pts.length ? 1 : 0; k < g.length; k++) pts.push(g[k]!);
      j++;
    }
    if (pts.length < 3) continue;
    const end = legs[j - 1]!.to, land = (p: LngLat, port: boolean) => (port || !isSea(grid, p) ? COAST_SLACK : 0);
    const out = pullSea(grid, pts, land(pts[0]!, false), land(pts[pts.length - 1]!, end !== null && s.kind[end] === 2));
    legs.splice(i, j - i, seaLeg(out, v, end));
  }
}

/** Posizione attuale dell'armata sul grafo, o null se è in un punto libero. */
export function locusOf(ctx: Ctx, a: ArmyX): Locus | null {
  const leg = a.movement?.legs[0] as LegX | undefined;
  if (leg && leg.edge !== null) return { edge: leg.edge, km: legKm(leg, a.movement!.progressKm) };
  if (!leg && a.node !== null) return { node: a.node };
  if (!leg && a.at) return { edge: a.at.edge, km: a.at.km };
  return null;
}
export function placeOf(ctx: Ctx, a: ArmyX): Place {
  const leg = a.movement?.legs[0], wet = a.domain === 'sea' || (a.domain === 'land' && a.embarked && leg?.mode !== 'port');
  let at = locusOf(ctx, a);
  if (!at && !ctx.world.data.grid) at = { node: ctx.world.nearestNode(a.pos, wet ? ['sea', 'port'] : ['land'])!.id };
  return { pos: [a.pos[0], a.pos[1]], at, wet };
}
