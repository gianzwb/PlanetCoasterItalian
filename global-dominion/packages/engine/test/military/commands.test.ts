import { describe, expect, it } from 'vitest';
import { militaryStrength, militaryView, spawnUnit, editRelation } from '../../src/index.ts';
import { full, game, hp, ok, put, putAtSea, war } from './util.ts';
import { lineKm } from '@gd/shared';

describe('gestione delle armate', () => {
  it('dividere e riunire conserva unità e salute', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 6], ['mbt', 2]]);
    a.units[0]!.hp -= 30;
    const h = hp(a), s = a.units[0]!;
    expect(e.dispatch('AAA', { type: 'split', armyId: a.id, take: [{ stackId: s.id, count: 6 }, { stackId: a.units[1]!.id, count: 2 }] }).ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'split', armyId: a.id, take: [{ stackId: s.id, count: 7 }] }).ok).toBe(false);
    ok(e.dispatch('AAA', { type: 'split', armyId: a.id, take: [{ stackId: s.id, count: 2 }] }));
    const b = Object.values(e.state.armies).find((x) => x.id !== a.id)!;
    expect(b.units).toMatchObject([{ type: 'infantry', count: 2 }]); expect(b.node).toBe(a.node); expect(b.name).not.toBe('');
    expect(hp(a) + hp(b)).toBeCloseTo(h, 2);
    ok(e.dispatch('AAA', { type: 'merge', armyIds: [a.id, b.id] }));
    expect(Object.keys(e.state.armies)).toEqual([a.id]);
    expect(hp(a)).toBeCloseTo(h, 2); expect(a.units.length).toBe(2);
  });
  it('unione rifiutata fra domini diversi e per armate altrui', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 1]]), f = put(e, 'AAA', 'AAA-01', [['fighter', 1]]), x = put(e, 'BBB', 'BBB-01', [['infantry', 1]]);
    for (const id of [f.id, x.id]) expect(e.dispatch('AAA', { type: 'merge', armyIds: [a.id, id] }).ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'move', armyIds: [x.id], target: { provinceId: 'AAA-01' } }).ok).toBe(false);
  });
  it('rinomina, condotta, scioglimento', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 2]]);
    ok(e.dispatch('AAA', { type: 'renameArmy', armyId: a.id, name: '  Brigata   Sassari ' })); expect(a.name).toBe('Brigata Sassari');
    expect(e.dispatch('AAA', { type: 'renameArmy', armyId: a.id, name: ' ' }).ok).toBe(false);
    ok(e.dispatch('AAA', { type: 'stance', armyIds: [a.id], stance: 'hold' })); expect(a.stance).toBe('hold');
    const m = e.state.nations.AAA!.resources.manpower;
    ok(e.dispatch('AAA', { type: 'disband', armyId: a.id })); expect(e.state.armies[a.id]).toBeUndefined();
    expect(e.state.nations.AAA!.resources.manpower).toBeGreaterThan(m);
  });
  it('spawnUnit unisce alla guarnigione ferma compatibile o crea un’armata', () => {
    const e = game(), a = spawnUnit(e.ctx, 'AAA', 'AAA-03', 'infantry', 1);
    expect(spawnUnit(e.ctx, 'AAA', 'AAA-03', 'infantry', 1).id).toBe(a.id);
    const s = spawnUnit(e.ctx, 'AAA', 'AAA-03', 'frigate', 1), f = spawnUnit(e.ctx, 'AAA', 'AAA-01', 'fighter', 1);
    expect(e.world.nodes[s.node!]!.kind).toBe('port'); expect(f.base).toEqual({ provinceId: 'AAA-01' });
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-02' } }));
    expect(spawnUnit(e.ctx, 'AAA', 'AAA-03', 'infantry', 1).id).not.toBe(a.id);
    expect(militaryStrength(e.state, 'AAA')).toBeGreaterThan(0);
  });
  it('condotta aggressiva: attacca da sola il nemico vicino', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['infantry', 1]]), a = put(e, 'AAA', 'BBB-01', [['mbt', 5]]);
    a.pos = [2.4, 42]; a.node = null;
    e.state.provinces['BBB-01']!.owner = 'AAA';
    a.stance = 'aggressive';
    e.step(1500);
    expect(e.state.armies[d.id]).toBeUndefined();
  });
  it('le armate ferme in patria si curano, l’ospedale accelera', () => {
    const run = (h: number) => { const e = game(), a = put(e, 'AAA', 'AAA-01', [['infantry', 4]]); e.state.provinces['AAA-01']!.buildings = { hospital: h }; a.units[0]!.hp = 40; e.step(720); return hp(a); };
    const base = run(0);
    expect(base).toBeGreaterThan(45); expect(run(3)).toBeGreaterThan(base + 10);
  });
  it('anteprima di battaglia coerente col risultato', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['infantry', 3]]), a = put(e, 'AAA', 'BBB-01', [['mbt', 6]]);
    a.pos = [2.4, 42]; a.node = null;
    e.state.provinces['BBB-01']!.owner = 'AAA'; e.state.provinces['BBB-02']!.buildings = {};
    const p = e.query('AAA', { type: 'previewBattle', armyIds: [a.id], targetId: d.id });
    expect(p.ok).toBe(true); expect(p.winChance).toBeGreaterThan(0.7);
    const start = hp(a);
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [a.id], target: { armyId: d.id } }));
    while (e.state.armies[d.id] && e.state.armies[a.id]) e.step();
    expect(Math.abs(1 - hp(a) / start - p.attackerLoss)).toBeLessThan(0.08);
  });
});

describe('nebbia di guerra', () => {
  it('nasconde ciò che è lontano, mostra il vicino, contatto radar per ciò che sta in mezzo', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    const far = put(e, 'DDD', 'DDD-06', [['infantry', 2]]), near = putAtSea(e, 'DDD', [8, 46], [['frigate', 1]]), mid = putAtSea(e, 'DDD', [11, 46], [['frigate', 2]]);
    let v = militaryView(e.ctx, 'AAA');
    const get = (id: string) => v.armies.find((a) => a.id === id);
    expect(get(far.id)).toBeUndefined(); expect(get(mid.id)).toBeUndefined();
    putAtSea(e, 'AAA', [8, 46], [['destroyer', 1]]);
    v = militaryView(e.ctx, 'AAA');
    expect(get(near.id)).toMatchObject({ intel: 'full', size: 1, leadUnit: 'frigate' });
    expect(get(mid.id)).toMatchObject({ intel: 'contact', units: [], leadUnit: null, size: 0 });
    expect(v.vision.length).toBeGreaterThan(0); expect(v.visibleProvinces.has('DDD-06')).toBe(false);
  });
  it('i furtivi richiedono sensori adatti; gli alleati condividono la vista', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    const sub = putAtSea(e, 'DDD', [8, 46], [['attack_submarine', 1]]);
    const c = putAtSea(e, 'AAA', [8, 46], [['cruiser', 1]]);
    c.stance = 'hold';
    const sees = (n: string, id: string) => militaryView(e.ctx, n).armies.some((a) => a.id === id);
    expect(sees('AAA', sub.id)).toBe(false);
    putAtSea(e, 'AAA', [8, 46], [['frigate', 1]]);
    expect(sees('AAA', sub.id)).toBe(true);
    expect(sees('CCC', c.id)).toBe(false);
    editRelation(e.state, 'AAA', 'CCC').treaties.push('intelSharing');
    expect(sees('CCC', c.id)).toBe(true);
  });
  it('del nemico in marcia si vede solo il tratto in corso e nessun ordine', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-01', [['infantry', 1]]);
    put(e, 'AAA', 'AAA-04', [['recon_vehicle', 1]]);
    putAtSea(e, 'AAA', [8, 42], [['frigate', 1]]);
    ok(e.dispatch('BBB', { type: 'move', armyIds: [d.id], target: { provinceId: 'BBB-03' } }));
    e.state.provinces['BBB-02']!.owner = 'AAA';
    e.state.provinces['BBB-02']!.owner = 'BBB';
    const own = militaryView(e.ctx, 'BBB').armies.find((a) => a.id === d.id)!;
    const len = (v: typeof own) => lineKm(v.motion!.points);
    expect(len(own)).toBeGreaterThan(300); expect(own.motion!.arrivalTick).toBe(d.movement!.arrivalTick);
    editRelation(e.state, 'AAA', 'BBB').war = false; editRelation(e.state, 'AAA', 'BBB').treaties = ['intelSharing'];
    const seen = militaryView(e.ctx, 'AAA').armies.find((a) => a.id === d.id)!;
    expect(len(seen)).toBeLessThan(150); expect(seen.order).toEqual({ kind: 'move' });
  });
  it('la vista non altera la simulazione', () => {
    const run = (look: boolean) => { const e = game({ armies: true }); war(e, 'AAA', 'BBB'); for (let i = 0; i < 300; i++) { e.step(); if (look) { militaryView(e.ctx, 'AAA'); militaryStrength(e.state, 'BBB'); } } return JSON.stringify(e.state); };
    expect(run(true)).toBe(run(false));
  });
  void full;
});
