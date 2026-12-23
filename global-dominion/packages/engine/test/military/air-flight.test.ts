import { describe, expect, it } from 'vitest';
import { bearing, haversineKm, lineKm, unitStats, type LngLat } from '@gd/shared';
import { GameEngine } from '../../src/index.ts';
import { planAirRoute, startAirRoute } from '../../src/military/air.ts';
import type { ArmyX } from '../../src/military/armies.ts';
import { airLeg, angle, curve, destination, envelope, exitHeading, racetrack, type Envelope } from '../../src/military/fuel.ts';
import { audit } from './audit.ts';
import { game, hp, ok, put, putAtSea, war } from './util.ts';

const E: Envelope = { cruise: 820, max: 2100, range: 2750, turn: 14, prep: 30, refuel: 60, tank: 40, heli: false };
const until = (e: GameEngine, f: () => boolean, max = 3000): number => { let i = 0; while (i < max && !f()) { e.step(); i++; } if (i >= max) throw new Error('condizione mai raggiunta'); return i; };
const alive = (e: GameEngine, a: ArmyX) => e.state.armies[a.id] !== undefined;
const err = (r: { ok: boolean; error?: string }) => { expect(r.ok).toBe(false); return r.error!; };

describe('traiettorie', () => {
  it('virate di raggio costante: nessun cambio di prua brusco, partenza e arrivo con la prua richiesta', () => {
    let r = 12345; const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
    for (let k = 0; k < 400; k++) {
      const from: LngLat = [rnd() * 360 - 180, rnd() * 130 - 60], to = destination(from, rnd() * 360, 5 + rnd() ** 3 * 5000), h0 = rnd() * 360, h1 = rnd() < 0.5 ? rnd() * 360 : null, R = 3 + rnd() * 20;
      const p = curve(from, h0, to, h1, R);
      expect(haversineKm(p[p.length - 1]!, to)).toBeLessThan(0.01);
      expect(angle(bearing(p[0]!, p[1]!), h0)).toBeLessThan(7);
      if (h1 !== null) expect(angle(bearing(p[p.length - 2]!, p[p.length - 1]!), h1)).toBeLessThan(10);
      for (let i = 2; i < p.length; i++) {
        const d = Math.min(haversineKm(p[i - 2]!, p[i - 1]!), haversineKm(p[i - 1]!, p[i]!));
        if (d > 0.5) expect(angle(bearing(p[i - 2]!, p[i - 1]!), bearing(p[i - 1]!, p[i]!))).toBeLessThan(16);
      }
      expect(lineKm(p)).toBeLessThan(haversineKm(from, to) + 4 * Math.PI * R + 1);
    }
  });
  it('salita, crociera e discesa: velocità progressive e tempi coerenti', () => {
    const l = airLeg(curve([0, 40], 90, [12, 44], 0, 14), E, { climb: true, land: true });
    expect(l.speeds!.length).toBe(l.points.length - 1);
    expect(l.speeds![0]).toBeLessThan(400); expect(l.speeds!.at(-1)).toBeLessThan(400);
    expect(Math.max(...l.speeds!)).toBe(820);
    expect(l.km).toBeCloseTo(lineKm(l.points), 6);
    let h = 0; l.speeds!.forEach((v, i) => { h += haversineKm(l.points[i]!, l.points[i + 1]!) / v; });
    expect(l.km / l.speed).toBeCloseTo(h, 9);
    expect(Math.max(...airLeg([[0, 40], [8, 40]], E, { dash: 100 }).speeds!)).toBe(2100);
  });
  it('circuito d’attesa: chiuso, dentro il raggio e percorribile', () => {
    for (const rad of [10, 60, 200]) {
      const p = racetrack([10, 50], rad, 70, E);
      expect(p[0]).toEqual(p.at(-1));
      for (const q of p) expect(haversineKm(q, [10, 50])).toBeLessThan(Math.max(rad, 14) + 1);
      for (let i = 2; i < p.length; i++) expect(angle(bearing(p[i - 2]!, p[i - 1]!), bearing(p[i - 1]!, p[i]!))).toBeLessThan(16);
    }
  });
});

describe('volo e carburante', () => {
  it('in volo prua e velocità variano con gradualità e non superano le prestazioni del velivolo', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]), s = unitStats('fighter', 1).air!;
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [4, 43] }));
    until(e, () => f.airborne);
    const speeds: number[] = [];
    let redirected = false;
    for (let i = 0; i < 200; i++) {
      const p: LngLat = [...f.pos];
      e.step();
      if (!f.airborne) break;
      speeds.push(haversineKm(p, f.pos) * 30);
      if (f.air!.phase === 'station' && !redirected) {
        const h = f.heading; redirected = true;
        ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [1, 41] }));
        const m = f.movement!.legs[0]!; expect(angle(bearing(m.points[0]!, m.points[1]!), h)).toBeLessThan(10);
      }
    }
    expect(redirected).toBe(true);
    expect(Math.max(...speeds)).toBeLessThan(s.cruise * 1.02); // niente velocità massima fuori dagli scatti
    expect(speeds[0]).toBeLessThan(s.cruise * 0.7);
    expect(speeds.every((v) => v > 50)).toBe(true); // mai fermo in aria
  });
  it('rifiuta prima del decollo con chilometri necessari e disponibili', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const f = put(e, 'AAA', 'AAA-01', [['attack_aircraft', 2]]);
    f.air!.fuel = 0.3;
    const m = err(e.dispatch('AAA', { type: 'attack', armyIds: [f.id], target: { provinceId: 'BBB-02' } }));
    expect(m).toMatch(/Carburante insufficiente.*km.*km.*Attendi il rifornimento/);
    const q = e.query('AAA', { type: 'previewMove', armyIds: [f.id], target: { provinceId: 'BBB-02' }, attack: true });
    expect(q.ok).toBe(false); expect(q.error).toBe(m);
    f.air!.fuel = 1;
    const p = e.query('AAA', { type: 'previewMove', armyIds: [f.id], target: { provinceId: 'BBB-02' }, attack: true });
    expect(p.ok).toBe(true); expect(p.fuel!.available).toBe(1); expect(p.fuel!.needed + p.fuel!.left).toBeCloseTo(1, 2);
    f.air!.fuel = p.fuel!.needed + 0.07;
    expect(e.query('AAA', { type: 'previewMove', armyIds: [f.id], target: { provinceId: 'BBB-02' }, attack: true }).warning).toContain('Margine ridotto');
  });
  it('missione: preparazione, consumo previsto, rifornimento pagato in petrolio', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const f = put(e, 'AAA', 'AAA-02', [['attack_aircraft', 3]]), x = unitStats('attack_aircraft', 1).air!, nat = e.state.nations.AAA!;
    const p = e.query('AAA', { type: 'previewMove', armyIds: [f.id], target: { provinceId: 'BBB-02' }, attack: true });
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [f.id], target: { provinceId: 'BBB-02' } }));
    expect(until(e, () => f.airborne)).toBeGreaterThanOrEqual(Math.floor(x.prepMinutes / 2 / 1.5));
    until(e, () => f.order.kind === 'return');
    expect(Math.abs(e.state.tick - p.arrivalTick)).toBeLessThanOrEqual(3);
    until(e, () => !f.airborne);
    expect(f.air!.phase).toBe('refuelling');
    expect(1 - f.air!.fuel).toBeGreaterThan(p.fuel!.needed * 0.8); expect(f.air!.fuel).toBeGreaterThanOrEqual(p.fuel!.left - 0.02);
    const missing = 1 - f.air!.fuel, t0 = e.state.tick;
    nat.resources.oil = 5000; nat.income.oil = nat.expenses.oil = 0;
    let used = 0;
    until(e, () => { const o = nat.resources.oil; nat.resources.oil = 5000; used += 5000 - o; return f.air!.phase === 'ready'; });
    expect(f.air!.fuel).toBe(1);
    expect(e.state.tick - t0).toBeLessThanOrEqual(Math.ceil(missing * x.refuelMinutes / 2) + 2);
    expect(used).toBeGreaterThan(missing * 3 * x.oilPerHour * (x.rangeKm / x.cruise) * 0.6);
  });
  it('senza petrolio il rifornimento rallenta e la nazione viene avvisata una volta', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-02', [['fighter', 3]]), nat = e.state.nations.AAA!;
    f.air!.fuel = 0.4;
    for (let i = 0; i < 40; i++) { nat.resources.oil = 0; e.step(); }
    expect(f.air!.fuel).toBeGreaterThan(0.45); expect(f.air!.fuel).toBeLessThan(0.75);
    expect(e.state.events.filter((x) => x.type === 'shortage' && x.armyId === f.id)).toHaveLength(1);
  });
  it('base migliore = rifornimento più rapido; aeroporto civile più lento', () => {
    const time = (level: number) => {
      const e = game(), f = put(e, 'AAA', 'AAA-02', [['fighter', 1]]);
      e.state.provinces['AAA-02']!.buildings = level ? { air_base: level } : {};
      for (const c of e.world.province('AAA-02').cityIds) e.state.cities[c]!.buildings = {};
      (e.world.province('AAA-02') as { hasAirport: boolean }).hasAirport = true;
      e.state.nations.AAA!.resources.oil = 1e6; f.air!.fuel = 0;
      return until(e, () => f.air!.fuel === 1);
    };
    const [civil, one, four] = [time(0), time(1), time(4)];
    expect(civil).toBeGreaterThan(one * 1.4); expect(four).toBeLessThan(one * 0.7);
  });
  it('la pattuglia rientra da sola per il carburante, fa il pieno e riparte finché non viene annullata', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]);
    e.state.nations.AAA!.resources.oil = 1e6;
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [4, 43], radiusKm: 80 }));
    until(e, () => f.air!.phase === 'station');
    const t0 = e.state.tick, seen = new Set<string>();
    until(e, () => { seen.add(f.pos.map((v) => v.toFixed(1)).join()); return f.air!.phase !== 'station'; });
    expect(e.state.tick - t0).toBeGreaterThan(45); expect(seen.size).toBeGreaterThan(5);
    until(e, () => !f.airborne);
    expect(f.air!.fuel).toBeGreaterThan(0.01); expect(f.air!.fuel).toBeLessThan(0.15); expect(f.order.kind).toBe('patrol');
    until(e, () => f.air!.phase === 'station');
    ok(e.dispatch('AAA', { type: 'returnToBase', armyIds: [f.id] }));
    until(e, () => f.air!.phase === 'ready'); e.step(60);
    expect(f.airborne).toBe(false); expect(f.order.kind).toBe('idle');
  });
  it('annullare prima del decollo lascia il reparto a terra', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]);
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [4, 43] })); e.step(3);
    ok(e.dispatch('AAA', { type: 'stop', armyIds: [f.id] })); e.step(60);
    expect(f.airborne).toBe(false); expect(f.air!.phase).toBe('ready');
    expect(err(e.dispatch('AAA', { type: 'returnToBase', armyIds: [f.id] }))).toContain('già alla base');
  });
  it('portaerei in navigazione: rientro nel punto in cui si trova', () => {
    const e = game(), c = putAtSea(e, 'AAA', [8, 46], [['carrier', 1]]), f = put(e, 'AAA', 'AAA-02', [['multirole', 4]]);
    f.base = { carrierId: c.id }; f.pos = [...c.pos]; f.node = null; f.provinceId = null;
    ok(e.dispatch('AAA', { type: 'move', armyIds: [c.id], target: { pos: [12, 41] } }));
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [6, 44] }));
    until(e, () => f.air!.phase === 'station'); e.step(40);
    ok(e.dispatch('AAA', { type: 'returnToBase', armyIds: [f.id] }));
    until(e, () => !f.airborne, 200);
    expect(haversineKm(f.pos, c.pos)).toBeLessThan(5);
  });
  it('base perduta in volo: dirottamento sulla più vicina; senza approdi si vola fino all’ultimo', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]);
    ok(e.dispatch('AAA', { type: 'patrol', armyIds: [f.id], pos: [3, 42] }));
    until(e, () => f.air!.phase === 'station');
    e.state.provinces['AAA-01']!.owner = 'BBB'; e.step(6);
    expect(f.base!.provinceId).not.toBe('AAA-01');
    expect(e.state.events.some((x) => x.title.includes('dirottato'))).toBe(true);
    for (const p of Object.values(e.state.provinces)) p.owner = 'BBB';
    const t = e.state.tick; e.step(30);
    expect(alive(e, f)).toBe(true); expect(audit(e).filter((x) => x.startsWith(f.id))).toEqual([]);
    until(e, () => !alive(e, f)); expect(e.state.tick - t).toBeGreaterThan(60);
    expect(e.state.events.some((x) => x.type === 'armyDestroyed' && x.body?.includes('Carburante esaurito'))).toBe(true);
  });
  it('i caccia decollano su allarme e colpiscono l’incursore in volo', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['fighter', 4]]), a = put(e, 'AAA', 'AAA-02', [['attack_aircraft', 4]]), h0 = hp(a);
    for (const p of Object.values(e.state.provinces)) p.buildings = { air_base: 1 };
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    until(e, () => d.airborne); expect(d.order).toEqual({ kind: 'attackArmy', targetId: a.id });
    until(e, () => !d.airborne); until(e, () => !a.airborne || !alive(e, a));
    expect(hp(e.state.armies[a.id])).toBeLessThan(h0 * 0.85); expect(d.base!.provinceId).toBe('BBB-02');
  });
  it('i posti di una base sono limitati', () => {
    const e = game();
    e.state.provinces['AAA-05']!.buildings = { air_base: 1 };
    const cap = 16 + (e.world.province('AAA-05').hasAirport ? 8 : 0), big = put(e, 'AAA', 'AAA-02', [['fighter', cap - 1]]), more = put(e, 'AAA', 'AAA-02', [['fighter', 2]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [big.id], target: { provinceId: 'AAA-05' } }));
    expect(err(e.dispatch('AAA', { type: 'move', armyIds: [more.id], target: { provinceId: 'AAA-05' } }))).toContain('al completo');
  });
  it('rotta a più tappe: sorvola tutte le tappe senza fermarsi e atterra', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 2]]), pts: LngLat[] = [[3, 43], [5, 41], [1, 39.5]];
    f.route = { points: pts.map((pos) => ({ pos })), next: 0, loop: false, status: 'active' };
    const p = planAirRoute(e.ctx, f, pts, false);
    if ('error' in p) throw new Error(p.error);
    expect(p.legs).toHaveLength(4);
    for (let i = 1; i < 4; i++) expect(angle(exitHeading(p.legs[i - 1]!), bearing(p.legs[i]!.points[0]!, p.legs[i]!.points[1]!))).toBeLessThan(13);
    startAirRoute(e.ctx, f, p);
    until(e, () => f.airborne);
    const min = pts.map(() => Infinity);
    until(e, () => { pts.forEach((q, i) => { min[i] = Math.min(min[i]!, haversineKm(q, f.pos)); }); return !f.airborne; });
    for (const m of min) expect(m).toBeLessThan(28);
    expect(f.route).toBeNull(); // completata expect(f.provinceId).toBe('AAA-01');
    const loop = planAirRoute(e.ctx, { ...f, air: { phase: 'ready', fuel: 1, readyTick: 0 } }, pts, true);
    expect('legs' in loop && loop.legs.length % 3).toBe(1);
    expect(planAirRoute(e.ctx, f, [[60, 40]], false)).toHaveProperty('error');
  });
  it('salvataggio in volo, in attesa e durante il rifornimento: stessa evoluzione', () => {
    const run = (at: number) => {
      const e = game({ ai: true, armies: true, seed: 9 }); war(e, 'AAA', 'BBB');
      const f = put(e, 'AAA', 'AAA-02', [['multirole', 3]]), g = put(e, 'AAA', 'AAA-01', [['fighter', 2]]);
      ok(e.dispatch('AAA', { type: 'attack', armyIds: [f.id], target: { provinceId: 'BBB-02' } }));
      ok(e.dispatch('AAA', { type: 'patrol', armyIds: [g.id], pos: [4, 43] }));
      e.step(at);
      const copy = GameEngine.load(e.world, { state: JSON.parse(JSON.stringify(e.state)) });
      e.step(400); copy.step(400);
      expect(JSON.stringify(copy.state)).toBe(JSON.stringify(e.state));
    };
    for (const at of [10, 30, 55, 95, 160]) run(at);
  });
  it('il reparto misto vola con le prestazioni peggiori', () => {
    const e = game(), f = put(e, 'AAA', 'AAA-01', [['fighter', 1], ['strategic_bomber', 1]]), v = envelope(f);
    expect(v.cruise).toBe(unitStats('strategic_bomber', 1).air!.cruise); expect(v.range).toBe(unitStats('fighter', 1).air!.rangeKm); expect(v.turn).toBe(unitStats('strategic_bomber', 1).air!.turnRadiusKm);
  });
});
