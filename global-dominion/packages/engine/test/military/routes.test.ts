import { describe, expect, it } from 'vitest';
import { haversineKm, type LngLat, type RoutePoint } from '@gd/shared';
import { GameEngine, editRelation } from '../../src/index.ts';
import { game, ok, put, war } from './util.ts';
import type { ArmyX } from '../../src/military/armies.ts';

const pts = (...l: LngLat[]): RoutePoint[] => l.map((pos) => ({ pos }));
const A: LngLat = [2, 45.5], B: LngLat = [3.5, 45.4], C: LngLat = [4.6, 44.6];
/** Ordine in cui l'armata passa dai punti. */
function visits(e: GameEngine, a: ArmyX, list: LngLat[], ticks: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ticks && e.state.armies[a.id]; i++) { e.step(); list.forEach((p, k) => { if (haversineKm(a.pos, p) < 2.5 && out[out.length - 1] !== k) out.push(k); }); }
  return out;
}

describe('rotte a tappe', () => {
  it('percorre le tappe in ordine senza ordini, poi segnala la fine', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]);
    const p = e.query('AAA', { type: 'previewRoute', armyIds: [a.id], points: pts(A, B, C) });
    expect(p.ok).toBe(true); expect(p.legs.length).toBe(3);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B, C) }));
    expect(visits(e, a, [A, B, C], p.legs[2]!.arrivalTick + 6)).toEqual([0, 1, 2]);
    expect(a.route).toBeNull(); expect(a.order.kind).toBe('idle');
    expect(e.state.events.some((x) => x.title.includes('rotta completata'))).toBe(true);
  });
  it('ciclo continuo, pausa, ripresa, salto e annullamento', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B), loop: true }));
    expect(visits(e, a, [A, B], 1500).slice(0, 5)).toEqual([0, 1, 0, 1, 0]);
    ok(e.dispatch('AAA', { type: 'stop', armyIds: [a.id] }));
    expect(a.route!.status).toBe('paused');
    const still = [...a.pos]; e.step(200); expect(a.pos).toEqual(still);
    ok(e.dispatch('AAA', { type: 'routeControl', armyIds: [a.id], action: 'resume' }));
    expect(a.movement).not.toBeNull();
    const n = a.route!.next;
    ok(e.dispatch('AAA', { type: 'routeControl', armyIds: [a.id], action: 'skip' }));
    expect(a.route!.next).toBe(1 - n); expect(haversineKm(a.movement!.destination.pos, [A, B][1 - n]!)).toBeLessThan(1);
    ok(e.dispatch('AAA', { type: 'routeControl', armyIds: [a.id], action: 'cancel' }));
    expect(a.route).toBeNull(); expect(a.movement).toBeNull();
  });
  it('modifica durante la marcia: la tappa in corso non si interrompe', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B) }));
    e.step(10);
    const m = a.movement;
    ok(e.dispatch('AAA', { type: 'editRoute', armyId: a.id, points: pts(A, C, B), next: 0 }));
    expect(a.movement).toBe(m);
    expect(visits(e, a, [A, B, C], 2500)).toEqual([0, 2, 1]);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B) }));
    ok(e.dispatch('AAA', { type: 'editRoute', armyId: a.id, points: pts(C, B), next: 0 }));
    expect(haversineKm(a.movement!.destination.pos, C)).toBeLessThan(1);
    ok(e.dispatch('AAA', { type: 'editRoute', armyId: a.id, points: [], next: 0 }));
    expect(a.route).toBeNull();
  });
  it('un nuovo ordine annulla la rotta, la tappa accodata la allunga', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B) }));
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: C }, append: true }));
    expect(a.route!.points.length).toBe(3);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { pos: C } }));
    expect(a.route).toBeNull(); expect(a.movement).not.toBeNull();
  });
  it('una battaglia interrompe la rotta, che poi riprende', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const a = put(e, 'AAA', 'AAA-01', [['mbt', 6]]), foe = put(e, 'BBB', 'AAA-01', [['infantry', 1]]);
    foe.pos = [2.6, 45.2]; foe.node = null; foe.provinceId = 'AAA-02';
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts([2.6, 45.2], B) }));
    let fought = false;
    for (let i = 0; i < 3000 && a.route; i++) { e.step(); if (a.battleId) fought = true; }
    expect(fought).toBe(true); expect(a.route).toBeNull(); expect(haversineKm(a.pos, B)).toBeLessThan(1);
  });
  it('percorso chiuso: rotta bloccata con motivo, un solo avviso, ripresa automatica', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-04', [['recon_vehicle', 1]]), over: LngLat = [1, 42.4];
    editRelation(e.state, 'AAA', 'BBB').treaties.push('rightOfWay');
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts([1.5, 43.6], over) }));
    editRelation(e.state, 'AAA', 'BBB').treaties = [];
    e.step(700);
    expect(a.route).toMatchObject({ status: 'blocked', next: 1 }); expect(a.route!.reason).toContain('Beta');
    expect(e.state.provinces[a.provinceId!]!.owner).toBe('AAA');
    expect(e.state.events.filter((x) => x.title.includes('rotta interrotta')).length).toBe(1);
    editRelation(e.state, 'AAA', 'BBB').treaties.push('rightOfWay');
    e.step(600);
    expect(a.route).toBeNull(); expect(haversineKm(a.pos, over)).toBeLessThan(1);
  });
  it('la prima tappa vietata è rifiutata; convalida di punti e rotte salvate', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-04', [['infantry', 1]]);
    expect(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts([1, 42.4]) }).ok).toBe(false);
    expect(a.route).toBeNull();
    expect(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: [] }).ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(...Array.from({ length: 31 }, (): LngLat => A)) }).ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: [{ pos: [NaN, 0] }] }).ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'saveRoute', name: '  ', points: pts(A), loop: false }).ok).toBe(false);
    ok(e.dispatch('AAA', { type: 'saveRoute', name: 'Giro del confine '.repeat(5), points: [{ pos: [0, 0], cityId: 'AAA-01-c2' }, { pos: B }], loop: true }));
    const r = Object.values(e.state.savedRoutes)[0]!;
    expect(r.name.length).toBeLessThanOrEqual(40); expect(r.points[0]!.pos).toEqual(e.world.city('AAA-01-c2').pos);
    expect(e.dispatch('BBB', { type: 'deleteRoute', routeId: r.id }).ok).toBe(false);
    for (let i = 0; i < 19; i++) ok(e.dispatch('AAA', { type: 'saveRoute', name: `R${i}`, points: pts(A), loop: false }));
    expect(e.dispatch('AAA', { type: 'saveRoute', name: 'troppe', points: pts(A), loop: false }).ok).toBe(false);
    ok(e.dispatch('AAA', { type: 'deleteRoute', routeId: r.id }));
    expect(e.state.savedRoutes[r.id]).toBeUndefined();
  });
  it('salvataggio a metà rotta: la partita ricaricata prosegue identica', () => {
    const e = game({ armies: true }); war(e, 'AAA', 'BBB');
    const a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]), b = put(e, 'AAA', 'AAA-05', [['infantry', 2]]), n = put(e, 'AAA', 'AAA-03', [['frigate', 1]], 'port');
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: pts(A, B, C), loop: true }));
    ok(e.dispatch('AAA', { type: 'move', armyIds: [b.id], target: { pos: [2.2, 42.3] } }));
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [n.id], pos: [9, 45], radiusKm: 60 }));
    e.step(137);
    const f = GameEngine.load(e.world.data, { state: JSON.parse(JSON.stringify(e.state)) });
    e.step(900); f.step(900);
    expect(JSON.stringify(f.state)).toBe(JSON.stringify(e.state));
  });
});
