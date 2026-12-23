import { describe, expect, it } from 'vitest';
import { cellKind, haversineKm, type LngLat } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine, editRelation, spawnUnit } from '../../src/index.ts';
import { digIn, envAt } from '../../src/military/combat.ts';
import { cellIndex, game, ok, paint, put, putAtSea, war } from './util.ts';

/** Avanza finché l'armata è in marcia. */
const arrive = (e: GameEngine, a: { movement: unknown }, max = 6000) => { for (let i = 0; i < max && a.movement; i++) e.step(); };

describe('movimento libero', () => {
  it('raggiunge una coordinata qualsiasi e vi resta, nella provincia reale', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2]]), to: LngLat = [2.43, 45.31];
    const p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { pos: to } });
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: to } }));
    expect(a.movement!.arrivalTick).toBe(p.arrivalTick);
    e.step(p.arrivalTick);
    expect(a.movement).toBeNull(); expect(a.node).toBeNull();
    expect(haversineKm(a.pos, to)).toBeLessThan(0.1); expect(a.provinceId).toBe('AAA-02');
    const c = e.world.city('AAA-01-c2');
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { cityId: c.id } }));
    arrive(e, a);
    expect(haversineKm(a.pos, c.pos)).toBeLessThan(0.1); expect(a.provinceId).toBe('AAA-01');
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-01' } }));
    arrive(e, a);
    expect(a.node).toBe(e.world.province('AAA-01').landNode);
  });
  it('attraversa il fiume solo ai ponti', () => {
    const e = game(); editRelation(e.state, 'AAA', 'BBB').treaties.push('rightOfWay');
    const a = put(e, 'AAA', 'AAA-04', [['infantry', 1]]);
    a.pos = [2, 43.35]; a.node = null;
    const p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { pos: [2, 42.65] } });
    expect(p.ok).toBe(true); expect(p.km).toBeGreaterThan(140); // in linea d'aria sono 78 km
    let crossed = 0;
    for (let i = 1; i < p.points.length; i++) {
      const [u, v] = [p.points[i - 1]!, p.points[i]!];
      if ((u[1] > 43) === (v[1] > 43)) continue;
      crossed++;
      const x = u[0] + ((v[0] - u[0]) * (43 - u[1])) / (v[1] - u[1]);
      expect(Math.min(Math.abs(x - 1), Math.abs(x - 3), Math.abs(x - 5))).toBeLessThan(0.12);
    }
    expect(crossed).toBe(1);
  });
  it('il terreno detta i tempi: la montagna rallenta e i corazzati la aggirano', () => {
    const h = (t: 'plains' | 'mountains') => { const e = game({ world: paint(createMiniWorld(), t, undefined, false) }), a = put(e, 'AAA', 'AAA-01', [['mbt', 1]]); return e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { pos: [2.6, 45.4] } }).hours; };
    expect(h('mountains')).toBeGreaterThan(h('plains') * 2);
    const w = paint(createMiniWorld(), 'plains', undefined, false), g = w.grid!;
    for (let x = 2.4; x < 3.6; x += 0.05) for (let y = 45.6; y < 46.3; y += 0.05) g.cells[cellIndex(w, [x, y])] = 4;
    const e = game({ world: w }), a = put(e, 'AAA', 'AAA-01', [['mbt', 1]]), p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { pos: [5, 46] } });
    expect(p.km).toBeGreaterThan(haversineKm([1, 46], [5, 46]) + 3);
    expect(p.points.length).toBeLessThan(12); // nessuna scalettatura
  });
  it('lago: si ripiega sulla riva; coordinate assurde: errore', () => {
    const w = createMiniWorld(), g = w.grid!;
    for (let x = 1.45; x < 2; x += 0.05) for (let y = 45.25; y < 45.75; y += 0.05) g.cells[cellIndex(w, [x, y])] = 10;
    const e = game({ world: w }), a = put(e, 'AAA', 'AAA-01', [['infantry', 1]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [1.7, 45.5] } }));
    arrive(e, a);
    expect(cellKind(g.cells[cellIndex(w, a.pos)]!)).not.toBe(10); expect(haversineKm(a.pos, [1.7, 45.5])).toBeLessThan(40);
    expect(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [NaN, 3] } }).ok).toBe(false);
  });
  it('le navi si fermano in mare aperto e nessun tratto tocca la terra', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-06', [['frigate', 1]], 'port'), g = e.world.data.grid!;
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [12.3, 41.7] } }));
    const from = [...a.pos] as LngLat, pts = a.movement!.legs.flatMap((l) => l.points);
    for (let i = 1; i < pts.length; i++) for (let t = 0; t <= 1; t += 0.02) {
      const q: LngLat = [pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * t, pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * t];
      if (haversineKm(q, from) > 20) expect(cellKind(g.cells[cellIndex(e.world.data, q)]!)).toBe(0);
    }
    arrive(e, a);
    expect(a.pos).toEqual([12.3, 41.7]); expect(a.node).toBeNull(); expect(a.provinceId).toBeNull();
  });
  it('due armate si scontrano in aperta campagna; l’occupazione prolungata vale come conquista', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-01', [['infantry', 2]]), a = put(e, 'AAA', 'AAA-04', [['mbt', 5]]);
    d.pos = [1.6, 42.5]; d.node = null; e.state.provinces['BBB-01']!.buildings = {};
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [1.6, 42.45] } }));
    let where: LngLat | null = null;
    for (let i = 0; i < 3000 && e.state.armies[d.id]; i++) { e.step(); if (a.battleId) where ??= [...e.state.battles[a.battleId]!.pos]; }
    expect(haversineKm(where!, [1.6, 42.5])).toBeLessThan(1);
    arrive(e, a);
    expect(haversineKm(a.pos, [1.6, 42.45])).toBeLessThan(0.1); // la marcia riprende dopo la battaglia
    expect(e.state.provinces['BBB-01']!.owner).toBe('BBB');
    e.step(30 * 14);
    expect(e.state.provinces['BBB-01']!.owner).toBe('AAA');
  });
  it('isola senza porto: sbarco e reimbarco sulla spiaggia', () => {
    const w = createMiniWorld(), at: LngLat = [5.65, 45.4];
    for (let x = 5.35; x < 6; x += 0.1) for (let y = 45.15; y < 45.7; y += 0.1) if (Math.max(Math.abs(x - 5.65), Math.abs(y - 45.45)) > 0.16) w.grid!.cells[cellIndex(w, [x, y])] = 0;
    const e = game({ world: w }), a = put(e, 'AAA', 'AAA-03', [['infantry', 1]]);
    for (const to of [at, [4.5, 45.8] as LngLat]) {
      ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: to } }));
      let sea = false;
      for (let i = 0; i < 3000 && a.movement; i++) { e.step(); if (a.embarked) sea = true; }
      expect(sea).toBe(true); expect(a.embarked).toBe(false); expect(a.provinceId).toBe('AAA-03'); expect(haversineKm(a.pos, to)).toBeLessThan(0.1);
    }
  });
});

it('partenza esattamente dal centro o dal porto: tempi finiti anche con imbarco', () => {
  const e = game(), nodes = e.world.data.nav.nodes;
  for (const n of ['BBB', 'CCC', 'DDD']) editRelation(e.state, 'AAA', n).treaties.push('rightOfWay');
  let sea = 0;
  for (const p of e.world.nation('AAA').provinceIds.map((id) => e.world.province(id))) for (const q of e.world.data.provinces) {
    if (q.nationId === 'AAA') continue;
    for (const node of [p.landNode, p.portNode]) {
      if (node === undefined) continue;
      const a = put(e, 'AAA', p.id, [['infantry', 1]]);
      a.pos = [...nodes[node]!.pos]; a.node = null;
      const r = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: q.id } });
      delete e.state.armies[a.id];
      if (!r.ok) continue;
      if (r.embarks) sea++;
      expect(Number.isFinite(r.hours), `${p.id} → ${q.id}`).toBe(true); expect(Number.isInteger(r.arrivalTick)).toBe(true);
    }
  }
  expect(sea).toBeGreaterThan(5);
});

describe('ordini', () => {
  it('trincerarsi: il bonus cresce in 12 ore, si perde muovendosi, vale nel punto indicato', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2]]);
    ok(e.dispatch('AAA', { type: 'defend', armyIds: [a.id], target: { pos: [1.5, 45.6] } }));
    expect(a.movement).not.toBeNull(); expect(digIn(e.ctx, a)).toBe(1);
    arrive(e, a);
    expect(a.order.kind).toBe('defend');
    const now = digIn(e.ctx, a);
    e.step(180); const half = digIn(e.ctx, a);
    e.step(600); const top = digIn(e.ctx, a);
    expect(now).toBeLessThan(1.02); expect(half).toBeGreaterThan(1.1); expect(half).toBeLessThan(1.2); expect(top).toBeCloseTo(1.3, 6);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [1.2, 45.6] } }));
    expect(digIn(e.ctx, a)).toBe(1);
  });
  it('i bunker proteggono in pieno solo vicino al centro', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-02', [['infantry', 2]]);
    e.state.provinces['AAA-02']!.buildings.bunker = 2;
    expect(envAt(e.ctx, a).bunker).toBe(2);
    a.pos = [3.7, 45.4]; a.node = null;
    expect(envAt(e.ctx, a).bunker).toBeCloseTo(0.8, 6);
  });
  it('ripiega verso la posizione amica sicura più vicina', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const a = put(e, 'AAA', 'BBB-01', [['infantry', 2]]), foe = put(e, 'BBB', 'BBB-01', [['mbt', 6]]);
    a.pos = [1, 42.7]; a.node = null; foe.pos = [1, 42.4]; foe.node = null;
    ok(e.dispatch('AAA', { type: 'retreat', armyIds: [a.id] }));
    expect(a.order.kind).toBe('retreat');
    arrive(e, a);
    expect(e.state.provinces[a.provinceId!]!.owner).toBe('AAA'); expect(a.order.kind).toBe('idle');
  });
  it('unione a distanza: raggiunge e segue l’armata indicata, poi vi confluisce', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-02', [['infantry', 2]]), b = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 3]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [4.5, 45.2] } }));
    ok(e.dispatch('AAA', { type: 'merge', armyIds: [a.id, b.id] }));
    expect(b.order).toEqual({ kind: 'join', targetId: a.id }); expect(b.movement).not.toBeNull();
    for (let i = 0; i < 4000 && e.state.armies[b.id]; i++) e.step();
    expect(e.state.armies[b.id]).toBeUndefined(); expect(a.units.map((u) => [u.type, u.count])).toEqual([['infantry', 2], ['recon_vehicle', 3]]);
    arrive(e, a);
    expect(haversineKm(a.pos, [4.5, 45.2])).toBeLessThan(0.1);
  });
  it('divisione in aperta campagna: stessa posizione, riunione possibile', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 4]]);
    a.pos = [1.7, 45.6]; a.node = null;
    ok(e.dispatch('AAA', { type: 'split', armyId: a.id, take: [{ stackId: a.units[0]!.id, count: 2 }] }));
    const b = Object.values(e.state.armies).find((x) => x.id !== a.id)!;
    expect(b.pos).toEqual(a.pos);
    ok(e.dispatch('AAA', { type: 'merge', armyIds: [a.id, b.id] }));
    expect(Object.keys(e.state.armies)).toEqual([a.id]);
  });
  it('pattuglia di terra e di mare entro il raggio', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-02', [['recon_vehicle', 1]]), n = putAtSea(e, 'AAA', [11, 44], [['frigate', 1]]);
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [a.id], pos: [3, 45.5], radiusKm: 40 }));
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [n.id], pos: [11, 44], radiusKm: 80 }));
    e.step(300);
    const spots = new Set<string>();
    for (let i = 0; i < 900; i++) {
      e.step();
      expect(haversineKm(a.pos, [3, 45.5])).toBeLessThan(75); expect(haversineKm(n.pos, [11, 44])).toBeLessThan(115);
      if (i % 60 === 0) spots.add(`${a.pos[0].toFixed(1)},${a.pos[1].toFixed(1)}`);
    }
    expect(spots.size).toBeGreaterThan(4); expect(a.order.kind).toBe('patrol'); expect(n.movement).not.toBeNull();
  });
  it('le unità prodotte compaiono nella città che le ha prodotte', () => {
    const e = game(), c = e.world.city('AAA-01-c2'), a = spawnUnit(e.ctx, 'AAA', 'AAA-01', 'infantry', 1, 1, c.id);
    expect(a.pos).toEqual(c.pos); expect(a.node).toBeNull();
    expect(spawnUnit(e.ctx, 'AAA', 'AAA-01', 'infantry', 1, 1, c.id).id).toBe(a.id);
    expect(spawnUnit(e.ctx, 'AAA', 'AAA-01', 'infantry', 1, 1).id).not.toBe(a.id);
  });
});
