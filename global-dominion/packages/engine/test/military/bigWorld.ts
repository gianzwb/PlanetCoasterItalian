import { deriveCities } from '@gd/shared/testing';
import { haversineKm, type LngLat, type NationStatic, type NavEdge, type NavNode, type NationTier, type ProvinceStatic, type Terrain, type WorldData } from '@gd/shared';

/** Pianeta sintetico a scala reale (S = lato delle province in gradi; ~1100 province, ~170 nazioni, ~4000 nodi) per misurare le prestazioni senza dati geografici. */
export function createBigWorld(seed = 1, S = 2.6): WorldData {
  let r = seed;
  const rng = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };
  const nodes: NavNode[] = [], edges: NavEdge[] = [], provinces: ProvinceStatic[] = [];
  const blobs: [number, number, number, number][] = [[-100, 45, 34, 20], [-60, -15, 20, 26], [15, 50, 24, 13], [20, 5, 26, 30], [80, 45, 60, 20], [105, 15, 22, 16], [134, -25, 18, 11], [48, 25, 16, 12]];
  const isLand = (x: number, y: number) => blobs.some(([cx, cy, a, b]) => ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2 < 1);
  const terr: Terrain[] = ['plains', 'plains', 'forest', 'hills', 'mountains', 'desert', 'jungle'];
  const cols = Math.floor(360 / S), rows = Math.floor(130 / S), id: number[][] = [];
  const cell = (c: number, k: number): LngLat => [-180 + (c + 0.5) * S + (rng() - 0.5) * 0.8, -55 + (k + 0.5) * S + (rng() - 0.5) * 0.8];
  const node = (pos: LngLat, kind: NavNode['kind'], provinceId?: string) => { nodes.push({ id: nodes.length, pos, kind, ...(provinceId ? { provinceId } : {}) }); return nodes.length - 1; };
  const edge = (a: number, b: number, mode: NavEdge['mode']) => {
    const p = nodes[a]!.pos, q = nodes[b]!.pos, geom: LngLat[] = [p];
    let dx = q[0] - p[0]; if (dx > 180) dx -= 360; if (dx < -180) dx += 360;
    for (let i = 1; i < 8; i++) geom.push([p[0] + (dx * i) / 8, p[1] + ((q[1] - p[1]) * i) / 8]);
    geom.push(q);
    let km = 0; for (let i = 1; i < geom.length; i++) km += haversineKm(geom[i - 1]!, geom[i]!);
    edges.push({ id: edges.length, a, b, mode, km, terrain: terr[Math.floor(rng() * terr.length)]!, road: Math.floor(rng() * 3) as 0 | 1 | 2, geom });
  };
  const cellsLand: { c: number; k: number; pos: LngLat }[] = [];
  for (let k = 0; k < rows; k++) { id.push([]); for (let c = 0; c < cols; c++) { const p = cell(c, k); id[k]!.push(-1); if (isLand(p[0], p[1])) cellsLand.push({ c, k, pos: p }); } }
  const N = 170, seeds = Array.from({ length: N }, () => ({ pos: cellsLand[Math.floor(rng() * cellsLand.length)]!.pos, w: 0.4 + rng() ** 3 * 2.2 }));
  const owned: number[][] = Array.from({ length: N }, () => []);
  for (const x of cellsLand) {
    let b = 0, bd = Infinity;
    seeds.forEach((s, i) => { const d = haversineKm(s.pos, x.pos) / s.w; if (d < bd) { bd = d; b = i; } });
    const pid = `N${b}-${owned[b]!.length + 1}`, i = provinces.length;
    owned[b]!.push(i);
    provinces.push({ id: pid, index: i, nationId: `N${b}`, name: pid, cityName: pid, cityIds: [], center: x.pos, label: x.pos, bbox: [x.pos[0] - 1, x.pos[1] - 1, x.pos[0] + 1, x.pos[1] + 1], area: 60000, population: 1e6, terrain: terr[Math.floor(rng() * terr.length)]!, isCapital: owned[b]!.length === 1, isCity: rng() < 0.6 || owned[b]!.length === 1, cityTier: 1, coastal: false, resource: 'food', victoryPoints: 4, adjacent: [], landNode: node(x.pos, 'land', pid), hasAirport: rng() < 0.4 });
    id[x.k]![x.c] = i;
  }
  const sea: number[][] = id.map((row, k) => row.map((v, c) => (v < 0 ? node(cell(c, k), 'sea') : -1)));
  for (let k = 0; k < rows; k++) for (let c = 0; c < cols; c++) for (const [dc, dk] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) {
    const k2 = k + dk, c2 = (c + dc + cols) % cols;
    if (k2 >= rows) continue;
    const a = id[k]![c]!, b = id[k2]![c2]!;
    if (a >= 0 && b >= 0) { provinces[a]!.adjacent.push(provinces[b]!.id); provinces[b]!.adjacent.push(provinces[a]!.id); edge(provinces[a]!.landNode, provinces[b]!.landNode, 'land'); } else if (a < 0 && b < 0) edge(sea[k]![c]!, sea[k2]![c2]!, 'sea');
    else {
      const p = provinces[Math.max(a, b)]!, s = a < 0 ? sea[k]![c]! : sea[k2]![c2]!;
      if (p.portNode === undefined && rng() < 0.6) { p.coastal = true; const q = nodes[s]!.pos; p.portNode = node([p.center[0] + (q[0] - p.center[0]) * 0.12, p.center[1] + (q[1] - p.center[1]) * 0.12], 'port', p.id); edge(p.landNode, p.portNode, 'port'); }
      if (p.portNode !== undefined) edge(p.portNode, s, 'sea');
    }
  }
  const nations: NationStatic[] = owned.flatMap((o, i) => (o.length ? [{
    id: `N${i}`, iso2: 'it', name: `Nazione ${i}`, nameEn: '', color: '#888888', continent: 'europe' as const, tier: (o.length > 22 ? 1 : o.length > 14 ? 2 : o.length > 7 ? 3 : o.length > 3 ? 4 : 5) as NationTier,
    population: o.length * 1e6, gdp: o.length ** 2 * 20000, capitalProvinceId: provinces[o[0]!]!.id, provinceIds: o.map((x) => provinces[x]!.id), center: provinces[o[0]!]!.center, bbox: [0, 0, 0, 0] as [number, number, number, number],
  }] : []));
  return { version: 1, nations, provinces, cities: deriveCities(provinces), nav: { nodes, edges } };
}
