// Indici statici derivati dai dati del mondo: ricalcolabili in ogni momento, mai salvati.
import { bearing, cellAt, cellKind, cellTerrain, gridCol, gridRow, haversineKm, isLandCell, lerpLngLat, type CityStatic, type LngLat, type NavEdge, type NavNode, type ProvinceId, type ProvinceStatic, type Terrain } from '@gd/shared';
import { PointGrid } from './grid.ts';
import type { WorldIndex } from '../core/worldIndex.ts';

export const EARTH_R = 6371;
const RAD = Math.PI / 180;

export interface Statics {
  n: number;
  /** Vettori unitari dei nodi: la corda fra due punti è un'euristica ammissibile e veloce. */
  ux: Float64Array; uy: Float64Array; uz: Float64Array;
  kind: Uint8Array; // 0 terra, 1 mare, 2 porto
  nodeProv: Int32Array; // indice provincia o -1
  adjStart: Int32Array; adjEdge: Int32Array; adjNode: Int32Array;
  provs: ProvinceStatic[];
  provIdx: Map<string, number>;
  provAdj: Int32Array[]; // confinanti (indici)
  nationIds: string[];
  nationIdx: Map<string, number>;
  provGrid: PointGrid<{ pos: LngLat; i: number }>;
  cum: (Float64Array | undefined)[];
  nodeGrid: PointGrid<NavNode>;
  /** Nodi terrestri e marini per cella della griglia di navigazione. */
  landCells: Map<number, number[]>; seaCells: Map<number, number[]>;
  /** Città di ogni provincia (indice) e indice spaziale di tutte. */
  provCities: CityStatic[][]; cityGrid: PointGrid<CityStatic>;
}
const cache = new WeakMap<WorldIndex, Statics>();

export function statics(world: WorldIndex): Statics {
  const hit = cache.get(world);
  if (hit) return hit;
  const { nodes, edges } = world, n = nodes.length, provs = world.data.provinces;
  const provIdx = new Map(provs.map((p, i) => [p.id, i]));
  const s: Statics = {
    n, ux: new Float64Array(n), uy: new Float64Array(n), uz: new Float64Array(n), kind: new Uint8Array(n), nodeProv: new Int32Array(n).fill(-1),
    adjStart: new Int32Array(n + 1), adjEdge: new Int32Array(edges.length * 2), adjNode: new Int32Array(edges.length * 2),
    provs, provIdx, provAdj: provs.map((p) => Int32Array.from(p.adjacent.map((id) => provIdx.get(id) ?? -1).filter((i) => i >= 0))),
    nationIds: world.data.nations.map((x) => x.id), nationIdx: new Map(world.data.nations.map((x, i) => [x.id, i])),
    provGrid: new PointGrid(), cum: new Array(edges.length), nodeGrid: new PointGrid(), landCells: new Map(), seaCells: new Map(), provCities: provs.map((p) => p.cityIds.map((c) => world.city(c))), cityGrid: new PointGrid(),
  };
  for (let i = 0; i < n; i++) {
    const nd = nodes[i]!, la = nd.pos[1] * RAD, lo = nd.pos[0] * RAD, c = Math.cos(la);
    s.ux[i] = c * Math.cos(lo); s.uy[i] = c * Math.sin(lo); s.uz[i] = Math.sin(la);
    s.kind[i] = nd.kind === 'land' ? 0 : nd.kind === 'sea' ? 1 : 2;
    if (nd.provinceId !== undefined) s.nodeProv[i] = provIdx.get(nd.provinceId) ?? -1;
  }
  s.provGrid.build(provs.map((p, i) => ({ pos: p.center, i })));
  let k = 0;
  for (let i = 0; i < n; i++) {
    s.adjStart[i] = k;
    for (const e of world.adjacency[i]!) { s.adjEdge[k] = e.id; s.adjNode[k++] = e.a === i ? e.b : e.a; }
  }
  s.adjStart[n] = k;
  s.nodeGrid.build(nodes);
  s.cityGrid.build(s.provCities.flat());
  const g = world.data.grid;
  if (g) for (const nd of nodes) {
    if (nd.kind === 'port') continue;
    const land = nd.kind === 'land', r = gridRow(g, nd.pos[1]), c = gridCol(g, nd.pos[0]), map = land ? s.landCells : s.seaCells;
    let best = -1, bd = Infinity; // coste e isolette: la cella giusta può essere quella accanto
    for (let k2 = 0; k2 <= 6 && best < 0; k2++) for (let dr = -k2; dr <= k2; dr++) for (let dc = -k2; dc <= k2; dc++) {
      if (Math.max(Math.abs(dr), Math.abs(dc)) !== k2 || r + dr < 0 || r + dr >= g.height) continue;
      const cell = (r + dr) * g.width + ((c + dc + g.width) % g.width), x = g.cells[cell]!, d = dr * dr + dc * dc;
      if ((land ? isLandCell(x) : cellKind(x) === 0) && d < bd) { bd = d; best = cell; }
    }
    if (best >= 0) { const l = map.get(best); if (l) l.push(nd.id); else map.set(best, [nd.id]); }
  }
  cache.set(world, s);
  return s;
}

function cumOf(s: Statics, e: NavEdge): Float64Array {
  let c = s.cum[e.id];
  if (!c) {
    c = new Float64Array(e.geom.length);
    for (let i = 1; i < e.geom.length; i++) c[i] = c[i - 1]! + haversineKm(e.geom[i - 1]!, e.geom[i]!);
    s.cum[e.id] = c;
  }
  return c;
}
/** Lunghezza dell'arco: mai nulla, per evitare velocità infinite. */
export const edgeKm = (e: NavEdge): number => Math.max(0.5, e.km);

/** Punto dell'arco a `km` da e.a, con direzione a→b. */
export function pointOnEdge(s: Statics, e: NavEdge, km: number): { pos: LngLat; heading: number } {
  const c = cumOf(s, e), last = c.length - 1, d = Math.min(1, Math.max(0, km / edgeKm(e))) * c[last]!;
  let lo = 1, hi = last;
  while (lo < hi) { const m = (lo + hi) >> 1; if (c[m]! < d) lo = m + 1; else hi = m; }
  const a = e.geom[lo - 1]!, b = e.geom[lo]!, seg = c[lo]! - c[lo - 1]!;
  return { pos: seg > 0 ? lerpLngLat(a, b, (d - c[lo - 1]!) / seg) : [b[0], b[1]], heading: bearing(a, b) };
}
/** Geometria dell'arco fra due distanze da e.a (in ordine inverso se from > to). */
export function sliceEdge(s: Statics, e: NavEdge, from: number, to: number): LngLat[] {
  const c = cumOf(s, e), scale = c[c.length - 1]! / edgeKm(e), lo = Math.min(from, to) * scale, hi = Math.max(from, to) * scale;
  const out: LngLat[] = [pointOnEdge(s, e, Math.min(from, to)).pos];
  for (let i = 0; i < c.length; i++) if (c[i]! > lo + 1e-6 && c[i]! < hi - 1e-6) out.push([e.geom[i]![0], e.geom[i]![1]]);
  out.push(pointOnEdge(s, e, Math.max(from, to)).pos);
  return from <= to ? out : out.reverse();
}

/** Distanza rapida (haversine senza allocazioni). */
export const dist = haversineKm;

/** Raggio (km) del tessuto urbano attorno al centro di una città, per fascia. */
export const URBAN_KM = [0, 3, 6, 10];
/** Terreno reale di un punto: abitato, cella della griglia o, in mancanza, quello della provincia. */
export function terrainAt(world: WorldIndex, pos: LngLat, id: ProvinceId | null): Terrain | null {
  const s = statics(world), i = id ? s.provIdx.get(id)! : -1;
  if (i >= 0) {
    const p = s.provs[i]!;
    if (p.isCity && p.cityTier >= 2 && haversineKm(p.center, pos) <= URBAN_KM[p.cityTier]!) return 'urban';
    for (const c of s.provCities[i]!) if (c.tier >= 2 && Math.abs(c.pos[1] - pos[1]) < 0.1 && haversineKm(c.pos, pos) <= URBAN_KM[c.tier]!) return 'urban';
  }
  const g = world.data.grid;
  return (g ? cellTerrain(cellAt(g, pos)) : null) ?? (i >= 0 ? s.provs[i]!.terrain : null);
}

/** Nodo del grafo più vicino entro `km`, cercato solo nei dintorni. */
export function nodeNear(world: WorldIndex, pos: LngLat, kinds: readonly NavNode['kind'][], km: number): NavNode | undefined {
  let best: NavNode | undefined, bd = km;
  statics(world).nodeGrid.each(pos[0], pos[1], km, (n) => { if (!kinds.includes(n.kind)) return; const d = haversineKm(n.pos, pos); if (d < bd || (d === bd && best && n.id < best.id)) { bd = d; best = n; } });
  return best;
}
