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
  /** Terre emerse senza provincia (isole non giocabili): anelli esterni in delta come gli archi. */
  free?: number[][];
  /** Tratti di confine che corrono su un fiume maggiore, a terne: arco, primo e ultimo vertice. */
  rivers?: number[];
}
type Ring = LngLat[];
export interface Geometry {
  topo: Topology;
  idBase: number;
  arcs: LngLat[][];
  polygons: Ring[][][]; // provincia → poligoni → anelli
  provinceFC: GeoJSON.FeatureCollection;
  borderFC: GeoJSON.FeatureCollection;
  /** Solo gli archi che possono portare un alone, ammorbiditi: scostando una linea seghettata nascono punte. */
  glowFC: GeoJSON.FeatureCollection;
}

/** idBase distingue gli archi delle due risoluzioni: gli stati già assegnati non passano agli archi sbagliati. */
export function decode(topo: Topology, idBase = 0): Geometry {
  const q = topo.q;
  const line = (a: number[]) => {
    const out: LngLat[] = [[a[0]! / q, a[1]! / q]];
    let x = a[0]!, y = a[1]!;
    for (let i = 2; i < a.length; i += 2) { x += a[i]!; y += a[i + 1]!; out.push([x / q, y / q]); }
    return out;
  };
  const arcs = topo.arcs.map(line);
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
  topo.free?.forEach((a, i) => { const r = line(a); r.push(r[0]!); provinceFC.features.push({ type: 'Feature', id: polygons.length + i, properties: { f: 1 }, geometry: { type: 'Polygon', coordinates: [r] } }); });
  const lim = 180 - 1e-6;
  const borderFC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  const runs = new Map<number, [number, number][]>(), on = topo.rivers ?? [];
  for (let i = 0; i < on.length; i += 3) { const l = runs.get(on[i]!) ?? []; l.push([on[i + 1]!, on[i + 2]!]); runs.set(on[i]!, l); }
  arcs.forEach((coordinates, id) => {
    if (coordinates.every((c) => Math.abs(c[0]) >= lim)) return; // taglio artificiale sull'antimeridiano
    const add = (a: number, b: number, w: 0 | 1) => { if (b > a) borderFC.features.push({ type: 'Feature', id: idBase + id, properties: { c: topo.sides[id]![1] < 0 ? 1 : 0, w }, geometry: { type: 'LineString', coordinates: coordinates.slice(a, b + 1) } }); };
    let k = 0; for (const [a, b] of runs.get(id) ?? []) { add(k, a, 0); add(a, b, 1); k = b; }
    add(k, coordinates.length - 1, 0);
  });
  const glowFC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: borderFC.features.map((f) => ({ ...f, geometry: { type: 'LineString', coordinates: soften((f.geometry as GeoJSON.LineString).coordinates as LngLat[]) } })) };
  return { topo, idBase, arcs, polygons, provinceFC, borderFC, glowFC };
}

/** GeoJSON compatto di export_geo.py: tipo, id + 1 (0 = nessuno), valori nell'ordine di `k`, coordinate intere a delta (anelli senza chiusura). */
export interface Compact { q: number; k: string[]; f: [number, number, unknown[], unknown][] }
export function unpack({ q, k, f }: Compact): GeoJSON.FeatureCollection {
  const flat = (a: number[], ring: boolean): LngLat[] => {
    let x = a[0]!, y = a[1]!; const out: LngLat[] = [[x / q, y / q]];
    for (let i = 2; i < a.length; i += 2) out.push([(x += a[i]!) / q, (y += a[i + 1]!) / q]);
    if (ring) out.push(out[0]!); return out;
  };
  return { type: 'FeatureCollection', features: f.map(([t, id, v, c]): GeoJSON.Feature => {
    const lines = (l: unknown, ring: boolean) => (l as number[][]).map((r) => flat(r, ring));
    const geometry: GeoJSON.Geometry = t === 0 ? { type: 'Point', coordinates: (c as number[]).map((n) => n / q) } : t === 1 ? { type: 'LineString', coordinates: flat(c as number[], false) }
      : t === 2 ? { type: 'MultiLineString', coordinates: lines(c, false) } : t === 3 ? { type: 'Polygon', coordinates: lines(c, true) } : { type: 'MultiPolygon', coordinates: (c as unknown[]).map((p) => lines(p, true)) };
    const properties: Record<string, unknown> = {}; v.forEach((n, i) => { if (n !== null) properties[k[i]!] = n; });
    return { type: 'Feature', ...(id ? { id: id - 1 } : {}), properties, geometry };
  }) };
}

/** Media mobile a estremi fissi: toglie il dente di sega e conserva l'andamento. Nessun punto si scosta più di 0,03°: gli angoli dei tratti lunghi e dritti restano al loro posto. */
function soften(l: LngLat[]): LngLat[] {
  const from = l;
  for (let k = 0; k < 3 && l.length > 2; k++) l = l.map((p, i) => (i === 0 || i === l.length - 1 ? p : [(l[i - 1]![0] + 2 * p[0] + l[i + 1]![0]) / 4, (l[i - 1]![1] + 2 * p[1] + l[i + 1]![1]) / 4]));
  return l.map((p, i) => { const a = from[i]!, x = p[0] - a[0], y = p[1] - a[1], d = Math.hypot(x, y) / .03; return d > 1 ? [a[0] + x / d, a[1] + y / d] : p; });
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
/** Smussa gli angoli (Chaikin) lasciando fissi gli estremi, dove le vie si congiungono. */
export function smooth(l: LngLat[], times: number): LngLat[] {
  for (; times > 0 && l.length > 2; times--) {
    const o: LngLat[] = [l[0]!];
    for (let i = 0; i < l.length - 1; i++) {
      const a = l[i]!, b = l[i + 1]!;
      if (i > 0) o.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25]);
      if (i < l.length - 2) o.push([a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]);
    }
    o.push(l[l.length - 1]!); l = o;
  }
  return l;
}
/** Le strade principali sono gli archi terrestri del grafo: ciò che si vede è ciò che le armate percorrono. */
export function navRoads(w: WorldData): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.nav.edges.filter((e) => e.mode !== 'sea').map((e) => ({
      type: 'Feature', properties: { r: e.mode === 'port' ? 1 : e.road }, geometry: { type: 'LineString', coordinates: smooth(unwrap(e.geom), 2) },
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
