import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TERRAINS, RESOURCE_IDS, haversineKm, lineKm, type WorldData } from '../../../packages/shared/src/index.ts';

const dir = new URL('../../../apps/client/public/world/', import.meta.url);
const file = new URL('world.json', dir);
const w = JSON.parse(readFileSync(file, 'utf8')) as WorldData;
const mask = JSON.parse(readFileSync(new URL('./landmask.json', import.meta.url), 'utf8')) as { res: number; rows: string[] };

/** Maschera 1/10° ricavata dai dati NE: 'L' terra piena, 'S' mare pieno, 'c' costa (non giudicabile a questa scala). */
const at = (lng: number, lat: number): string => {
  const r = Math.min(mask.rows.length - 1, Math.max(0, Math.floor((90 - lat) * mask.res)));
  const c = Math.floor((((lng + 180) % 360) + 360) % 360 * mask.res);
  let n = 0;
  for (const m of mask.rows[r]!.matchAll(/(\d+)([LSc])/g)) { n += Number(m[1]); if (c < n) return m[2]!; }
  return 'S';
};
function* samples(geom: readonly (readonly [number, number])[]) {
  for (let i = 1; i < geom.length; i++) {
    const a = geom[i - 1]!, b = geom[i]!;
    let d = b[0] - a[0]; if (d > 180) d -= 360; else if (d < -180) d += 360;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(d), Math.abs(b[1] - a[1])) * 20));
    for (let k = 0; k <= n; k++) yield [a[0] + (d * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as const;
  }
}

describe('world.json', () => {
  it('ha dimensioni e conteggi attesi', () => {
    expect(statSync(file).size).toBeLessThan(7_000_000);
    expect(w.nations.length).toBeGreaterThanOrEqual(150);
    expect(w.provinces.length).toBeGreaterThanOrEqual(2300);
    expect(w.provinces.length).toBeLessThanOrEqual(2700);
    const n = (id: string) => w.nations.find((x) => x.id === id)!.provinceIds.length;
    for (const id of ['USA', 'RUS', 'CHN', 'IND']) expect(n(id)).toBeGreaterThanOrEqual(80);
    expect(n('ITA')).toBeGreaterThanOrEqual(40);
    const rural = w.provinces.filter((p) => p.cityIds.length === 0).length / w.provinces.length;
    expect(rural).toBeGreaterThan(.35); expect(rural).toBeLessThan(.5);
    expect(w.nav.nodes.filter((x) => x.kind === 'sea').length).toBeGreaterThan(1400);
    expect(w.nav.nodes.filter((x) => x.kind === 'sea').length).toBeLessThan(3200);
  });
  it('ha identificatori coerenti', () => {
    const ids = new Set(w.provinces.map((p) => p.id));
    expect(ids.size).toBe(w.provinces.length);
    expect(new Set(w.nations.map((x) => x.id)).size).toBe(w.nations.length);
    w.provinces.forEach((p, i) => {
      expect(p.index).toBe(i);
      expect(TERRAINS).toContain(p.terrain);
      expect(RESOURCE_IDS).toContain(p.resource);
      expect(w.nav.nodes[p.landNode]).toMatchObject({ id: p.landNode, kind: 'land', provinceId: p.id });
      if (p.portNode !== undefined) expect(w.nav.nodes[p.portNode]).toMatchObject({ kind: 'port', provinceId: p.id });
      expect(p.coastal).toBe(p.portNode !== undefined);
      expect(p.name.length).toBeGreaterThan(1);
    });
    w.nav.nodes.forEach((n, i) => expect(n.id).toBe(i));
    w.nav.edges.forEach((e, i) => { expect(e.id).toBe(i); expect(w.nav.nodes[e.a]).toBeDefined(); expect(w.nav.nodes[e.b]).toBeDefined(); });
    for (const n of w.nations) {
      expect(n.id).toMatch(/^[A-Z]{3}$/); expect(n.iso2).toMatch(/^[a-z]{2}$/); expect(n.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(n.provinceIds).toContain(n.capitalProvinceId);
      expect(n.provinceIds.every((id) => ids.has(id))).toBe(true);
      expect(w.provinces.filter((p) => p.nationId === n.id && p.isCapital).map((p) => p.id)).toEqual([n.capitalProvinceId]);
      const names = n.provinceIds.map((id) => w.provinces.find((p) => p.id === id)!.name);
      expect(new Set(names).size, `${n.id}: ${names}`).toBe(names.length);
    }
  });
  it('ha adiacenze simmetriche, ognuna con un arco terrestre', () => {
    const by = new Map(w.provinces.map((p) => [p.id, p]));
    const land = new Set(w.nav.edges.filter((e) => e.mode === 'land').flatMap((e) => [`${e.a}-${e.b}`, `${e.b}-${e.a}`]));
    for (const p of w.provinces) for (const q of p.adjacent) {
      expect(by.get(q)!.adjacent).toContain(p.id);
      expect(land.has(`${p.landNode}-${by.get(q)!.landNode}`)).toBe(true);
    }
  });
  it('ha geometrie coerenti con i nodi e lunghezze corrette', () => {
    for (const e of w.nav.edges) {
      expect(e.geom.length).toBeGreaterThanOrEqual(2);
      expect(haversineKm(e.geom[0]!, w.nav.nodes[e.a]!.pos)).toBeLessThan(0.5);
      expect(haversineKm(e.geom.at(-1)!, w.nav.nodes[e.b]!.pos)).toBeLessThan(0.5);
      expect(e.km).toBeGreaterThan(0);
      expect(Math.abs(e.km - lineKm(e.geom))).toBeLessThan(Math.max(1.5, e.km * 0.02));
    }
  });
  it('rende raggiungibile ogni provincia da ogni altra', () => {
    const adj = w.nav.nodes.map(() => [] as number[]);
    for (const e of w.nav.edges) { adj[e.a]!.push(e.b); adj[e.b]!.push(e.a); }
    const seen = new Uint8Array(w.nav.nodes.length); const stack = [w.provinces[0]!.landNode]; seen[stack[0]!] = 1;
    while (stack.length) for (const v of adj[stack.pop()!]!) if (!seen[v]) { seen[v] = 1; stack.push(v); }
    expect(w.provinces.filter((p) => !seen[p.landNode]).map((p) => p.name)).toEqual([]);
    expect(w.nav.nodes.filter((n) => !seen[n.id]).length).toBe(0);
  });
  it('ha stretti e canali percorribili via mare', () => {
    const adj = w.nav.nodes.map(() => [] as [number, number][]);
    for (const e of w.nav.edges) if (e.mode === 'sea') { adj[e.a]!.push([e.b, e.km]); adj[e.b]!.push([e.a, e.km]); }
    const nearest = (lng: number, lat: number) => w.nav.nodes.filter((n) => n.kind === 'sea').reduce((b, n) => (haversineKm(n.pos, [lng, lat]) < haversineKm(b.pos, [lng, lat]) ? n : b)).id;
    const route = (a: [number, number], b: [number, number]) => {
      const s = nearest(...a), t = nearest(...b); const d = new Map([[s, 0]]); const open = new Set([s]);
      while (open.size) {
        let u = -1; for (const x of open) if (u < 0 || d.get(x)! < d.get(u)!) u = x;
        if (u === t) return d.get(u)!; open.delete(u);
        for (const [v, k] of adj[u]!) { const nd = d.get(u)! + k; if (nd < (d.get(v) ?? Infinity)) { d.set(v, nd); open.add(v); } }
      }
      return Infinity;
    };
    expect(route([18, 35], [38, 20])).toBeLessThan(3500); // Suez
    expect(route([-79, 12], [-80, 6])).toBeLessThan(1200); // Panamá
    expect(route([3, 38], [-9, 36])).toBeLessThan(1700); // Gibilterra
    expect(route([25, 38], [34, 43])).toBeLessThan(1500); // Bosforo e Dardanelli
    expect(route([18, 56], [5, 56])).toBeLessThan(1700); // stretti danesi
    expect(route([52, 27], [62, 24])).toBeLessThan(1700); // Hormuz
    expect(route([40, 17], [50, 13])).toBeLessThan(1800); // Bab el-Mandeb
    expect(route([92, 8], [108, 5])).toBeLessThan(3000); // Malacca
    const pac = [nearest(170, 30), nearest(-170, 30)].map((i) => w.nav.nodes[i]!.pos) as [[number, number], [number, number]];
    expect(route(...pac)).toBeLessThan(haversineKm(...pac) * 1.25); // antimeridiano: rotta quasi diretta
  });
  it('non attraversa il mare via terra né la terra via mare', () => {
    const bad: string[] = [];
    for (const e of w.nav.edges) {
      if (e.mode === 'port') continue;
      const wrong = e.mode === 'land' ? 'S' : 'L';
      let n = 0;
      for (const [x, y] of samples(e.geom)) if (at(x, y) === wrong) n++;
      if (n > 1) bad.push(`${e.mode} ${w.nav.nodes[e.a]!.provinceId ?? e.a}→${w.nav.nodes[e.b]!.provinceId ?? e.b} (${n}) ${e.geom[0]}`);
    }
    expect(bad).toEqual([]);
  });
  it.runIf(existsSync(new URL('geo/topology.json', dir)))('ha una topologia con un poligono per provincia', () => {
    const t = JSON.parse(readFileSync(new URL('geo/topology.json', dir), 'utf8')) as { provinces: unknown[]; arcs: number[][]; sides: [number, number][] };
    expect(t.provinces.length).toBe(w.provinces.length);
    expect(t.sides.length).toBe(t.arcs.length);
  });
});
