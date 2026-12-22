import { describe, expect, it } from 'vitest';
import type { GameState } from '@gd/shared';
import { GameEngine } from '../../src/index.ts';
import { game, ok, put, war } from './util.ts';

/** Invarianti che devono valere sempre. */
export function audit(e: GameEngine): string[] {
  const bad: string[] = [], s = e.state;
  for (const a of Object.values(s.armies)) {
    if (!a.units.length) bad.push(`${a.id} vuota`);
    if (!a.pos.every(Number.isFinite) || Math.abs(a.pos[1]) > 90) bad.push(`${a.id} posizione ${a.pos}`);
    for (const u of a.units) if (!(u.hp > 0) || !(u.count > 0)) bad.push(`${a.id} unità ${u.type} ${u.count} ${u.hp}`);
    if (!s.nations[a.owner]?.alive) bad.push(`${a.id} di nazione estinta`);
    if (a.battleId && !s.battles[a.battleId]) bad.push(`${a.id} battaglia fantasma`);
    if (a.movement && !a.battleId && a.movement.arrivalTick < s.tick) bad.push(`${a.id} in ritardo`);
    if (a.airborne && !a.movement && a.order.kind !== 'patrol') bad.push(`${a.id} sospesa in volo`);
    if (!a.airborne && !a.movement && a.node === null && !(a as { at?: unknown }).at && !a.base?.carrierId) bad.push(`${a.id} senza posizione sul grafo`);
  }
  for (const b of Object.values(s.battles)) if (!b.ranged) for (const id of [...b.attackers, ...b.defenders]) if (s.armies[id]?.battleId !== b.id) bad.push(`${b.id} partecipante ${id} incoerente`);
  return bad;
}
const owners = (s: GameState) => Object.values(s.provinces).map((p) => p.owner).join();

describe('IA militare', () => {
  it('in guerra conquista territorio, senza stati incoerenti, in modo deterministico', () => {
    const run = (seed: number) => {
      const e = game({ ai: true, armies: true, seed, human: 'EEE' });
      war(e, 'AAA', 'BBB');
      const before = owners(e.state);
      for (let d = 0; d < 20; d++) { e.step(720); expect(audit(e)).toEqual([]); }
      expect(owners(e.state)).not.toBe(before);
      return JSON.stringify(e.state);
    };
    expect(run(11)).toBe(run(11));
    run(12);
  });
  it('organizza uno sbarco quando il nemico è oltremare', () => {
    const e = game({ ai: true, human: 'BBB' });
    war(e, 'AAA', 'EEE');
    for (const [p, k] of [['AAA-01', 4], ['AAA-02', 6], ['AAA-03', 6], ['AAA-05', 6]] as const) put(e, 'AAA', p, [['infantry', k], ['mbt', 2]]);
    put(e, 'EEE', 'EEE-01', [['infantry', 2]]);
    e.state.nations.EEE!.human = true; // il difensore resta passivo
    e.step(720 * 12);
    expect(Object.values(e.state.provinces).some((p) => p.id.startsWith('EEE') && p.owner === 'AAA')).toBe(true);
  });
  it('dopo la pace le truppe tornano a casa', () => {
    const e = game({ ai: true, human: 'CCC' });
    const a = put(e, 'AAA', 'BBB-02', [['infantry', 3]]);
    e.step(1500);
    expect(e.state.provinces[a.provinceId!]!.owner).toBe('AAA'); expect(a.movement).toBeNull();
  });
  it('non muove le armate del giocatore umano', () => {
    const e = game({ ai: true, human: 'AAA' });
    const a = put(e, 'AAA', 'AAA-01', [['infantry', 3]]); war(e, 'AAA', 'BBB');
    e.step(1000);
    expect(a.movement).toBeNull(); expect(a.node).toBe(e.world.province('AAA-01').landNode);
  });
  it('salva e ricarica a guerra in corso: stesso futuro', () => {
    const e = game({ ai: true, armies: true, seed: 4 });
    war(e, 'AAA', 'BBB'); war(e, 'DDD', 'EEE'); war(e, 'BBB', 'CCC');
    e.step(3011);
    const b = GameEngine.load(e.world, JSON.parse(JSON.stringify(e.save({ id: 'x', name: 'x', auto: false, savedAt: 0 }))));
    e.step(2500); b.step(2500);
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(e.state));
  });
  it('scrive le unità desiderate e i possibili bersagli', () => {
    const e = game({ ai: true, armies: true });
    e.step(400);
    const m = e.state.ai.BBB as { wantUnits: string[]; warTargets: { id: string; score: number }[] };
    expect(m.wantUnits.length).toBeGreaterThan(0); expect(Array.isArray(m.warTargets)).toBe(true);
  });
  it('nazione sconfitta: le sue armate spariscono', () => {
    const e = game(); war(e, 'AAA', 'CCC');
    for (const p of ['CCC-02', 'CCC-03']) e.state.provinces[p]!.owner = 'AAA';
    const f = put(e, 'CCC', 'CCC-02', [['fighter', 1]]), a = put(e, 'AAA', 'CCC-02', [['mbt', 2]]);
    ok(e.dispatch('AAA', { type: 'move', armyIds: [a.id], target: { provinceId: 'CCC-01' } }));
    e.step(1200);
    expect(e.state.nations.CCC!.alive).toBe(false); expect(e.state.armies[f.id]).toBeUndefined();
  });
});
