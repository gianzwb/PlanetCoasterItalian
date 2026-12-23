import { describe, expect, it } from 'vitest';
import type { UnitTypeId } from '@gd/shared';
import type { GameEngine } from '../../src/index.ts';
import type { ArmyX } from '../../src/military/armies.ts';
import { full, game, hp, ok, put, putAtSea, war } from './util.ts';

/** Attende il decollo e poi la conclusione della missione. */
function mission(e: GameEngine, a: ArmyX, max = 1500): void {
  for (let i = 0; i < 200 && e.state.armies[a.id] && !a.airborne && a.order.kind !== 'idle'; i++) e.step();
  for (let i = 0; i < max && e.state.armies[a.id] && a.airborne; i++) e.step();
}
/** Raid di AAA su un'armata di BBB; restituisce la salute residua di entrambi. */
function raid(plane: UnitTypeId, n: number, target: [UnitTypeId, number][], extra: [UnitTypeId, number][] = []) {
  const e = game(); war(e, 'AAA', 'BBB');
  for (const p of Object.values(e.state.provinces)) p.buildings = {};
  const d = put(e, 'BBB', 'BBB-02', target), a = put(e, 'AAA', 'AAA-05', [[plane, n]]);
  if (extra.length) put(e, 'BBB', 'BBB-02', extra);
  const eye = put(e, 'AAA', 'AAA-02', [['recon_vehicle', 1]]);
  eye.pos = [d.pos[0], d.pos[1] + 0.6]; eye.node = null; eye.stance = 'hold'; // osservatore avanzato
  eye.at = { edge: e.world.edgeBetween(e.world.province('AAA-05').landNode, d.node!)!.id, km: 100 };
  ok(e.dispatch('AAA', { type: 'attack', armyIds: [a.id], target: { armyId: d.id } }));
  expect(a.airborne).toBe(false); expect(a.air!.phase).toBe('preparing');
  mission(e, a);
  return { e, a: e.state.armies[a.id], d: e.state.armies[d.id], aLeft: hp(e.state.armies[a.id]) / full(a), dLost: full(d) - hp(d) };
}

describe('aviazione', () => {
  it('sortita: decolla, colpisce, rientra alla base e riarma', () => {
    const r = raid('attack_aircraft', 3, [['mbt', 4]]);
    expect(r.dLost).toBeGreaterThan(20);
    expect(r.a!.airborne).toBe(false); expect(r.a!.provinceId).toBe('AAA-05'); expect(r.a!.order.kind).toBe('idle');
    expect(r.a!.nextFireTick).toBeGreaterThan(r.e.state.tick);
    expect(r.e.state.events.some((x) => x.type === 'airStrike')).toBe(true);
  });
  it('gli elicotteri distruggono i carri; la contraerea mobile li abbatte', () => {
    const free = raid('attack_heli', 4, [['mbt', 4]]), covered = raid('attack_heli', 4, [['mbt', 4]], [['spaag', 3]]);
    expect(free.dLost).toBeGreaterThan(35); expect(free.aLeft).toBeGreaterThan(0.85);
    expect(covered.aLeft).toBeLessThan(free.aLeft - 0.3);
  });
  it('una batteria SAM infligge perdite pesanti ai bombardieri; quelli stealth passano', () => {
    const bomber = raid('strategic_bomber', 2, [['infantry', 4]], [['sam', 3]]), stealth = raid('stealth_bomber', 2, [['infantry', 4]], [['sam', 3]]);
    expect(bomber.aLeft).toBeLessThan(0.7); expect(stealth.aLeft).toBeGreaterThan(0.9);
  });
  it('il raggio operativo è un limite invalicabile', () => {
    const e = game(); war(e, 'AAA', 'EEE');
    const h = put(e, 'AAA', 'AAA-02', [['attack_heli', 2]]);
    const r = e.dispatch('AAA', { type: 'attack', armyIds: [h.id], target: { provinceId: 'EEE-01' } });
    expect(r.ok).toBe(false); expect((r as { error: string }).error).toContain('raggio operativo');
    expect(e.dispatch('AAA', { type: 'patrol', armyIds: [h.id], pos: [17, 40] }).ok).toBe(false);
  });
  it('trasferimento solo su basi amiche', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]);
    e.state.provinces['AAA-05']!.buildings = {};
    expect(e.dispatch('AAA', { type: 'move', armyIds: [f.id], target: { provinceId: 'AAA-05' } }).ok).toBe(false);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [f.id], target: { provinceId: 'AAA-02' } }));
    expect(f.base).toEqual({ provinceId: 'AAA-01' });
    mission(e, f);
    expect(f.airborne).toBe(false); expect(f.base).toEqual({ provinceId: 'AAA-02' }); expect(f.provinceId).toBe('AAA-02');
  });
  it('i caccia in pattuglia intercettano i raid nemici', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const cap = put(e, 'BBB', 'BBB-02', [['fighter', 4]]), a = put(e, 'AAA', 'AAA-02', [['attack_aircraft', 4]]);
    ok(e.dispatch('BBB', { type: 'patrol', armyIds: [cap.id], pos: [3, 42] }));
    e.step(40);
    expect(cap.order.kind).toBe('patrol'); expect(cap.air!.phase).toBe('station');
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    e.step(120);
    expect(hp(e.state.armies[a.id])).toBeLessThan(full(a) * 0.7);
    expect(hp(cap)).toBeGreaterThan(full(cap) * 0.8);
    ok(e.dispatch('BBB', { type: 'returnToBase', armyIds: [cap.id] }));
    e.step(90);
    expect(cap.airborne).toBe(false);
  });
  it('bombardare una provincia sguarnita danneggia gli edifici', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const b = put(e, 'AAA', 'AAA-01', [['strategic_bomber', 3]]);
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [b.id], target: { provinceId: 'BBB-01' } }));
    mission(e, b);
    expect(e.state.provinces['BBB-01']!.buildingDamage).toBeGreaterThan(0.05);
    expect(b.airborne).toBe(false);
  });
  it('portaerei: posti limitati, gli aerei la seguono, decollano e rientrano a bordo', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    const c = putAtSea(e, 'AAA', [8, 46], [['carrier', 1]]), f = put(e, 'AAA', 'AAA-02', [['multirole', 6]]), g = put(e, 'AAA', 'AAA-02', [['multirole', 6]]), x = put(e, 'AAA', 'AAA-02', [['fighter', 2]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [f.id], target: { armyId: c.id } }));
    mission(e, f);
    expect(f.base).toEqual({ carrierId: c.id }); expect(f.airborne).toBe(false);
    expect(e.dispatch('AAA', { type: 'move', armyIds: [g.id], target: { armyId: c.id } }).ok).toBe(false); // piena
    expect(e.dispatch('AAA', { type: 'move', armyIds: [x.id], target: { armyId: c.id } }).ok).toBe(false); // non imbarcabile
    ok(e.dispatch('AAA', { type: 'move', armyIds: [c.id], target: { pos: [11, 44] } }));
    e.step(130);
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [f.id], target: { provinceId: 'DDD-01' } }));
    mission(e, f);
    expect(f.airborne).toBe(false);
    e.step(300);
    expect(f.pos).toEqual(c.pos);
  });
  it('base conquistata: gli aerei a terra fuggono con perdite; senza approdi vanno perduti', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const f = put(e, 'BBB', 'BBB-01', [['multirole', 3]]), a = put(e, 'AAA', 'AAA-04', [['mbt', 3]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-01' } }));
    e.step(1200);
    expect(e.state.provinces['BBB-01']!.owner).toBe('AAA');
    expect(e.state.armies[f.id]).toBeDefined(); expect(hp(f)).toBeLessThan(full(f) + 1); expect(f.base!.provinceId).toBe('BBB-02');
    e.state.provinces['BBB-03']!.buildings = {};
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    e.step(1200);
    expect(e.state.armies[f.id]).toBeUndefined();
  });
});
