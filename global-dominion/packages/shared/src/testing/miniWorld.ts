import type { LngLat, NationId, ProvinceId, ResourceId, Terrain } from '../ids.ts';
import type { CityStatic, NationStatic, NavEdge, NavNode, ProvinceStatic, WorldData } from '../world.ts';
import { TERRAINS } from '../ids.ts';
import { RIVER_SOUTH, runsFrom, type NavGrid } from '../navgrid.ts';
import { haversineKm } from '../geo.ts';

/**
 * Mondo sintetico per i test: due continenti (ovest AAA/BBB/CCC, est DDD/EEE) da 3 colonne × 4 righe,
 * separati da un mare. Ogni provincia è 2°×2°; le colonne interne affacciano sul mare e hanno un porto.
 *   AAA = righe 0-1 ovest (6 prov.), BBB = riga 2 ovest (3), CCC = riga 3 ovest (3), DDD = righe 0-1 est (6), EEE = righe 2-3 est (6)
 * Città: una al centro di ogni provincia non rurale, più una seconda in ogni provincia capitale.
 * Griglia a 0,1°: strade secondarie lungo gli assi fra i centri; un fiume divide le righe 1 e 2 a ovest (lat 43) con ponti solo a lng 1, 3 e 5.
 */
export function createMiniWorld(): WorldData {
  const nodes: NavNode[] = [];
  const edges: NavEdge[] = [];
  const provinces: ProvinceStatic[] = [];
  const cities: CityStatic[] = [];
  const terr: Terrain[] = ['plains', 'forest', 'hills', 'mountains', 'desert', 'urban'];
  const res: ResourceId[] = ['food', 'oil', 'materials', 'electronics', 'rareEarths', 'money'];
  const addNode = (pos: LngLat, kind: NavNode['kind'], provinceId?: ProvinceId) => { nodes.push({ id: nodes.length, pos, kind, provinceId }); return nodes.length - 1; };
  const addEdge = (a: number, b: number, mode: NavEdge['mode'], terrain: Terrain = 'plains', road: NavEdge['road'] = 1) => {
    const geom = [nodes[a]!.pos, nodes[b]!.pos];
    edges.push({ id: edges.length, a, b, mode, km: haversineKm(geom[0]!, geom[1]!), terrain, road, geom });
  };
  const grid: Record<string, ProvinceStatic> = {};
  const west = (r: number): NationId => (r < 2 ? 'AAA' : r === 2 ? 'BBB' : 'CCC');
  const east = (r: number): NationId => (r < 2 ? 'DDD' : 'EEE');
  const count: Record<string, number> = {};
  for (const [side, lng0, own] of [['W', 0, west], ['E', 16, east]] as const) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
      const nationId = own(r);
      const n = (count[nationId] = (count[nationId] ?? 0) + 1);
      const id = `${nationId}-${String(n).padStart(2, '0')}`;
      const x = lng0 + c * 2 + 1, y = 46 - r * 2;
      const coastal = side === 'W' ? c === 2 : c === 0;
      const index = provinces.length;
      const p: ProvinceStatic = {
        id, index, nationId, name: `Provincia ${id}`, cityName: `Città ${id}`, cityIds: [], center: [x, y], label: [x, y], bbox: [x - 1, y - 1, x + 1, y + 1],
        area: 34000, population: n === 1 ? 4_000_000 : 1_000_000, terrain: n === 1 ? 'urban' : terr[index % 5]!, isCapital: n === 1, isCity: n % 3 !== 0,
        cityTier: n === 1 ? 3 : n % 3 !== 0 ? 1 : 0, coastal, resource: res[index % res.length]!, victoryPoints: n === 1 ? 10 : 3, adjacent: [],
        landNode: addNode([x, y], 'land', id), hasAirport: n <= 2,
      };
      if (coastal) p.portNode = addNode([side === 'W' ? x + 1.05 : x - 1.05, y], 'port', id);
      const city = (k: number, pos: LngLat, population: number, tier: 1 | 2 | 3, vp: number) => {
        const c: CityStatic = { id: `${id}-c${k}`, index: cities.length, provinceId: id, name: k === 1 ? p.cityName : `${p.cityName} ${k}`, pos, population, tier, isCapital: n === 1 && k === 1, isMain: k === 1, coastal: coastal && k === 1, areaKm2: 60 * tier, victoryPoints: vp };
        cities.push(c); p.cityIds.push(c.id);
      };
      if (p.isCity) city(1, [x, y], p.population * 0.5, p.cityTier as 1 | 2 | 3, p.victoryPoints - 1);
      if (n === 1) city(2, [x - 0.55, y + 0.55], 300_000, 1, 1);
      provinces.push(p);
      grid[`${side}${r}${c}`] = p;
    }
  }
  for (const side of ['W', 'E']) for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const p = grid[`${side}${r}${c}`]!;
    for (const q of [grid[`${side}${r}${c + 1}`], grid[`${side}${r + 1}${c}`]]) if (q) {
      p.adjacent.push(q.id); q.adjacent.push(p.id);
      addEdge(p.landNode, q.landNode, 'land', q.terrain, 1);
    }
    if (p.portNode !== undefined) addEdge(p.landNode, p.portNode, 'port');
  }
  // mare: 3 colonne (lng 8, 11, 14) × 4 righe
  const sea: number[][] = [];
  for (let r = 0; r < 4; r++) sea.push([8, 11, 14].map((x) => addNode([x, 46 - r * 2], 'sea')));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    if (c < 2) addEdge(sea[r]![c]!, sea[r]![c + 1]!, 'sea');
    if (r < 3) addEdge(sea[r]![c]!, sea[r + 1]![c]!, 'sea');
  }
  for (let r = 0; r < 4; r++) { addEdge(grid[`W${r}2`]!.portNode!, sea[r]![0]!, 'sea'); addEdge(grid[`E${r}0`]!.portNode!, sea[r]![2]!, 'sea'); }
  const names: Record<string, string> = { AAA: 'Alfa', BBB: 'Beta', CCC: 'Gamma', DDD: 'Delta', EEE: 'Epsilon' };
  const colors = ['#4a7a9c', '#a8563f', '#7d8f4e', '#8a6aa3', '#b8944a'];
  const nations: NationStatic[] = Object.keys(names).map((id, i) => {
    const own = provinces.filter((p) => p.nationId === id);
    return {
      id, iso2: ['it', 'fr', 'de', 'us', 'cn'][i]!, name: names[id]!, nameEn: names[id]!, color: colors[i]!, continent: i < 3 ? 'europe' : 'asia',
      tier: own.length >= 6 ? 2 : 4, population: own.reduce((s, p) => s + p.population, 0), gdp: 1_000_000, capitalProvinceId: own[0]!.id,
      provinceIds: own.map((p) => p.id), center: own[0]!.center,
      bbox: [Math.min(...own.map((p) => p.bbox[0])), Math.min(...own.map((p) => p.bbox[1])), Math.max(...own.map((p) => p.bbox[2])), Math.max(...own.map((p) => p.bbox[3]))],
    };
  });
  return { version: 1, nations, provinces, cities, nav: { nodes, edges }, grid: miniGrid(provinces) };
}
function miniGrid(provinces: ProvinceStatic[]): NavGrid {
  const res = 10, north = 49, width = 360 * res, height = 12 * res;
  const cells = new Uint8Array(width * height), prov = new Int32Array(width * height).fill(-1);
  const col = (lng: number) => Math.round((lng + 180) * res), row = (lat: number) => Math.round((north - lat) * res);
  for (const p of provinces) {
    const [w, s, e, n] = p.bbox, t = TERRAINS.indexOf(p.terrain) + 1, cx = col(p.center[0]), cy = row(p.center[1]);
    for (let r = row(n); r < row(s); r++) for (let c = col(w); c < col(e); c++) {
      cells[r * width + c] = t | (r === cy || c === cx ? 1 << 4 : 0);
      prov[r * width + c] = p.index;
    }
  }
  const r = row(43) - 1;
  for (let c = col(0); c < col(6); c++) if ((cells[r * width + c]! >> 4 & 3) === 0) cells[r * width + c]! |= RIVER_SOUTH;
  return { res, north, width, height, cells, ...runsFrom(prov, width, height) };
}

/** Mondi sintetici: una città al centro di ogni provincia con `cityTier` > 0. Compila anche `cityIds`. */
export function deriveCities(provinces: ProvinceStatic[]): CityStatic[] {
  const out: CityStatic[] = [];
  for (const p of provinces) {
    if (!p.isCity) { p.cityIds = []; continue; }
    const c: CityStatic = {
      id: `${p.id}-c1`, index: out.length, provinceId: p.id, name: p.cityName, pos: p.center, population: Math.round(p.population * 0.4), tier: Math.max(1, p.cityTier) as 1 | 2 | 3,
      isCapital: p.isCapital, isMain: true, coastal: p.coastal, areaKm2: 60 * Math.max(1, p.cityTier), victoryPoints: Math.max(0, p.victoryPoints - 1),
    };
    out.push(c); p.cityIds = [c.id];
  }
  return out;
}
