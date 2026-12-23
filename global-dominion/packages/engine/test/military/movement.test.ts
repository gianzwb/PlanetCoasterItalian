import { describe, expect, it } from 'vitest';
import { haversineKm, type Command } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { editRelation } from '../../src/index.ts';
import { findRoute, moverOf } from '../../src/military/pathfinding.ts';
import { game, hp, ok, paint, put, war } from './util.ts';

describe('percorsi e movimento', () => {
  it('A* trova il percorso ottimo (confronto con Dijkstra esaustivo)', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2]]);
    const goal = e.world.province('AAA-06').landNode;
    const r = findRoute(e.ctx, moverOf(a), { node: a.node! }, { node: goal })!;
    // enumerazione di tutti i cammini semplici nel territorio AAA
    const m = moverOf(a);
    let best = Infinity;
    const own = new Set(e.world.nation('AAA').provinceIds.map((id) => e.world.province(id).landNode));
    const walk = (n: number, h: number, seen: Set<number>) => {
      if (n === goal) { best = Math.min(best, h); return; }
      for (const x of e.world.adjacency[n]!) {
        const t = x.a === n ? x.b : x.a;
        if (!own.has(t) || seen.has(t) || x.mode !== 'land') continue;
        const leg = findRoute(e.ctx, m, { node: n }, { edge: x.id, km: t === x.b ? x.km : 0 })!;
        walk(t, h + leg.hours, new Set([...seen, t]));
      }
    };
    walk(a.node!, 0, new Set([a.node!]));
    expect(r.hours).toBeCloseTo(best, 6);
    expect(r.legs.length).toBeGreaterThan(1);
  });
  it('l’orario di arrivo previsto è esatto e coincide con l’anteprima', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2], ['mbt', 1]]);
    const p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: 'AAA-06' } });
    expect(p.ok).toBe(true);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-06' } }));
    expect(a.movement!.arrivalTick).toBe(p.arrivalTick);
    e.step(p.arrivalTick - 1);
    expect(a.movement).not.toBeNull();
    e.step();
    expect(a.movement).toBeNull();
    expect(a.node).toBe(e.world.province('AAA-06').landNode);
    expect(a.provinceId).toBe('AAA-06');
    expect(a.order.kind).toBe('idle');
  });
  it('si muove in modo continuo, tick per tick', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 1]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-02' } }));
    let last = [...a.pos] as [number, number];
    for (let i = 0; i < 30; i++) { e.step(); const d = haversineKm(last, a.pos); expect(d).toBeGreaterThan(0.5); expect(d).toBeLessThan(4); last = [...a.pos]; }
  });
  it('i corazzati soffrono in montagna più della fanteria; l’unità più lenta comanda', () => {
    const w = paint(createMiniWorld(), 'mountains', undefined, false);
    const e = game({ world: w });
    const t = (u: Parameters<typeof put>[3]) => { const a = put(e, 'AAA', 'AAA-01', u); return e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: 'AAA-02' } }).hours; };
    const inf = t([['infantry', 1]]), tank = t([['mbt', 1]]);
    expect(tank).toBeGreaterThan(inf * 1.4);
    expect(t([['infantry', 1], ['mbt', 1]])).toBeCloseTo(tank, 6);
  });
  it('le infrastrutture accelerano la marcia', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 1]]), q = () => e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: 'AAA-02' } }).hours;
    e.state.provinces['AAA-01']!.buildings.infrastructure = 0; e.state.provinces['AAA-02']!.buildings.infrastructure = 0;
    const slow = q();
    e.state.provinces['AAA-02']!.buildings.infrastructure = 3; e.state.provinces['AAA-01']!.buildings.infrastructure = 3;
    expect(q()).toBeCloseTo(slow / 1.3, 2);
  });
  it('in pace il territorio altrui è chiuso; diritto di passaggio e guerra lo aprono', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-04', [['infantry', 2]]);
    const cmd = { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-01' } } satisfies Command;
    const r = e.dispatch('AAA', cmd);
    expect(r).toMatchObject({ ok: false });
    expect((r as { error: string }).error).toContain('Beta');
    expect(e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: cmd.target })).toMatchObject({ ok: true, willDeclareWarOn: 'BBB' });
    // CCC sta oltre BBB: via terra bloccato, ma raggiungibile via mare solo con permesso
    editRelation(e.state, 'AAA', 'CCC').war = true;
    const p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: 'CCC-01' } });
    expect(p.ok && p.embarks).toBe(true);
    editRelation(e.state, 'AAA', 'BBB').treaties.push('rightOfWay');
    expect(e.dispatch('AAA', cmd).ok).toBe(true);
    const q = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target: { provinceId: 'CCC-01' } });
    expect(q.ok && !q.embarks).toBe(true);
  });
  it('perso il diritto di passaggio durante la marcia, l’armata si ferma prima del confine', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2]]);
    editRelation(e.state, 'AAA', 'BBB').treaties.push('rightOfWay');
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-01' } }));
    editRelation(e.state, 'AAA', 'BBB').treaties = [];
    e.step(1500);
    expect(a.movement).toBeNull();
    expect(e.state.provinces[a.provinceId!]!.owner).toBe('AAA');
    expect(e.state.provinces['BBB-01']!.owner).toBe('BBB');
  });
  it('fermata a metà tratto, ripresa e tappe accodate', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 1]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-02' } }));
    const total = a.movement!.arrivalTick - e.state.tick;
    e.step(40);
    ok(e.dispatch('AAA', { type: 'stop', armyIds: [a.id] }));
    expect(a.movement).toBeNull(); expect(a.node).toBeNull();
    const stopped = [...a.pos];
    e.step(20);
    expect(a.pos).toEqual(stopped);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-02' } }));
    expect(Math.abs(a.movement!.arrivalTick - e.state.tick - (total - 40))).toBeLessThanOrEqual(4);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-05' }, append: true }));
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-04' }, append: true }));
    expect(a.route).toMatchObject({ next: 0, status: 'active' }); expect(a.route!.points.length).toBe(3);
    let passed = false;
    for (let i = 0; i < 3000 && a.route; i++) { e.step(); if (a.provinceId === 'AAA-05') passed = true; }
    expect(passed).toBe(true);
    expect(a.provinceId).toBe('AAA-04'); expect(a.movement).toBeNull();
    // dietrofront da metà strada
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-01' } }));
    e.step(20);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-04' } }));
    expect(a.movement!.arrivalTick - e.state.tick).toBeLessThanOrEqual(26);
    e.step(30);
    expect(a.node).toBe(e.world.province('AAA-04').landNode);
  });
  it('imbarco automatico, traversata e sbarco con conquista', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-03', [['infantry', 3]]);
    war(e, 'AAA', 'DDD');
    const target = { provinceId: 'DDD-01' };
    const p = e.query('AAA', { type: 'previewMove', armyIds: [a.id], target });
    expect(p.embarks).toBe(true);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target }));
    let sea = false;
    while (a.movement) { e.step(); if (a.embarked && a.provinceId === null) sea = true; }
    expect(e.state.tick).toBe(p.arrivalTick);
    expect(sea).toBe(true); expect(a.embarked).toBe(false);
    expect(e.state.provinces['DDD-01']!.owner).toBe('AAA');
    expect(e.state.nations.AAA!.stats.provincesCaptured).toBe(1);
  });
  it('fanteria di marina e nave da sbarco accelerano l’imbarco', () => {
    const e = game(), h = (id: string) => e.query('AAA', { type: 'previewMove', armyIds: [id], target: { pos: [8, 46] } }).hours;
    const inf = h(put(e, 'AAA', 'AAA-03', [['infantry', 1]]).id);
    expect(h(put(e, 'AAA', 'AAA-03', [['naval_infantry', 1]]).id)).toBeLessThan(inf - 1);
    put(e, 'AAA', 'AAA-03', [['transport_ship', 1]], 'port');
    expect(h(put(e, 'AAA', 'AAA-03', [['infantry', 1]]).id)).toBeLessThan(inf - 1);
  });
  it('le navi navigano solo in mare e attraccano solo nei porti amici', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-03', [['frigate', 1]], 'port');
    expect(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [13.5, 40.4] } }).ok).toBe(true);
    e.step(a.movement!.arrivalTick - e.state.tick);
    expect(a.pos).toEqual([13.5, 40.4]); expect(a.provinceId).toBeNull();
    war(e, 'AAA', 'EEE');
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'EEE-04' } }));
    e.step(4000);
    expect(e.world.nodes[a.node!]!.kind).toBe('sea'); // resta al largo del porto nemico
    ok(e.dispatch('AAA', { type: 'returnToBase', armyIds: [a.id] }));
    e.step(4000);
    expect(e.world.nodes[a.node!]!.kind).toBe('port');
  });
  it('insegue un’armata in fuga e la ingaggia', () => {
    const e = game();
    war(e, 'AAA', 'BBB');
    const prey = put(e, 'BBB', 'BBB-01', [['towed_artillery', 2]]), hunter = put(e, 'AAA', 'AAA-04', [['recon_vehicle', 5]]), drone = put(e, 'AAA', 'AAA-04', [['recon_drone', 1]]);
    expect(e.dispatch('AAA', { type: 'attack', armyIds: [hunter.id], target: { armyId: prey.id } }).ok).toBe(false); // fuori vista
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [drone.id], pos: [...prey.pos] }));
    e.step(60);
    ok(e.dispatch('BBB', { type: 'move', armyIds: [prey.id], target: { provinceId: 'BBB-02' } }));
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [hunter.id], target: { armyId: prey.id } }));
    let fought = false;
    for (let i = 0; i < 3000 && e.state.armies[prey.id]; i++) { e.step(); if (hunter.battleId) fought = true; }
    expect(fought).toBe(true);
    expect(e.state.armies[prey.id]).toBeUndefined();
    expect(hp(hunter)).toBeGreaterThan(0);
  });
  it('sosta in mare aperto delle truppe imbarcate e ripartenza', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-03', [['infantry', 1]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: [11, 46] } }));
    e.step(a.movement!.arrivalTick - e.state.tick);
    expect(a.embarked).toBe(true); expect(a.provinceId).toBeNull();
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-06' } }));
    e.step(a.movement!.arrivalTick - e.state.tick);
    expect(a.embarked).toBe(false); expect(a.provinceId).toBe('AAA-06');
  });
});
