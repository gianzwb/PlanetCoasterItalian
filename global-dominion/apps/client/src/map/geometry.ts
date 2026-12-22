import type * as GeoJSON from 'geojson';
import type { LngLat, WorldData } from '@gd/shared';

/** Topologia compatta prodotta da tools/world/export_geo.py: archi condivisi, delta interi a 1/q di grado. */
export interface Topology {
  q: number;
  /** provincia → poligoni → anelli → archi (~i = percorso inverso). */
  provinces: number[][][][];
  arcs: number[][];
  /** Province a sinistra e a destra di ogni arco; -1 = mare o terra neutrale. */
  sides: [number, number][];
}
type Ring = LngLat[];
export interface Geometry {
  topo: Topology;
  arcs: LngLat[][];
  polygons: Ring[][][]; // provincia → poligoni → anelli
  provinceFC: GeoJSON.FeatureCollection;
  borderFC: GeoJSON.FeatureCollection;
}

export function decode(topo: Topology): Geometry {
  const q = topo.q;
  const arcs = topo.arcs.map((a) => {
    const out: LngLat[] = [[a[0]! / q, a[1]! / q]];
    let x = a[0]!, y = a[1]!;
    for (let i = 2; i < a.length; i += 2) { x += a[i]!; y += a[i + 1]!; out.push([x / q, y / q]); }
    return out;
  });
  const ring = (refs: number[]): Ring => {
    const out: Ring = [];
    for (const r of refs) {
      const a = r >= 0 ? arcs[r]! : arcs[~r]!;
      const n = a.length;
      for (let i = out.length ? 1 : 0; i < n; i++) out.push(r >= 0 ? a[i]! : a[n - 1 - i]!);
    }
    return out;
  };
  const polygons = topo.provinces.map((ps) => ps.map((rs) => rs.map(ring)));
  const provinceFC: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: polygons.map((coordinates, id) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'MultiPolygon', coordinates } })),
  };
  const lim = 180 - 1e-6;
  const borderFC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  arcs.forEach((coordinates, id) => {
    if (coordinates.every((c) => Math.abs(c[0]) >= lim)) return; // taglio artificiale sull'antimeridiano
    borderFC.features.push({ type: 'Feature', id, properties: { c: topo.sides[id]![1] < 0 ? 1 : 0 }, geometry: { type: 'LineString', coordinates } });
  });
  return { topo, arcs, polygons, provinceFC, borderFC };
}

/** Contorno delle province indicate: gli archi che hanno una sola delle due facce nell'insieme. */
export function outline(g: Geometry, inside: (index: number) => boolean): GeoJSON.FeatureCollection {
  const coordinates: LngLat[][] = [];
  const lim = 180 - 1e-6;
  g.topo.sides.forEach(([l, r], i) => {
    if ((l >= 0 && inside(l)) !== (r >= 0 && inside(r)) && !g.arcs[i]!.every((c) => Math.abs(c[0]) >= lim)) coordinates.push(g.arcs[i]!);
  });
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates } }] };
}

/** Ricerca della provincia sotto un punto, con griglia a 1° per scartare subito le lontane. */
export class ProvinceLocator {
  private cells = new Map<number, number[]>();
  constructor(private g: Geometry) {
    g.polygons.forEach((ps, i) => {
      for (const p of ps) {
        let x0 = 999, y0 = 999, x1 = -999, y1 = -999;
        for (const [x, y] of p[0]!) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        for (let a = Math.floor(x0); a <= Math.floor(x1); a++) for (let b = Math.floor(y0); b <= Math.floor(y1); b++) {
          const k = (a + 200) * 400 + b + 100; const l = this.cells.get(k);
          if (!l) this.cells.set(k, [i]); else if (l[l.length - 1] !== i) l.push(i);
        }
      }
    });
  }
  /** Indice della provincia, o -1 su mare e terre neutrali. */
  at(lng: number, lat: number): number {
    const x = ((((lng + 180) % 360) + 360) % 360) - 180;
    const l = this.cells.get((Math.floor(x) + 200) * 400 + Math.floor(lat) + 100);
    if (l) for (const i of l) for (const p of this.g.polygons[i]!) {
      let ins = false;
      for (const r of p) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        const [xa, ya] = r[a]!, [xb, yb] = r[b]!;
        if (ya > lat !== yb > lat && x < ((xb - xa) * (lat - ya)) / (yb - ya) + xa) ins = !ins;
      }
      if (ins) return i;
    }
    return -1;
  }
}

const unwrap = (g: readonly LngLat[]): LngLat[] => {
  let prev = g[0]![0];
  return g.map(([x, y]) => { while (x - prev > 180) x -= 360; while (x - prev < -180) x += 360; prev = x; return [x, y] as LngLat; });
};
/** Le strade principali sono gli archi terrestri del grafo: ciò che si vede è ciò che le armate percorrono. */
export function navRoads(w: WorldData): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.nav.edges.filter((e) => e.mode !== 'sea').map((e) => ({
      type: 'Feature', properties: { r: e.mode === 'port' ? 1 : e.road }, geometry: { type: 'LineString', coordinates: unwrap(e.geom) },
    })),
  };
}
export function cityFC(w: WorldData): GeoJSON.FeatureCollection {
  const tier = Object.fromEntries(w.nations.map((n) => [n.id, n.tier]));
  return {
    type: 'FeatureCollection',
    features: w.provinces.map((p) => ({
      type: 'Feature', id: p.index,
      properties: {
        name: p.cityName, prov: p.name, t: p.cityTier, cap: p.isCapital ? 1 : 0, icon: p.isCapital ? 'city-cap' : `city-${p.cityTier}`,
        // livello di zoom da cui compare
        z: p.isCapital ? [0, 2.6, 3, 3.6, 4.2, 4.8][tier[p.nationId]!] : [6, 5, 4.3, 3.7][p.cityTier],
        o: p.isCapital ? 0 : 10 - p.cityTier * 2 - Math.min(1, p.population / 1e8),
      },
      geometry: { type: 'Point', coordinates: p.center },
    })),
  };
}
export function provinceLabelFC(w: WorldData): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.provinces.filter((p) => p.name !== p.cityName || p.area > 60000).map((p) => ({
      type: 'Feature', id: p.index, properties: { name: p.name.toUpperCase(), a: Math.sqrt(p.area) }, geometry: { type: 'Point', coordinates: p.label },
    })),
  };
}
