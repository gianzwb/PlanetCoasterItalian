import type * as GeoJSON from 'geojson';
import type { Map as MlMap } from 'maplibre-gl';
import type { CityStatic, NationTier, WorldData } from '@gd/shared';

/** Zoom da cui una città compare: capitali e metropoli da lontano, cittadine da zoom 4,6–5. */
export function cityZoom(c: CityStatic, nationTier: NationTier): number {
  if (c.isCapital) return [0, 2.4, 2.6, 3.2, 3.6, 4.2][nationTier]!;
  if (c.tier === 3) return c.population >= 8e6 ? 3 : 3.4;
  if (c.tier === 2) return c.population >= 1.6e6 ? 4 : 4.3;
  return c.population >= 400_000 ? 4.7 : 5;
}
/** Raggio disegnato del simbolo, in pixel: lo stesso ordine di grandezza delle icone in images.ts. */
const drawn = (c: CityStatic, z: number): number => (c.isCapital ? 8.6 : [0, 4.8, 5.7, 6.7][c.tier]!) * Math.min(1.5, .62 + Math.max(0, z - 2.5) * .11);

/** Città sotto il puntatore, cercata per distanza sullo schermo: l'area di tocco è più ampia del simbolo e non dipende dalla grafica. */
export class CityLocator {
  private zooms: number[];
  constructor(private w: WorldData) {
    const tier = Object.fromEntries(w.nations.map((n) => [n.id, n.tier])), nation = Object.fromEntries(w.provinces.map((p) => [p.id, p.nationId]));
    this.zooms = w.cities.map((c) => cityZoom(c, tier[nation[c.provinceId]!]!));
  }
  minZoom(i: number): number { return this.zooms[i]!; }
  /** Indice della città più vicina entro l'area di tocco, o -1. */
  at(map: MlMap, x: number, y: number, touch: boolean): number {
    const z = map.getZoom(), reach = 34, a = map.unproject([x - reach, y + reach]), b = map.unproject([x + reach, y - reach]);
    let best = -1, bd = Infinity;
    for (const c of this.w.cities) {
      if (this.zooms[c.index]! > z || c.pos[1] < a.lat || c.pos[1] > b.lat) continue;
      const lng = c.pos[0] + 360 * Math.ceil((a.lng - c.pos[0]) / 360); // la copia del mondo sotto il puntatore
      if (lng > b.lng) continue;
      const p = map.project([lng, c.pos[1]]), d = Math.hypot(p.x - x, p.y - y);
      if (d < bd && d <= Math.max((touch ? 22 : 14) + (c.isCapital ? 3 : c.tier - 1), drawn(c, z) + (touch ? 12 : 6))) { bd = d; best = c.index; }
    }
    return best;
  }
}

export function cityFC(w: WorldData, loc: CityLocator): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: w.cities.map((c) => ({
      type: 'Feature', id: c.index,
      properties: {
        name: c.name, t: c.tier, cap: c.isCapital ? 1 : 0, icon: c.isCapital ? 'city-cap' : `city-${c.tier}`, z: loc.minZoom(c.index), r: c.isCapital ? 8.6 : [0, 4.8, 5.7, 6.7][c.tier]!,
        o: c.isCapital ? 0 : 10 - c.tier * 2 - Math.min(1.9, c.population / 1e7),
      },
      geometry: { type: 'Point', coordinates: c.pos },
    })),
  };
}
