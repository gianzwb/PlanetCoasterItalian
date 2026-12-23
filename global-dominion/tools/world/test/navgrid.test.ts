import { readFileSync, statSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { RIVER_EAST, RIVER_SOUTH, cellAt, cellKind, cellRoad, gridCol, gridRow, isLandCell, loadWorld, provinceAt, provinceOfCell, type LngLat, type NavGrid, type WorldData } from '../../../packages/shared/src/index.ts';

const dir = new URL('../../../apps/client/public/world/', import.meta.url);
let w: WorldData & { grid: NavGrid }, g: NavGrid, comp: Int32Array;
/** Regioni raggiungibili via terra: quattro direzioni, senza attraversare le barriere (la regola delle diagonali non ne unisce altre). */
function flood(): Int32Array {
  const { width: W, height: H, cells } = g, lab = new Int32Array(W * H).fill(-1), st = new Int32Array(W * H); let n = 0;
  for (let s = 0; s < cells.length; s++) {
    if (lab[s]! >= 0 || !isLandCell(cells[s]!)) continue;
    let k = 0; st[k++] = s; lab[s] = n;
    const go = (q: number, open: boolean) => { if (open && lab[q]! < 0 && isLandCell(cells[q]!)) { lab[q] = n; st[k++] = q; } };
    while (k) {
      const i = st[--k]!, r = Math.floor(i / W), c = i % W, e = r * W + (c + 1) % W, o = r * W + (c + W - 1) % W;
      go(e, !(cells[i]! & RIVER_EAST)); go(o, !(cells[o]! & RIVER_EAST));
      if (r + 1 < H) go(i + W, !(cells[i]! & RIVER_SOUTH));
      if (r > 0) go(i - W, !(cells[i - W]! & RIVER_SOUTH));
    }
    n++;
  }
  return lab;
}
const idx = (p: LngLat) => gridRow(g, p[1]) * g.width + gridCol(g, p[0]);

describe('navgrid.json', () => {
  beforeAll(async () => {
    w = await loadWorld(async (n) => JSON.parse(readFileSync(new URL(n, dir), 'utf8')) as unknown); g = w.grid; comp = flood();
  }, 60_000);
  it('ha dimensioni e risoluzione attese', () => {
    expect(statSync(new URL('navgrid.json', dir)).size).toBeLessThan(2_600_000);
    expect(g.width).toBe(360 * g.res); expect(g.res).toBeGreaterThanOrEqual(20);
    const kinds = new Uint32Array(16); for (const c of g.cells) kinds[cellKind(c)]!++;
    for (let k = 0; k <= 11; k++) expect(kinds[k], `tipo ${k}`).toBeGreaterThan(0);
    for (let k = 12; k < 16; k++) expect(kinds[k]).toBe(0);
    expect(g.cells.some((c) => cellRoad(c) === 2)).toBe(true);
  });
  it('mette centri, città e porti su celle di terra della loro provincia', () => {
    const bad: string[] = [];
    const chk = (what: string, id: string, pos: LngLat) => { if (!isLandCell(cellAt(g, pos)) || provinceAt(w, pos) !== id) bad.push(`${what} ${id} ${pos} → ${provinceAt(w, pos)}`); };
    for (const p of w.provinces) { chk('centro', p.id, p.center); if (p.portNode !== undefined) chk('porto', p.id, w.nav.nodes[p.portNode]!.pos); }
    for (const c of w.cities) chk(`città ${c.name}`, c.provinceId, c.pos);
    expect(bad).toEqual([]);
  });
  it('assegna una provincia a ogni cella di terra e a nessuna di mare', () => {
    let wrong = 0;
    for (let r = 0; r < g.height; r += 3) for (let c = 0; c < g.width; c += 3) if (isLandCell(g.cells[r * g.width + c]!) && provinceOfCell(g, r, c) < 0 || cellKind(g.cells[r * g.width + c]!) === 0 && provinceOfCell(g, r, c) >= 0) wrong++;
    expect(wrong).toBe(0);
  });
  it('non isola nessun centro collegato via terra nel grafo', () => {
    const bad = w.nav.edges.filter((e) => e.mode === 'land' && comp[idx(w.nav.nodes[e.a]!.pos)] !== comp[idx(w.nav.nodes[e.b]!.pos)]).map((e) => `${w.nav.nodes[e.a]!.provinceId}–${w.nav.nodes[e.b]!.provinceId}`);
    expect(bad).toEqual([]);
    const far = (a: LngLat, b: LngLat) => comp[idx(a)] === comp[idx(b)];
    expect(far([12.5, 41.9], [37.6, 55.75])).toBe(true); // Roma–Mosca
    expect(far([-74, 40.72], [-118.2, 34.05])).toBe(true); // New York–Los Angeles
    expect(far([31.2, 30.05], [18.45, -33.95])).toBe(true); // Il Cairo–Città del Capo
    expect(far([13.35, 38.1], [16.1, 38.2])).toBe(false); // lo Stretto di Messina non si passa a piedi
    expect(far([-0.1, 51.5], [2.35, 48.85])).toBe(false); // Manica
    expect(far([139.7, 35.7], [129, 35.2])).toBe(false); // Giappone–Corea
  });
  it('ha fiumi invalicabili con ponti', () => {
    let e = 0; for (const c of g.cells) if (c & (RIVER_EAST | RIVER_SOUTH)) e++;
    expect(e).toBeGreaterThan(20_000);
  });
});

describe('città', () => {
  it('sono coerenti con le province', () => {
    const by = new Map(w.cities.map((c) => [c.id, c]));
    expect(by.size).toBe(w.cities.length);
    w.cities.forEach((c, i) => { expect(c.index).toBe(i); expect(c.population).toBeGreaterThan(0); expect(c.areaKm2).toBeGreaterThan(0); expect(c.name.length).toBeGreaterThan(1); });
    for (const p of w.provinces) {
      expect(p.isCity).toBe(p.cityIds.length > 0);
      p.cityIds.forEach((id, k) => { const c = by.get(id)!; expect(id).toBe(`${p.id}-c${k + 1}`); expect(c.provinceId).toBe(p.id); expect(c.isMain).toBe(k === 0); if (!k) { expect(c.pos).toEqual(p.center); expect(c.name).toBe(p.cityName); expect(c.tier).toBe(p.cityTier); } });
      expect(p.victoryPoints).toBeGreaterThan(p.cityIds.reduce((s, id) => s + by.get(id)!.victoryPoints, 0));
      expect(p.population).toBeGreaterThanOrEqual(p.cityIds.reduce((s, id) => s + by.get(id)!.population, 0));
    }
    for (const n of w.nations) { const p = w.provinces.find((q) => q.id === n.capitalProvinceId)!; expect(by.get(p.cityIds[0]!)?.isCapital, n.id).toBe(true); }
  });
});
