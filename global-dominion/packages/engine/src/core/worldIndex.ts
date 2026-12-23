import { haversineKm, provinceAt, type CityId, type CityStatic, type LngLat, type NationStatic, type NavEdge, type NavNode, type NodeId, type ProvinceId, type ProvinceStatic, type WorldData } from '@gd/shared';

/** Indici in sola lettura sui dati statici. */
export class WorldIndex {
  readonly nations = new Map<string, NationStatic>();
  readonly provinces = new Map<ProvinceId, ProvinceStatic>();
  readonly cities = new Map<CityId, CityStatic>();
  readonly nodes: NavNode[];
  readonly edges: NavEdge[];
  /** Archi incidenti per nodo. */
  readonly adjacency: NavEdge[][];
  private readonly grid = new Map<string, NavNode[]>();
  readonly data: WorldData;

  constructor(data: WorldData) {
    this.data = data;
    for (const n of data.nations) this.nations.set(n.id, n);
    for (const p of data.provinces) this.provinces.set(p.id, p);
    for (const c of data.cities) this.cities.set(c.id, c);
    this.nodes = data.nav.nodes;
    this.edges = data.nav.edges;
    this.adjacency = this.nodes.map(() => []);
    for (const e of this.edges) { this.adjacency[e.a]!.push(e); this.adjacency[e.b]!.push(e); }
    for (const n of this.nodes) {
      const k = `${Math.floor(n.pos[0] / 5)},${Math.floor(n.pos[1] / 5)}`;
      const cell = this.grid.get(k);
      if (cell) cell.push(n); else this.grid.set(k, [n]);
    }
  }
  province(id: ProvinceId): ProvinceStatic {
    const p = this.provinces.get(id);
    if (!p) throw new Error(`Provincia sconosciuta: ${id}`);
    return p;
  }
  city(id: CityId): CityStatic {
    const c = this.cities.get(id);
    if (!c) throw new Error(`Città sconosciuta: ${id}`);
    return c;
  }
  /** Città della provincia, la principale per prima. */
  citiesOf(id: ProvinceId): CityStatic[] { return this.province(id).cityIds.map((c) => this.city(c)); }
  /** Provincia che contiene il punto, dalla griglia di navigazione; null in mare. */
  provinceAt(pos: LngLat): ProvinceId | null { return provinceAt(this.data, pos); }
  nation(id: string): NationStatic {
    const n = this.nations.get(id);
    if (!n) throw new Error(`Nazione sconosciuta: ${id}`);
    return n;
  }
  edgeBetween(a: NodeId, b: NodeId): NavEdge | undefined {
    return this.adjacency[a]?.find((e) => e.a === b || e.b === b);
  }
  /** Nodo più vicino del tipo richiesto, entro maxKm. */
  nearestNode(pos: LngLat, kinds: NavNode['kind'][], maxKm = Infinity): NavNode | null {
    let best: NavNode | null = null, bestKm = maxKm;
    const gx = Math.floor(pos[0] / 5), gy = Math.floor(pos[1] / 5);
    for (let r = 0; r <= 36; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = ((gx + dx + 36 + 72) % 72) - 36;
        for (const n of this.grid.get(`${x},${gy + dy}`) ?? []) {
          if (!kinds.includes(n.kind)) continue;
          const km = haversineKm(pos, n.pos);
          if (km < bestKm) { bestKm = km; best = n; }
        }
      }
      // il prossimo anello è almeno a r*5° in latitudine e r*5°*cos(lat) in longitudine
      const ringKm = r * 5 * 111 * Math.max(0.15, Math.cos((Math.min(85, Math.abs(pos[1]) + r * 5) * Math.PI) / 180));
      if (best && ringKm > bestKm) break;
    }
    return best;
  }
}
