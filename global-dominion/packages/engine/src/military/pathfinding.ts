// A* sul grafo di navigazione reale, con costo = tempo di percorrenza.
import { TERRAINS, type Army, type LngLat, type MovementLeg, type NationId, type NavEdge, type NodeId, type Terrain, type UnitTypeId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { buildingLevel } from '../core/helpers.ts';
import { atWar, isHeavy, mayEnter, statOf, type ArmyX } from './armies.ts';
import { EARTH_R, edgeKm, pointOnEdge, statics, type Statics } from './statics.ts';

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
export interface RouteOptions { /** Considera già in guerra con questa nazione (anteprime). */ assumeWar?: NationId; /** Proprietario della provincia di partenza: consente di uscirne. */ exitFrom?: NationId }

/** Percorso più rapido, o null se irraggiungibile. */
export function findRoute(ctx: Ctx, m: Mover, start: Locus, goal: Locus, o: RouteOptions = {}): Route | null {
  const s = statics(ctx.world), { edges } = ctx.world;
  const end = (e: NavEdge, k: number): LngLat => (k <= 1e-6 ? e.geom[0]! : k >= edgeKm(e) - 1e-6 ? e.geom[e.geom.length - 1]! : pointOnEdge(s, e, k).pos);
  // nello stato si salvano solo gli estremi: la geometria completa si ricava da edge + k0/k1
  const partial = (e: NavEdge, a: number, b: number): LegX => {
    const to = b >= a ? e.b : e.a, km = Math.abs(b - a);
    return { to: b <= 1e-6 ? e.a : b >= edgeKm(e) - 1e-6 ? e.b : null, edge: e.id, mode: e.mode, points: [end(e, a), end(e, b)], km: Math.max(1e-6, km), speed: legSpeed(ctx, s, m, e, to, true), k0: a, k1: b };
  };
  if ('edge' in start && 'edge' in goal && start.edge === goal.edge) {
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
  let gx: number, gy: number, gz: number;
  const ends: { node: number; extra: number; km: number }[] = [];
  if ('node' in goal) { gx = s.ux[goal.node]!; gy = s.uy[goal.node]!; gz = s.uz[goal.node]!; ends.push({ node: goal.node, extra: 0, km: 0 }); } else {
    const e = edges[goal.edge]!, p = pointOnEdge(s, e, goal.km).pos, la = (p[1] * Math.PI) / 180, lo = (p[0] * Math.PI) / 180;
    gx = Math.cos(la) * Math.cos(lo); gy = Math.cos(la) * Math.sin(lo); gz = Math.sin(la);
    if (usable(m, e)) {
      ends.push({ node: e.a, extra: goal.km / legSpeed(ctx, s, m, e, e.b), km: goal.km });
      ends.push({ node: e.b, extra: (edgeKm(e) - goal.km) / legSpeed(ctx, s, m, e, e.a), km: edgeKm(e) - goal.km });
    }
  }
  const h = (n: number) => { const dx = s.ux[n]! - gx, dy = s.uy[n]! - gy, dz = s.uz[n]! - gz; return (EARTH_R * Math.sqrt(dx * dx + dy * dy + dz * dz)) / m.max; };
  const open = (n: number, g: number, par: number, edge: number) => {
    if (stamp[n] === run && G[n]! <= g) return;
    stamp[n] = run; G[n] = g; F[n] = g + h(n) * 0.9999; from[n] = par; via[n] = edge; push(n);
  };
  if ('node' in start) open(start.node, 0, -1, -1); else {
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
  while (from[n]! >= 0) { const e = edges[via[n]!]!; legs.push(n === e.b ? partial(e, 0, edgeKm(e)) : partial(e, edgeKm(e), 0)); n = from[n]!; }
  legs.reverse();
  if ('edge' in start) { const e = edges[start.edge]!, to = n === e.a ? 0 : edgeKm(e); if (Math.abs(to - start.km) > 1e-6) legs.unshift(partial(e, start.km, to)); }
  if ('edge' in goal && bestEnd.km > 1e-6) { const e = edges[goal.edge]!; legs.push(partial(e, bestEnd.node === e.a ? 0 : edgeKm(e), goal.km)); }
  let hours = 0, km = 0, embarks = false;
  for (const l of legs) { hours += l.km / l.speed; km += l.km; if (l.mode === 'port' && l.to !== null && s.kind[l.to] === 2) embarks = true; }
  return { legs, hours, km, embarks };
}
const usable = (m: Mover, e: NavEdge): boolean => (m.naval ? e.mode === 'sea' : true);

/** Posizione attuale dell'armata sul grafo. */
export function locusOf(ctx: Ctx, a: ArmyX): Locus {
  const leg = a.movement?.legs[0] as LegX | undefined;
  if (leg && leg.edge !== null) return { edge: leg.edge, km: legKm(leg, a.movement!.progressKm) };
  if (a.node !== null) return { node: a.node };
  if (a.at) return { edge: a.at.edge, km: a.at.km };
  const kinds = a.domain === 'sea' || a.embarked ? (['sea', 'port'] as const) : (['land'] as const);
  return { node: ctx.world.nearestNode(a.pos, [...kinds])!.id };
}
