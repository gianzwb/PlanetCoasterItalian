import { describe, expect, it } from 'vitest';
import { UNIT_TYPE_IDS, UNITS, type ProvinceId, type UnitTypeId } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine } from '../../src/index.ts';
import { full, game, hp, ok, paint, put, putAtSea, war } from './util.ts';

type Mix = [UnitTypeId, number, number?][];
/** Duello fra AAA (attacca) e BBB (difende) su un terreno scelto. */
function duel(att: Mix, def: Mix, terrain: 'plains' | 'forest' | 'mountains' | 'urban' = 'plains', ticks = 6000) {
  const w = createMiniWorld();
  paint(w, terrain, 'BBB-02');
  for (const p of w.provinces) if (p.id === 'BBB-02') p.cityTier = 1;
  const e = game({ world: w });
  for (const p of Object.values(e.state.provinces)) p.buildings = {};
  war(e, 'AAA', 'BBB');
  e.ctx.dispatch('AAA', { type: 'stop', armyIds: [] });
  const d = put(e, 'BBB', 'BBB-02', def), a = put(e, 'AAA', 'AAA-05', att), af = full(a), df = full(d);
  ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
  for (let i = 0; i < ticks && e.state.armies[a.id] && e.state.armies[d.id]; i++) e.step();
  return { e, a, d, aAlive: !!e.state.armies[a.id], dAlive: !!e.state.armies[d.id], aLeft: hp(e.state.armies[a.id]) / af, dLeft: hp(e.state.armies[d.id]) / df };
}

describe('catalogo', () => {
  it('36 tipi completi: livelli, modelli reali, requisiti e valori sensati', () => {
    expect(UNIT_TYPE_IDS.length).toBe(36);
    for (const id of UNIT_TYPE_IDS) {
      const u = UNITS[id];
      expect(u.levels.length, id).toBeGreaterThanOrEqual(3);
      expect(u.description.length, id).toBeGreaterThan(60);
      expect(Object.keys(u.requires).length, id).toBeGreaterThan(0);
      u.levels.forEach((l, i) => {
        for (const v of Object.values(l.model)) expect(v.length).toBeGreaterThan(1);
        const p = u.levels[i - 1];
        if (p) { expect(l.hp).toBeGreaterThan(p.hp); expect(l.speed).toBeGreaterThanOrEqual(p.speed); expect(l.range).toBeGreaterThanOrEqual(p.range); }
      });
    }
  });
});

describe('combattimento terrestre', () => {
  it('i carri vincono in pianura contro la fanteria, non in montagna', () => {
    const open = duel([['mbt', 4]], [['infantry', 6]]), hills = duel([['mbt', 4]], [['infantry', 6]], 'mountains');
    expect(open.aAlive && !open.dAlive).toBe(true);
    expect(hills.aLeft).toBeLessThan(open.aLeft - 0.25);
  });
  it('i cacciacarri fermano i carri ma cedono alla fanteria (a parità di spesa)', () => {
    const vs = duel([['mbt', 4]], [['tank_destroyer', 6]]);
    expect(vs.aAlive).toBe(false); expect(vs.dLeft).toBeGreaterThan(0.2);
    const inf = duel([['infantry', 9]], [['tank_destroyer', 6]], 'forest');
    expect(inf.aAlive && !inf.dAlive).toBe(true);
  });
  it('gli IFV battono la fanteria in campo aperto', () => { const r = duel([['ifv', 5]], [['infantry', 7]]); expect(r.dAlive).toBe(false); });
  it('la battaglia dura ore, genera eventi, aggiorna statistiche e libera la strada alla conquista', () => {
    const r = duel([['mbt', 6], ['infantry', 3]], [['infantry', 4]]);
    const t0 = r.e.state.tick;
    expect(t0).toBeGreaterThan(150);
    r.e.step(400);
    expect(r.e.state.provinces['BBB-02']!.owner).toBe('AAA');
    const types = r.e.state.events.map((x) => x.type);
    for (const t of ['battleStarted', 'battleEnded', 'armyDestroyed', 'provinceCaptured', 'provinceLost'] as const) expect(types).toContain(t);
    for (const ev of r.e.state.events) if (ev.type.startsWith('battle')) { expect(ev.pos).toBeDefined(); expect(ev.audience.length).toBe(1); }
    expect(r.e.state.nations.BBB!.stats.unitsLost).toBe(4);
    expect(r.e.state.nations.AAA!.stats.unitsKilled).toBe(4);
    expect(Object.keys(r.e.state.battles).length).toBe(0);
  });
  it('i bunker proteggono la guarnigione', () => {
    const run = (b: number) => {
      const e = game(); war(e, 'AAA', 'BBB'); e.state.provinces['BBB-02']!.buildings = { bunker: b };
      const d = put(e, 'BBB', 'BBB-02', [['infantry', 4]]), a = put(e, 'AAA', 'AAA-05', [['infantry', 8]]);
      ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
      while (e.state.armies[d.id] && e.state.armies[a.id]) e.step();
      return hp(e.state.armies[a.id]);
    };
    expect(run(3)).toBeLessThan(run(0) - 20);
  });
  it('più armate nella stessa città difendono insieme; la guarnigione vince contro forze pari', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d1 = put(e, 'BBB', 'BBB-02', [['infantry', 3]]), d2 = put(e, 'BBB', 'BBB-02', [['infantry', 3]]), a = put(e, 'AAA', 'AAA-05', [['infantry', 5]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    while (!a.battleId) e.step();
    expect(e.state.battles[a.battleId!]!.defenders.sort()).toEqual([d1.id, d2.id].sort());
    while (e.state.armies[a.id] && (e.state.armies[d1.id] || e.state.armies[d2.id])) e.step();
    expect(e.state.armies[a.id]).toBeUndefined();
  });
  it('ammassare oltre 10 unità rende meno del proporzionale', () => {
    const small = duel([['infantry', 10]], [['mbt', 5]]), big = duel([['infantry', 20]], [['mbt', 10]]);
    expect(big.dAlive || big.aLeft <= small.aLeft + 0.2).toBe(true);
  });
  it('ritirata: l’armata si sgancia con perdite e sopravvive', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['mbt', 8]]), a = put(e, 'AAA', 'AAA-05', [['infantry', 5]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    while (!a.battleId) e.step();
    e.step(5);
    const before = hp(a);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'AAA-05' } }));
    expect(hp(a)).toBeLessThan(before);
    expect(a.battleId).toBeNull();
    e.step(400);
    expect(e.state.armies[a.id]).toBeDefined(); expect(a.provinceId).toBe('AAA-05');
    expect(d.battleId).toBeNull();
  });
  it('la pace interrompe lo scontro', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['infantry', 5]]), a = put(e, 'AAA', 'AAA-05', [['infantry', 5]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    while (!a.battleId) e.step();
    e.state.relations['AAA|BBB']!.war = false;
    e.step(40);
    expect(a.battleId).toBeNull(); expect(d.battleId).toBeNull(); expect(e.state.battles).toEqual({});
    e.step(400);
    expect(e.state.provinces['BBB-02']!.owner).toBe('BBB');
  });
  it('province sguarnite attraversate vengono conquistate tutte', () => {
    const e = game(); war(e, 'AAA', 'BBB'); war(e, 'AAA', 'CCC');
    const a = put(e, 'AAA', 'AAA-04', [['recon_vehicle', 2]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'CCC-01' } }));
    e.step(a.movement!.arrivalTick - e.state.tick);
    expect(e.state.provinces['BBB-01']!.owner).toBe('AAA'); expect(e.state.provinces['CCC-01']!.owner).toBe('AAA');
  });
  it('salvataggio a metà battaglia: la simulazione prosegue identica', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    put(e, 'BBB', 'BBB-02', [['infantry', 6], ['spaag', 1]]);
    const a = put(e, 'AAA', 'AAA-05', [['mbt', 4], ['ifv', 2]]), h = put(e, 'AAA', 'AAA-05', [['attack_heli', 3]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    while (!a.battleId) e.step();
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [h.id], target: { provinceId: 'BBB-02' } }));
    e.step(17);
    const b = GameEngine.load(e.world, JSON.parse(JSON.stringify(e.save({ id: 'x', name: 'x', auto: false, savedAt: 0 }))));
    e.step(900); b.step(900);
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(e.state));
  });
});

describe('fuoco a distanza', () => {
  /** Colloca un'armata su un arco verso la città nemica, a km dalla meta. */
  const shell = (unit: UnitTypeId, km: number, stance: 'fire_at_will' | 'hold' = 'fire_at_will') => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['infantry', 4]]), a = put(e, 'AAA', 'AAA-05', [[unit, 3]]);
    const x = e.world.edgeBetween(a.node!, d.node!)!;
    a.node = null; a.at = { edge: x.id, km: x.a === e.world.province('AAA-05').landNode ? x.km - km : km };
    const t = (x.km - km) / x.km; a.pos = [a.pos[0] + (d.pos[0] - a.pos[0]) * t, a.pos[1] + (d.pos[1] - a.pos[1]) * t];
    a.stance = stance;
    e.step(1); e.step(300);
    return { e, a, d, lost: 144 - hp(d), aLost: full(a) - hp(a) };
  };
  it('l’artiglieria colpisce entro la gittata senza subire risposta', () => {
    const r = shell('sp_artillery', 60);
    expect(r.lost).toBeGreaterThan(20); expect(r.aLost).toBe(0);
    expect(r.e.state.events.some((x) => x.type === 'artilleryFired')).toBe(true);
    expect(shell('sp_artillery', 120).lost).toBe(0);
    expect(shell('sp_artillery', 60, 'hold').lost).toBe(0);
  });
  it('un attacco di sola artiglieria si ferma a distanza di tiro', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const d = put(e, 'BBB', 'BBB-02', [['infantry', 3]]), a = put(e, 'AAA', 'AAA-05', [['mlrs', 3]]);
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [a.id], target: { provinceId: 'BBB-02' } }));
    for (let i = 0; i < 2500 && e.state.armies[d.id]; i++) { e.step(); expect(a.battleId).toBeNull(); }
    expect(e.state.armies[d.id]).toBeUndefined();
    expect(hp(a)).toBe(full(a));
    e.step(600);
    expect(e.state.provinces['BBB-02']!.owner).toBe('BBB'); // resta a distanza finché non riceve l'ordine di occupare
  });
  it('navi bombardano la costa', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    const d = put(e, 'DDD', 'DDD-01', [['infantry', 4]]), s = putAtSea(e, 'AAA', [14, 46], [['cruiser', 2, 3]]);
    ok(e.dispatch('AAA', { type: 'attack', armyIds: [s.id], target: { provinceId: 'DDD-01' } }));
    e.step(300);
    expect(hp(d)).toBeLessThan(120); expect(hp(s)).toBe(full(s));
  });
});

describe('guerra navale', () => {
  it('sommergibile invisibile a chi non ha sonar, scoperto e affondato dalle fregate', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    const sub = putAtSea(e, 'AAA', [11, 46], [['attack_submarine', 2]]), prey = putAtSea(e, 'DDD', [11, 46], [['cruiser', 1]]);
    e.step(70);
    expect(hp(prey)).toBeLessThan(full(prey)); expect(hp(sub)).toBe(full(sub));
    const f = game(); war(f, 'AAA', 'DDD');
    const s2 = putAtSea(f, 'AAA', [11, 46], [['attack_submarine', 2]]), hunters = putAtSea(f, 'DDD', [11, 46], [['frigate', 4]]);
    f.step(1500);
    expect(f.state.armies[s2.id]).toBeUndefined(); expect(hp(hunters)).toBeGreaterThan(0);
  });
  it('truppe imbarcate senza scorta sono facili prede', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    putAtSea(e, 'DDD', [11, 46], [['corvette', 2]]);
    const a = put(e, 'AAA', 'AAA-03', [['infantry', 4]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'DDD-01' } }));
    e.step(3000);
    expect(e.state.armies[a.id]).toBeUndefined();
    expect(e.state.provinces['DDD-01']!.owner).toBe('DDD');
  });
  it('sbarco contro una guarnigione: penalità anfibia, assente per i marines', () => {
    const run = (t: UnitTypeId, city: ProvinceId = 'DDD-01') => {
      const e = game(); war(e, 'AAA', 'DDD');
      for (const p of Object.values(e.state.provinces)) p.buildings = {};
      put(e, 'DDD', city, [['infantry', 3]]);
      const a = put(e, 'AAA', 'AAA-03', [[t, 7]]);
      ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: city } }));
      e.step(3500);
      return hp(e.state.armies[a.id]);
    };
    expect(run('naval_infantry')).toBeGreaterThan(run('infantry') + 25);
  });
  it('le navi in un porto conquistato fuggono in mare danneggiate', () => {
    const e = game(); war(e, 'AAA', 'BBB');
    const s = put(e, 'BBB', 'BBB-03', [['frigate', 2]], 'port'), a = put(e, 'AAA', 'AAA-06', [['mbt', 2]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'BBB-03' } }));
    e.step(1500);
    expect(e.state.provinces['BBB-03']!.owner).toBe('AAA');
    expect(hp(s)).toBeLessThan(full(s)); expect(e.world.nodes[s.node!]!.kind).toBe('sea');
  });
});
